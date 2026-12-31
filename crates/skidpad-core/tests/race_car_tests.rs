//! What changes on a car while it drives (ADR-0057) and the slipstream
//! (ADR-0058). The limits below were set before the code was written:
//!
//! - no extra mass, and a slipstream with nobody to follow: bit for bit as
//!   without;
//! - a loaded car parked: its tires carry the weight within 0.5 %, and it
//!   sits lower by the load over its springs within 5 %;
//! - tires changed on a moving car: nothing else in its state moves;
//! - the slipstream against the published figures it is fitted to: within
//!   0.03 (drag at 1, 2 and 3 car lengths; downforce at 10 and 20 m).

use skidpad_core::definition::VehicleModelKind;
use skidpad_core::snapshot::Snapshottable;
use skidpad_core::telemetry as t;
use skidpad_core::tire::{thermal, wear};
use skidpad_core::vehicle::slipstream;
use skidpad_core::world::{Lod, TireChange, World};
use skidpad_core::{VehicleDefinition, VehicleInput, GRAVITY};

fn sports() -> VehicleDefinition {
    let mut d: VehicleDefinition = serde_json::from_str(include_str!(
        "../../../packages/presets/src/vehicles/sports-rwd.json"
    ))
    .unwrap();
    d.tire_heat.enabled = true;
    d.tire_wear.enabled = true;
    d
}

fn winged() -> VehicleDefinition {
    serde_json::from_str(include_str!(
        "../../../packages/presets/src/vehicles/open-wheeler.json"
    ))
    .unwrap()
}

fn throttle(x: f64) -> VehicleInput {
    VehicleInput {
        gear: 3.0,
        throttle: x,
        steer: 0.05,
        ..VehicleInput::default()
    }
}

fn run(w: &mut World, steps: usize) {
    for _ in 0..steps {
        w.step(1.0 / 60.0);
    }
}

#[test]
fn no_extra_mass_is_bit_for_bit_the_same() {
    let hash = |touch: bool| {
        let mut w = World::new(1);
        w.add_vehicle(sports()).unwrap();
        if touch {
            w.set_extra_mass(0, 80.0).unwrap();
            w.set_extra_mass(0, 0.0).unwrap();
            w.set_slipstream(true);
        }
        w.set_input(0, throttle(0.8)).unwrap();
        run(&mut w, 300);
        w.state_hash(0).unwrap()
    };
    assert_eq!(hash(false), hash(true));
}

#[test]
fn a_loaded_car_weighs_more_and_sits_lower() {
    for extra in [-100.0, 150.0] {
        let d = sports();
        let mut w = World::new(1);
        w.add_vehicle(d.clone()).unwrap();
        run(&mut w, 300);
        let z = w.telemetry_of(0)[t::POS_Z];
        w.set_extra_mass(0, extra).unwrap();
        run(&mut w, 600);
        let rec = w.telemetry_of(0);
        let weight = (d.chassis.mass + extra) * GRAVITY;
        let load = rec[t::LOAD_F] + rec[t::LOAD_R];
        assert!((load / weight - 1.0).abs() < 0.005, "{load} N of {weight}");
        assert_eq!(rec[t::EXTRA_MASS], extra);
        // Each end drops by its share of the load over its two springs, and
        // the tires' own when they have any give.
        let c = &d.chassis;
        let b = c.wheelbase - c.cg_to_front_axle;
        let share = [b / c.wheelbase, c.cg_to_front_axle / c.wheelbase];
        let drop: Vec<f64> = (0..2)
            .map(|a| {
                let s = &d.axles[a].suspension;
                let mut give = 1.0 / s.spring_rate;
                if s.unsprung_mass > 0.0 {
                    give += 1.0 / d.axles[a].tire.vertical_rates().0;
                }
                extra * GRAVITY * share[a] * give / 2.0
            })
            .collect();
        let want = drop[0] * share[0] + drop[1] * share[1];
        let got = z - rec[t::POS_Z];
        assert!((got / want - 1.0).abs() < 0.05, "{got} m, expected {want}");
    }
}

#[test]
fn extra_mass_outlasts_a_reset_a_definition_and_a_level_of_detail() {
    let d = sports();
    let weight = (d.chassis.mass + 100.0) * GRAVITY;
    let mut w = World::new(1);
    w.add_vehicle(d.clone()).unwrap();
    w.set_extra_mass(0, 100.0).unwrap();
    let heavy = |w: &mut World| {
        run(w, 400);
        let rec = w.telemetry_of(0);
        let load = rec[t::LOAD_F] + rec[t::LOAD_R];
        assert!((load / weight - 1.0).abs() < 0.005, "{load} N of {weight}");
    };
    w.reset_vehicle(0, 0.0, 0.0, 0.0).unwrap();
    heavy(&mut w);
    w.set_definition(0, d).unwrap();
    heavy(&mut w);
    w.set_lod(0, Lod::SingleTrack, 0.0).unwrap();
    heavy(&mut w);
    w.set_lod(0, Lod::Full, 0.0).unwrap();
    heavy(&mut w);
}

#[test]
fn extra_mass_has_limits() {
    let mut w = World::new(1);
    let d = sports();
    let m = d.chassis.mass;
    w.add_vehicle(d).unwrap();
    for bad in [f64::NAN, f64::INFINITY, -0.51 * m, 1.01 * m] {
        assert!(w.set_extra_mass(0, bad).is_err(), "{bad} kg");
    }
    assert!(w.set_extra_mass(1, 0.0).is_err());
    assert_eq!(w.telemetry_of(0)[t::EXTRA_MASS], 0.0);
}

#[test]
fn tires_change_on_a_moving_car_and_nothing_else_does() {
    let mut w = World::new(1);
    let d = sports();
    w.add_vehicle(d.clone()).unwrap();
    w.set_input(0, throttle(0.8)).unwrap();
    run(&mut w, 300);
    let state = |w: &World| {
        let v = &w.vehicle(0).unwrap().model;
        let mut s = vec![0.0; v.state_len()];
        v.write_state(&mut s);
        s
    };
    let before = state(&w);
    let old = w.telemetry_of(0).to_vec();
    let new = TireChange {
        worn: Some(0.5),
        tread_c: Some(70.0),
        carcass_c: Some(60.0),
    };
    w.set_tire(0, 1, new).unwrap();
    let rec = w.telemetry_of(0);
    assert_eq!(rec[t::TIRE_WEAR_FL + 1], 0.5);
    assert_eq!(rec[t::TREAD_TEMP_FL + 1], 70.0);
    assert_eq!(rec[t::CARCASS_TEMP_FL + 1], 60.0);
    // The pressure follows the inside air, which comes with the carcass.
    let p = thermal::pressure(&d.axles[0].thermal, d.tire_heat.ambient_c, 60.0);
    assert_eq!(rec[t::TIRE_PRESSURE_FL + 1], p);
    for wheel in [0, 2, 3] {
        for ch in [t::TIRE_WEAR_FL, t::TREAD_TEMP_FL, t::CARCASS_TEMP_FL] {
            assert_eq!(rec[ch + wheel], old[ch + wheel]);
        }
    }
    // Wear one, and tread, carcass and air: four values.
    let changed = before.iter().zip(state(&w)).filter(|(a, b)| **a != *b);
    assert_eq!(changed.count(), 4);
    // What is left out stays.
    let only = TireChange {
        worn: Some(0.0),
        ..TireChange::default()
    };
    w.set_tire(0, 1, only).unwrap();
    assert_eq!(w.telemetry_of(0)[t::TIRE_WEAR_FL + 1], 0.0);
    assert_eq!(w.telemetry_of(0)[t::TREAD_TEMP_FL + 1], 70.0);
}

#[test]
fn a_tire_change_needs_a_tire_that_has_it() {
    let worn = TireChange {
        worn: Some(0.1),
        ..TireChange::default()
    };
    let warm = TireChange {
        tread_c: Some(50.0),
        ..TireChange::default()
    };
    let mut w = World::new(2);
    let mut d = sports();
    w.add_vehicle(d.clone()).unwrap();
    d.tire_heat.enabled = false;
    d.tire_wear.enabled = false;
    w.add_vehicle(d).unwrap();
    assert!(w.set_tire(1, 0, worn).is_err());
    assert!(w.set_tire(1, 0, warm).is_err());
    assert!(w.set_tire(0, 4, worn).is_err());
    let bad = |worn, tread_c| TireChange {
        worn,
        tread_c,
        carcass_c: None,
    };
    for c in [
        bad(Some(1.1), None),
        bad(Some(-0.1), None),
        bad(None, Some(f64::NAN)),
        bad(None, Some(400.0)),
    ] {
        assert!(w.set_tire(0, 0, c).is_err());
    }
    w.set_lod(0, Lod::SingleTrack, 0.0).unwrap();
    assert!(w.set_tire(0, 0, worn).is_err());
}

#[test]
fn the_grip_channel_is_what_heat_and_wear_leave() {
    let d = sports();
    let mut w = World::new(1);
    w.add_vehicle(d.clone()).unwrap();
    let change = TireChange {
        worn: Some(0.7),
        tread_c: Some(d.axles[1].thermal.warm_tread_c + 40.0),
        carcass_c: None,
    };
    w.set_tire(0, 3, change).unwrap();
    let th = &d.axles[1].thermal;
    let state = thermal::TireThermalState {
        tread_c: th.warm_tread_c + 40.0,
        carcass_c: th.warm_carcass_c,
        gas_c: th.warm_carcass_c,
    };
    let want =
        thermal::effects_at(th, &d.tire_heat, &state).grip * wear::grip(&d.axles[1].wear, 0.7);
    let got = w.telemetry_of(0)[t::TIRE_GRIP_FL + 3];
    assert!((got - want).abs() < 1e-12, "{got}, expected {want}");
    assert!(got < 0.95);
    // The tires as defined read 1 with both off.
    let mut plain = sports();
    plain.tire_heat.enabled = false;
    plain.tire_wear.enabled = false;
    let mut w = World::new(1);
    w.add_vehicle(plain).unwrap();
    run(&mut w, 10);
    assert_eq!(w.telemetry_of(0)[t::TIRE_GRIP_FL], 1.0);
}

/// The follower's slipstream channels with a car `ahead` m in front of it,
/// middle to middle, and `across` m to its left, both at their speeds.
fn follow(
    d: &VehicleDefinition,
    ahead: f64,
    across: f64,
    lead: f64,
    own: f64,
    first: bool,
) -> [f64; 4] {
    let mut w = World::new(2);
    let (l, f) = if first { (0, 1) } else { (1, 0) };
    w.add_vehicle(d.clone()).unwrap();
    w.add_vehicle(d.clone()).unwrap();
    w.set_slipstream(true);
    w.reset_vehicle(l, ahead, across, 0.0).unwrap();
    w.vehicle_mut(l).unwrap().model.set_speed(lead);
    w.vehicle_mut(f).unwrap().model.set_speed(own);
    w.step(1.0 / 240.0);
    let rec = w.telemetry_of(f);
    let leader = w.telemetry_of(l);
    assert_eq!(
        leader[t::SLIPSTREAM_DRAG],
        0.0,
        "the car ahead feels nothing"
    );
    [
        rec[t::SLIPSTREAM_DRAG],
        rec[t::SLIPSTREAM_LIFT],
        rec[t::DRAG_FORCE],
        rec[t::AERO_LIFT_R],
    ]
}

#[test]
fn the_slipstream_matches_the_published_figures() {
    let d = winged();
    let length = slipstream::car_length(&d);
    for (gap, drag) in [(1.0, 0.22), (2.0, 0.15), (3.0, 0.14)] {
        let got = follow(&d, (1.0 + gap) * length, 0.0, 50.0, 50.0, true)[0];
        println!("drag at {gap} lengths: {got:.3}, published {drag}");
        assert!((got - drag).abs() < 0.03);
    }
    // Nose to nose, a 5.6 m car.
    for (metres, lift) in [(10.0, 0.47), (20.0, 0.35)] {
        let got = follow(&d, metres / 5.6 * length, 0.0, 50.0, 50.0, true)[1];
        println!("downforce at {metres} m: {got:.3}, published {lift}");
        assert!((got - lift).abs() < 0.03);
    }
}

#[test]
fn the_slipstream_scales_the_forces_whichever_car_came_first() {
    let d = winged();
    let near = follow(&d, 9.0, 0.0, 50.0, 50.0, true);
    let alone = follow(&d, 9.0, 30.0, 50.0, 50.0, true);
    assert_eq!(alone[0], 0.0);
    assert!((near[2] / alone[2] - (1.0 - near[0])).abs() < 1e-3);
    assert!((near[3] / alone[3] - (1.0 - near[1])).abs() < 1e-3);
    assert_eq!(near, follow(&d, 9.0, 0.0, 50.0, 50.0, false));
}

#[test]
fn only_a_car_ahead_going_the_same_way_gives_a_slipstream() {
    let d = winged();
    let drag = |ahead, across, lead, own| follow(&d, ahead, across, lead, own, true)[0];
    assert_eq!(drag(9.0, 2.5, 50.0, 50.0), 0.0, "beside its path");
    assert_eq!(drag(9.0, 0.0, 0.0, 50.0), 0.0, "parked");
    assert_eq!(drag(9.0, 0.0, -40.0, 50.0), 0.0, "oncoming");
    assert_eq!(drag(400.0, 0.0, 50.0, 50.0), 0.0, "far away");
    let full = drag(9.0, 0.0, 50.0, 50.0);
    let half = drag(9.0, 0.9, 50.0, 50.0);
    assert!(half > 0.0 && half < full);
    // It fades out without a step anywhere.
    let mut last = drag(10.0, 0.0, 50.0, 50.0);
    for i in 101..1500 {
        let now = drag(i as f64 / 10.0, 0.0, 50.0, 50.0);
        assert!(now <= last && last - now < 0.01, "a step at {i} dm");
        last = now;
    }
    assert_eq!(last, 0.0);
}

#[test]
fn the_single_track_model_has_the_slipstream_too() {
    let mut d = winged();
    d.simulation.model = VehicleModelKind::SingleTrack;
    let r = follow(&d, 9.0, 0.0, 50.0, 50.0, true);
    let alone = follow(&d, 9.0, 30.0, 50.0, 50.0, true);
    assert!(r[0] > 0.1 && r[1] > 0.3);
    assert!((r[2] / alone[2] - (1.0 - r[0])).abs() < 1e-3);
}
