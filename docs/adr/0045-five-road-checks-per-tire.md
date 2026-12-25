# ADR-0045: Five road checks per tire

- Status: Proposed
- Date: 2026-12-25
- Ported from the C++ port of this core (Contact Patch ADR-0022). There the
  owner approved the plan, its order and its pass limits on 2026-12-21,
  drove it the same day, and approved it on by default for the four road
  presets.
- Builds on ADR-0002 (host contract), ADR-0009 (raycast struts), ADR-0028
  (unsprung mass), ADR-0036 (road texture) and ADR-0043 (grip by surface).

## Context

One ray under each hub finds the road, so a kerb is felt only when the hub
is over its edge, and then all at once. A 0.33 m tire meets a 5 cm kerb
17.5 cm earlier than that.

## Decision

- **Five rays a wheel** when `tireContact.fivePoints` is on: under the hub,
  0.75 radii ahead and behind, and 0.4 tire widths to each side. They follow
  the wheel's steer angle, so a host asks for them each step
  (`World.contactRays`). The outer rays are longer than the centre's so they
  keep the ground at full droop on a slope.
- **The leading ray's hits are remembered,** 32 per wheel in the world,
  with both sides of any step over 5 mm. Fixed rays alone cannot tell where
  between them a kerb begins.
- **A circle of the tire's radius rolls over those points.** A point `a`
  ahead and `h` above the ground under the hub lifts the tire by
  `h − (R − √(R² − a²))`; the highest lift counts. This is a one-circle
  reduction \[DERIVED\] of the tandem-cam model (Schmeitz, TU Delft 2004;
  Pacejka, _Tire and Vehicle Dynamics_, ch. 10). On any single plane the
  result is exactly one ray's.
- **The tread is three strips,** a quarter, a half and a quarter of the
  stiffness \[DERIVED: trapezoid rule\]. An edge strip stands on what its
  own ray found, or hangs, so the load moves across the tread. Each strip's
  surface counts by the load it carries (Contact Patch ADR-0023; not ported
  with ADR-0043 because it needed these rays).
- **An edge pushes back,** `Fx = −Fz · a / √(R² − a²)`, which does the same
  work as the lift, so the edge makes no energy. It turns the kingpin with
  the axis's offset at hub height, as the road texture does (ADR-0036).
  _Departure from the port:_ the force joins the tire force at the contact,
  as the texture's does here, where the port applies it at the hub.
- **The host contract grows, compatibly.** The host-sync record gains a
  block after the four centre contacts: a flag, then each wheel's four
  other hits. `World.writeWheelContactPoint` writes them and
  `commitContactPoints` sets the flag, which the core clears once read. A
  step without it uses one check per tire, so a host that casts one ray
  works as before whatever the definition says. The Rapier and Jolt hosts
  cast all five by default (`fivePoints: false` to cast one). ABI unchanged.
- **Tire widths per preset** (`axles[].tireWidth`, default 0.225 m), each a
  real tire of the class (`docs/validation/tire-contact-points.md`).
- **On in the four road presets,** off for the kart and the open-wheeler.
  The built-in flat ground never needs it.

## Consequences

- Off, or under a host that casts one ray, every result is bit for bit the
  same; goldens, laps and the benchmark are unchanged.
- The approved limits all pass, with the port's numbers to the printed
  digit (`docs/validation/tire-contact-points.md`).
- Kerbs reach the steering harder: on Rapier ground a one-sided 5 cm block
  moves a released wheel up to 18.5° (sports car, 30 km/h; 14° with one
  ray), and the wheel is always still again at the end.
- Kerbs now slow the car: one ray lifted a wheel onto a kerb for free.
- The remembered ground is not in the snapshot; a restore starts it afresh,
  so a restored run near a kerb can differ from the original for a wheel's
  length. Hits on moving surfaces are not remembered.
- Not modelled: sidewall contact with a kerb hit from the side, and tread
  flexibility.
