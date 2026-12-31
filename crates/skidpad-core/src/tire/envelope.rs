//! Five road checks per tire, made into one ground height and slope under a
//! round tire (ADR-0045, ported from Contact Patch ADR-0022).
//!
//! Five rays a wheel: under the hub, ahead, behind, and toward each edge.
//! The leading ray's hits are remembered in the world, so the tire knows
//! where the edge of a kerb is between the rays, and meets it where its
//! circle does.
//!
//! A rigid circle rolled over the road profile gives the height of the hub:
//! the tandem-cam idea of Schmeitz, "A semi-empirical three-dimensional
//! model of the pneumatic tyre rolling over arbitrarily uneven road
//! surfaces" (TU Delft, 2004), and Pacejka, *Tire and Vehicle Dynamics*,
//! ch. 10, reduced to one circle of the tire's radius. The reduction, the
//! remembered points and the three strips are Contact Patch's own
//! \[DERIVED\].
//!
//! No allocation. All positions world frame, m.

use crate::geom::Vec3;
use skidpad_math as m;

/// Points per tire.
pub const TIRE_POINT_COUNT: usize = 5;

/// Which of a tire's five rays.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TirePoint {
    #[default]
    Centre = 0,
    Ahead = 1,
    Behind = 2,
    Left = 3,
    Right = 4,
}

/// The fore and aft rays sit this fraction of the radius from the hub: far
/// enough for a kerb 0.34 radii high (11 cm on a 0.33 m tire), from the
/// circle-and-edge distance √(2Rh − h²) \[DERIVED\].
pub const TIRE_POINT_REACH: f64 = 0.75;
/// The edge rays sit this fraction of the tire's width from its middle,
/// just inside the tread \[ESTIMATE\].
pub const TIRE_POINT_ASIDE: f64 = 0.4;
/// Extra length of the outer rays per metre of offset, so they still find
/// the ground at full droop on a slope of up to 50 % \[ESTIMATE\].
pub const TIRE_POINT_EXTRA_REACH: f64 = 0.5;

/// Heights above the reference plane smaller than this are rounding, m.
const FLAT: f64 = 1e-6;
/// The leading ray's hit is an edge when it leaves the plane of the hit
/// before it by more than this, m.
const EDGE_STEP: f64 = 0.005;
/// Points further round the tire than this fraction of the radius are left
/// out: the circle's side is upright there.
const MAX_REACH: f64 = 0.9;
/// Share of the tread's stiffness in the left, middle and right strips
/// \[DERIVED: trapezoid rule\].
const STRIP_SHARE: [f64; 3] = [0.25, 0.5, 0.25];
/// 1.5 radii of ground at one sixteenth of a radius is 24.
const MEMORY: usize = 32;
const NOTHING: f64 = -1e9;
/// Cosine of a slope of 50 %, the steepest that [`TIRE_POINT_EXTRA_REACH`]
/// is made for. On steeper ground a point lifts the tire no higher than it
/// stands itself (ADR-0062).
const STEEP: f64 = 0.894_427_190_999_915_9;

/// One ray's hit in one host step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TirePointHit {
    pub hit: bool,
    /// The surface moves, so the hit is not remembered.
    pub moving: bool,
    pub point: Vec3,
    pub normal: Vec3,
}

impl Default for TirePointHit {
    fn default() -> Self {
        TirePointHit {
            hit: false,
            moving: false,
            point: Vec3::ZERO,
            normal: Vec3::Z,
        }
    }
}

/// Where the wheel is, for [`TireEnvelope::evaluate`].
#[derive(Clone, Copy, Debug)]
pub struct TireEnvelopeInput {
    /// The reference plane under the hub, on the strut line.
    pub base: Vec3,
    /// The reference plane's normal.
    pub normal: Vec3,
    /// Cosine between the strut line and the normal, > 0.
    pub incidence: f64,
    /// Unit, along the strut to the body.
    pub up: Vec3,
    /// Unit, the wheel's heading in the plane.
    pub forward: Vec3,
    /// Unit, in the plane.
    pub left: Vec3,
    /// m.
    pub radius: f64,
    /// m.
    pub width: f64,
    /// How far the tire is pressed into the reference plane, m; negative
    /// when it is above it.
    pub deflection: f64,
}

/// The round tire on the ground around it. The tread is three strips side
/// by side, a quarter, a half and a quarter of the stiffness.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TireEnvelopeResult {
    /// False: exactly the reference plane; ignore the rest.
    pub changed: bool,
    /// m, ≥ 0: what one spring would need to give the strips' force.
    pub deflection: f64,
    /// Share of the stiffness touching anything.
    pub active: f64,
    /// m, highest point under the tire above the plane, ≥ 0.
    pub rise: f64,
    /// d(deflection)/d(forward travel) from the edge being rolled over.
    pub climb: f64,
    /// Horizontal force pushing the wheel back per unit of vertical force.
    pub slope: f64,
    /// m to the left: where the vertical force acts across the tread.
    pub shift: f64,
    /// Of the vertical force on the left, middle and right strips.
    pub share: [f64; 3],
}

impl Default for TireEnvelopeResult {
    fn default() -> Self {
        TireEnvelopeResult {
            changed: false,
            deflection: 0.0,
            active: 1.0,
            rise: 0.0,
            climb: 0.0,
            slope: 0.0,
            shift: 0.0,
            share: STRIP_SHARE,
        }
    }
}

/// One tire's road checks: this host step's hits and the remembered ground.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TireEnvelope {
    live: [TirePointHit; TIRE_POINT_COUNT],
    reference: Option<usize>,
    seen: [Vec3; MEMORY],
    seen_count: usize,
    seen_next: usize,
    last_lead: TirePointHit,
    last_leading: TirePoint,
}

impl Default for TireEnvelope {
    fn default() -> Self {
        TireEnvelope {
            live: [TirePointHit::default(); TIRE_POINT_COUNT],
            reference: None,
            seen: [Vec3::ZERO; MEMORY],
            seen_count: 0,
            seen_next: 0,
            last_lead: TirePointHit::default(),
            last_leading: TirePoint::Centre,
        }
    }
}

impl TireEnvelope {
    /// The hit whose plane is the reference: the centre's, or when that ray
    /// found nothing the first of the others that did.
    pub fn reference(&self) -> Option<usize> {
        self.reference
    }

    fn remember(&mut self, p: Vec3) {
        self.seen[self.seen_next] = p;
        self.seen_next = (self.seen_next + 1) % MEMORY;
        self.seen_count = (self.seen_count + 1).min(MEMORY);
    }

    /// Once per host step. `leading`: the ray at the front of the motion.
    pub fn update(
        &mut self,
        hits: &[TirePointHit; TIRE_POINT_COUNT],
        leading: TirePoint,
        radius: f64,
    ) {
        self.live = *hits;
        self.reference = hits.iter().position(|h| h.hit);
        if leading != self.last_leading {
            self.last_lead = TirePointHit::default();
            self.last_leading = leading;
        }
        let lead = hits[leading as usize];
        if lead.hit && !lead.moving {
            let last = self.last_lead;
            if last.hit && m::abs((lead.point - last.point).dot(last.normal)) > EDGE_STEP {
                // Both sides of an edge, however close together.
                self.remember(last.point);
                self.remember(lead.point);
            } else if self.seen_count == 0
                || (lead.point - self.seen[(self.seen_next + MEMORY - 1) % MEMORY]).length()
                    >= radius / 16.0
            {
                self.remember(lead.point);
            }
            self.last_lead = lead;
        } else {
            self.last_lead = TirePointHit::default();
        }
    }

    /// Any substep.
    pub fn evaluate(&self, i: &TireEnvelopeInput) -> TireEnvelopeResult {
        let mut out = TireEnvelopeResult {
            deflection: i.deflection,
            ..TireEnvelopeResult::default()
        };
        if self.reference.is_none() {
            return out;
        }
        let r2 = i.radius * i.radius;
        let reach = MAX_REACH * i.radius;
        let half_width = 0.5 * i.width;
        // Heights are over the reference plane, carried on under the whole
        // tire. On the face of a step the level ground behind stands far
        // over that plane, though it is under the hub's own hit and cannot
        // lift the tire (ADR-0062).
        let steep = i.incidence < STEEP;
        let over = |p: Vec3| {
            let d = p - i.base;
            let height = d.dot(i.normal) / i.incidence;
            if steep {
                m::min(height, m::max(d.dot(i.up), 0.0))
            } else {
                height
            }
        };
        // The hub's own ray is the ground under it. Without one, only what
        // the other rays found counts.
        let centre = self.live[0].hit;
        let mut best = if centre { 0.0 } else { NOTHING }; // m above the plane, after the circle's own rise
        let mut best_slope = 0.0;
        let mut consider = |p: Vec3| {
            let d = p - i.base;
            let height = over(p);
            if centre && !(height > m::max(best, FLAT)) {
                return;
            }
            let a = d.dot(i.forward);
            if m::abs(a) >= reach || m::abs(d.dot(i.left)) > half_width {
                return;
            }
            let drop = m::sqrt(r2 - a * a);
            let e = height - (i.radius - drop);
            if e > best {
                best = e;
                best_slope = a / drop; // tangent of the angle round the tire
            }
        };
        for h in &self.live[1..=2] {
            if h.hit {
                consider(h.point);
            }
        }
        for &p in &self.seen[..self.seen_count] {
            consider(p);
        }

        // Each edge strip stands on what its own ray found, or on the edge
        // that the whole tread is rolling over, whichever is higher.
        let rolling = if centre { best > 0.0 } else { best > NOTHING };
        let mut strip = [NOTHING, best, NOTHING];
        let mut over_edge = [false, rolling, false];
        for s in 0..2 {
            let side = self.live[3 + s];
            let mut e = NOTHING;
            if side.hit {
                e = over(side.point);
                if m::abs(e) < FLAT {
                    e = 0.0;
                }
            }
            let k = 2 * s;
            if rolling && best > e {
                e = best;
                over_edge[k] = true;
            }
            strip[k] = e;
        }
        if strip == [0.0; 3] {
            return out;
        }

        out.changed = true;
        out.active = 0.0;
        let (mut total, mut rolled, mut active, mut moment) = (0.0, 0.0, 0.0, 0.0);
        let y = [TIRE_POINT_ASIDE * i.width, 0.0, -TIRE_POINT_ASIDE * i.width];
        for k in 0..3 {
            out.rise = m::max(out.rise, strip[k]);
            let press = STRIP_SHARE[k] * m::max(i.deflection + strip[k], 0.0);
            out.share[k] = press;
            if press <= 0.0 {
                continue;
            }
            out.active += STRIP_SHARE[k];
            total += press;
            moment += press * y[k];
            if over_edge[k] {
                rolled += press;
                active += STRIP_SHARE[k];
            }
        }
        out.deflection = total;
        if total > 0.0 {
            for s in &mut out.share {
                *s /= total;
            }
            out.shift = moment / total;
            out.slope = best_slope * rolled / total;
            out.climb = best_slope * active;
        }
        out
    }
}

/// How each tire finds the road (ADR-0045).
#[derive(Clone, Debug, Default, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase", default))]
pub struct TireContactDef {
    /// Five road checks per tire instead of one. Default off (one, as
    /// before, bit for bit). Used only under an external host that casts
    /// all five rays; the built-in flat ground needs only one.
    pub five_points: bool,
}

/// The five points in index order.
pub const TIRE_POINTS: [TirePoint; TIRE_POINT_COUNT] = [
    TirePoint::Centre,
    TirePoint::Ahead,
    TirePoint::Behind,
    TirePoint::Left,
    TirePoint::Right,
];
