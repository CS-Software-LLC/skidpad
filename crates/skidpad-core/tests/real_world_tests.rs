//! The four road presets against published instrumented road tests
//! (ADR-0042). Ported from the C++ port's `RealWorldTests.cpp` and
//! `StabilityControlTests.cpp` (Contact Patch ADR-0009, ADR-0019), with the
//! limits the owner approved there on 2026-12-21, before any run:
//!
//! - 0–60 mph from rest within ±15 % of the power-scaled class range.
//! - 70–0 mph with ABS, as shipped, within the class range ±5 %.
//! - Skidpad (peak steady lateral acceleration at a held 21 m/s, about 1 g
//!   on Car and Driver's 300 ft circle) within the class range ±0.03 g.
//! - Constant-radius understeer gradient 2.5–3.5 deg/g, the measured road
//!   car range (Malibu 3.3, two SUVs 2.6 and 2.8 deg/g).
//! - ABS and stability control on as shipped (FMVSS 126, 49 CFR 571.126,
//!   has required stability control on US light vehicles since MY2012).
//! - Stability control quiet up to 0.5 g in a slow steer at 50, 80 and
//!   108 km/h, and the FMVSS 126 sine with dwell passed with the
//!   regulation's own limits.
//!
//! How each figure is compared [DERIVED]:
//! - 0–60: the magazine time plus a 0.25 s rollout (Car and Driver
//!   subtracts a 1 ft rollout), since the core times from rest. At constant
//!   power the time to a speed goes as mass over power, so each tested
//!   car's time is multiplied by its power-to-mass over the preset's.
//! - 70–0: set to speed, full brake to a stop, straight-line distance.
//!
//! Road tests (Car and Driver instrumented tests; power and mass are the
//! tested car's, or the maker's for the tested trim):
//! - Corolla Hatchback 2019: 168 hp, 3060 lb, 8.3 s, 183 ft, 0.81 g.
//! - Civic Hatchback 2022 Sport Touring: 180 hp, 3036 lb, 7.3 s, 0.90 g.
//! - GR86 2022: 228 hp, 2838 lb, 5.4 s, 156 ft, 0.98 g.
//! - BRZ 2022: 228 hp, 2843 lb, 5.4 s, 152 ft, 0.99 g.
//! - Supra 2.0: 255 hp, 3181 lb, 4.7 s, 152 ft, 1.02 g.
//! - Nissan Z Performance 2023: 400 hp, 1591 kg, 4.5 s, 166 ft, 0.93 g.
//! - Ioniq 5 Limited AWD 2022: 320 hp, 4662 lb, 4.5 s, 179 ft, 0.85 g.
//! - Mustang Mach-E AWD Extended Range 2021: 346 hp, 4920 lb, 5.1 s, 0.85 g.
//! - F-150 2.7 EcoBoost 4x2 2018: 325 hp, 2141 kg, 5.9 s, 167 ft, 0.79 g.
//! - F-150 3.5 EcoBoost 4x4 2017: 375 hp, 2483 kg, 5.7 s, 177 ft, 0.76 g.
//! - F-150 5.0 V8 4x4 2018: 395 hp, 2397 kg, 5.9 s, 180 ft, 0.80 g.
//!
//! Results are in `docs/validation/real-world.md`.

use skidpad_core::drivetrain::PowerUnitDef;
use skidpad_core::validation::sine_with_dwell::{self, SineWithDwellConfig};
use skidpad_core::validation::straight_line::{self, StraightLineConfig};
use skidpad_core::validation::{understeer, UndersteerConfig};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput, GRAVITY};
use skidpad_math as m;

const HP: f64 = 745.7; // W per hp
const LB: f64 = 0.453_59; // kg per lb
const MPH: f64 = 0.447_04; // m/s per mph
const FOOT: f64 = 0.3048; // m per ft
const ROLLOUT: f64 = 0.25; // s [DERIVED]
const HOST_DT: f64 = 0.01; // s

const ACCEL_BAND: f64 = 0.15;
const BRAKE_BAND: f64 = 0.05;
const GRIP_BAND: f64 = 0.03; // g
const UNDERSTEER_MIN: f64 = 2.5; // deg/g
const UNDERSTEER_MAX: f64 = 3.5; // deg/g
const ESC_QUIET_UP_TO: f64 = 0.5; // g

struct RoadTest {
    power: f64,      // W
    mass: f64,       // kg
    zero_to_60: f64, // s, as published
    stop_70: f64,    // ft, 0 = not reported
    skidpad: f64,    // g
}

struct Class {
    name: &'static str,
    json: &'static str,
    tests: &'static [RoadTest],
}

const CLASSES: [Class; 4] = [
    Class {
        name: "hatchbackFwd",
        json: include_str!("../../../packages/presets/src/vehicles/hatchback-fwd.json"),
        tests: &[
            RoadTest {
                power: 168.0 * HP,
                mass: 3060.0 * LB,
                zero_to_60: 8.3,
                stop_70: 183.0,
                skidpad: 0.81,
            },
            RoadTest {
                power: 180.0 * HP,
                mass: 3036.0 * LB,
                zero_to_60: 7.3,
                stop_70: 0.0,
                skidpad: 0.90,
            },
        ],
    },
    Class {
        name: "sportsRwd",
        json: include_str!("../../../packages/presets/src/vehicles/sports-rwd.json"),
        tests: &[
            RoadTest {
                power: 228.0 * HP,
                mass: 2838.0 * LB,
                zero_to_60: 5.4,
                stop_70: 156.0,
                skidpad: 0.98,
            },
            RoadTest {
                power: 228.0 * HP,
                mass: 2843.0 * LB,
                zero_to_60: 5.4,
                stop_70: 152.0,
                skidpad: 0.99,
            },
            RoadTest {
                power: 255.0 * HP,
                mass: 3181.0 * LB,
                zero_to_60: 4.7,
                stop_70: 152.0,
                skidpad: 1.02,
            },
            RoadTest {
                power: 400.0 * HP,
                mass: 1591.0,
                zero_to_60: 4.5,
                stop_70: 166.0,
                skidpad: 0.93,
            },
        ],
    },
    Class {
        name: "crossoverEv",
        json: include_str!("../../../packages/presets/src/vehicles/crossover-ev.json"),
        tests: &[
            RoadTest {
                power: 320.0 * HP,
                mass: 4662.0 * LB,
                zero_to_60: 4.5,
                stop_70: 179.0,
                skidpad: 0.85,
            },
            RoadTest {
                power: 346.0 * HP,
                mass: 4920.0 * LB,
                zero_to_60: 5.1,
                stop_70: 0.0,
                skidpad: 0.85,
            },
        ],
    },
    Class {
        name: "pickup4x4",
        json: include_str!("../../../packages/presets/src/vehicles/pickup-4x4.json"),
        tests: &[
            RoadTest {
                power: 325.0 * HP,
                mass: 2141.0,
                zero_to_60: 5.9,
                stop_70: 167.0,
                skidpad: 0.79,
            },
            RoadTest {
                power: 375.0 * HP,
                mass: 2483.0,
                zero_to_60: 5.7,
                stop_70: 177.0,
                skidpad: 0.76,
            },
            RoadTest {
                power: 395.0 * HP,
                mass: 2397.0,
                zero_to_60: 5.9,
                stop_70: 180.0,
                skidpad: 0.80,
            },
        ],
    },
];

fn preset(c: &Class) -> VehicleDefinition {
    serde_json::from_str(c.json).unwrap()
}

fn substeps(d: &VehicleDefinition) -> (usize, f64) {
    let n = m::max(m::round(HOST_DT * d.simulation.substep_rate_hz), 1.0) as usize;
    (n, HOST_DT / n as f64)
}

fn range(v: impl Iterator<Item = f64>) -> (f64, f64) {
    v.fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), x| {
        (m::min(lo, x), m::max(hi, x))
    })
}

/// Peak power of the power unit, W: the torque curve's highest torque ×
/// speed, sampled every 10 rpm to the redline, or the motor's rating.
fn peak_power(d: &VehicleDefinition) -> f64 {
    match &d.drivetrain.power_unit {
        PowerUnitDef::Electric(e) => e.max_power,
        PowerUnitDef::Combustion(c) => {
            let curve = &c.torque_curve;
            let torque = |rpm: f64| {
                let i = curve.iter().rposition(|p| p[0] <= rpm).unwrap_or(0);
                if i + 1 >= curve.len() {
                    return curve[i][1];
                }
                let (a, b) = (curve[i], curve[i + 1]);
                a[1] + (b[1] - a[1]) * (rpm - a[0]) / (b[0] - a[0])
            };
            let mut best: f64 = 0.0;
            let mut rpm = c.idle_rpm;
            while rpm <= c.redline_rpm {
                best = m::max(best, torque(rpm) * rpm * 2.0 * core::f64::consts::PI / 60.0);
                rpm += 10.0;
            }
            best
        }
        PowerUnitDef::Direct(_) => panic!("road presets have an engine or a motor"),
    }
}

fn zero_to(d: &VehicleDefinition, speed: f64) -> f64 {
    let cfg = StraightLineConfig {
        target_speed: speed,
        host_dt: HOST_DT,
        ..StraightLineConfig::default()
    };
    straight_line::run(d, &cfg).unwrap().accel_time.unwrap()
}

fn stop_from(d: &VehicleDefinition, v0: f64) -> f64 {
    let mut car = FourWheelVehicle::new(d.clone());
    car.set_speed(v0);
    let (n, dt) = substeps(d);
    let x0 = car.pos;
    let input = VehicleInput {
        brake: 1.0,
        ..VehicleInput::default()
    };
    for _ in 0..6000 {
        if car.vel.length() <= straight_line::STOP_SPEED {
            break;
        }
        for _ in 0..n {
            car.substep(dt, &input);
        }
    }
    m::hypot(car.pos.x - x0.x, car.pos.y - x0.y)
}

/// Peak steady lateral acceleration at a held speed, g: the steer ramps from
/// zero to full lock over 30 s with stability, traction and steering assists
/// off; the value is the best 1 s mean of speed × yaw rate while the speed
/// is within 3 % of the target.
fn max_lateral_g_one_way(mut d: VehicleDefinition, speed: f64, dir: f64) -> f64 {
    d.assists.stability_control.enabled = false;
    d.assists.traction_control.enabled = false;
    d.assists.steering_assist.enabled = false;
    let (n, dt) = substeps(&d);
    let mut car = FourWheelVehicle::new(d);
    car.set_speed(speed);
    let (lead, ramp, window) = (200usize, 3000usize, 100usize);
    let (mut integral, mut best) = (0.0, 0.0);
    let mut ay = Vec::with_capacity(lead + ramp);
    for s in 0..lead + ramp {
        let frac = if s < lead {
            0.0
        } else {
            (s - lead + 1) as f64 / ramp as f64
        };
        let sp = car.vel_body().x;
        if !sp.is_finite() {
            break;
        }
        integral = m::clamp(integral + 0.4 * (speed - sp) * HOST_DT, -1.0, 1.0);
        let pedal = 0.6 * (speed - sp) + integral;
        let input = VehicleInput {
            steer: dir * frac,
            throttle: m::clamp(pedal, 0.0, 1.0),
            brake: m::clamp(-pedal, 0.0, 1.0),
            ..VehicleInput::default()
        };
        for _ in 0..n {
            car.substep(dt, &input);
        }
        ay.push(m::abs(sp * car.yaw_rate()));
        if ay.len() >= window && m::abs(sp - speed) < 0.03 * speed {
            let mean = ay[ay.len() - window..].iter().sum::<f64>() / window as f64;
            best = m::max(best, mean);
        }
    }
    best / GRAVITY
}

fn max_lateral_g(d: &VehicleDefinition, speed: f64) -> f64 {
    m::max(
        max_lateral_g_one_way(d.clone(), speed, 1.0),
        max_lateral_g_one_way(d.clone(), speed, -1.0),
    )
}

/// Largest stability-control brake torque, N·m, while a slow steer (full
/// lock in 60 s) at a held speed builds up to `max_g`. `None` if the car
/// never got there.
fn esc_torque_in_cornering(d: &VehicleDefinition, speed: f64, max_g: f64) -> Option<f64> {
    let (n, dt) = substeps(d);
    let mut car = FourWheelVehicle::new(d.clone());
    car.set_speed(speed);
    let (mut integral, mut worst): (f64, f64) = (0.0, 0.0);
    for s in 0..6000 {
        let sp = car.vel_body().x;
        integral = m::clamp(integral + 0.4 * (speed - sp) * HOST_DT, -1.0, 1.0);
        let pedal = 0.6 * (speed - sp) + integral;
        let input = VehicleInput {
            steer: s as f64 / 6000.0,
            throttle: m::clamp(pedal, 0.0, 1.0),
            brake: m::clamp(-pedal, 0.0, 1.0),
            ..VehicleInput::default()
        };
        for _ in 0..n {
            car.substep(dt, &input);
            worst = m::max(worst, car.assist_telemetry.esc_brake_torque);
        }
        if m::abs(car.vel_body().x * car.yaw_rate()) / GRAVITY >= max_g {
            return Some(worst);
        }
    }
    None
}

#[test]
fn zero_to_60_mph_is_in_the_power_scaled_class_range() {
    for c in &CLASSES {
        let d = preset(c);
        let ratio = peak_power(&d) / d.chassis.mass;
        let (lo, hi) = range(
            c.tests
                .iter()
                .map(|t| (t.zero_to_60 + ROLLOUT) * (t.power / t.mass) / ratio),
        );
        let (lo, hi) = ((1.0 - ACCEL_BAND) * lo, (1.0 + ACCEL_BAND) * hi);
        let time = zero_to(&d, 60.0 * MPH);
        println!(
            "{}: {ratio:.0} W/kg, 0-60 {time:.2} s, limit {lo:.2}-{hi:.2}",
            c.name
        );
        assert!(time >= lo && time <= hi, "{}: {time} s", c.name);
    }
}

#[test]
fn seventy_to_zero_mph_is_in_the_class_range() {
    for c in &CLASSES {
        let d = preset(c);
        let (lo, hi) = range(
            c.tests
                .iter()
                .filter(|t| t.stop_70 > 0.0)
                .map(|t| t.stop_70 * FOOT),
        );
        let (lo, hi) = ((1.0 - BRAKE_BAND) * lo, (1.0 + BRAKE_BAND) * hi);
        let dist = stop_from(&d, 70.0 * MPH);
        println!("{}: 70-0 {dist:.1} m, limit {lo:.1}-{hi:.1}", c.name);
        assert!(dist >= lo && dist <= hi, "{}: {dist} m", c.name);
    }
}

#[test]
fn skidpad_grip_is_in_the_class_range() {
    for c in &CLASSES {
        let (lo, hi) = range(c.tests.iter().map(|t| t.skidpad));
        let (lo, hi) = (lo - GRIP_BAND, hi + GRIP_BAND);
        let g = max_lateral_g(&preset(c), 21.0);
        println!("{}: skidpad {g:.3} g, limit {lo:.2}-{hi:.2}", c.name);
        assert!(g >= lo && g <= hi, "{}: {g} g", c.name);
    }
}

#[test]
fn understeer_gradient_is_a_road_cars() {
    for c in &CLASSES {
        let r = understeer::run(&preset(c), &UndersteerConfig::default()).unwrap();
        let k = r.gradient_deg_per_g;
        println!("{}: understeer {k:.3} deg/g", c.name);
        assert!(
            (UNDERSTEER_MIN..=UNDERSTEER_MAX).contains(&k),
            "{}: {k}",
            c.name
        );
    }
}

#[test]
fn road_presets_ship_with_abs_and_stability_control() {
    for c in &CLASSES {
        let d = preset(c);
        assert!(d.assists.abs.enabled, "{}", c.name);
        assert!(d.assists.stability_control.enabled, "{}", c.name);
    }
}

#[test]
fn stability_control_is_quiet_in_ordinary_corners() {
    for c in &CLASSES {
        for kmh in [50.0, 80.0, 108.0] {
            let torque = esc_torque_in_cornering(&preset(c), kmh / 3.6, ESC_QUIET_UP_TO)
                .unwrap_or_else(|| panic!("{} never reached {ESC_QUIET_UP_TO} g", c.name));
            println!(
                "{} {kmh} km/h: largest ESC torque to 0.5 g {torque:.0} N·m",
                c.name
            );
            assert_eq!(torque, 0.0, "{} at {kmh} km/h", c.name);
        }
    }
}

#[test]
fn road_presets_pass_fmvss_126_as_shipped() {
    for c in &CLASSES {
        let mut d = preset(c);
        d.assists.steering_assist.enabled = false;
        let r = sine_with_dwell::run(&d, &SineWithDwellConfig::default()).unwrap();
        println!(
            "{}: A {:.1}°, worst yaw ratios {:.3} / {:.3}, least displacement {:.2} m",
            c.name,
            r.amplitude_a.to_degrees(),
            r.worst_yaw_ratio_1,
            r.worst_yaw_ratio_175,
            r.min_lateral_displacement
        );
        assert!(r.completed && r.passed, "{}: {:?}", c.name, r.first_failure);
    }
}
