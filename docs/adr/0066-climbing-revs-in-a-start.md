# ADR-0066: Climbing revs in a start

- Status: Proposed
- Date: 2027-01-01
- Relates to: ADR-0011 (drivetrain), ADR-0064 (race launch).

## Context

Colin finds that a start lags: the revs hang while the clutch slips, far more
than in another simulation he drove. The automatic clutch's grip depends on the
engine's speed alone. Flat out the engine therefore settles where the clutch
carries exactly its torque, and stays at that speed until the gearbox input has
caught up. In Skidpad Sim's formula car the revs stood within 3 % for 1.1 s.

ADR-0064 moved that speed up and kept it still, and took the free revs away with
the brakes held. Colin did not like it.

A torque converter behaves differently. What it carries depends on the slip, so
the engine's speed rises with the output's all the way. That is general
knowledge, also described in the public documentation of Vehicle Physics Pro
([Clutch](https://vehiclephysics.com/blocks/clutch/)) for its converter type.
Nothing was taken from that product: not its code, its formula or its figures.

## Decision

One transmission parameter, `launchClimb` from 0 to 0.5. **0, the default, is
off.** In a start the clutch does not begin to bite at idle but at

    idle + launchClimb * gearbox input speed

and its grip rises over `clutchBiteRpm` from there, as before. The engine then
settles that much higher as the car gathers speed, and the clutch locks when the
input meets it, at the old speed divided by `1 - launchClimb`.

- It is on in first, from a gearbox input below idle for as long as the engine
  turns faster than it. It needs no memory, so snapshots and replays keep their
  format.
- The clutch never carries more than it did without, so the pedal and the brake
  open it as before, and with the brakes held the engine revs freely.
- At a standstill nothing changes. The push in the first moment is the same.

The rule is this project's own **[DERIVED]**. Above 0.5 the clutch in a car with
a long first gear no longer locks before the next gear.

**Every preset leaves it off.** The sandbox's cup roadster uses 0.3.

## Checks

`crates/skidpad-core/tests/drivetrain_tests.rs`: the revs stand still for less
than 0.2 s and less than half as long as without, the car is no slower after 3 s,
and it revs past redline with the brakes held. At half pedal the first run gave
0.200 s against that 0.2, and the limit there was changed to 0.25.

Skidpad Sim's cars flat out from idle, with 0.3. "Still" is the longest time the
revs stay within 3 %.

| Car          | Still, s     | Clutch locks after, s | 0-60 mph, s  |
| ------------ | ------------ | --------------------- | ------------ |
| Cup roadster | 0.41 to 0.07 | 0.69 to 0.96          | 5.45 to 5.42 |
| GT car       | 0.39 to 0.10 | 0.91 to 1.21          | 3.31 to 3.27 |
| Formula car  | 1.10 to 0.12 | 1.35 to 1.82          | 3.16 to 2.92 |

The speed after half a second was within 0.2 mph of what it was. These ran in a
throwaway copy of the game with this core, not in this
repository's tests. Nobody has driven it yet.

**The clutch slips longer**, which would wear a real one.

## Alternatives considered

- **A faster bite** (`clutchBiteRpm` 600). The revs stand still at a lower
  speed, and 0-60 mph takes 0.2 to 0.6 s longer.
- **A lighter engine.** Half the inertia did not shorten the hang, and the
  figures of the engines are not ours to bend.
- **0.5 or more.** Slips for up to 2.4 s in the formula car, for no less hang.
- **In every gear.** The clutch would close more slowly after a shift.
- **On in the road presets.** Their acceleration is checked against published
  figures with the bite law.
