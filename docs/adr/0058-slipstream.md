# ADR-0058: Slipstream

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0015 (aero lift and drag height).

## Context

A car close behind another drives in slower air. It has less drag, which is
how cars overtake on a straight, and less downforce, which is why they cannot
follow in a corner. Each car's aero in the core knew only its own speed.
Skidpad Sim pushed the following car with a force of its own. That gave less
drag but no loss of downforce, and telemetry did not show it.

## Decision

**With `World.setSlipstream(true)`, a car in the wake of another in the same
world loses a share of its drag and a share of its lift or downforce.** Off by
default.

`share = most · e^(−gap / fade) · end · side · speed`

| Term    | Meaning                                                                  | Source                       |
| ------- | ------------------------------------------------------------------------ | ---------------------------- |
| `most`  | `aero.slipstreamDragLoss`, `aero.slipstreamLiftLoss`                     | fit below                    |
| `gap`   | nose of the follower to the tail of the leader, in lengths of the leader |                              |
| `fade`  | 3.6 lengths for drag, 6.1 for downforce                                  | fit below                    |
| `end`   | 1 up to 12 lengths, then down to 0 at 24                                 | **[DERIVED]**                |
| `side`  | 1 in line, down to 0 where the cars no longer overlap; height counts too | **[DERIVED]**                |
| `speed` | the leader's speed along the follower's path over the follower's, max. 1 | **[DERIVED]**, 0 below 1 m/s |

| Parameter            | Unit  | Default | Limits |
| -------------------- | ----- | ------- | ------ |
| `slipstreamDragLoss` | share | 0.31    | 0 to 1 |
| `slipstreamLiftLoss` | share | 0.54    | 0 to 1 |

**The fits.** The exponential is this project's own, drawn through published
points **[DERIVED]**.

- Drag: 22, 15 and 14 % less for the second of two vans at 1, 2 and 3 lengths
  (Zabat, Stabile, Frascaroli and Browand, _The Aerodynamic Performance of
  Platoons_, California PATH report, 1995, appendix tables A1 to A3). The
  curve gives 23.5, 17.8 and 13.5 %. Newbon, Dominy and Sims-Williams (SAE, 2015) measured 26 % less for a racing car model at 1 length.
- Downforce: 47 % less at 10 m and 35 % at 20 m for Formula 1 cars up to 2021,
  as published by formula1.com. The curve gives 47.5 and 35.4 %.

**Several cars ahead do not add up**: the strongest wake counts. A frozen car
makes none.

**Lengths and widths come from the definition**: 1.65 wheelbases and 1.15
track widths. Both are estimates.

`SlipstreamDrag` and `SlipstreamLift` give the shares lost; `DragForce` and
`AeroLift_*` show the forces with them taken off.

## Checks

`crates/skidpad-core/tests/race_car_tests.rs`: the published points above,
within limits set before the code; no effect beside, ahead of or on a bridge
above the other car; the same result whatever order the cars were added in.

With it off, every result is bit for bit as before.

## Consequences

- It compares every car with every other once per step. That is meant for a
  grid of cars, not for hundreds.
- The default lift loss is one for a car with wings, from cars that suffer
  more than most. Road cars have so little lift that it hardly matters.
- Both axles lose the same share. Measurements show the front of a winged car
  losing more: Newbon (2016) reports 60 % less downforce with a large shift of
  balance to the rear. That needs data per car.
- The car ahead gains nothing, though close behind it a follower does lower
  its drag as well.
- The wake is straight behind the leader. It does not bend in a corner or
  drift with wind, and the air in it is steady, with no buffeting.
- It is not in a snapshot or replay; playback has to turn it on.

## Alternatives considered

- **On by default.** It would change results of every world with two cars.
- **Leaving it to the host.** The game showed the cost: the force is added
  after the step, from outside, and downforce is out of reach.
