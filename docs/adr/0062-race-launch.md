# ADR-0062: A race launch

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0011 (drivetrain).

## Context

Colin asked why the revs hang on every car when it launches, in manual too.
The automatic clutch works in both modes: a manual definition hands the driver
the gears, not the clutch. Its grip rises with the revs above idle, so flat out
the engine settles where the clutch first carries its torque. In Skidpad Sim's
cup roadster that is 1,870 rpm until 9 mph, far below the 4,000 where it pulls
hardest. A racing driver holds the revs up there.

With the brakes held and the pedal on the floor the revs went to the limiter
instead, and the whole of that landed on the wheels when the brakes let go. In
the game the formula car spun round, and the GT car fell to 1,300 rpm and was
slower than from idle.

## Decision

One transmission parameter, `launchRpm`, between idle and redline. **0, the
default, is off.** It works in manual and automatic.

A launch is on in first gear, from a gearbox input below idle until the clutch
locks or the input passes `launchRpm`. While it is on:

- The clutch carries what the engine makes, less what takes the engine to the
  held speed with a time constant of 0.15 s. The engine settles there exactly,
  and all its torque reaches the wheels.
- The held speed goes from idle to `launchRpm` with the square of the pedal, so
  a gentle start stays gentle and nothing jumps in between.
- The rev limiter sits at `launchRpm`, so with the brakes held too the revs
  wait there.
- The clutch never carries more than it did without, so the clutch pedal and
  the brake open it as before.

The rule and the 0.15 s are this project's own **[DERIVED]**.

It needs no memory, so snapshots and replays keep their format: a car rolling
with its clutch locked has an engine turning with the gearbox above idle, and
never starts one. Flooring it in first below the speed at which the bite law
slips does.

**Every preset leaves it off.** The sandbox's cup roadster uses 5,000 rpm.

## Checks

`crates/skidpad-core/tests/drivetrain_tests.rs`. Off, every result is bit for
bit as before. The settling check was first set to start 0.4 s in; the time
constant was then chosen as 0.15 s, and it now starts at five of those.

Skidpad Sim's cars, flat out on its grid in the dry, 0-60 mph in seconds. "Held"
is with both pedals down for a second first:

| Car          | Off, from idle | Off, held             | On, from idle | On, held |
| ------------ | -------------- | --------------------- | ------------- | -------- |
| Cup roadster | 5.48           | 4.95                  | 5.36 (5,000)  | 5.20     |
| GT car       | 3.31           | 3.39                  | 3.29 (4,000)  | 3.24     |
| Formula car  | 3.16           | spun, never got there | 3.04 (3,000)  | 3.05     |

These ran in a throwaway copy of the game with this core, not in this
repository's tests.

On part of the pedal, from idle: the revs held, and the speed after two seconds
in mph.

| Car and pedal     | Off            | On             |
| ----------------- | -------------- | -------------- |
| Cup roadster 25 % | 1,035 rpm, 3.7 | 1,156 rpm, 3.7 |
| Cup roadster 50 % | 1,275, 10.2    | 1,925, 11.3    |
| Cup roadster 75 % | 1,551, 18.0    | 3,206, 19.9    |
| GT car 25 %       | 1,017, 3.9     | 1,094, 4.2     |
| GT car 50 %       | 1,256, 12.5    | 1,675, 15.7    |
| GT car 75 %       | 1,612, 25.7    | 2,644, 29.3    |
| Formula car 25 %  | 1,627, 3.6     | 1,627, 3.6     |
| Formula car 50 %  | 1,864, 11.0    | 1,875, 11.1    |
| Formula car 75 %  | 2,184, 20.8    | 2,344, 22.0    |

**The cup roadster loses 0.25 s against a start off the limiter.** That one
used the engine's own momentum from 7,500 rpm with the wheels spinning.

**Too high a speed spins the wheels** in a car with more torque than grip. The
formula car, without traction control, did 0-60 mph in 2.86 s with 3,500 rpm
when it stood still first. With the pedal already down as the game set it on the
road, it broke loose at 3,250 and 3,500 on all four tracks and spun round on
two. At 3,000 it was no worse than without a launch.

## Alternatives considered

- **A higher `clutchBiteRpm`.** It moves the revs up at every pedal position
  and softens the clutch everywhere, and does nothing for held revs.
- **Holding the revs but keeping the full limiter while waiting.** The clutch
  then has to shed the difference into the wheels, which is what spun the
  formula car.
- **The held speed straight with the pedal.** On a quarter of the pedal the
  roadster held 1,925 rpm and moved off 0.4 s later than without.
- **In reverse too.** Flat out it spun the roadster's rear wheels.
- **On in the road presets.** Their acceleration is checked against published
  figures with the bite law.
