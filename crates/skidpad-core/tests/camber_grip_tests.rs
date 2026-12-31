//! The feel tire's grip loss with camber (ADR-0056). Expected values are
//! worked out by hand from `1 − K·(γ² − γ0²)`, and the limits were set
//! before the first run.

use skidpad_core::geom::{Quat, Vec3};
use skidpad_core::tire::{FeelTireParams, TireInput, TireModel, TireOutput};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};
use skidpad_math as m;

const FZ: f64 = 4000.0;

/// No camber thrust, so a lean changes nothing but the grip.
fn tire(loss: f64, from_deg: f64, max: f64) -> FeelTireParams {
    FeelTireParams {
        camber_stiffness: 0.0,
        camber_grip_loss: loss,
        camber_grip_loss_from_deg: from_deg,
        camber_grip_loss_max: max,
        ..FeelTireParams::default()
    }
}

fn at(p: &FeelTireParams, kappa: f64, alpha: f64, camber: f64) -> TireOutput {
    p.eval(&TireInput {
        fz: FZ,
        slip_ratio: kappa,
        slip_angle: alpha,
        camber,
        vx: 20.0,
        ..TireInput::default()
    })
}

/// Largest side force over all slip angles of one sign, N.
fn peak(p: &FeelTireParams, side: f64, camber: f64) -> f64 {
    let mut best = 0.0;
    for i in 1..2000 {
        best = m::max(best, m::abs(at(p, 0.0, side * 1e-4 * i as f64, camber).fy));
    }
    best
}

#[test]
fn off_by_default_and_bit_for_bit_the_old_tire() {
    let d = FeelTireParams::default();
    assert_eq!(d.camber_grip_loss, 0.0);
    let odd = FeelTireParams {
        camber_grip_loss_from_deg: 3.0,
        camber_grip_loss_max: 0.9,
        ..FeelTireParams::default()
    };
    for camber in [-0.8, -0.1, 0.0, 0.1, 0.8] {
        for alpha in [-0.3, -0.02, 0.0, 0.02, 0.3] {
            for kappa in [-0.2, 0.0, 0.1] {
                assert_eq!(at(&d, kappa, alpha, camber), at(&odd, kappa, alpha, camber));
            }
        }
    }
}

#[test]
fn the_peak_falls_with_lean_squared_and_stops_at_the_cap() {
    let p = tire(6.3, 0.0, 0.4);
    let whole = peak(&p, 1.0, 0.0);
    for (lean, left) in [(0.1, 0.937), (0.2, 0.748), (0.3, 0.6), (1.0, 0.6)] {
        // Pushing right (positive slip angle) with the top to the left, and
        // the mirror image.
        for side in [1.0, -1.0] {
            let got = peak(&p, side, side * lean) / whole;
            assert!((got - left).abs() < 1e-6, "{lean}: {got}, not {left}");
        }
        let o = at(&p, 0.0, 0.3, lean);
        assert!((o.fy_max / whole - left).abs() < 1e-4, "{}", o.fy_max);
        assert!((o.fy_slide / o.fy_max - p.falloff_lat).abs() < 1e-12);
    }
}

#[test]
fn the_loss_starts_from_nothing_at_its_start_angle() {
    let from = 0.1;
    let p = tire(6.3, m::rad_to_deg(from), 0.4);
    let level = at(&p, 0.0, 0.3, 0.0);
    assert_eq!(at(&p, 0.0, 0.3, 0.0999), level);
    let just_past = at(&p, 0.0, 0.3, from + 1e-6).fy / level.fy;
    assert!((1.0 - just_past).abs() < 1e-5);
    // 1 − 6.3·(0.04 − 0.01), of the peak.
    let left = peak(&p, 1.0, 0.2) / peak(&p, 1.0, 0.0);
    assert!((left - 0.811).abs() < 1e-6, "{left}");
}

#[test]
fn a_tire_leaning_into_the_corner_keeps_its_grip() {
    let p = tire(6.3, 0.0, 0.4);
    let level = at(&p, 0.0, 0.3, 0.0);
    for lean in [0.05, 0.2, 0.7] {
        assert_eq!(at(&p, 0.0, 0.3, -lean), level);
    }
}

#[test]
fn braking_grip_and_cornering_stiffness_do_not_change() {
    let p = tire(6.3, 0.0, 0.4);
    assert_eq!(at(&p, -0.1, 0.0, 0.3).fx, at(&p, -0.1, 0.0, 0.0).fx);
    let small = 1e-5;
    let ratio = at(&p, 0.0, small, 0.3).fy / at(&p, 0.0, small, 0.0).fy;
    assert!((ratio - 1.0).abs() < 1e-3, "{ratio}");
}

/// The peak differs between the two sides; the force must not jump where
/// it changes side, alone or while braking hard.
#[test]
fn the_force_has_no_jump_where_it_changes_side() {
    let p = FeelTireParams {
        camber_grip_loss: 6.3,
        ..FeelTireParams::default()
    };
    for kappa in [0.0, -0.1, -0.5] {
        for camber in [-0.3, 0.3] {
            let step = 1e-5;
            let mut last = at(&p, kappa, -0.2, camber).fy;
            for i in 1..40_000 {
                let fy = at(&p, kappa, -0.2 + step * i as f64, camber).fy;
                // The stiffness at this load is 72 kN/rad: 0.72 N a step.
                assert!((fy - last).abs() < 0.8, "{kappa} {camber}: {last} to {fy}");
                last = fy;
            }
        }
    }
}

#[test]
fn values_out_of_range_are_rejected() {
    for (loss, from, max) in [
        (-1.0, 0.0, 0.4),
        (21.0, 0.0, 0.4),
        (f64::NAN, 0.0, 0.4),
        (6.0, -1.0, 0.4),
        (6.0, 46.0, 0.4),
        (6.0, 0.0, 1.0),
        (6.0, 0.0, -0.1),
    ] {
        let mut errors = Vec::new();
        tire(loss, from, max).validate("tire", &mut errors);
        assert_eq!(errors.len(), 1, "{loss} {from} {max}: {errors:?}");
        assert!(errors[0].contains("camberGripLoss"));
    }
    let mut errors = Vec::new();
    tire(20.0, 45.0, 0.95).validate("tire", &mut errors);
    assert!(errors.is_empty(), "{errors:?}");
}

/// The cup roadster on its two outside wheels in a left-hand corner, as a
/// kerb leaves a car: `lean` rad over, sliding at 28 m/s with the nose
/// `nose` rad inside its course and still tipping at `rate` rad/s, steering
/// straight ahead. Returns the furthest it leans in 2.5 s.
fn furthest_lean(d: &VehicleDefinition, lean: f64, rate: f64, nose: f64) -> f64 {
    let mut car = FourWheelVehicle::new(d.clone());
    car.set_speed(28.0);
    let half = 0.5 * d.axles[0].track_width;
    car.pos.z = d.chassis.cg_height * m::cos(lean) + half * m::sin(lean);
    car.orient = Quat::from_yaw_pitch_roll(0.0, 0.0, lean);
    car.vel = Vec3::new(28.0 * m::cos(nose), -28.0 * m::sin(nose), 0.0);
    car.omega = Vec3::new(rate, 0.0, 13.0 / 28.0);
    let input = VehicleInput::default();
    let mut furthest: f64 = 0.0;
    for _ in 0..2500 {
        car.substep(0.001, &input);
        let (_, _, roll) = car.orient.to_yaw_pitch_roll();
        furthest = m::max(furthest, m::abs(roll));
        if furthest > 1.3 {
            break;
        }
    }
    furthest
}

/// The fault this exists for: on two wheels the tire's whole grip tips the
/// car over, where a real one slides back down.
#[test]
fn a_car_on_two_wheels_slides_back_down_instead_of_tipping_over() {
    let mut d: VehicleDefinition = serde_json::from_str(include_str!(
        "../../../apps/sandbox/src/cars/cup-roadster.json"
    ))
    .unwrap();
    let mut rolled = [0, 0];
    for (on, count) in rolled.iter_mut().enumerate() {
        for a in &mut d.axles {
            let TireModel::Feel(t) = &mut a.tire else {
                panic!("the cup roadster runs the feel tire");
            };
            t.camber_grip_loss = 6.3 * on as f64;
            t.camber_grip_loss_from_deg = m::rad_to_deg(0.1);
        }
        for lean_deg in [6.0, 8.0, 10.0, 12.0] {
            for nose in [0.2, 0.3] {
                for rate in [0.0, 0.4, 0.8] {
                    let far = furthest_lean(&d, m::deg_to_rad(lean_deg), rate, nose);
                    if far > 1.3 {
                        *count += 1;
                    }
                    println!("on {on} lean {lean_deg} nose {nose} rate {rate}: {far:.2} rad");
                }
            }
        }
    }
    assert!(rolled[0] > 0, "the fault no longer shows: {rolled:?}");
    assert_eq!(rolled[1], 0, "{rolled:?}");
}
