//! Slipstream (ADR-0058): the air behind a car already moves along with it,
//! so a car that follows has less drag and less lift or downforce.
//!
//! ```text
//! loss = most · exp(−gap / fade) · end(gap) · side · speed
//! ```
//!
//! `gap` is the clear road between the cars in lengths of the one ahead.
//!
//! - Drag: fitted to the trailing one of two cars in M. Zabat, N. Stabile,
//!   S. Frascaroli and F. Browand, "The Aerodynamic Performance of
//!   Platoons", California PATH report, 1995, appendix A1-3: 22, 15 and
//!   14 % less at gaps of one, two and three car lengths. Those are models
//!   of minivans. An open-wheeler one length behind another loses about as
//!   much, 26 %, in J. Newbon, R. Dominy and D. Sims-Williams, SAE Int. J.
//!   Passeng. Cars - Mech. Syst. 8(1), 2015.
//! - Lift: fitted to what Formula 1 gives for its cars up to 2021, 47 % of
//!   the downforce gone 10 m behind another car and 35 % at 20 m, nose to
//!   nose
//!   (<https://www.formula1.com/en/latest/article/10-things-you-need-to-know-about-the-all-new-2022-f1-car.4OLg8DrXyzHzdoGrbqp6ye>),
//!   with a car 5.6 m long.
//!
//! How it fades to the side, over what distance it ends and how it depends
//! on the two speeds are \[ESTIMATE\].

use crate::definition::VehicleDefinition;
use crate::geom::Vec3;
use skidpad_math as m;

/// Gap over which the drag loss falls to 1/e, car lengths \[FIT\].
const DRAG_FADE: f64 = 3.6;
/// The same for the lift \[FIT\].
const LIFT_FADE: f64 = 6.1;
/// Nearer than this, car lengths, it gets no stronger: there is no data.
const NEAREST: f64 = 0.5;
/// It ends between these gaps, car lengths \[ESTIMATE\].
const ENDS: [f64; 2] = [12.0, 24.0];
/// Slower than this, m/s, there is no air force worth scaling.
const SLOWEST: f64 = 1.0;

/// Length of a car, m: 1.65 wheelbases, the middle of what cars have
/// \[ESTIMATE\].
pub fn car_length(def: &VehicleDefinition) -> f64 {
    1.65 * def.chassis.wheelbase
}

/// Width of a car, m: its wider track and a tire \[ESTIMATE\].
fn car_width(def: &VehicleDefinition) -> f64 {
    1.15 * m::max(def.axle_track(0), def.axle_track(1))
}

/// How strong the slipstream of the car at `lead` is on one at `own`, for
/// drag and for lift, as shares of the most either loses. Positions are the
/// centres of mass, velocities both in the world frame.
pub fn strength(lead_def: &VehicleDefinition, lead: (Vec3, Vec3), own: (Vec3, Vec3)) -> [f64; 2] {
    let none = [0.0, 0.0];
    let (lead_speed, own_speed) = (lead.1.length(), own.1.length());
    if !(lead_speed > SLOWEST && own_speed > SLOWEST) {
        return none;
    }
    // The air trails the car ahead along the way it came.
    let way = lead.1 * (1.0 / lead_speed);
    let to = lead.0 - own.0;
    let ahead = to.dot(way);
    let gap = ahead / car_length(lead_def) - 1.0;
    if !(0.0..ENDS[1]).contains(&gap) {
        return none;
    }
    // Gone once the cars no longer overlap, seen from behind. Up and down
    // counts too, so a car on a bridge leaves the road below alone.
    let across = (to - way * ahead).length();
    let side = 1.0 - across / car_width(lead_def);
    // Against the air of a slower car there is more left to push.
    let speed = m::min(lead.1.dot(own.1) / (own_speed * own_speed), 1.0);
    if !(side > 0.0 && speed > 0.0) {
        return none;
    }
    let end = m::min((ENDS[1] - gap) / (ENDS[1] - ENDS[0]), 1.0);
    let near = m::max(gap, NEAREST);
    let k = end * side * speed;
    [k * m::exp(-near / DRAG_FADE), k * m::exp(-near / LIFT_FADE)]
}
