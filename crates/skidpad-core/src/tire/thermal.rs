//! Tire temperature and pressure (ADR-0044, ported from Contact Patch
//! ADR-0021). Three lumped temperatures per tire, tread, carcass and inside
//! air, laid out as in the brush-tire paper from Oxford Brookes University
//! (<https://radar.brookes.ac.uk/radar/file/9c79f105-7bed-4abf-be0d-4e6be7d9eb46/1/fulltext.pdf>):
//!
//! ```text
//! Ct dTt/dt = Psliding + Hct (Tc − Tt) − Hta (Tt − Ta) − Htr (Tt − Tr)
//! Cc dTc/dt = Prolling − Hct (Tc − Tt) − Hca (Tc − Ta) − Hcg (Tc − Tg)
//! Cg dTg/dt = Hcg (Tc − Tg)
//! ```
//!
//! The paper gives no parameter values. Ours are marked as:
//! - \[FIT\] fitted to the warm-up curve in `docs/validation/tire-temperature.md`;
//! - \[DERIVED\] worked out from the cited properties;
//! - \[ESTIMATE\] judgement, not measured.
//!
//! "Loughborough" is "A thermo-frictional tyre model including the effect
//! of flash temperature"
//! (<https://repository.lboro.ac.uk/articles/A_thermo-frictional_tyre_model_including_the_effect_of_flash_temperature/9224234/files/16803722.pdf>),
//! Tables B.1 and C.1.
//!
//! Temperatures are in degrees Celsius; pressures are gauge, Pa.

use skidpad_math as m;

const KELVIN_AT_ZERO_C: f64 = 273.15;
const ATMOSPHERE: f64 = 101_325.0; // Pa
const NOMINAL_FILL_C: f64 = 25.0;
/// Heat loss to still air over that at the reference speed: about 10
/// against 81 W/(m²·K), natural convection and radiation \[ESTIMATE\].
const STILL_AIR_SHARE: f64 = 0.12;

/// The surroundings and the switch, one per car.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase", default))]
pub struct TireHeatDef {
    /// Whether temperature and pressure change the tires. Default off: the
    /// tires always run at their warm figures.
    pub enabled: bool,
    /// Start with every part of the tire at `ambient_c`. Default off: tires
    /// start at their `warm_tread_c` and `warm_carcass_c`.
    pub cold_start: bool,
    /// Air temperature, °C. Default 25, limits −60 to 60. Hotter air:
    /// hotter tires.
    pub ambient_c: f64,
    /// Road surface temperature, °C. Default 25, limits −60 to 90. Hotter
    /// road: hotter tread.
    pub road_c: f64,
}

impl Default for TireHeatDef {
    fn default() -> Self {
        Self {
            enabled: false,
            cold_start: false,
            ambient_c: 25.0,
            road_c: 25.0,
        }
    }
}

impl TireHeatDef {
    pub fn validate(&self, prefix: &str, errors: &mut Vec<String>) {
        if !within(self.ambient_c, -60.0, 60.0) {
            errors.push(format!(
                "{prefix}.ambientC must be between -60 and 60 (got {})",
                self.ambient_c
            ));
        }
        if !within(self.road_c, -60.0, 90.0) {
            errors.push(format!(
                "{prefix}.roadC must be between -60 and 90 (got {})",
                self.road_c
            ));
        }
    }
}

/// One tire's thermal properties. Heat capacities and conductances are for
/// a tire rated at [`REFERENCE_RATED_LOAD`] and scale in proportion to the
/// rated load: at a given pressure, load, contact area, surface and mass all
/// grow with the square of a tire's size \[DERIVED\].
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase", default))]
pub struct TireThermalParams {
    /// The tire's rated load, N. Default 0: the tire's nominal load over 0.8
    /// \[ESTIMATE\]. A bigger tire heats and cools slower.
    pub rated_load: f64,
    /// Heat to warm the tread by one degree, J/K, positive. Higher: the
    /// tread changes temperature slower. Default 0.29 m² of tread, 10 mm
    /// deep, 1100 kg/m³ × 1765 J/(kg·K) (Loughborough) \[DERIVED\].
    pub tread_heat_capacity: f64,
    /// The same for the carcass, J/K. Default 24 500 \[FIT\]: more than the
    /// rubber alone, so it stands in for the wheel as well.
    pub carcass_heat_capacity: f64,
    /// The same for the inside air at constant volume, J/K. Default about
    /// 0.03 m³ at 2.7 bar absolute \[DERIVED\].
    pub gas_heat_capacity: f64,
    /// Heat flow per degree between tread and carcass, W/K \[FIT\]. Higher:
    /// tread and carcass stay closer.
    pub tread_carcass_conductance: f64,
    /// Tread to road, W/K, at the rated load and the reference speed
    /// \[FIT\]. Higher: the road cools the tread more.
    pub tread_road_conductance: f64,
    /// Tread to air at the reference speed, W/K. Turbulent flow along a flat
    /// plate (Nu = 0.037 Re^0.8 Pr^(1/3)), 81 W/(m²·K) over 0.29 m²
    /// \[DERIVED\]. Higher: the air cools the tread more.
    pub tread_air_conductance: f64,
    /// Carcass to air at the reference speed, W/K. The sidewalls carry 15 %
    /// of the rolling loss (Loughborough) at the warm-up test's settled
    /// temperatures \[DERIVED\]. Higher: a cooler carcass.
    pub carcass_air_conductance: f64,
    /// Carcass to inside air, W/K. 80 W/(m²·K) (Loughborough) over 0.75 m²
    /// \[DERIVED\]. Higher: the pressure follows the carcass sooner.
    pub carcass_gas_conductance: f64,
    /// Share of the sliding heat that enters the tire; the road takes the
    /// rest. 0 to 1. Default from two half-spaces in contact, e1/(e1 + e2)
    /// with e = √(k ρ c): rubber 767, road 1276 (Loughborough) \[DERIVED\].
    pub sliding_heat_share: f64,
    /// Tread temperature of peak grip, °C, 0 to 150. Default 45
    /// \[ESTIMATE\]. The tire's grip figures hold here, and a warm start
    /// begins here.
    pub warm_tread_c: f64,
    /// Carcass temperature at which the cornering stiffness figures hold,
    /// °C, 0 to 150. Default 55, the settled value of the warm-up test.
    pub warm_carcass_c: f64,
    /// Tread temperature error, hot or cold, that costs 10 % of the grip, K,
    /// 5 to 500. Default 50 \[ESTIMATE: shape and value\]. Smaller: a
    /// narrower working range.
    pub grip_temperature_width: f64,
    /// Fraction of cornering stiffness lost per degree of carcass warming,
    /// 1/K, 0 to 0.05. Default 0.0064: 20 to 25 % from cold to hot on one
    /// summer tire (<https://arxiv.org/pdf/2305.18422>), over an assumed
    /// 40 K \[ESTIMATE\]. Higher: sharper when cold, softer when hot.
    pub cornering_stiffness_loss: f64,
    /// Pressure set cold, at the ambient temperature, Pa gauge, 10 000 to
    /// 1 000 000. Default 230 000 (33 psi).
    pub cold_pressure: f64,
    /// Pressure set at 25 °C at which the tire's figures hold once warm, Pa
    /// gauge, 10 000 to 1 000 000. Default 230 000.
    pub nominal_cold_pressure: f64,
    /// Fractional change in vertical stiffness per fractional change in
    /// pressure, 0 to 1. Default 0.8 \[ESTIMATE\]; the inflation carries
    /// most of the load. Only cars with unsprung mass use it.
    pub pressure_vertical_stiffness: f64,
    /// The same for grip, −2 to 2. Default 0, because published tires
    /// disagree on the direction.
    pub pressure_grip: f64,
    /// The same for cornering stiffness, −2 to 2. Default 0, as for grip.
    pub pressure_cornering_stiffness: f64,
}

/// Rated load the default heat figures are for, N.
pub const REFERENCE_RATED_LOAD: f64 = 5000.0;
/// Speed the air and road conductances are quoted at, m/s: 50 mph, the
/// fitted test.
pub const REFERENCE_SPEED: f64 = 22.352;

impl Default for TireThermalParams {
    fn default() -> Self {
        Self {
            rated_load: 0.0,
            tread_heat_capacity: 5600.0,
            carcass_heat_capacity: 24_500.0,
            gas_heat_capacity: 67.0,
            tread_carcass_conductance: 53.3,
            tread_road_conductance: 59.1,
            tread_air_conductance: 23.0,
            carcass_air_conductance: 6.3,
            carcass_gas_conductance: 60.0,
            sliding_heat_share: 0.375,
            warm_tread_c: 45.0,
            warm_carcass_c: 55.0,
            grip_temperature_width: 50.0,
            cornering_stiffness_loss: 0.0064,
            cold_pressure: 230_000.0,
            nominal_cold_pressure: 230_000.0,
            pressure_vertical_stiffness: 0.8,
            pressure_grip: 0.0,
            pressure_cornering_stiffness: 0.0,
        }
    }
}

fn within(v: f64, lo: f64, hi: f64) -> bool {
    v >= lo && v <= hi
}

fn positive(v: f64) -> bool {
    v > 0.0 && v.is_finite()
}

fn non_negative(v: f64) -> bool {
    v >= 0.0 && v.is_finite()
}

impl TireThermalParams {
    pub fn validate(&self, prefix: &str, errors: &mut Vec<String>) {
        let mut need = |ok: bool, what: &str| {
            if !ok {
                errors.push(format!("{prefix}.{what}"));
            }
        };
        need(
            non_negative(self.rated_load),
            "ratedLoad must be zero or positive",
        );
        for (name, v) in [
            ("treadHeatCapacity", self.tread_heat_capacity),
            ("carcassHeatCapacity", self.carcass_heat_capacity),
            ("gasHeatCapacity", self.gas_heat_capacity),
        ] {
            need(positive(v), &format!("{name} must be positive (got {v})"));
        }
        for (name, v) in [
            ("treadCarcassConductance", self.tread_carcass_conductance),
            ("treadRoadConductance", self.tread_road_conductance),
            ("treadAirConductance", self.tread_air_conductance),
            ("carcassAirConductance", self.carcass_air_conductance),
            ("carcassGasConductance", self.carcass_gas_conductance),
        ] {
            need(
                non_negative(v),
                &format!("{name} must be zero or positive (got {v})"),
            );
        }
        let ranges = [
            ("slidingHeatShare", self.sliding_heat_share, 0.0, 1.0),
            ("warmTreadC", self.warm_tread_c, 0.0, 150.0),
            ("warmCarcassC", self.warm_carcass_c, 0.0, 150.0),
            (
                "gripTemperatureWidth",
                self.grip_temperature_width,
                5.0,
                500.0,
            ),
            (
                "corneringStiffnessLoss",
                self.cornering_stiffness_loss,
                0.0,
                0.05,
            ),
            ("coldPressure", self.cold_pressure, 1e4, 1e6),
            ("nominalColdPressure", self.nominal_cold_pressure, 1e4, 1e6),
            (
                "pressureVerticalStiffness",
                self.pressure_vertical_stiffness,
                0.0,
                1.0,
            ),
            ("pressureGrip", self.pressure_grip, -2.0, 2.0),
            (
                "pressureCorneringStiffness",
                self.pressure_cornering_stiffness,
                -2.0,
                2.0,
            ),
        ];
        for (name, v, lo, hi) in ranges {
            need(
                within(v, lo, hi),
                &format!("{name} must be between {lo} and {hi} (got {v})"),
            );
        }
    }

    /// Rated load, N: `rated_load`, or `nominal_load / 0.8` when it is 0.
    #[inline]
    pub fn rated_load_for(&self, nominal_load: f64) -> f64 {
        if self.rated_load > 0.0 {
            self.rated_load
        } else {
            nominal_load / 0.8
        }
    }
}

/// The three temperatures, °C.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TireThermalState {
    pub tread_c: f64,
    pub carcass_c: f64,
    pub gas_c: f64,
}

impl Default for TireThermalState {
    fn default() -> Self {
        Self {
            tread_c: 25.0,
            carcass_c: 25.0,
            gas_c: 25.0,
        }
    }
}

/// What one step sees.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TireThermalInput {
    /// Sliding force × sliding speed, W.
    pub sliding_power: f64,
    /// Rolling-resistance moment × wheel speed, W.
    pub rolling_power: f64,
    /// Wheel centre over the road, m/s.
    pub speed: f64,
    /// Load, N; 0 in the air.
    pub load: f64,
    pub ambient_c: f64,
    pub road_c: f64,
    /// [`air_factor`] at some recent speed, to spare its `pow` on every
    /// step. `None` works it out from `speed`.
    pub air_factor: Option<f64>,
}

/// How much the air cools the tire at this wheel speed (m/s), relative to
/// the reference speed, for a tire rated at [`REFERENCE_RATED_LOAD`].
/// Turbulent forced convection goes as speed^0.8 (flat plate, Nu = 0.037
/// Re^0.8 Pr^(1/3)), over a still-air floor.
pub fn air_factor(speed: f64) -> f64 {
    STILL_AIR_SHARE + (1.0 - STILL_AIR_SHARE) * m::pow(m::abs(speed) / REFERENCE_SPEED, 0.8)
}

/// Mean heat flows over the step, W.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TireThermalFlows {
    /// Into the tire: its share of the sliding heat, and rolling.
    pub heat_in: f64,
    pub to_air: f64,
    pub to_road: f64,
}

/// Multipliers on the tire's figures; 1 at the warm state and nominal
/// pressure.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TireThermalEffects {
    pub grip: f64,
    pub cornering_stiffness: f64,
    pub vertical_stiffness: f64,
}

impl Default for TireThermalEffects {
    fn default() -> Self {
        Self {
            grip: 1.0,
            cornering_stiffness: 1.0,
            vertical_stiffness: 1.0,
        }
    }
}

/// Where a tire starts: warm, or at the air temperature with a cold start.
pub fn start(p: &TireThermalParams, heat: &TireHeatDef) -> TireThermalState {
    if heat.cold_start {
        TireThermalState {
            tread_c: heat.ambient_c,
            carcass_c: heat.ambient_c,
            gas_c: heat.ambient_c,
        }
    } else {
        TireThermalState {
            tread_c: p.warm_tread_c,
            carcass_c: p.warm_carcass_c,
            gas_c: p.warm_carcass_c,
        }
    }
}

/// One implicit (backward Euler) step: stable for any `dt > 0`, and the
/// flows returned balance the change in stored heat exactly. `rated_load`
/// in N.
pub fn step(
    p: &TireThermalParams,
    rated_load: f64,
    i: &TireThermalInput,
    dt: f64,
    s: &mut TireThermalState,
) -> TireThermalFlows {
    if !(dt > 0.0) || !(rated_load > 0.0) {
        return TireThermalFlows::default();
    }
    // Divisions are the costly part of this step at a 1 kHz substep, so
    // the few needed are shared.
    let size = rated_load * (1.0 / REFERENCE_RATED_LOAD);
    let speed = m::abs(i.speed) * (1.0 / REFERENCE_SPEED);
    let air = size * i.air_factor.unwrap_or_else(|| air_factor(i.speed));
    let hta = p.tread_air_conductance * air;
    let hca = p.carcass_air_conductance * air;
    // Contact with fresh road for a time L/V: each contact passes heat as
    // √time and the swept area goes as V, so the flow goes as √(L V)
    // (Carslaw & Jaeger, two half-spaces in contact) [DERIVED]; the contact
    // length L goes with load.
    let htr = p.tread_road_conductance * size * m::sqrt(speed * m::max(i.load, 0.0) / rated_load);
    let hct = p.tread_carcass_conductance * size;
    let hcg = p.carcass_gas_conductance * size;
    let size_dt = size / dt;
    let ct = p.tread_heat_capacity * size_dt;
    let cc = p.carcass_heat_capacity * size_dt;
    let cg = p.gas_heat_capacity * size_dt;

    let sliding = m::max(i.sliding_power, 0.0) * p.sliding_heat_share;
    let rolling = m::max(i.rolling_power, 0.0);

    // Backward Euler; the tread and gas rows are eliminated into the
    // carcass's.
    let inv_tread = 1.0 / (ct + hct + hta + htr);
    let b_tread = ct * s.tread_c + hta * i.ambient_c + htr * i.road_c + sliding;
    let inv_gas = 1.0 / (cg + hcg);
    let b_gas = cg * s.gas_c;
    let d_carcass = cc + hct + hca + hcg - hct * hct * inv_tread - hcg * hcg * inv_gas;
    let b_carcass = cc * s.carcass_c
        + hca * i.ambient_c
        + rolling
        + hct * b_tread * inv_tread
        + hcg * b_gas * inv_gas;
    s.carcass_c = b_carcass / d_carcass;
    s.tread_c = (b_tread + hct * s.carcass_c) * inv_tread;
    s.gas_c = (b_gas + hcg * s.carcass_c) * inv_gas;

    TireThermalFlows {
        heat_in: sliding + rolling,
        to_air: hta * (s.tread_c - i.ambient_c) + hca * (s.carcass_c - i.ambient_c),
        to_road: htr * (s.tread_c - i.road_c),
    }
}

/// Heat stored above 0 °C, J.
pub fn stored_heat(p: &TireThermalParams, rated_load: f64, s: &TireThermalState) -> f64 {
    rated_load / REFERENCE_RATED_LOAD
        * (p.tread_heat_capacity * s.tread_c
            + p.carcass_heat_capacity * s.carcass_c
            + p.gas_heat_capacity * s.gas_c)
}

fn gas_law(cold_gauge: f64, fill_c: f64, gas_c: f64) -> f64 {
    (cold_gauge + ATMOSPHERE) * (gas_c + KELVIN_AT_ZERO_C) / (fill_c + KELVIN_AT_ZERO_C)
        - ATMOSPHERE
}

/// Gauge pressure, Pa: the gas law at constant volume, filled to
/// `cold_pressure` at `fill_c`.
pub fn pressure(p: &TireThermalParams, fill_c: f64, gas_c: f64) -> f64 {
    gas_law(p.cold_pressure, fill_c, gas_c)
}

/// The multipliers at a state.
pub fn effects_at(
    p: &TireThermalParams,
    heat: &TireHeatDef,
    s: &TireThermalState,
) -> TireThermalEffects {
    let nominal = gas_law(p.nominal_cold_pressure, NOMINAL_FILL_C, p.warm_carcass_c);
    // dp = (p − p0) / p0, as in the Magic Formula's inflation-pressure terms
    // (Besselink, Schmeitz and Pacejka 2010,
    // <https://pure.tue.nl/ws/files/3139488/677330157969510.pdf>).
    let dp = (pressure(p, heat.ambient_c, s.gas_c) - nominal) / nominal;
    // 1 at the warm tread temperature, 0.9 one width away, flat tails
    // [ESTIMATE].
    let x = (s.tread_c - p.warm_tread_c) / p.grip_temperature_width;
    TireThermalEffects {
        grip: m::clamp((1.0 + p.pressure_grip * dp) / (1.0 + x * x / 9.0), 0.3, 1.5),
        cornering_stiffness: m::clamp(
            m::exp(-p.cornering_stiffness_loss * (s.carcass_c - p.warm_carcass_c))
                * (1.0 + p.pressure_cornering_stiffness * dp),
            0.5,
            1.5,
        ),
        vertical_stiffness: m::clamp(1.0 + p.pressure_vertical_stiffness * dp, 0.3, 2.0),
    }
}
