//! A wheel driven into the face of a step (ADR-0062). On 2026-12-31 a car in
//! a game on this engine came back on over a hidden 0.9 m step beside the
//! road, and one tire pushed it up with 620 kN. The limits were set before
//! the fix: with five road checks a tire takes at most 1.5 times what it
//! takes with one, and is never pressed in further than its own radius. The
//! second is not asked of the kart: its 0.14 m wheels are lower than the
//! step, and are pressed in 0.16 m with one check too.

#![allow(clippy::needless_range_loop)]

use skidpad_core::geom::Vec3;
use skidpad_core::tire::envelope::{
    TireEnvelope, TireEnvelopeInput, TirePoint, TirePointHit, TIRE_POINTS, TIRE_POINT_COUNT,
};
use skidpad_core::vehicle::four_wheel::{WheelContact, WHEEL_COUNT};
use skidpad_core::vehicle::FourWheelVehicle;
use skidpad_core::{VehicleDefinition, VehicleInput};
use skidpad_math as m;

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

/// Level ground that rises by `height` over a run of `run` metres along (`ux`, `uy`).
struct Step {
    ux: f64,
    uy: f64,
    at: f64,
    run: f64,
    height: f64,
}
impl Step {
    fn cast(
        &self,
        car: &FourWheelVehicle,
        (origin, dir, length): (Vec3, Vec3, f64),
    ) -> WheelContact {
        let o = car.pos + car.orient.rotate(origin);
        let d = car.orient.rotate(dir);
        let (s0, ds) = (
            o.x * self.ux + o.y * self.uy - self.at,
            d.x * self.ux + d.y * self.uy,
        );
        let planes = [
            (0.0, 0.0, f64::NEG_INFINITY, 0.0),
            (0.0, self.height / self.run, 0.0, self.run),
            (self.height, 0.0, self.run, f64::INFINITY),
        ];
        let mut best = WheelContact::none();
        let mut bt = length;
        for (h, g, lo, hi) in planes {
            let t = (h + g * s0 - o.z) / (d.z - g * ds);
            let s = s0 + ds * t;
            if t >= 0.0 && t <= bt && s >= lo && s <= hi && d.z - g * ds < 0.0 {
                bt = t;
                let n = (1.0 + g * g).sqrt();
                best = WheelContact {
                    hit: true,
                    point: o + d * t,
                    normal: Vec3::new(-g * self.ux / n, -g * self.uy / n, 1.0 / n),
                    surface_velocity: Vec3::ZERO,
                    surface_id: 0,
                };
            }
        }
        best
    }
}

/// The most any tire carries, N, and is pressed in, m, going over a step at eight places between two physics steps.
fn worst(json: &str, five: bool, degrees: f64, speed: f64, run: f64) -> (f64, f64) {
    let (mut load, mut pressed) = (0.0f64, 0.0f64);
    for k in 0..8 {
        let mut def: VehicleDefinition = serde_json::from_str(json).unwrap();
        def.tire_contact.five_points = five;
        let mut car = FourWheelVehicle::new(def);
        car.reset(0.0, 0.0, 0.0);
        car.set_speed(speed);
        let (uy, ux) = (m::cos(degrees.to_radians()), m::sin(degrees.to_radians()));
        let step = Step {
            ux,
            uy,
            at: 3.0 + 0.013 * k as f64,
            run,
            height: 0.3,
        };
        // Long enough for the first meeting. After it the two cars go different ways.
        for _ in 0..360 {
            let mut sets = [[WheelContact::none(); TIRE_POINT_COUNT]; WHEEL_COUNT];
            for i in 0..WHEEL_COUNT {
                for (p, point) in TIRE_POINTS.iter().enumerate() {
                    sets[i][p] = step.cast(&car, car.contact_ray(i, *point));
                }
            }
            car.set_contact_points(&sets);
            for _ in 0..4 {
                car.substep(1.0 / 960.0, &VehicleInput::default());
                for w in &car.wheels {
                    load = load.max(w.load);
                    pressed = pressed.max(w.tire_deflection);
                }
            }
        }
    }
    (load, pressed)
}

#[test]
fn a_step_face_loads_five_checks_no_more_than_one() {
    let mut bad = Vec::new();
    for (name, json) in PRESETS {
        let def: VehicleDefinition = serde_json::from_str(json).unwrap();
        let radius = def.axles[0]
            .tire
            .unloaded_radius()
            .max(def.axles[1].tire.unloaded_radius());
        for (degrees, speed) in [(20.0, 6.0), (40.0, 11.0), (90.0, 11.0)] {
            for run in [0.09, 0.3] {
                let (one, _) = worst(json, false, degrees, speed, run);
                let (five, pressed) = worst(json, true, degrees, speed, run);
                println!("{name} {degrees} deg, {speed} m/s, run {run}: {one:.0} N, five {five:.0} N, pressed {pressed:.3} m");
                if five > 1.5 * one || (name != "kart" && pressed > radius) {
                    bad.push(format!(
                        "{name} {degrees} {run}: {one:.0} N, {five:.0} N, {pressed:.2} m"
                    ));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

// The hub's ray lands on the face, the ray behind on the level ground at its
// foot. That ground lies 0.7 m over the face's plane, and under the hub's hit.
#[test]
fn ground_at_the_foot_of_a_face_does_not_lift_the_tire() {
    let g = 0.3f64 / 0.09;
    let n = (1.0 + g * g).sqrt();
    let hit = |x: f64, z: f64, normal: Vec3| TirePointHit {
        hit: true,
        moving: false,
        point: Vec3::new(x, 0.0, z),
        normal,
    };
    let face = Vec3::new(-g / n, 0.0, 1.0 / n);
    let mut hits = [hit(0.045, 0.15, face); TIRE_POINT_COUNT];
    hits[TirePoint::Ahead as usize] = hit(0.3, 0.3, Vec3::Z);
    hits[TirePoint::Behind as usize] = hit(-0.2, 0.0, Vec3::Z);
    let mut e = TireEnvelope::default();
    e.update(&hits, TirePoint::Ahead, 0.33);
    let r = e.evaluate(&TireEnvelopeInput {
        base: hits[0].point,
        normal: face,
        incidence: face.z,
        up: Vec3::Z,
        forward: Vec3::new(1.0 / n, 0.0, g / n),
        left: Vec3::new(0.0, 1.0, 0.0),
        radius: 0.33,
        width: 0.2,
        deflection: 0.1,
    });
    assert!(r.rise < 1e-9 && (r.deflection - 0.1).abs() < 1e-9, "{r:?}");
}
