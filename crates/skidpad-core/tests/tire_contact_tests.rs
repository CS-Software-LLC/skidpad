//! Five road checks per tire (ADR-0045), ported from Contact Patch's
//! `TireEnvelopeTests.cpp` (its ADR-0022). The limits are the ones Colin
//! approved for the port on 2026-12-21, before any of it was written:
//!   - feature off: bit for bit the same;
//!   - flat and evenly sloped ground, five checks against one: tire load
//!     within 0.1 %;
//!   - 5 and 10 cm kerbs at 5 m/s: first contact within 3 cm of the
//!     geometric distance √(2Rh − h²);
//!   - 5 cm kerb: peak rate of load change at most half of one check's.
//!
//! Never move them to make a run pass. The other checks are the port's own,
//! also written before its first run. The hands-off check with kerbs is in
//! the sandbox's force-feedback harness.

#![allow(clippy::needless_range_loop)]

use skidpad_core::geom::{Quat, Vec3};
use skidpad_core::tire::envelope::{
    TireEnvelope, TireEnvelopeInput, TirePoint, TirePointHit, TIRE_POINTS, TIRE_POINT_ASIDE,
    TIRE_POINT_COUNT,
};
use skidpad_core::vehicle::four_wheel::{WheelContact, WHEEL_COUNT};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};
use skidpad_math as m;

const HOST_DT: f64 = 1.0 / 240.0;
const SUBSTEPS: usize = 4;

const PRESETS: [(&str, &str); 6] = [
    (
        "hatchbackFwd",
        include_str!("../../../packages/presets/src/vehicles/hatchback-fwd.json"),
    ),
    (
        "sportsRwd",
        include_str!("../../../packages/presets/src/vehicles/sports-rwd.json"),
    ),
    (
        "kart",
        include_str!("../../../packages/presets/src/vehicles/kart.json"),
    ),
    (
        "pickup4x4",
        include_str!("../../../packages/presets/src/vehicles/pickup-4x4.json"),
    ),
    (
        "crossoverEv",
        include_str!("../../../packages/presets/src/vehicles/crossover-ev.json"),
    ),
    (
        "openWheeler",
        include_str!("../../../packages/presets/src/vehicles/open-wheeler.json"),
    ),
];
const SPORTS: usize = 1;
const KART: usize = 2;

fn preset(i: usize) -> VehicleDefinition {
    serde_json::from_str(PRESETS[i].1).unwrap()
}

fn car(i: usize, five: bool) -> VehicleDefinition {
    let mut d = preset(i);
    d.tire_contact.five_points = five;
    d
}

type Height = Box<dyn Fn(f64, f64) -> f64>;

/// Ground of height `f(x, y) + gx x + gy y`, cast against by iteration.
struct Ground {
    f: Height,
    gx: f64,
    gy: f64,
}

impl Ground {
    fn level() -> Self {
        Ground {
            f: Box::new(|_, _| 0.0),
            gx: 0.0,
            gy: 0.0,
        }
    }

    fn of(f: impl Fn(f64, f64) -> f64 + 'static) -> Self {
        Ground {
            f: Box::new(f),
            ..Ground::level()
        }
    }

    fn cast(
        &self,
        car: &FourWheelVehicle,
        (origin, dir, length): (Vec3, Vec3, f64),
    ) -> WheelContact {
        let o = car.pos + car.orient.rotate(origin);
        let d = car.orient.rotate(dir);
        if d.z > -0.1 {
            return WheelContact::none();
        }
        let mut t = 0.0;
        for _ in 0..20 {
            let p = o + d * t;
            let level = (self.f)(p.x, p.y);
            t = (level + self.gx * o.x + self.gy * o.y - o.z)
                / (d.z - self.gx * d.x - self.gy * d.y);
        }
        if !(t >= 0.0 && t <= length) {
            return WheelContact::none();
        }
        let n = (1.0 + self.gx * self.gx + self.gy * self.gy).sqrt();
        WheelContact {
            hit: true,
            point: o + d * t,
            normal: Vec3::new(-self.gx / n, -self.gy / n, 1.0 / n),
            surface_velocity: Vec3::ZERO,
            surface_id: 0,
        }
    }

    fn apply(&self, car: &mut FourWheelVehicle) {
        let mut sets = [[WheelContact::none(); TIRE_POINT_COUNT]; WHEEL_COUNT];
        for (i, set) in sets.iter_mut().enumerate() {
            for (p, point) in TIRE_POINTS.iter().enumerate() {
                set[p] = self.cast(car, car.contact_ray(i, *point));
            }
        }
        car.set_contact_points(&sets);
    }
}

/// One host step at the definition's substep rate.
fn step(car: &mut FourWheelVehicle, dt: f64, input: &VehicleInput) {
    let rate = car.definition().simulation.substep_rate_hz;
    let n = ((dt * rate).ceil() as usize).max(1);
    for _ in 0..n {
        car.substep(dt / n as f64, input);
    }
}

/// Steps the car over the ground in 1/240 s host steps of four substeps;
/// `after` runs after every substep.
fn drive(
    car: &mut FourWheelVehicle,
    ground: &Ground,
    input: &VehicleInput,
    seconds: f64,
    mut after: impl FnMut(&FourWheelVehicle),
) {
    let steps = (seconds / HOST_DT).round() as usize;
    for _ in 0..steps {
        ground.apply(car);
        for _ in 0..SUBSTEPS {
            car.substep(HOST_DT / SUBSTEPS as f64, input);
            after(car);
        }
    }
}

fn coast() -> VehicleInput {
    VehicleInput::default()
}

/// Distance from the front hubs to the kerb's face when the leading tire's
/// load first leaves the load on flat ground by 1 %, m.
fn first_contact(c: usize, five: bool, height: f64, speed: f64, start: f64) -> f64 {
    let mut kerbed = FourWheelVehicle::new(car(c, five));
    let mut flat = FourWheelVehicle::new(car(c, five));
    kerbed.reset(start, 0.0, 0.0);
    flat.reset(start, 0.0, 0.0);
    kerbed.set_speed(speed);
    flat.set_speed(speed);
    // The kerb stays put and the start moves, so it falls anywhere between
    // two physics steps.
    let face = speed.signum() * (3.0 + kerbed.definition().chassis.wheelbase);
    let kerb = Ground::of(move |x, _| {
        if (speed > 0.0 && x >= face) || (speed < 0.0 && x <= face) {
            height
        } else {
            0.0
        }
    });
    let level = Ground::level();
    let wheel = if speed > 0.0 { 0 } else { 2 };
    for _ in 0..2000 {
        kerb.apply(&mut kerbed);
        level.apply(&mut flat);
        for _ in 0..SUBSTEPS {
            kerbed.substep(HOST_DT / SUBSTEPS as f64, &coast());
            flat.substep(HOST_DT / SUBSTEPS as f64, &coast());
            let (a, b) = (kerbed.wheels[wheel].load, flat.wheels[wheel].load);
            if (a - b).abs() > 0.01 * b {
                return (face - kerbed.wheels[wheel].hub.x).abs();
            }
        }
    }
    -1.0
}

/// Peak rate of change of the front left tire's load over a kerb, N/s,
/// per substep and over whole host steps.
fn peak_rate(c: usize, five: bool, height: f64, speed: f64, start: f64) -> (f64, f64) {
    let mut v = FourWheelVehicle::new(car(c, five));
    v.reset(start, 0.0, 0.0);
    v.set_speed(speed);
    let kerb = Ground::of(move |x, _| if x >= 3.0 { height } else { 0.0 });
    let (mut sub, mut host) = (0.0f64, 0.0f64);
    let mut last = v.wheels[0].load;
    let mut last_host = last;
    let mut n = 0;
    drive(&mut v, &kerb, &coast(), 3.0 / speed, |car| {
        let load = car.wheels[0].load;
        sub = sub.max((load - last).abs() / (HOST_DT / SUBSTEPS as f64));
        last = load;
        n += 1;
        if n % SUBSTEPS == 0 {
            host = host.max((load - last_host).abs() / HOST_DT);
            last_host = load;
        }
    });
    (sub, host)
}

/// Puts the car on a slope at ride height, rolling along it at `v`.
fn stand_on(car: &mut FourWheelVehicle, g: &Ground, v: f64) {
    let n = Vec3::new(-g.gx, -g.gy, 1.0) * (1.0 / (1.0 + g.gx * g.gx + g.gy * g.gy).sqrt());
    let axis = Vec3::Z.cross(n);
    let s = axis.length();
    let q = if s > 0.0 {
        Quat::from_axis_angle(axis * (1.0 / s), m::asin(s))
    } else {
        Quat::IDENTITY
    };
    car.set_speed(v);
    let cg = car.definition().chassis.cg_height;
    car.begin_host_step(n * cg, q, q.rotate(Vec3::new(v, 0.0, 0.0)), Vec3::ZERO);
}

fn same_bits(a: Vec3, b: Vec3) -> bool {
    a.x.to_bits() == b.x.to_bits()
        && a.y.to_bits() == b.y.to_bits()
        && a.z.to_bits() == b.z.to_bits()
}

// Each preset has a real tire's width, and the side rays stand 0.4 of it
// from the middle.
#[test]
fn width_per_preset() {
    let widths = [
        (0.205, 0.205),
        (0.255, 0.275),
        (0.132, 0.210),
        (0.275, 0.275),
        (0.235, 0.235),
        (0.200, 0.240),
    ];
    for (c, (front, rear)) in widths.iter().enumerate() {
        let v = FourWheelVehicle::new(car(c, true));
        for i in 0..WHEEL_COUNT {
            let gap =
                v.contact_ray(i, TirePoint::Left).0.y - v.contact_ray(i, TirePoint::Right).0.y;
            let want = 2.0 * TIRE_POINT_ASIDE * if i < 2 { front } else { rear };
            assert!((gap - want).abs() < 1e-12, "{}: wheel {i}", PRESETS[c].0);
        }
    }
}

// On for the four road presets, off for the kart and the open-wheeler, as
// Colin approved for the port after driving it.
#[test]
fn on_for_road_presets() {
    for (c, (name, _)) in PRESETS.iter().enumerate() {
        let road = c != KART && *name != "openWheeler";
        assert_eq!(preset(c).tire_contact.five_points, road, "{name}");
    }
}

// Off means one check: passing all five hits changes no bit.
#[test]
fn off_is_bit_identical() {
    for c in 0..PRESETS.len() {
        let off = car(c, false);
        let mut a = FourWheelVehicle::new(off.clone());
        let mut b = FourWheelVehicle::new(off);
        a.set_speed(10.0);
        b.set_speed(10.0);
        let g = Ground::of(|x, _| if x >= 6.0 { 0.03 } else { 0.0 });
        let input = VehicleInput {
            steer: 0.1,
            ..VehicleInput::default()
        };
        for k in 0..480 {
            g.apply(&mut a);
            for i in 0..WHEEL_COUNT {
                b.contacts[i] = g.cast(&b, b.contact_ray(i, TirePoint::Centre));
            }
            step(&mut a, HOST_DT, &input);
            step(&mut b, HOST_DT, &input);
            assert!(
                same_bits(a.pos, b.pos) && same_bits(a.vel, b.vel),
                "{} step {k}",
                PRESETS[c].0
            );
        }
    }
}

// Approved limit: load within 0.1 % on flat and evenly sloped ground, while
// driving with changing steer, brake and throttle.
#[test]
fn plane_matches_one_check() {
    let slopes = [
        (0.0, 0.0),
        (0.08, 0.0),
        (-0.2, 0.0),
        (0.0, 0.08),
        (0.1, -0.1),
    ];
    for c in 0..PRESETS.len() {
        let mut worst = 0.0f64;
        for (gx, gy) in slopes {
            let g = Ground {
                gx,
                gy,
                ..Ground::level()
            };
            let mut one = FourWheelVehicle::new(car(c, false));
            let mut five = FourWheelVehicle::new(car(c, true));
            stand_on(&mut one, &g, 8.0);
            stand_on(&mut five, &g, 8.0);
            for k in 0..720 {
                let t = k as f64 * HOST_DT;
                let input = VehicleInput {
                    steer: 0.3 * m::sin(t * 3.0),
                    throttle: if k < 360 { 0.4 } else { 0.0 },
                    brake: if k >= 480 { 0.3 } else { 0.0 },
                    gear: 1.0,
                    ..VehicleInput::default()
                };
                g.apply(&mut one);
                g.apply(&mut five);
                step(&mut one, HOST_DT, &input);
                step(&mut five, HOST_DT, &input);
                for i in 0..WHEEL_COUNT {
                    let r = one.wheels[i].load.max(0.1 * one.geometry()[i].static_load);
                    worst = worst.max((five.wheels[i].load - one.wheels[i].load).abs() / r);
                }
            }
        }
        println!(
            "{:12} worst load difference on planes {:.2e} %",
            PRESETS[c].0,
            100.0 * worst
        );
        assert!(worst <= 0.001, "{}", PRESETS[c].0);
    }
}

// Approved limit: first contact within 3 cm of √(2Rh − h²) at 5 m/s,
// wherever the kerb falls between physics steps. The kart is left out:
// these kerbs are 0.4 and 0.8 of its radius, beyond what the fore and aft
// rays are placed for (0.34).
#[test]
fn kerb_is_met_where_the_tire_touches_it() {
    for c in 0..PRESETS.len() {
        if c == KART {
            continue;
        }
        let r = FourWheelVehicle::new(car(c, true)).geometry()[0].radius;
        for h in [0.05, 0.10] {
            let exact = (2.0 * r * h - h * h).sqrt();
            let (mut lo, mut hi) = (1e9f64, -1e9f64);
            for k in 0..10 {
                let d = first_contact(c, true, h, 5.0, 0.1 * k as f64 * 5.0 * HOST_DT);
                lo = lo.min(d);
                hi = hi.max(d);
            }
            println!(
                "{:12} {:2.0} cm kerb: contact {:.1} to {:.1} cm ahead, geometry {:.1} (one check {:.1})",
                PRESETS[c].0,
                100.0 * h,
                100.0 * lo,
                100.0 * hi,
                100.0 * exact,
                100.0 * first_contact(c, false, h, 5.0, 0.0)
            );
            assert!((lo - exact).abs() <= 0.03, "{} {h}", PRESETS[c].0);
            assert!((hi - exact).abs() <= 0.03, "{} {h}", PRESETS[c].0);
        }
    }
}

// Approved limit: peak rate of load change on a 5 cm kerb at most half of
// one check's at 5 m/s, wherever the kerb falls between steps, per substep
// and per physics step.
#[test]
fn kerb_load_rate_halved() {
    for c in 0..PRESETS.len() {
        if c == KART {
            continue;
        }
        let (mut sub, mut host) = (0.0f64, 0.0f64);
        for k in 0..10 {
            let start = 0.1 * k as f64 * 5.0 * HOST_DT;
            let one = peak_rate(c, false, 0.05, 5.0, start);
            let five = peak_rate(c, true, 0.05, 5.0, start);
            sub = sub.max(five.0 / one.0);
            host = host.max(five.1 / one.1);
        }
        println!(
            "{:12} 5 cm kerb, peak load rate against one check: {sub:.2} per substep, {host:.2} per physics step",
            PRESETS[c].0
        );
        assert!(sub <= 0.5 && host <= 0.5, "{}", PRESETS[c].0);
    }
}

// Reversing meets the kerb with the rear tires the same way (own limit: the
// same 3 cm).
#[test]
fn kerb_in_reverse() {
    let r = FourWheelVehicle::new(car(SPORTS, true)).geometry()[2].radius;
    let exact = (2.0 * r * 0.05 - 0.05f64 * 0.05).sqrt();
    let d = first_contact(SPORTS, true, 0.05, -5.0, 0.0);
    println!(
        "reverse: contact {:.1} cm, geometry {:.1}",
        100.0 * d,
        100.0 * exact
    );
    assert!((d - exact).abs() <= 0.03);
}

// The slope is the rate at which the ground presses the tire as it rolls,
// so the horizontal force does the same work as the vertical one and an
// edge makes or loses no energy by itself. Checked by differences, over an
// edge passing from ahead to behind.
#[test]
fn slope_matches_the_rise() {
    for h in [0.02, 0.05, 0.10] {
        let mut e = TireEnvelope::default();
        let mut hits = [TirePointHit {
            hit: true,
            ..TirePointHit::default()
        }; TIRE_POINT_COUNT];
        hits[1].point = Vec3::new(0.0, 0.0, h);
        e.update(&hits, TirePoint::Ahead, 0.33);
        let (mut worst, mut rolled) = (0.0f64, 0);
        let mut x = -0.28;
        while x <= 0.28 {
            let at = |base: f64| {
                e.evaluate(&TireEnvelopeInput {
                    base: Vec3::new(base, 0.0, 0.0),
                    normal: Vec3::Z,
                    incidence: 1.0,
                    up: Vec3::Z,
                    forward: Vec3::new(1.0, 0.0, 0.0),
                    left: Vec3::new(0.0, 1.0, 0.0),
                    radius: 0.33,
                    width: 0.2,
                    deflection: 0.015,
                })
            };
            let dx = 1e-6;
            let (a, b, mid) = (at(x - dx), at(x + dx), at(x));
            x += 0.001;
            if !a.changed || !b.changed {
                continue;
            }
            rolled += 1;
            worst = worst.max(((b.deflection - a.deflection) / (2.0 * dx) - mid.climb).abs());
            worst = worst.max((mid.climb - mid.slope).abs());
        }
        assert!(rolled > 100, "{h}: {rolled}");
        assert!(worst < 1e-6, "{h}: {worst}");
    }
}

// What a crossing costs a coasting car. One check lifts the wheel onto the
// block with no horizontal force, so the climb is free; five make the car
// pay for it, and the dampers keep part. Never may it gain speed.
#[test]
fn crossing_a_block_never_speeds_the_car_up() {
    for v in [3.0, 10.0, 25.0] {
        let mut speed = [0.0; 3];
        for (run, s) in speed.iter_mut().enumerate() {
            let mut c = FourWheelVehicle::new(car(SPORTS, run > 0));
            c.set_speed(v);
            let g = if run < 2 {
                Ground::of(|x, _| if (4.0..5.0).contains(&x) { 0.05 } else { 0.0 })
            } else {
                Ground::level()
            };
            let input = VehicleInput {
                clutch: 1.0,
                ..VehicleInput::default()
            };
            drive(&mut c, &g, &input, 10.0 / v + 1.0, |_| {});
            *s = c.vx();
        }
        println!(
            "{v:4.1} m/s over a 5 cm block: one check {:.3}, five {:.3}, flat road {:.3} m/s",
            speed[0], speed[1], speed[2]
        );
        assert!(speed[1] <= speed[2] + 1e-6);
        assert!(speed[1] > 0.0);
    }
}

// Standing with the left tires' outer edge on a 1 cm ledge: that strip
// takes more, so the load acts further out and, by the moment about the
// car's middle, is smaller than the right's by the ratio of the arms
// (within 1 %).
#[test]
fn tread_edge_on_a_ledge() {
    let d = car(SPORTS, true);
    let mut c = FourWheelVehicle::new(d.clone());
    let y = c.geometry()[0].ray_origin.y;
    let y_rear = c.geometry()[2].ray_origin.y;
    let g = Ground::of(move |_, at| if at > y + 0.05 { 0.01 } else { 0.0 });
    drive(&mut c, &g, &coast(), 4.0, |_| {});
    let w = &c.wheels;
    println!(
        "ledge: load {:.0} N (right {:.0}), shift {:.1} mm, speed {:.2e} m/s",
        w[0].load,
        w[1].load,
        1000.0 * w[0].envelope.shift,
        c.vel.length()
    );
    assert!(
        w[0].envelope.shift > 0.0 && w[0].envelope.shift < TIRE_POINT_ASIDE * d.axles[0].tire_width
    );
    let left = w[0].load * (y + w[0].envelope.shift) + w[2].load * (y_rear + w[2].envelope.shift);
    let right = w[1].load * y + w[3].load * y_rear;
    assert!((left - right).abs() <= 0.01 * right, "{left} vs {right}");
    assert!(c.vel.length() < 1e-3);
}

// A kerb on the left kicks the wheel as the same kerb on the right does,
// mirrored, and nothing else about the car differs.
#[test]
fn left_and_right_mirror() {
    let mut l = FourWheelVehicle::new(car(SPORTS, true));
    let mut r = FourWheelVehicle::new(car(SPORTS, true));
    l.set_speed(10.0);
    r.set_speed(10.0);
    let left = Ground::of(|x, y| {
        if y > 0.0 && (4.0..6.0).contains(&x) {
            0.05
        } else {
            0.0
        }
    });
    let right = Ground::of(|x, y| {
        if y < 0.0 && (4.0..6.0).contains(&x) {
            0.05
        } else {
            0.0
        }
    });
    let (mut worst, mut kick) = (0.0f64, 0.0f64);
    for _ in 0..480 {
        left.apply(&mut l);
        right.apply(&mut r);
        step(&mut l, HOST_DT, &coast());
        step(&mut r, HOST_DT, &coast());
        worst = worst.max((l.steering_torque + r.steering_torque).abs());
        worst = worst.max((l.yaw_rate() + r.yaw_rate()).abs());
        kick = kick.max(l.steering_torque.abs());
    }
    println!("one-sided 5 cm kerb at 10 m/s: hand-wheel torque peaks at {kick:.1} N·m");
    assert!(worst < 1e-6, "{worst}");
    assert!(kick > 0.0);
}

// Stability: any mix of steps, holes and slopes, at walking pace to
// motorway speed and at 30 to 240 physics steps a second, stays finite and
// bounded. (The port checks the divergence guard's recoveries; the guard
// lives in the world here, so this checks what it would catch.)
#[test]
fn rough_ground_never_diverges() {
    for c in 0..PRESETS.len() {
        for v in [1.0, 10.0, 35.0] {
            for hz in [30.0, 60.0, 240.0] {
                let mut car_ = FourWheelVehicle::new(car(c, true));
                car_.set_speed(v);
                let g = Ground::of(|x, y| {
                    let cell = (x / 0.7).floor() as i64 * 7 + (y / 0.4).floor() as i64 * 13;
                    0.03 * ((cell.rem_euclid(5)) - 2) as f64
                });
                for k in 0..(5.0 * hz) as usize {
                    let input = VehicleInput {
                        throttle: 0.3,
                        gear: 1.0,
                        steer: 0.2 * m::sin(k as f64 / hz * 2.0),
                        ..VehicleInput::default()
                    };
                    g.apply(&mut car_);
                    step(&mut car_, 1.0 / hz, &input);
                }
                let ok = car_.pos.is_finite()
                    && car_.vel.is_finite()
                    && car_.vel.length() < 60.0
                    && car_.omega.length() < 20.0
                    && car_
                        .wheels
                        .iter()
                        .all(|w| w.omega.is_finite() && w.omega.abs() < 400.0);
                assert!(ok, "{} at {v} m/s, {hz} Hz", PRESETS[c].0);
            }
        }
    }
}
