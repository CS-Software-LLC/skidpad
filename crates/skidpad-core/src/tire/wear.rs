//! Tire wear (ADR-0055). The contact force's sliding energy wears rubber
//! off the tread, each tire on its own, and grip falls as the tread goes:
//!
//! ```text
//! d(depth)/dt = abradability · Psliding · hot / tread area
//! hot         = 1 + (max(Ttread − Twarm, 0) / hotWearWidth)²
//! grip        = 1 − wornGripLoss · worn
//! ```
//!
//! Volume in proportion to frictional energy is the usual definition of
//! abradability. That wear follows frictional power, and that a tread over
//! its working temperature wears faster by the square of the excess, are
//! from W. J. West and D. J. N. Limebeer, "Optimal Tyre Management of a
//! Formula One Car", IFAC World Congress 2020
//! (<https://ifatwww.et.uni-magdeburg.de/ifac2020/media/pdfs/0335.pdf>),
//! section 2.2 and Table A.3. Their power has an exponent of 1.6 and their
//! heat term is added instead of multiplied; see the ADR for why not here.
//! Values are marked \[DERIVED\] and \[ESTIMATE\] as in `thermal.rs`.

use super::thermal::REFERENCE_RATED_LOAD;
use skidpad_math as m;

/// Tread area of a tire rated at [`REFERENCE_RATED_LOAD`], m², the area
/// behind its tread's heat capacity (ADR-0044). It grows with rated load.
pub const REFERENCE_TREAD_AREA: f64 = 0.29;

/// The switch and the tires' condition at the start, one per car.
#[derive(Clone, Debug, Default, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase", default))]
pub struct TireWearDef {
    /// Whether the tires wear. Default off: they stay new.
    pub enabled: bool,
    /// Share of each tire's tread already gone at the start and after a
    /// reset, 0 (new) to 1 (worn out): front left, front right, rear left,
    /// rear right. Default all 0. Higher: less grip from the start.
    pub start_worn: [f64; 4],
}

impl TireWearDef {
    pub fn validate(&self, prefix: &str, errors: &mut Vec<String>) {
        for (i, v) in self.start_worn.iter().enumerate() {
            if !(*v >= 0.0 && *v <= 1.0) {
                errors.push(format!(
                    "{prefix}.startWorn[{i}] must be between 0 and 1 (got {v})"
                ));
            }
        }
    }
}

/// How one axle's tires wear.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase", default))]
pub struct TireWearParams {
    /// Rubber that can wear away, m, 0.0005 to 0.05. Default 0.0064, a new
    /// passenger-car tire's 8 mm less the 1.6 mm it is legal to end at.
    /// Higher: lasts longer.
    pub tread_depth: f64,
    /// Rubber lost per joule of sliding, mm³/J, 0 to 10. Default 0.02
    /// \[ESTIMATE\]: a tire that lasts 60 000 km losing about 1 kJ/km to
    /// slip. Higher: wears faster.
    pub abradability: f64,
    /// Tread temperature above `thermal.warmTreadC` that doubles the wear,
    /// K, 5 to 500. Default 60 \[DERIVED\]: where West and Limebeer's heat
    /// term equals their friction term at half their reference power.
    /// Smaller: overheating costs more. Used only with `tireHeat` on.
    pub hot_wear_width: f64,
    /// Share of the grip gone when the tread is, 0 to 0.9, in proportion on
    /// the way. Default 0.1 \[ESTIMATE\]. Higher: a longer stint gets slower.
    pub worn_grip_loss: f64,
}

impl Default for TireWearParams {
    fn default() -> Self {
        Self {
            tread_depth: 0.0064,
            abradability: 0.02,
            hot_wear_width: 60.0,
            worn_grip_loss: 0.1,
        }
    }
}

impl TireWearParams {
    pub fn validate(&self, prefix: &str, errors: &mut Vec<String>) {
        for (name, v, lo, hi) in [
            ("treadDepth", self.tread_depth, 0.0005, 0.05),
            ("abradability", self.abradability, 0.0, 10.0),
            ("hotWearWidth", self.hot_wear_width, 5.0, 500.0),
            ("wornGripLoss", self.worn_grip_loss, 0.0, 0.9),
        ] {
            if !(v >= lo && v <= hi) {
                errors.push(format!(
                    "{prefix}.{name} must be between {lo} and {hi} (got {v})"
                ));
            }
        }
    }
}

/// The share of the tread gone after a step of `dt` seconds that started
/// with `worn` of it gone. `rated_load` in N, `sliding_power` in W,
/// `over_warm` the tread's temperature above its warm one, K.
#[inline]
pub fn step(
    p: &TireWearParams,
    rated_load: f64,
    sliding_power: f64,
    over_warm: f64,
    dt: f64,
    worn: f64,
) -> f64 {
    let x = m::max(over_warm, 0.0) / p.hot_wear_width;
    let volume = p.abradability * 1e-9 * m::max(sliding_power, 0.0) * dt * (1.0 + x * x);
    let tread = REFERENCE_TREAD_AREA * rated_load * (1.0 / REFERENCE_RATED_LOAD) * p.tread_depth;
    m::min(worn + volume / tread, 1.0)
}

/// Grip multiplier with this share of the tread gone.
#[inline]
pub fn grip(p: &TireWearParams, worn: f64) -> f64 {
    1.0 - p.worn_grip_loss * worn
}
