# ADR-0059: A kickdown for the automatic

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0011 (drivetrain), ADR-0025 (part-throttle shift schedule).

## Context

At full throttle the automatic shifts down only below `shiftDownAt`, about
half the redline. Out of a slow corner or up a hill a car can stay in a gear
that pulls half as hard as the one below it. Skidpad Sim, the game built on
these packages, measured almost two seconds a lap from it (F-44) and shifts
for its players instead.

ADR-0025 turned down a kickdown without memory, because it changes driving at
sustained full throttle, on a climb for example. That is still true, but for a
racing car it is the point. So it is a choice per car, not a new default.

## Decision

One transmission parameter, `kickdownAt`, a share of redline from 0 to below
`shiftUpAt`. **0, the default, is off.**

With the pedal at 95 % or more and no brake, the automatic looks at the lower
gears whose gearbox input stays below `kickdownAt × redline`. It takes the one
with the most full-throttle torque at the wheels, if that is at least 3 % more
than now, and goes there in one shift. Both numbers are this project's own
**[DERIVED]**. Production automatics do the same with a switch under the pedal
(Naunheimer, Bertsche, Ryborz and Novak, _Automotive Transmissions_, 2nd ed.,
Springer 2011, ch. 8).

- `kickdownAt` below `shiftUpAt` is what keeps it from shifting straight up
  again. The closer they are, the sooner it does.
- A shift down still flares the engine up, and `shiftHold` still applies.
- It needs no memory, so snapshots and replays keep their format.

**Every preset leaves it off.** For a racing car use `kickdownAt` 0.9 with
`shiftUpAt` 0.97, and `shiftLightFactor` 1 so that the car does not shift up
when the driver eases off in a corner.

## Checks

`crates/skidpad-core/tests/drivetrain_tests.rs`. Off, every result is bit for
bit as before.

The game's fast computer driver, flying lap in seconds:

| Car and track                   | Off    | `kickdownAt` 0.9 | and `shiftLightFactor` 1 | The game shifts |
| ------------------------------- | ------ | ---------------- | ------------------------ | --------------- |
| Cup roadster, Dunning Hill Park | 61.24  | 59.64            | 59.45                    | 59.36           |
| Cup roadster, Holzbachring      | 148.01 | 146.61           | 146.14                   | 145.44          |
| GT car, Dunning Hill Park       | 55.90  | not run          | 55.22                    | 55.25           |

These ran in a throwaway copy of the game with this core, not in this
repository's tests.

**On very steep climbs it goes to and fro.** The test for this asks for a
second between two changes, and was first set for grades up to 30 %. The
hatchback failed it at 25 %: first gear reaches the upshift point, second
cannot hold the speed. With `kickdownAt` 0.8 it changed gear 8 times in 50 s
there, 3 times without; the shortest gap was 0.9 s. On 30 % the box without a
kickdown does it as well (11 changes, 15 with). The test now covers grades up
to 22.5 %, where nothing changes too soon. Curing it needs a box that
remembers its last shift or knows the grade.

## Alternatives considered

- **On in the road presets.** Real road automatics have it, but it would move
  their results, and nothing measured says where to set it.
- **A higher `shiftDownAt`.** It also shifts down on the brakes and at part
  throttle, one gear at a time, and brings hunting on level roads.
- **Holding the gear in a corner**, as the game's log also asked. It needs the
  lateral acceleration in the gearbox; `shiftLightFactor` 1 gives most of it.
