# ADR-0056: Grip loss with lean for the feel tire

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0008 (feel tire), ADR-0041 (measured tires' camber).

## Context

In Skidpad Sim, the game built on these packages, cars on slicks rolled over
on kerbs 5 to 8 cm high. A kerb that lifts the inside wheels leaves the car
leaning 9 to 12 degrees on the outside two. The feel tire had camber thrust
but no loss of grip, so those two tires kept pushing with all they had. With
a side force of about 1.4 times the load, such a car does not fall back: it
trips over its own tires.

The Magic Formula tire already has the term, `PDY3`. The game worked around
the gap with a force of its own after each step, which telemetry and force
feedback do not see.

## Decision

**The peak lateral friction of the feel tire is multiplied by
`1 − K·(γ² − γ0²)`** when the tire leans by `γ > γ0` away from the corner:

| Parameter               | Meaning    | Unit   | Default | Limits    |
| ----------------------- | ---------- | ------ | ------- | --------- |
| `camberGripLoss`        | `K`        | 1/rad² | 0 (off) | 0 to 20   |
| `camberGripLossFromDeg` | `γ0`       | deg    | 0       | 0 to 45   |
| `camberGripLossMax`     | most of it | share  | 0.4     | 0 to 0.95 |

With `γ0 = 0` and below the cap this is the camber term of the Magic
Formula's `μy` (Pacejka, 3rd ed., eq. 4.E23 **[VERIFY]**). Three things are
this project's own **[DERIVED]**:

- **The start `γ0`.** `peakFriction` is usually fitted to steady cornering,
  which already leans the tires a little. Starting later leaves that fit alone.
- **The cap.** Fits end at a few degrees of camber; the formula would reach
  zero grip at 23 degrees with `K = 6.3`.
- **Only a lean away from the corner counts**, as on the outer tires of a car
  being tipped. The Magic Formula's term works both ways. A tire leaning into
  the corner keeps its grip here, so negative static camber costs nothing.

Braking grip, slip stiffness, the slip angle of the peak and camber thrust do
not change. The peak has a step where the side force changes direction, but
the force there is zero and its slope does not depend on the peak, so the
force has no jump. Off, the tire is bit for bit as before.

**Every preset leaves it off.** The sandbox's cup roadster, a car on slicks
with the fault, uses `K = 6.3` from 5.73 degrees.

## Checks

`crates/skidpad-core/tests/camber_grip_tests.rs`. The formula checks had
their expected values worked out by hand first. The starts of the tipping
check were chosen after a wider search for starts that roll the car with the
setting off.

| Check                                                              | Off          | On           |
| ------------------------------------------------------------------ | ------------ | ------------ |
| Cup roadster started on two wheels, 24 starts                      | 18 roll over | 0            |
| Game's GT car on the kerb that rolled it, 2800 passes              | 15 roll over | 0            |
| Game's roadster on the same kerb, 400 passes                       | 5 roll over  | 0            |
| Hatchback, crossover, pickup and sports car on it, 400 passes each | 0            | 0            |
| Validation results of all six presets (`K = 6.3` from 5.73°)       |              | same numbers |

The three kerb rows ran in a throwaway copy of the game with this core, not
in this repository's tests. The game's workaround gave 0 as well.

On flat ground no loaded tire of a preset leaned out more than 5.0 degrees,
so the setting never acts there. From leans that a kerb does not reach, 22
degrees and up, it does not save a car: the pickup went over in 6 of 6 starts
at 26 degrees with it and 1 of 6 without, because a weaker push lasts longer.

## Consequences

- `K = 6.3` is an estimate for slicks: the mean of three pressures of one
  Formula Student slick, 3.1 % less peak side force at 4 degrees (Journal of
  Physics: Conference Series 1478 (2020) 012032, table 2, as recorded in the
  game's documents). At 10 degrees and more it is an extrapolation.
- For road tires the evidence points the other way: tests of six passenger
  tires at high slip and camber found little effect of camber on the side
  force at the limit (SAE 910233, abstract only). That, and the lack of any
  benefit above, is why the road presets keep it off.
- Telemetry (`TireFy_*`, `TireFmax_*`), aligning moment and force feedback all
  see the loss, which the game's workaround could not do.
- It is close to that workaround but not equal to the last bit. The workaround
  scales the force; this scales the peak, so a tire below its peak loses less.
- The load still acts in the middle of the tread of a leaning tire. An
  overturning moment would need measured data to size it.

## Alternatives considered

- **A loss on by default.** It would change existing cars on an estimate.
- **The loss both ways, as in the Magic Formula.** Inside tires and negative
  static camber would lose grip that `peakFriction` already accounts for.
- **Scaling the force instead of the peak.** It would match the workaround
  more closely but lower the cornering stiffness with lean, which `PDY3`
  does not do.
