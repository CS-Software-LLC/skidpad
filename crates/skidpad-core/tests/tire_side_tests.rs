//! Measured tires on a car (ADR-0041): the `.tir` camber sign, the side a
//! tire was measured on, and floors far past the measured loads.
//!
//! Limits written before the change, taken from Contact Patch ADR-0020 where
//! it set them: camber thrust toward the lean; a car on an asymmetric tire
//! that runs straight within 1 mm over 5 s hands off at 30 m/s; finite
//! forces that never point the wrong way up to 40 times nominal load.

use skidpad_core::tire::{tir, MagicFormulaParams, TireInput, TireModel};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};
use skidpad_math as m;

const SYNTHETIC: &str = include_str!("fixtures/synthetic_passenger.tir");

fn synthetic() -> MagicFormulaParams {
    let imp = tir::import_str(SYNTHETIC);
    imp.params
}

/// The synthetic tire as MF 6.1, with a camber stiffness of the usual sign
/// (negative `PKY6` in the ISO convention, as in published 6.x files).
fn synthetic_mf6() -> MagicFormulaParams {
    MagicFormulaParams {
        fittyp: 61.0,
        pky6: -0.9,
        ..synthetic()
    }
}

fn fy(p: &MagicFormulaParams, fz: f64, slip_angle: f64, camber: f64) -> f64 {
    p.eval(&TireInput {
        fz,
        slip_angle,
        camber,
        vx: 20.0,
        ..TireInput::default()
    })
    .fy
}

/// A tire leaning toward +y pushes toward +y, as the feel tire does and as
/// real tires do (Gillespie, *Fundamentals of Vehicle Dynamics*, ch. 10,
/// camber thrust). Before ADR-0041 both versions pushed the other way.
#[test]
fn camber_thrust_points_toward_the_lean() {
    for (name, p) in [("MF 5.2", synthetic()), ("MF 6.1", synthetic_mf6())] {
        for fz in [2000.0, 4500.0, 7000.0] {
            for gamma in [0.02, 0.05] {
                let left = fy(&p, fz, 0.0, gamma) - fy(&p, fz, 0.0, 0.0);
                let right = fy(&p, fz, 0.0, -gamma) - fy(&p, fz, 0.0, 0.0);
                assert!(left > 0.0, "{name} {fz} N, lean +y {gamma}: {left} N");
                assert!(right < 0.0, "{name} {fz} N, lean −y {gamma}: {right} N");
            }
        }
    }
    // The 6.1 tire's camber stiffness is −PKY6 per radian per unit load in
    // the vehicle's sign, 0.9 here: inside Contact Patch's 0.3 to 1.5.
    let p = synthetic_mf6();
    let fz = p.fz0;
    let h = 1e-5;
    let per_rad = (fy(&p, fz, 0.0, h) - fy(&p, fz, 0.0, -h)) / (2.0 * h) / fz;
    assert!((0.3..=1.5).contains(&per_rad), "{per_rad}");
}

#[test]
fn tyreside_is_read_from_the_file() {
    let with = |side: &str| {
        let text = SYNTHETIC.replace(
            "[MODEL]\n",
            &format!("[MODEL]\nTYRESIDE                 = '{side}'\n"),
        );
        tir::import_str(&text)
    };
    assert_eq!(synthetic().tyreside, 1.0, "left when the file says nothing");
    assert_eq!(with("LEFT").params.tyreside, 1.0);
    assert_eq!(with("Right").params.tyreside, -1.0);
    assert_eq!(with("SYMMETRIC").params.tyreside, 0.0);
    let odd = with("MIDDLE");
    assert_eq!(odd.params.tyreside, 1.0);
    assert!(odd.warnings.iter().any(|w| w.key == "TYRESIDE"));

    let p = synthetic();
    assert!(!p.mirrored_on(1.0) && p.mirrored_on(-1.0));
    let right = MagicFormulaParams {
        tyreside: -1.0,
        ..synthetic()
    };
    assert!(right.mirrored_on(1.0) && !right.mirrored_on(-1.0));
    let sym = MagicFormulaParams {
        tyreside: 0.0,
        ..synthetic()
    };
    assert!(!sym.mirrored_on(1.0) && !sym.mirrored_on(-1.0));

    let mut errs = Vec::new();
    MagicFormulaParams {
        tyreside: 0.5,
        ..synthetic()
    }
    .validate("axles[0].tire", &mut errs);
    assert!(errs.iter().any(|e| e.contains("axles[0].tire.tyreside")));
}

/// A tire with ply steer and conicity: side force at zero slip and camber.
fn asymmetric(tyreside: f64) -> MagicFormulaParams {
    MagicFormulaParams {
        phy1: 0.004,
        pvy1: 0.02,
        tyreside,
        ..synthetic()
    }
}

/// Lateral drift, m, of the default car on `tire` after 5 s at 30 m/s with
/// the steering held straight.
fn drift(tire: MagicFormulaParams) -> f64 {
    let mut d = VehicleDefinition::default();
    for a in d.axles.iter_mut() {
        a.tire = TireModel::MagicFormula(tire.clone());
    }
    let mut car = FourWheelVehicle::new(d);
    car.set_speed(30.0);
    let input = VehicleInput {
        throttle: 0.2,
        ..VehicleInput::default()
    };
    for _ in 0..5000 {
        car.substep(0.001, &input);
    }
    assert!(car.pos.x > 100.0, "the car drove: {}", car.pos.x);
    car.pos.y
}

#[test]
fn a_car_on_an_asymmetric_tire_runs_straight_once_mirrored() {
    let mirrored = drift(asymmetric(1.0));
    assert!(m::abs(mirrored) < 1e-3, "mirrored: {mirrored} m");
    // The same tire on both sides unmirrored steers the car.
    let same = drift(asymmetric(0.0));
    assert!(m::abs(same) > 0.05, "unmirrored: {same} m");
}

/// A symmetric tire is its own mirror image: mirroring changes nothing.
#[test]
fn a_symmetric_tire_is_unchanged_by_mirroring() {
    let p = MagicFormulaParams {
        phy1: 0.0,
        phy2: 0.0,
        pvy1: 0.0,
        pvy2: 0.0,
        ..synthetic()
    };
    for (alpha, gamma) in [(0.03, 0.0), (-0.08, 0.02), (0.12, -0.04)] {
        let o = p.eval(&TireInput {
            fz: 4000.0,
            slip_ratio: 0.05,
            slip_angle: alpha,
            camber: gamma,
            vx: 20.0,
            ..TireInput::default()
        });
        let r = p.eval(&TireInput {
            fz: 4000.0,
            slip_ratio: 0.05,
            slip_angle: -alpha,
            camber: -gamma,
            vx: 20.0,
            ..TireInput::default()
        });
        assert!(m::abs(o.fx - r.fx) < 1e-9 * m::abs(o.fx).max(1.0));
        assert!(m::abs(o.fy + r.fy) < 1e-9 * m::abs(o.fy).max(1.0));
    }
}

/// Far past the measured loads the straight fits of friction and
/// longitudinal stiffness against load would turn negative; the floors keep
/// both forces pointing against the slip.
#[test]
fn forces_keep_their_direction_far_past_the_measured_loads() {
    let p = MagicFormulaParams {
        pdx2: -0.1,
        pdy2: -0.1,
        pkx2: -0.5,
        ..synthetic()
    };
    for k in [0.5, 1.0, 5.0, 10.0, 20.0, 40.0] {
        let fz = k * p.fz0;
        let o = p.eval(&TireInput {
            fz,
            slip_ratio: 0.05,
            vx: 20.0,
            ..TireInput::default()
        });
        assert!(o.fx.is_finite() && o.fx > 0.0, "{k}x: Fx {}", o.fx);
        assert!(p.longitudinal_stiffness(fz) > 0.0, "{k}x");
        let o = p.eval(&TireInput {
            fz,
            slip_angle: 0.05,
            vx: 20.0,
            ..TireInput::default()
        });
        // Positive slip angle gives negative force in the ISO sign.
        assert!(o.fy.is_finite() && o.fy < 0.0, "{k}x: Fy {}", o.fy);
    }
}
