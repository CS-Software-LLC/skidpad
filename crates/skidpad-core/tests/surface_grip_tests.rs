//! Grip by surface (ADR-0043). Ported from the C++ port's
//! `SurfaceTests.cpp` (Contact Patch ADR-0023), with the limits the owner
//! approved there on 2026-12-21, before any run:
//!
//! - unlabelled ground: bit for bit the same;
//! - wet asphalt from 100 km/h against dry: ABS stop 5 to 15 % longer,
//!   locked stop 17 to 27 % longer; on wet, ABS 8 to 20 % shorter than
//!   locked;
//! - grass, locked wheels: 0.34 to 0.40 g dry, 0.19 to 0.26 g wet; ABS
//!   within 10 % of locked;
//! - loose gravel: ABS 17 to 37 % longer than locked;
//! - steady cornering: 0.25 to 0.40 g on snow, 0.10 to 0.20 g on ice;
//! - half on ice, ABS from 50 km/h: held with at most 120° of hand-wheel
//!   angle in the first 2 s and 240° in all;
//! - parked across a 10 % gravel slope: under 1 cm in 60 s.
//!
//! The sports car runs every check, from 40 km/h unless stated. Never move
//! a limit to make a run pass.
//!
//! The table here mirrors `surfaces` in `packages/presets/src/index.ts`
//! (the rows these checks use); keep the two the same.
//!
//! Not ported: the strip-by-strip crossing onto grass (needs the five road
//! checks per tire, a later piece of work) and the hands-off harness on
//! every surface (Skidpad's harness is the sandbox's `ffbLoop.test.ts`).
//!
//! Run with `-- --nocapture` to print the numbers.

use skidpad_core::surface::SurfaceTable;
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{Surface, VehicleDefinition, VehicleInput, GRAVITY};
use skidpad_math as m;

const HOST_DT: f64 = 1.0 / 240.0;

const DRY: u32 = 0;
const WET: u32 = 1;
const GRASS: u32 = 2;
const WET_GRASS: u32 = 3;
const GRAVEL: u32 = 4;
const SNOW: u32 = 5;
const ICE: u32 = 6;

fn table() -> SurfaceTable {
    let s = |grip: f64, slide: Option<f64>, rr: f64, drag: f64, locked: f64| Surface {
        grip,
        slide_grip: slide,
        rolling_resistance: rr,
        drag,
        locked_drag: locked,
        ..Surface::REFERENCE
    };
    let list = [
        Surface::REFERENCE,
        s(0.91, Some(0.76), 1.1, 0.0, 0.0),
        s(0.36, Some(0.37), 2.5, 0.03, 0.0),
        s(0.21, Some(0.21), 2.5, 0.03, 0.0),
        s(0.45, None, 2.0, 0.02, 0.3),
        s(0.33, None, 1.5, 0.04, 0.0),
        s(0.18, None, 0.8, 0.0, 0.0),
    ];
    SurfaceTable::validate(&list).unwrap();
    SurfaceTable::from_slice(&list)
}

fn name(id: u32) -> &'static str {
    [
        "dry asphalt",
        "wet asphalt",
        "grass",
        "wet grass",
        "gravel",
        "snow",
        "ice",
    ][id as usize]
}

fn sports(abs: bool) -> VehicleDefinition {
    let mut d: VehicleDefinition = serde_json::from_str(include_str!(
        "../../../packages/presets/src/vehicles/sports-rwd.json"
    ))
    .unwrap();
    d.assists.abs.enabled = abs;
    d
}

fn substeps(d: &VehicleDefinition) -> (usize, f64) {
    let n = m::max(m::round(HOST_DT * d.simulation.substep_rate_hz), 1.0) as usize;
    (n, HOST_DT / n as f64)
}

fn step(car: &mut FourWheelVehicle, n: usize, dt: f64, input: &VehicleInput, t: &SurfaceTable) {
    for _ in 0..n {
        car.substep_on(dt, input, t);
    }
}

/// Distance of a full-pedal stop, m.
fn stop(surface: u32, abs: bool, kmh: f64) -> f64 {
    let d = sports(abs);
    let (n, dt) = substeps(&d);
    let t = table();
    let mut car = FourWheelVehicle::new(d);
    car.set_surface(surface);
    car.set_speed(kmh / 3.6);
    let x0 = car.pos;
    let input = VehicleInput {
        brake: 1.0,
        ..VehicleInput::default()
    };
    let mut k = 0;
    while k < 240 * 120 && car.vel.length() > 0.05 {
        step(&mut car, n, dt, &input, &t);
        k += 1;
    }
    assert!(k < 240 * 120, "{}: never stopped", name(surface));
    let dist = m::hypot(car.pos.x - x0.x, car.pos.y - x0.y);
    println!(
        "{:<12} {:<6} {kmh:3.0} km/h: {dist:6.2} m, {:.3} g",
        name(surface),
        if abs { "ABS" } else { "locked" },
        average_g(dist, kmh)
    );
    dist
}

fn average_g(distance: f64, kmh: f64) -> f64 {
    let v = kmh / 3.6;
    v * v / (2.0 * distance * GRAVITY)
}

/// Highest lateral acceleration held for a second, g: 40 km/h with a slow
/// steering ramp to 0.4 of lock over 20 s, ABS on.
fn cornering(surface: u32) -> f64 {
    let d = sports(true);
    let (n, dt) = substeps(&d);
    let t = table();
    let mut car = FourWheelVehicle::new(d);
    car.set_surface(surface);
    let target = 40.0 / 3.6;
    car.set_speed(target);
    let (mut integral, mut best, mut sum) = (0.0, 0.0, 0.0);
    let mut ay: Vec<f64> = Vec::new();
    for k in 0..240 * 25 {
        let sp = car.vel_body().x;
        let error = target - sp;
        integral = m::clamp(integral + 0.4 * error * HOST_DT, 0.0, 1.0);
        let input = VehicleInput {
            steer: 0.4 * m::min(k as f64 * HOST_DT / 20.0, 1.0),
            throttle: m::clamp(0.6 * error + integral, 0.0, 1.0),
            ..VehicleInput::default()
        };
        step(&mut car, n, dt, &input, &t);
        ay.push(m::abs(car.vel_body().x * car.yaw_rate()) / GRAVITY);
        sum += ay[ay.len() - 1];
        if ay.len() > 240 {
            sum -= ay[ay.len() - 241];
        }
        if ay.len() >= 240 {
            best = m::max(best, sum / 240.0);
        }
    }
    println!("{:<12} cornering at 40 km/h: {best:.3} g", name(surface));
    best
}

#[test]
fn unlabelled_ground_is_bit_identical() {
    // The reference table against the fitted one, on ground with no label
    // and with ids the table does not have, for every preset.
    for json in [
        include_str!("../../../packages/presets/src/vehicles/hatchback-fwd.json"),
        include_str!("../../../packages/presets/src/vehicles/sports-rwd.json"),
        include_str!("../../../packages/presets/src/vehicles/kart.json"),
        include_str!("../../../packages/presets/src/vehicles/pickup-4x4.json"),
        include_str!("../../../packages/presets/src/vehicles/crossover-ev.json"),
        include_str!("../../../packages/presets/src/vehicles/open-wheeler.json"),
    ] {
        let d: VehicleDefinition = serde_json::from_str(json).unwrap();
        let (n, dt) = substeps(&d);
        for id in [0u32, 16, 1_000_000] {
            let mut plain = FourWheelVehicle::new(d.clone());
            let mut labelled = FourWheelVehicle::new(d.clone());
            labelled.set_surface(id);
            plain.set_speed(15.0);
            labelled.set_speed(15.0);
            let (reference, fitted) = (SurfaceTable::REFERENCE, table());
            for k in 0..720 {
                let input = VehicleInput {
                    steer: if k < 240 { 0.2 } else { -0.1 },
                    throttle: if k < 360 { 0.8 } else { 0.0 },
                    brake: if k < 480 { 0.0 } else { 1.0 },
                    ..VehicleInput::default()
                };
                step(&mut plain, n, dt, &input, &reference);
                step(&mut labelled, n, dt, &input, &fitted);
                assert_eq!(plain.pos, labelled.pos, "{} id {id} step {k}", d.name);
                assert_eq!(plain.vel, labelled.vel, "{} id {id} step {k}", d.name);
            }
        }
    }
}

#[test]
fn wet_asphalt_stops() {
    let (dry_abs, wet_abs) = (stop(DRY, true, 100.0), stop(WET, true, 100.0));
    let (dry_locked, wet_locked) = (stop(DRY, false, 100.0), stop(WET, false, 100.0));
    let abs = wet_abs / dry_abs - 1.0;
    let locked = wet_locked / dry_locked - 1.0;
    let gain = 1.0 - wet_abs / wet_locked;
    println!(
        "wet: ABS +{:.1} %, locked +{:.1} %, ABS shorter by {:.1} %",
        100.0 * abs,
        100.0 * locked,
        100.0 * gain
    );
    assert!((0.05..=0.15).contains(&abs), "ABS {abs}");
    assert!((0.17..=0.27).contains(&locked), "locked {locked}");
    assert!((0.08..=0.20).contains(&gain), "ABS against locked {gain}");
}

#[test]
fn grass_stops() {
    let dry = stop(GRASS, false, 40.0);
    let wet = stop(WET_GRASS, false, 40.0);
    let (g_dry, g_wet) = (average_g(dry, 40.0), average_g(wet, 40.0));
    assert!((0.34..=0.40).contains(&g_dry), "dry grass {g_dry} g");
    assert!((0.19..=0.26).contains(&g_wet), "wet grass {g_wet} g");
    let r_dry = stop(GRASS, true, 40.0) / dry;
    let r_wet = stop(WET_GRASS, true, 40.0) / wet;
    assert!(
        (0.9..=1.1).contains(&r_dry),
        "dry grass ABS / locked {r_dry}"
    );
    assert!(
        (0.9..=1.1).contains(&r_wet),
        "wet grass ABS / locked {r_wet}"
    );
}

#[test]
fn locked_wheels_stop_shorter_on_gravel() {
    let locked = stop(GRAVEL, false, 40.0);
    let r = stop(GRAVEL, true, 40.0) / locked;
    println!("gravel: ABS / locked {r:.3}");
    assert!((1.17..=1.37).contains(&r), "gravel ABS / locked {r}");
}

#[test]
fn cornering_on_snow_and_ice() {
    let snow = cornering(SNOW);
    let ice = cornering(ICE);
    assert!((0.25..=0.40).contains(&snow), "snow {snow} g");
    assert!((0.10..=0.20).contains(&ice), "ice {ice} g");
}

#[test]
fn half_on_ice_is_held_straight() {
    // The driver of UN R13-H's split-surface stop: hand-wheel angle at most
    // 120° in the first 2 s and 240° after. Held straight means every tire
    // stays on its own side of the line between the surfaces (y = 0, ice
    // to the left). Driver gains as in the port's test.
    let d = sports(true);
    let (n, dt) = substeps(&d);
    let lock = d.steering.max_wheel_angle_deg * d.steering.ratio;
    let t = table();
    let mut car = FourWheelVehicle::new(d);
    car.set_speed(50.0 / 3.6);
    let side = [1.0, -1.0, 1.0, -1.0];
    let (mut most, mut yaw_most) = (0.0f64, 0.0f64);
    let mut own_side = true;
    let mut k = 0;
    while k < 240 * 60 && car.vel.length() > 0.05 {
        for (w, s) in side.iter().enumerate() {
            let y = car.wheels[w].contact_point.y;
            let left = if y == 0.0 { *s > 0.0 } else { y > 0.0 };
            car.set_wheel_surface(w, if left { ICE } else { DRY });
        }
        let f = car
            .orient
            .rotate(skidpad_core::geom::Vec3::new(1.0, 0.0, 0.0));
        let yaw = m::atan2(f.y, f.x);
        // Hand-wheel degrees, positive steering right against a yaw left.
        let want = 1200.0 * yaw + 1200.0 * car.yaw_rate();
        let allowed = if k as f64 * HOST_DT < 2.0 {
            120.0
        } else {
            240.0
        };
        let hand = m::clamp(want, -allowed, allowed);
        most = m::max(most, m::abs(hand));
        yaw_most = m::max(yaw_most, m::abs(yaw));
        let input = VehicleInput {
            brake: 1.0,
            steer: hand / lock,
            ..VehicleInput::default()
        };
        step(&mut car, n, dt, &input, &t);
        for (w, s) in side.iter().enumerate() {
            own_side &= s * car.wheels[w].contact_point.y > 0.0;
        }
        k += 1;
    }
    println!(
        "half ice: {:.1} m, {:.1} s, steering {most:.0}°, yaw {:.1}°, drift {:.2} m",
        car.pos.x,
        k as f64 * HOST_DT,
        yaw_most.to_degrees(),
        car.pos.y
    );
    assert!(k < 240 * 60);
    assert!(own_side, "a tire crossed onto the other surface");
}

#[test]
fn parked_across_a_gravel_slope() {
    let d = sports(true);
    let (n, dt) = substeps(&d);
    let t = table();
    let mut car = FourWheelVehicle::new(d);
    car.set_surface(GRAVEL);
    car.set_ground_slope(0.0, 0.10);
    let input = VehicleInput {
        brake: 1.0,
        ..VehicleInput::default()
    };
    for _ in 0..240 * 5 {
        step(&mut car, n, dt, &input, &t);
    }
    let from = car.pos;
    let mut most = 0.0f64;
    for _ in 0..240 * 60 {
        step(&mut car, n, dt, &input, &t);
        most = m::max(most, (car.pos - from).length());
    }
    println!("parked across gravel: {:.4} mm in 60 s", most * 1000.0);
    assert!(most < 0.01, "{most} m");
}

#[test]
fn a_slippery_feel_tire_peaks_at_a_smaller_slip_with_the_same_stiffness() {
    use skidpad_core::tire::{FeelTireParams, TireInput};
    let p = FeelTireParams::default();
    let fz = p.nominal_load;
    let peak_at = |grip: f64| {
        let (mut best, mut at) = (0.0f64, 0.0);
        for k in 1..2000 {
            let a = k as f64 * 1e-4;
            let fy = -p
                .eval(&TireInput {
                    fz,
                    slip_angle: a,
                    grip,
                    peak_slip_scale: grip,
                    ..TireInput::default()
                })
                .fy;
            if fy > best {
                best = fy;
                at = a;
            }
        }
        (best, at)
    };
    let (dry, dry_at) = peak_at(1.0);
    let (ice, ice_at) = peak_at(0.2);
    assert!((ice / dry - 0.2).abs() < 1e-3, "peak {ice} against {dry}");
    assert!(
        (ice_at / dry_at - 0.2).abs() < 0.02,
        "at {ice_at} against {dry_at}"
    );
    let slope = |grip: f64| {
        -p.eval(&TireInput {
            fz,
            slip_angle: 1e-5,
            grip,
            peak_slip_scale: grip,
            ..TireInput::default()
        })
        .fy / 1e-5
    };
    assert!((slope(0.2) / slope(1.0) - 1.0).abs() < 1e-3);
}
