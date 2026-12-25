//! Tire temperature and pressure (ADR-0044). Ported from the C++ port's
//! `TireThermalTests.cpp` (Contact Patch ADR-0021), with the limits the
//! owner approved there on 2026-12-21, before the model was built
//! (`docs/validation/tire-temperature.md`):
//!
//! - feature off: bit for bit the same;
//! - heat in, heat out and heat stored balance within 0.1 %;
//! - warm-up curve (fitted): air and tread within 3 °C at every point;
//! - 10 other radial tires, settled air temperature: average within 4 °C,
//!   each within 8 °C (known misses recorded, as in the port);
//! - the same tires, settled pressure: each within 1.5 psi;
//! - warm car, feature on: 0–60, 70–0, skidpad and understeer inside their
//!   existing limits (`real_world_tests.rs` runs the presets as shipped).
//!
//! Run with `-- --nocapture` to print the numbers.

use skidpad_core::tire::thermal::{
    self, TireHeatDef, TireThermalInput, TireThermalParams, TireThermalState, REFERENCE_RATED_LOAD,
};
use skidpad_core::tire::{MagicFormulaParams, TireInput};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};

const ROOM_C: f64 = 25.5; // Calspan averages, see the validation page
const ROADWAY_C: f64 = 22.0;
const TEST_SPEED: f64 = 22.352; // m/s, 50 mph
const PSI: f64 = 6894.757; // Pa
const BALANCE_LIMIT: f64 = 0.001; // approved: 0.1 %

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

fn sports() -> VehicleDefinition {
    preset(1)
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

/// One 10 ms host step at the definition's substep rate.
fn host_step(v: &mut FourWheelVehicle, rate: f64, input: &VehicleInput) {
    let n = (0.01 * rate).round().max(1.0) as usize;
    for _ in 0..n {
        v.substep(0.01 / n as f64, input);
    }
}

fn rated(d: &VehicleDefinition, axle: usize) -> f64 {
    let a = &d.axles[axle];
    a.thermal.rated_load_for(a.tire.nominal_load())
}

#[test]
fn on_for_the_road_presets_and_warm_at_the_start() {
    // The owner's approval of 2026-12-21, after driving it in the port: on
    // for the four road presets, off for the kart and the open-wheeler.
    for i in 0..PRESETS.len() {
        let d = preset(i);
        let road = i != 2 && i != 5;
        assert_eq!(d.tire_heat.enabled, road, "{}", d.name);
        assert!(!d.tire_heat.cold_start, "{}", d.name);
    }
}

#[test]
fn off_is_bit_identical() {
    for i in 0..PRESETS.len() {
        let mut plain = preset(i);
        plain.tire_heat.enabled = false;
        let mut odd = plain.clone();
        odd.tire_heat.ambient_c = -20.0;
        odd.tire_heat.cold_start = true;
        for a in &mut odd.axles {
            a.thermal.cold_pressure = 1e5;
            a.thermal.cornering_stiffness_loss = 0.05;
            a.thermal.grip_temperature_width = 5.0;
        }
        let (name, rate) = (plain.name.clone(), plain.simulation.substep_rate_hz);
        let mut a = FourWheelVehicle::new(plain);
        let mut b = FourWheelVehicle::new(odd);
        for s in 0..1200 {
            host_step(&mut a, rate, &drive(s));
            host_step(&mut b, rate, &drive(s));
            assert_eq!(a.pos, b.pos, "{name} step {s}");
            assert_eq!(a.omega, b.omega);
            assert_eq!(a.steering_torque, b.steering_torque);
            for w in 0..4 {
                assert_eq!(a.wheels[w].out.fy, b.wheels[w].out.fy);
                assert_eq!(a.wheels[w].load, b.wheels[w].load);
            }
        }
    }
}

#[test]
fn effects_are_one_when_warm() {
    let p = TireThermalParams::default();
    let heat = TireHeatDef::default();
    let e = thermal::effects_at(&p, &heat, &thermal::start(&p, &heat));
    assert!((e.grip - 1.0).abs() < 1e-12);
    assert!((e.cornering_stiffness - 1.0).abs() < 1e-12);
    assert!((e.vertical_stiffness - 1.0).abs() < 1e-12);
}

#[test]
fn effects_go_the_right_way() {
    let p = TireThermalParams::default();
    let heat = TireHeatDef::default();
    let mut s = thermal::start(&p, &heat);
    s.tread_c = p.warm_tread_c - p.grip_temperature_width;
    assert!((thermal::effects_at(&p, &heat, &s).grip - 0.9).abs() < 1e-12);
    s.tread_c = p.warm_tread_c + p.grip_temperature_width;
    assert!((thermal::effects_at(&p, &heat, &s).grip - 0.9).abs() < 1e-12);
    // 20 to 25 % less stiffness over 40 K (arXiv 2305.18422).
    s.carcass_c = p.warm_carcass_c - 20.0;
    let cold = thermal::effects_at(&p, &heat, &s).cornering_stiffness;
    s.carcass_c = p.warm_carcass_c + 20.0;
    let drop = 1.0 - thermal::effects_at(&p, &heat, &s).cornering_stiffness / cold;
    assert!((0.20..=0.25).contains(&drop), "{drop}");
    // Colder gas, lower pressure, softer tire.
    s.gas_c = 25.0;
    assert!(thermal::pressure(&p, 25.0, 25.0) < thermal::pressure(&p, 25.0, 55.0));
    assert!((thermal::pressure(&p, 25.0, 25.0) - p.cold_pressure).abs() < 1e-6);
    assert!(thermal::effects_at(&p, &heat, &s).vertical_stiffness < 1.0);
    // Pressure leaves grip and cornering stiffness alone by default.
    let mut s = thermal::start(&p, &heat);
    s.gas_c = 25.0;
    assert!((thermal::effects_at(&p, &heat, &s).grip - 1.0).abs() < 1e-12);
    assert!((thermal::effects_at(&p, &heat, &s).cornering_stiffness - 1.0).abs() < 1e-12);
}

#[test]
fn stable_at_any_step_and_never_passes_its_surroundings() {
    let p = TireThermalParams::default();
    for dt in [1e-4, 1e-3, 1.0, 1e3, 1e6] {
        let mut s = TireThermalState {
            tread_c: 100.0,
            carcass_c: 90.0,
            gas_c: 80.0,
        };
        let i = TireThermalInput {
            speed: 30.0,
            load: 4000.0,
            ambient_c: 20.0,
            road_c: 10.0,
            ..TireThermalInput::default()
        };
        for _ in 0..1000 {
            thermal::step(&p, 5000.0, &i, dt, &mut s);
            for t in [s.tread_c, s.carcass_c, s.gas_c] {
                assert!((10.0..=100.0).contains(&t), "dt {dt}: {s:?}");
            }
        }
    }
}

#[test]
fn heat_balances_in_the_car() {
    // Heat in − heat out = change in stored heat, over a drive with
    // wheelspin, a slide and a stop, at the coarsest and default rates.
    for rate in [100.0, 1000.0] {
        let mut d = sports();
        d.tire_heat.enabled = true;
        d.tire_heat.cold_start = true;
        d.simulation.substep_rate_hz = rate;
        let mut v = FourWheelVehicle::new(d.clone());
        let dt = 1.0 / rate;
        let (mut heat_in, mut heat_out) = ([0.0; 4], [0.0; 4]);
        let start: Vec<f64> = (0..4)
            .map(|i| {
                thermal::stored_heat(
                    &d.axles[i / 2].thermal,
                    rated(&d, i / 2),
                    &v.wheels[i].thermal,
                )
            })
            .collect();
        for k in 0..(12.0 * rate) as usize {
            // Heat in, worked out here from the wheel's own force and spin.
            let roll: Vec<f64> = (0..4).map(|i| v.wheels[i].omega.abs()).collect();
            v.substep(dt, &drive((k as f64 * dt * 100.0) as usize));
            for i in 0..4 {
                let w = &v.wheels[i];
                heat_in[i] += dt
                    * (d.axles[i / 2].thermal.sliding_heat_share * w.sliding_power
                        + w.out.my.abs() * roll[i]);
                heat_out[i] += dt * (w.heat_flows.to_air + w.heat_flows.to_road);
            }
        }
        for i in 0..4 {
            let stored = thermal::stored_heat(
                &d.axles[i / 2].thermal,
                rated(&d, i / 2),
                &v.wheels[i].thermal,
            ) - start[i];
            println!(
                "{rate:4.0} Hz wheel {i}: in {:.1} kJ, out {:.1} kJ, stored {:.1} kJ, tread {:.1} C",
                heat_in[i] / 1e3,
                heat_out[i] / 1e3,
                stored / 1e3,
                v.wheels[i].thermal.tread_c
            );
            assert!(heat_in[i] > 1e4, "wheel {i}: {}", heat_in[i]);
            assert!(
                ((heat_in[i] - heat_out[i]) - stored).abs() <= BALANCE_LIMIT * heat_in[i],
                "wheel {i}"
            );
        }
    }
}

#[test]
fn a_locked_stop_makes_the_cars_kinetic_energy() {
    // A locked-wheel stop turns the car's kinetic energy into sliding heat:
    // no brake work, no drag. 2 % covers the wheels' spin and the
    // suspension.
    let mut d = sports();
    d.tire_heat.enabled = true;
    d.assists = Default::default();
    d.aero.drag_coefficient = 0.0;
    d.axles[0].max_brake_torque = 20_000.0;
    d.axles[1].max_brake_torque = 20_000.0;
    let mut v = FourWheelVehicle::new(d.clone());
    v.set_speed(25.0);
    let input = VehicleInput {
        brake: 1.0,
        ..VehicleInput::default()
    };
    let mut heat = 0.0;
    for _ in 0..8000 {
        v.substep(0.001, &input);
        for w in &v.wheels {
            heat += 0.001 * w.sliding_power;
        }
    }
    let kinetic = 0.5 * d.chassis.mass * 25.0 * 25.0;
    println!(
        "sliding heat {:.1} kJ, kinetic energy {:.1} kJ",
        heat / 1e3,
        kinetic / 1e3
    );
    assert!((heat - kinetic).abs() <= 0.02 * kinetic);
}

#[test]
fn warm_up_curve() {
    // Fitted: Calspan's average of 12 radials (PB-251932, Figures 20 to 22).
    // (miles, rolling coefficient, air °C, tread °C)
    let points = [
        (0.0, 0.0159, 31.0, 27.0),
        (2.5, 0.0139, 38.5, 30.3),
        (5.0, 0.0125, 44.2, 32.0),
        (7.5, 0.0117, 47.8, 33.0),
        (10.0, 0.011_35, 50.2, 33.7),
        (15.0, 0.011_15, 52.9, 34.6),
        (20.0, 0.0111, 54.2, 34.8),
        (25.0, 0.0111, 54.8, 35.0),
        (30.0, 0.0111, 55.0, 35.0),
        (35.0, 0.0111, 55.0, 35.0),
    ];
    const LIMIT: f64 = 3.0; // °C, approved
    let p = TireThermalParams::default();
    let load = REFERENCE_RATED_LOAD;
    let mut s = TireThermalState {
        tread_c: points[0].3,
        carcass_c: points[0].2,
        gas_c: points[0].2,
    };
    let mut i = TireThermalInput {
        speed: TEST_SPEED,
        load,
        ambient_c: ROOM_C,
        road_c: ROADWAY_C,
        ..TireThermalInput::default()
    };
    for k in 1..points.len() {
        let (a, b) = (points[k - 1], points[k]);
        let n = ((b.0 - a.0) * 72.0 / 0.01_f64).round() as usize; // 72 s per mile
        for j in 0..n {
            let t = (j as f64 + 0.5) / n as f64;
            i.rolling_power = (a.1 + t * (b.1 - a.1)) * load * TEST_SPEED;
            thermal::step(&p, load, &i, 0.01, &mut s);
        }
        println!(
            "{:4.1} mi: air {:.1} (measured {:.1}), tread {:.1} ({:.1}) C",
            b.0, s.gas_c, b.2, s.tread_c, b.3
        );
        assert!((s.gas_c - b.2).abs() <= LIMIT, "{} mi air", b.0);
        assert!((s.tread_c - b.3).abs() <= LIMIT, "{} mi tread", b.0);
    }
}

#[test]
fn settled_temperature_of_other_tires() {
    // Held back: 10 radials the model was not fitted to (DOT-TSC-NHTSA-80-13,
    // Table 3). The port's first run missed the air-temperature limits; the
    // misses are recorded here as known and explained in
    // docs/validation/tire-temperature.md. The test fails if a result
    // changes side either way, so an improvement has to be recorded too.
    // (name, load lb, rolling resistance lb, pressure psi, air °C, tread °C, known air miss)
    let tires = [
        ("4 BR78-13", 793.0, 10.69, 27.7, 45.4, 32.8, true),
        ("9 BR78-13", 796.0, 9.67, 26.6, 42.9, 34.2, true),
        ("2 CR78-14", 847.0, 11.40, 27.8, 45.9, 29.2, true),
        ("3 CR78-14", 852.0, 9.50, 26.8, 39.3, 30.3, true),
        ("5 FR78-14", 1034.0, 11.36, 27.1, 43.3, 29.7, false),
        ("8 FR78-14", 1033.0, 11.64, 27.0, 44.9, 35.3, false),
        ("11 FR78-15", 1035.0, 10.44, 27.0, 40.8, 28.0, false),
        ("12 FR78-15", 1038.0, 10.92, 27.0, 42.6, 29.8, false),
        ("6 HR78-15", 1218.0, 11.98, 27.1, 42.3, 32.5, false),
        ("7 HR78-15", 1225.0, 10.79, 26.7, 40.2, 29.2, false),
    ];
    // Approved.
    const MEAN_LIMIT: f64 = 4.0;
    const EACH_LIMIT: f64 = 8.0;
    const PRESSURE_LIMIT: f64 = 1.5;
    const LBF: f64 = 4.448_221_6; // N
    let p = TireThermalParams {
        cold_pressure: 24.0 * PSI,
        ..TireThermalParams::default()
    };
    let mut sum = 0.0;
    for (name, load_lb, rolling_lb, psi_measured, air, tread, known_miss) in tires {
        let load = load_lb * LBF;
        let mut s = TireThermalState {
            tread_c: ROOM_C,
            carcass_c: ROOM_C,
            gas_c: ROOM_C,
        };
        let i = TireThermalInput {
            rolling_power: rolling_lb * LBF * TEST_SPEED,
            speed: TEST_SPEED,
            load,
            ambient_c: ROOM_C,
            road_c: ROADWAY_C,
            ..TireThermalInput::default()
        };
        for _ in 0..20_000 {
            thermal::step(&p, load / 0.8, &i, 1.0, &mut s);
        }
        let psi = thermal::pressure(&p, ROOM_C, s.gas_c) / PSI;
        sum += s.gas_c - air;
        let miss = (s.gas_c - air).abs() > EACH_LIMIT;
        println!(
            "{name:<10} air {:.1} (measured {air:.1}) C, pressure {psi:.1} ({psi_measured:.1}) psi, tread {:.1} ({tread:.1}) C{}",
            s.gas_c,
            s.tread_c,
            if miss { " MISS (known)" } else { "" }
        );
        assert_eq!(miss, known_miss, "{name}");
        assert!(
            (psi - psi_measured).abs() <= PRESSURE_LIMIT,
            "{name} pressure"
        );
    }
    let mean = sum / tires.len() as f64;
    println!("average air error {mean:+.2} C, approved limit {MEAN_LIMIT:.0} C: MISS (known)");
    assert!(mean.abs() > MEAN_LIMIT, "the known miss changed: {mean}");
}

#[test]
fn starts_warm_or_cold() {
    let mut d = preset(0);
    d.tire_heat.enabled = true;
    d.tire_heat.ambient_c = 5.0;
    let warm = FourWheelVehicle::new(d.clone());
    d.tire_heat.cold_start = true;
    let cold = FourWheelVehicle::new(d.clone());
    assert_eq!(
        warm.wheels[0].thermal.tread_c,
        d.axles[0].thermal.warm_tread_c
    );
    assert_eq!(cold.wheels[0].thermal.tread_c, 5.0);
    assert!((cold.wheels[0].pressure - d.axles[0].thermal.cold_pressure).abs() < 1e-6);
    assert!(warm.wheels[0].pressure > cold.wheels[0].pressure);
    // A measured tire takes the same effects.
    let m = MagicFormulaParams::default();
    let mut i = TireInput {
        fz: m.fz0,
        slip_angle: 0.001,
        ..TireInput::default()
    };
    let fy = m.eval(&i).fy;
    i.cornering_scale = 1.2;
    let stiff = m.eval(&i).fy;
    assert!((stiff / fy - 1.2).abs() < 0.001, "{}", stiff / fy);
}

#[test]
fn a_snapshot_restores_the_temperatures() {
    use skidpad_core::snapshot::Snapshottable;
    let mut d = sports();
    d.tire_heat.enabled = true;
    d.tire_heat.cold_start = true;
    d.tire_heat.ambient_c = 5.0;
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
    for w in 0..4 {
        assert_eq!(a.wheels[w].thermal, b.wheels[w].thermal);
    }
    assert!(a.wheels[2].thermal.tread_c > 5.0);
}

#[test]
fn validation_names_bad_values() {
    let d = VehicleDefinition::default();
    assert!(d.validate().is_ok());
    let mut d = VehicleDefinition::default();
    d.axles[1].thermal.gas_heat_capacity = 0.0;
    assert!(d.validate().is_err());
    let mut d = VehicleDefinition::default();
    d.tire_heat.ambient_c = 200.0;
    assert!(d.validate().is_err());
    let mut d = VehicleDefinition::default();
    d.axles[0].thermal.pressure_grip = f64::NAN;
    assert!(d.validate().is_err());
}
