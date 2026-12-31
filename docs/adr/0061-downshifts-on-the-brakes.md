# ADR-0061: Downshifts on the brakes

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0025 (part-throttle shift schedule), ADR-0059 (kickdown).

## Context

On the brakes the automatic shifts down at `shiftDownAt`, one share of redline
for every gear. It is a speed of the gear the car is in, so where the lower
gear lands depends on the step between the two. To keep the widest step from
over-revving the engine, every other downshift has to come late.

In Skidpad Sim's cup roadster the widest step is first to second (1.70, the
others 1.24 to 1.47). Into one corner at Circuit du Vernay the car got second
gear at 23 m/s, already turning, where the game's own shifting took it at
26 m/s, still braking in a straight line. The rear stepped out and the car ran
1.7 m off its line (the game's friction log, F-58). The kickdown does not help:
it needs the pedal on the floor.

## Decision

One transmission parameter, `brakeDownAt`, a share of redline from 0 to below
`shiftUpAt`. **0, the default, is off.**

With the brake on (above `SHIFT_BRAKE_THRESHOLD`), the automatic also shifts
down as soon as the **next lower gear's** gearbox input is below
`brakeDownAt × redline`. This is right for each step by itself. The rule is
this project's own **[DERIVED]**. `shiftDownAt` still applies, whichever comes
first.

- It goes one gear at a time, and `shiftHold` still applies, so a hard stop
  can skip past the earliest point.
- Below `shiftUpAt` it cannot shift straight up again while the brake is on.
  With a `shiftLightFactor` under 1 it may when the brake is released, because
  a closed throttle then asks for a higher gear. Use 1 with it.
- It needs no memory, so snapshots and replays keep their format.
- It goes by the speed of the driven wheels, as the other shift points do. If
  they are close to locking, a shift can come early.

It is separate from `kickdownAt` because that one already decides laps that
people have driven. Changing what it does would change them.

**Every preset leaves it off.**

## Checks

`crates/skidpad-core/tests/drivetrain_tests.rs`. Off, every result is bit for
bit as before.

The game's fast computer driver in the cup roadster, alone on the track:

| Track             | Lap without, s | Lap with 0.96, s | Off the line without, m | With, m |
| ----------------- | -------------- | ---------------- | ----------------------- | ------- |
| Dunning Hill Park | 59.42          | 59.45            | 1.01                    | 1.18    |
| Coburn Speedway   | 81.66          | 81.67            | 1.07                    | 0.97    |
| Circuit du Vernay | 126.99         | 126.69           | 1.73                    | 1.35    |
| Holzbachring      | 145.86         | 145.92           | 1.08                    | 1.11    |

At 0.9 it is 1.54 m at Circuit du Vernay. These ran in a throwaway copy of the
game with this core, not in this repository's tests.

## Alternatives considered

- **A higher `shiftDownAt`.** It over-revs the engine at the widest step.
- **A downshift point per gear.** More numbers to set, and they follow from the
  ratios anyway.
- **On in the road presets.** It would move their braking results, and nothing
  measured says where to set it.
