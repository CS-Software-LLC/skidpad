//! The cup roadster, the sandbox's test car (ADR-0049), against what is
//! published about the real car it is built from: a club racing roadster
//! on slicks, 2020 to 2023 specification. Ported from the C++ port's
//! `TestCarTests.cpp` (Contact Patch ADR-0024), with its ranges, written
//! there before the car first ran (2026-12-22) and not yet approved by the
//! owner:
//!
//! - Peak steady cornering 1.25 to 1.45 g at 30 m/s (a magazine's logged
//!   laps on slicks: over 1.25 g average, over 1.4 g in a couple of
//!   corners). The tire's friction is fitted inside this range, so this
//!   check is not independent evidence.
//! - 0–60 mph from rest within ±15 % of 5.65 to 6.05 s: the road car of the
//!   same power, 5.4 to 5.8 s, plus 0.25 s rollout. With a driver the road
//!   car weighs what this car does.
//! - Road load at 60 and 100 km/h within 10 % of the EPA coast-down target
//!   for the 2019 road car, the source of the drag figure.
//! - Balance from a magazine track test: the front lets go first, close to
//!   neutral, and no power-on oversteer. Understeer gradient above 0 and
//!   below 3 deg/g; full throttle from 1.1 g in third neither spins the car
//!   nor takes its sideslip past 10°.
//! - Braking: no published figure, so only more than 1 g, reported.
//!
//! The hands-off release and the setup warnings are checked in the sandbox
//! (`apps/sandbox/src/cars/cupRoadster.test.ts`). Values and sources:
//! `docs/validation/cup-roadster.md`.

use skidpad_core::drivetrain::{PowerUnitDef, TransmissionMode};
use skidpad_core::validation::straight_line::{self, StraightLineConfig};
use skidpad_core::validation::{understeer, UndersteerConfig};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput, GRAVITY};
use skidpad_math as m;

const LB: f64 = 0.453_592_37; // kg
const INCH: f64 = 0.0254; // m
const LBF_PER_IN: f64 = 175.127; // N/m
const LBF: f64 = 4.448_221_6; // N
const HP: f64 = 745.7; // W
const MPH: f64 = 0.447_04; // m/s
const HOST_DT: f64 = 0.01; // s

fn cup_roadster() -> VehicleDefinition {
    serde_json::from_str(include_str!(
        "../../../apps/sandbox/src/cars/cup-roadster.json"
    ))
    .unwrap()
}

/// The shared procedures give no gear input, so the gearbox shifts itself.
fn self_shifting() -> VehicleDefinition {
    let mut d = cup_roadster();
    d.drivetrain.transmission.mode = TransmissionMode::Automatic;
    d
}

fn substeps(d: &VehicleDefinition) -> (usize, f64) {
    let n = m::max(m::round(HOST_DT * d.simulation.substep_rate_hz), 1.0) as usize;
    (n, HOST_DT / n as f64)
}

fn torque_at(curve: &[[f64; 2]], rpm: f64) -> f64 {
    let i = curve.iter().rposition(|p| p[0] <= rpm).unwrap_or(0);
    if i + 1 >= curve.len() {
        return curve[i][1];
    }
    let (a, b) = (curve[i], curve[i + 1]);
    a[1] + (b[1] - a[1]) * (rpm - a[0]) / (b[0] - a[0])
}

/// Peak engine power, W, and its speed, rpm, sampled every 10 rpm.
fn peak_power(d: &VehicleDefinition) -> (f64, f64) {
    let PowerUnitDef::Combustion(c) = &d.drivetrain.power_unit else {
        panic!("the cup roadster has an engine");
    };
    let (mut best, mut at) = (0.0, 0.0);
    let mut rpm = c.idle_rpm;
    while rpm <= c.redline_rpm {
        let p = torque_at(&c.torque_curve, rpm) * rpm * core::f64::consts::TAU / 60.0;
        if p > best {
            best = p;
            at = rpm;
        }
        rpm += 10.0;
    }
    (best, at)
}

/// Peak steady lateral acceleration at a held speed, g, as the road
/// presets' check (real_world_tests.rs): the steer ramps to full lock over
/// 30 s, the best 1 s mean of speed × yaw rate within 3 % of the speed.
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

#[test]
fn carries_the_published_figures() {
    let d = cup_roadster();
    d.validate().unwrap();
    assert!(
        d.chassis.mass >= 2475.0 * LB,
        "minimum with driver, no fuel"
    );
    assert!(
        d.chassis.mass <= 2475.0 * LB + 34.0,
        "no more than a full 45 l tank over it"
    );
    assert!(m::abs(d.chassis.wheelbase - 2.310) < 1e-9);
    assert!(m::abs(d.axles[0].track_width - 1.495) < 1e-9);
    assert!(m::abs(d.axles[1].track_width - 1.505) < 1e-9);
    let front_spring = 500.0 * LBF_PER_IN * 0.63 * 0.63;
    assert!(m::abs(d.axles[0].suspension.spring_rate - front_spring) < 50.0);
    assert!(m::abs(d.axles[1].suspension.spring_rate - 300.0 * LBF_PER_IN) < 50.0);
    assert!(m::abs(d.axles[0].static_camber_deg + 2.8) < 1e-9);
    assert!(m::abs(d.axles[1].static_camber_deg + 3.0) < 1e-9);
    for a in &d.axles {
        let skidpad_core::tire::TireModel::Feel(t) = &a.tire else {
            panic!("the cup roadster runs the feel tire");
        };
        assert!(m::abs(t.radius - 0.305) < 1e-9);
        assert!(m::abs(t.vertical_stiffness - 31.6 * 9.80665 * 1000.0) < 200.0);
    }
    let (power, rpm) = peak_power(&d);
    assert!(m::abs(power - 181.0 * HP) < 1000.0, "{power}");
    assert!(m::abs(rpm - 7000.0) <= 100.0, "{rpm}");
    let PowerUnitDef::Combustion(c) = &d.drivetrain.power_unit else {
        unreachable!()
    };
    let torque = torque_at(&c.torque_curve, 4000.0);
    assert!(m::abs(torque - 151.0 * LBF * 12.0 * INCH) < 1.0, "{torque}");
    assert!(m::abs(c.redline_rpm - 7500.0) < 1e-9);
    assert!(m::abs(d.steering.ratio - 15.5) < 1e-9);
    let turns = 2.0 * d.steering.max_wheel_angle_deg * d.steering.ratio / 360.0;
    assert!(m::abs(turns - 2.7) < 0.01, "turns lock to lock {turns}");
    assert!(!d.axles[0].driven && d.axles[1].driven);
    assert_eq!(d.drivetrain.transmission.gears.len(), 6);
    assert_eq!(d.drivetrain.transmission.mode, TransmissionMode::Manual);
    assert!(d.assists.abs.enabled);
    assert!(!d.assists.traction_control.enabled);
    assert!(!d.assists.stability_control.enabled);
}

#[test]
fn corners_as_hard_as_the_logged_car() {
    let d = self_shifting();
    let (g21, g30, g40) = (
        max_lateral_g(&d, 21.0),
        max_lateral_g(&d, 30.0),
        max_lateral_g(&d, 40.0),
    );
    println!("peak steady cornering {g21:.3} g at 21 m/s, {g30:.3} at 30, {g40:.3} at 40; limit 1.25-1.45 at 30");
    assert!((1.25..=1.45).contains(&g30), "{g30}");
}

#[test]
fn accelerates_like_the_road_car_of_the_same_power() {
    let d = self_shifting();
    let t60 = zero_to(&d, 60.0 * MPH);
    let (lo, hi) = (0.85 * 5.65, 1.15 * 6.05);
    println!("0-60 mph {t60:.2} s, limit {lo:.2}-{hi:.2}");
    assert!((lo..=hi).contains(&t60), "{t60}");
}

#[test]
fn brakes_on_its_abs() {
    let d = cup_roadster();
    let v0 = 100.0 / 3.6;
    let stop = stop_from(&d, v0);
    let g = v0 * v0 / (2.0 * stop * GRAVITY);
    println!("100-0 km/h {stop:.1} m, mean {g:.2} g");
    assert!(g > 1.0, "{g}");
}

#[test]
fn road_load_matches_the_epa_coast_down() {
    let d = cup_roadster();
    // EPA 2019 Test Car List, the 181 hp manual road car: target A, B, C in
    // lbf and mph.
    let (a, b, c) = (31.795, 0.239_25, 0.017_549);
    let dt = 1.0 / d.simulation.substep_rate_hz;
    for kmh in [60.0, 100.0] {
        let mph = kmh / 3.6 / MPH;
        let target = LBF * (a + b * mph + c * mph * mph);
        let mut car = FourWheelVehicle::new(d.clone());
        car.set_speed(kmh / 3.6 + 1.0);
        let input = VehicleInput {
            clutch: 1.0,
            ..VehicleInput::default()
        };
        while car.vx() > kmh / 3.6 + 0.5 {
            car.substep(dt, &input);
        }
        let v1 = car.vx();
        let mut steps = 0usize;
        while car.vx() > kmh / 3.6 - 0.5 {
            car.substep(dt, &input);
            steps += 1;
        }
        let decel = (v1 - car.vx()) / (steps as f64 * dt);
        // The wheels' spin inertia adds to the mass that slows (four wheels).
        let r = 0.305;
        let mass =
            d.chassis.mass + 2.0 * (d.axles[0].wheel_inertia + d.axles[1].wheel_inertia) / (r * r);
        let load = mass * decel;
        println!("{kmh:.0} km/h road load {load:.0} N, EPA target {target:.0} N");
        assert!(m::abs(load - target) <= 0.10 * target, "{kmh}: {load}");
    }
}

/// Hold 1.1 g at `speed` in `gear`, then full throttle for 4 s with the
/// steering held: (entry g, most sideslip in degrees, speed at the end).
fn power_out(d: &VehicleDefinition, speed: f64, gear: f64) -> (f64, f64, f64) {
    let (n, dt) = substeps(d);
    let mut car = FourWheelVehicle::new(d.clone());
    car.set_speed(speed);
    let target = 1.1 * 9.81 / speed;
    let (mut steer, mut speed_i, mut entry, mut slip) = (0.0, 0.0, 0.0, 0.0_f64);
    for s in 0..1600 {
        let mut input = VehicleInput {
            gear,
            ..VehicleInput::default()
        };
        let vx = car.vx();
        if s < 1200 {
            let ramp = m::min(1.0, s as f64 / 400.0);
            steer = m::clamp(
                steer + 0.3 * (ramp * target - car.yaw_rate()) * HOST_DT,
                0.0,
                0.5,
            );
            speed_i = m::clamp(speed_i + 0.4 * (speed - vx) * HOST_DT, -1.0, 1.0);
            input.throttle = m::clamp(0.6 * (speed - vx) + speed_i, 0.0, 1.0);
        } else {
            input.throttle = 1.0;
        }
        input.steer = -steer; // positive steers right, yaw is positive left
        for _ in 0..n {
            car.substep(dt, &input);
        }
        if s == 1199 {
            entry = car.vx() * car.yaw_rate() / 9.81;
        }
        if s >= 1200 {
            let along = m::max(0.1, car.vx());
            let total = car.vel.length();
            slip = m::max(
                slip,
                m::rad_to_deg(m::acos(m::clamp(along / total, -1.0, 1.0))),
            );
        }
    }
    (entry, slip, car.vx())
}

#[test]
fn balance_matches_the_track_test() {
    let k = understeer::run(&self_shifting(), &UndersteerConfig::default())
        .unwrap()
        .gradient_deg_per_g;
    println!("understeer {k:.2} deg/g, limit 0-3");
    assert!(k > 0.0 && k < 3.0, "{k}");

    let (entry, slip, end) = power_out(&cup_roadster(), 27.0, 3.0);
    println!("full throttle from {entry:.2} g in third: most sideslip {slip:.1} deg, {end:.1} m/s after 4 s");
    assert!(m::abs(entry - 1.1) <= 0.03, "{entry}");
    assert!(slip < 10.0, "{slip}");
    assert!(end > 27.0, "{end}");
}

#[test]
fn tire_temperature_is_off_and_carries_the_slicks_figures() {
    let d = cup_roadster();
    assert!(!d.tire_heat.enabled);
    for a in &d.axles {
        assert!(m::abs(a.thermal.warm_tread_c - 88.0) <= 0.5); // middle of 170-210 F
        assert!(m::abs(a.thermal.cold_pressure - 179_000.0) <= 1000.0); // 26 psi
        assert!(m::abs(a.thermal.nominal_cold_pressure - a.thermal.cold_pressure) < 1e-9);
    }
    assert!(!d.tire_wear.enabled);
}
