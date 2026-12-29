//! Tire wear (ADR-0055). The limits below were set before the model was
//! written:
//!
//! - feature off: bit for bit the same;
//! - the rubber gone is the sliding energy times the abradability, within
//!   0.01 %;
//! - a worn-out car corners and stops with `wornGripLoss` less grip, within
//!   2 % of its fresh grip;
//! - cornering twice as hard over the same distance wears the tires at least
//!   3 times as much: slip grows with force, so 4 is the linear tire's figure;
//! - the same drive at half the substep: within 5 %;
//! - parked for a minute: no wear to speak of (a millionth of the tread).
//!
//! Run with `-- --nocapture` to print the numbers.

use skidpad_core::snapshot::Snapshottable;
use skidpad_core::tire::wear::{self, TireWearParams, REFERENCE_TREAD_AREA};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};

const PRESETS: [&str; 6] = [
    include_str!("../../../packages/presets/src/vehicles/hatchback-fwd.json"),
    include_str!("../../../packages/presets/src/vehicles/sports-rwd.json"),
    include_str!("../../../packages/presets/src/vehicles/kart.json"),
    include_str!("../../../packages/presets/src/vehicles/pickup-4x4.json"),
    include_str!("../../../packages/presets/src/vehicles/crossover-ev.json"),
    include_str!("../../../packages/presets/src/vehicles/open-wheeler.json"),
];

fn preset(i: usize) -> VehicleDefinition {
    serde_json::from_str(PRESETS[i]).unwrap()
}

/// The sports car with wear on, heat off and no driving aids.
fn sports() -> VehicleDefinition {
    let mut d = preset(1);
    d.tire_wear.enabled = true;
    d.tire_heat.enabled = false;
    d.assists = Default::default();
    d
}

/// Full throttle, a slide, a hard stop; `step` in hundredths of a second.
fn drive(step: usize) -> VehicleInput {
    VehicleInput {
        gear: 1.0,
        throttle: if step < 600 { 1.0 } else { 0.0 },
        steer: if step > 400 && step < 800 { 0.4 } else { 0.0 },
        brake: if step >= 800 { 1.0 } else { 0.0 },
        ..VehicleInput::default()
    }
}

/// One 10 ms host step at `rate`.
fn host_step(v: &mut FourWheelVehicle, rate: f64, input: &VehicleInput) {
    let n = (0.01 * rate).round().max(1.0) as usize;
    for _ in 0..n {
        v.substep(0.01 / n as f64, input);
    }
}

fn worn(v: &FourWheelVehicle) -> [f64; 4] {
    [0, 1, 2, 3].map(|i| v.wheels[i].tread_worn)
}

/// Holds a speed and a steering input for a time, after settling; returns
/// the mean lateral acceleration, m/s², and the wear and distance meanwhile.
fn corner(d: &VehicleDefinition, steer: f64, speed: f64) -> (f64, f64, f64) {
    let rate = d.simulation.substep_rate_hz;
    let mut v = FourWheelVehicle::new(d.clone());
    v.set_speed(speed);
    let (mut ay, mut from, mut dist) = (0.0, 0.0, 0.0);
    const SETTLE: usize = 400;
    const HOLD: usize = 600;
    for s in 0..SETTLE + HOLD {
        if s == SETTLE {
            from = worn(&v).iter().sum::<f64>();
        }
        let input = VehicleInput {
            gear: 3.0,
            throttle: (0.15 + 0.6 * (speed - v.vx())).clamp(0.0, 1.0),
            steer,
            ..VehicleInput::default()
        };
        host_step(&mut v, rate, &input);
        if s >= SETTLE {
            ay += (v.omega.z * v.vx()).abs() / HOLD as f64;
            dist += v.vel.length() * 0.01;
        }
    }
    (ay, worn(&v).iter().sum::<f64>() - from, dist)
}

#[test]
fn off_in_every_preset_and_bit_identical() {
    for i in 0..PRESETS.len() {
        let plain = preset(i);
        assert!(!plain.tire_wear.enabled, "{}", plain.name);
        let mut odd = plain.clone();
        odd.tire_wear.start_worn = [0.2, 0.4, 0.6, 1.0];
        for a in &mut odd.axles {
            a.wear.tread_depth = 0.001;
            a.wear.abradability = 1.0;
            a.wear.hot_wear_width = 5.0;
            a.wear.worn_grip_loss = 0.5;
        }
        let rate = plain.simulation.substep_rate_hz;
        let mut a = FourWheelVehicle::new(plain);
        let mut b = FourWheelVehicle::new(odd);
        assert_eq!(a.state_len(), b.state_len());
        for s in 0..1200 {
            host_step(&mut a, rate, &drive(s));
            host_step(&mut b, rate, &drive(s));
            assert_eq!(a.pos, b.pos, "step {s}");
            assert_eq!(a.omega, b.omega);
        }
    }
}

#[test]
fn rubber_gone_is_energy_times_abradability() {
    let d = sports();
    let rate = d.simulation.substep_rate_hz;
    let n = (0.01 * rate).round() as usize;
    let mut v = FourWheelVehicle::new(d.clone());
    let mut energy = [0.0; 4];
    for s in 0..1200 {
        for _ in 0..n {
            v.substep(0.01 / n as f64, &drive(s));
            for (e, w) in energy.iter_mut().zip(&v.wheels) {
                *e += w.sliding_power * 0.01 / n as f64;
            }
        }
    }
    for (w, spent) in energy.iter().enumerate() {
        let a = &d.axles[w / 2];
        let area = REFERENCE_TREAD_AREA * a.thermal.rated_load_for(a.tire.nominal_load()) / 5000.0;
        let depth = a.wear.abradability * 1e-9 * spent / area;
        let got = v.wheels[w].tread_worn * a.wear.tread_depth;
        println!("wheel {w}: {:.0} kJ, {:.4} mm", spent / 1e3, got * 1e3);
        assert!(depth > 0.0);
        assert!((got / depth - 1.0).abs() < 1e-4, "{got} {depth}");
    }
}

#[test]
fn a_hot_tread_wears_faster() {
    let p = TireWearParams::default();
    let rate = |over: f64| wear::step(&p, 5000.0, 1000.0, over, 0.01, 0.0);
    assert_eq!(rate(-30.0), rate(0.0));
    assert!((rate(p.hot_wear_width) / rate(0.0) - 2.0).abs() < 1e-12);
    assert!(rate(20.0) > rate(10.0));
    // A bigger tire has more rubber to lose.
    assert!(wear::step(&p, 10_000.0, 1000.0, 0.0, 0.01, 0.0) < rate(0.0));
    // It stops at the end of the tread, and never goes back.
    assert_eq!(wear::step(&p, 5000.0, 1e9, 0.0, 10.0, 0.5), 1.0);
    assert_eq!(wear::step(&p, 5000.0, -1e9, 0.0, 10.0, 0.5), 0.5);
}

#[test]
fn a_worn_car_has_less_grip() {
    let loss = 0.2;
    let mut d = sports();
    for a in &mut d.axles {
        a.wear.worn_grip_loss = loss;
        a.wear.abradability = 0.0;
    }
    let stop = |d: &VehicleDefinition| {
        let mut v = FourWheelVehicle::new(d.clone());
        v.set_speed(30.0);
        let mut t = 0.0;
        while v.vx() > 5.0 {
            let brake = VehicleInput {
                brake: 1.0,
                ..VehicleInput::default()
            };
            host_step(&mut v, d.simulation.substep_rate_hz, &brake);
            t += 0.01;
        }
        25.0 / t
    };
    let fresh = (corner(&d, 0.35, 20.0).0, stop(&d));
    d.tire_wear.start_worn = [1.0; 4];
    let worn = (corner(&d, 0.35, 20.0).0, stop(&d));
    println!(
        "cornering {:.2} to {:.2} m/s2, braking {:.2} to {:.2} m/s2",
        fresh.0, worn.0, fresh.1, worn.1
    );
    assert!((worn.0 / fresh.0 - (1.0 - loss)).abs() < 0.02);
    assert!((worn.1 / fresh.1 - (1.0 - loss)).abs() < 0.02);
}

#[test]
fn cornering_harder_wears_much_more() {
    let d = sports();
    // Find the steering for a level of cornering at one speed.
    let at = |g: f64| {
        let (mut lo, mut hi) = (0.0, 0.3);
        for _ in 0..12 {
            let mid = 0.5 * (lo + hi);
            if corner(&d, mid, 20.0).0 < g * 9.80665 {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        let (ay, wear, dist) = corner(&d, hi, 20.0);
        println!(
            "{:.2} g: {:.3} mm in 100 km",
            ay / 9.80665,
            wear / 4.0 / dist * 1e5 * d.axles[0].wear.tread_depth * 1e3
        );
        wear / dist
    };
    let ratio = at(0.7) / at(0.35);
    println!("ratio {ratio:.1}");
    assert!(ratio > 3.0, "{ratio}");
}

#[test]
fn the_substep_does_not_matter() {
    let d = sports();
    let run = |rate: f64| {
        let mut v = FourWheelVehicle::new(d.clone());
        for s in 0..1200 {
            host_step(&mut v, rate, &drive(s));
        }
        worn(&v)
    };
    let (a, b) = (run(1000.0), run(2000.0));
    for w in 0..4 {
        println!("wheel {w}: {:.6} {:.6}", a[w], b[w]);
        assert!((a[w] / b[w] - 1.0).abs() < 0.05);
    }
}

#[test]
fn a_parked_car_does_not_wear() {
    let d = sports();
    let mut v = FourWheelVehicle::new(d.clone());
    for _ in 0..6000 {
        let hold = VehicleInput {
            brake: 1.0,
            ..VehicleInput::default()
        };
        host_step(&mut v, d.simulation.substep_rate_hz, &hold);
    }
    assert!(worn(&v).iter().all(|w| *w < 1e-6), "{:?}", worn(&v));
}

#[test]
fn starts_and_resets_at_start_worn_and_survives_a_new_definition() {
    let mut d = sports();
    d.tire_wear.start_worn = [0.1, 0.2, 0.3, 0.4];
    let rate = d.simulation.substep_rate_hz;
    let mut v = FourWheelVehicle::new(d.clone());
    assert_eq!(worn(&v), [0.1, 0.2, 0.3, 0.4]);
    for s in 0..800 {
        host_step(&mut v, rate, &drive(s));
    }
    let used = worn(&v);
    assert!(used[2] > 0.3);
    // Live tuning keeps the tires; a reset fits those the definition names.
    d.tire_wear.start_worn = used;
    d.chassis.mass -= 10.0;
    v.set_definition(d.clone());
    assert_eq!(worn(&v), used);
    v.reset(0.0, 0.0, 0.0);
    assert_eq!(worn(&v), used);
    d.tire_wear.start_worn = [0.0; 4];
    v.set_definition(d);
    assert_eq!(worn(&v), used);
    v.reset(0.0, 0.0, 0.0);
    assert_eq!(worn(&v), [0.0; 4]);
}

#[test]
fn a_snapshot_restores_the_wear() {
    for heat in [false, true] {
        let mut d = sports();
        d.tire_heat.enabled = heat;
        let rate = d.simulation.substep_rate_hz;
        let mut a = FourWheelVehicle::new(d.clone());
        for s in 0..500 {
            host_step(&mut a, rate, &drive(s));
        }
        let mut scratch = vec![0.0; a.state_len()];
        let mut bytes = vec![0u8; a.snapshot_len()];
        a.snapshot_into(&mut bytes, &mut scratch);
        let mut b = FourWheelVehicle::new(d);
        b.restore_from(&bytes, &mut scratch).unwrap();
        for s in 500..1200 {
            host_step(&mut a, rate, &drive(s));
            host_step(&mut b, rate, &drive(s));
        }
        assert_eq!(a.pos, b.pos);
        assert_eq!(worn(&a), worn(&b));
        assert!(worn(&a)[2] > 0.0);
    }
}

#[test]
fn validation_names_bad_values() {
    let bad = |change: fn(&mut VehicleDefinition), name: &str| {
        let mut d = VehicleDefinition::default();
        change(&mut d);
        let errors = d.validate().unwrap_err();
        assert!(errors.iter().any(|e| e.contains(name)), "{errors:?}");
    };
    bad(|d| d.tire_wear.start_worn[2] = 1.1, "tireWear.startWorn[2]");
    bad(|d| d.axles[0].wear.tread_depth = 0.0, "wear.treadDepth");
    bad(|d| d.axles[1].wear.abradability = -1.0, "wear.abradability");
    bad(
        |d| d.axles[1].wear.hot_wear_width = 1.0,
        "wear.hotWearWidth",
    );
    bad(
        |d| d.axles[0].wear.worn_grip_loss = f64::NAN,
        "wear.wornGripLoss",
    );
}
