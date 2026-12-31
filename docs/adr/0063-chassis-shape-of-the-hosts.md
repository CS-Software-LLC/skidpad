# ADR-0063: The hosts' chassis shape

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0002 (host contract), ADR-0023 (Jolt host).

## Context

`createChassisBody` gave the car a box around its centre of mass, to keep it
off the ground when the wheels cannot. Its ends stood 0.2 wheelbases past
the axles, with the underside as low as 0.12 m above the road. Such a nose
meets any bank steeper than about 14 degrees before the tires do, and an
engine stops a hard box dead there. In Skidpad Sim that threw cars up as they came back
on over a grass bank (its friction log, F-59).

## Decision

The default shape keeps its size, and its underside its height between the
axles. From the axles outwards the underside rises to the height of the
centre of mass at both ends. It is a convex shape with twelve corners.

It is the same in `@skidpad/rapier` and `@skidpad/jolt`. In Jolt the
shape's own centre is moved back, so the body's position is still its
centre of mass. A size given by the host (`colliderHalfExtents`, `halfExtents`)
is still a plain box.

## Alternatives

- **The box with its underside 0.1 m higher**, as the game does. It helped the
  sports car, but not the hatchback, crossover and pickup, whose boxes are
  that high already, and which hit the bank too.
- **A full outline of the car.** The packages do not know what a car looks like.
  A car on its roof therefore still lies on this low shape, with its cabin in
  the ground. A game should pass `null` and add its own outline. Round it off
  (`roundConvexHull` in Rapier): a sharp edge can slip into a mesh of thin
  triangles.

## Checks

Each preset drives up a 20 degree bank at 6 m/s in both engines, once with the
default shape and once with next to none. The two must stay within 0.05 m/s of each
other, a limit set before the shape was changed. With the box they were 0.18 to
1.45 m/s apart; now all pass.
