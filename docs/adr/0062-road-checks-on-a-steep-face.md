# ADR-0062: Road checks on a steep face

- Status: Proposed
- Date: 2026-12-31
- Amends: ADR-0045 (five road checks per tire).

## Context

A friend of the owner went off the track in Skidpad Sim, came back on, and the
car was thrown up and rolled over. It had driven over a hidden step beside
the road. When the hub's ray landed on the step's 73 degree face, one tire
pushed with 620 kN, about 55 times the weight of the car.

ADR-0045 measures what the other four rays find as a height over the plane
that the hub's ray hit, carried on under the whole tire, and divides it by the
cosine between that plane and the strut. On the road that is right. On the
face of a step the plane drops away steeply, so the level ground at its foot,
0.2 m behind the hub, stands 0.7 m over it. The tire was then pressed in by
that much more, up to 3 m in the test here, though the ground it was pressed
against lies below the hub's own hit.

## Decision

On ground steeper than 50 %, measured from the strut, a point lifts the tire
by no more than it stands above the hub's own hit along the strut **[DERIVED]**.
It is the smaller of that and the height over the plane. A point lower than
the hit does not lift the tire at all.

50 % is the slope the outer rays are made for (ADR-0045,
`TIRE_POINT_EXTRA_REACH`). On anything less steep, nothing changes, bit for bit.

There is no parameter: the old result is never right.

## Checks

`crates/skidpad-core/tests/steep_ground_tests.rs`, limits set before the fix:
over a 0.3 m step with a 73 degree or a 45 degree face, five checks load a tire
at most 1.5 times as much as one check does, and press it in no further than
its radius. The kart is left out of the second: its 0.14 m wheels are lower than
the step, and are pressed in 0.16 m with one check too.

Highest tire load, head on at 11 m/s into the 73 degree face, kN:

| Preset       | One check | Five, before | Five, now |
| ------------ | --------- | ------------ | --------- |
| Hatchback    | 99        | 586          | 57        |
| Sports car   | 127       | 835          | 81        |
| Kart         | 19        | 94           | 16        |
| Pickup       | 155       | 1,035        | 94        |
| Crossover    | 153       | 1,031        | 93        |
| Open-wheeler | 89        | 575          | 58        |

## Consequences

- **Laps over kerb edges can change.** The side of a kerb is steep too, and the
  hub's ray can land on it. Of Skidpad Sim's laps, one on its leaderboard,
  a formula car using the kerbs at Holzbachring, no longer re-drives to the same
  result with this core. A game that re-drives laps has to treat this
  release as new physics.
- The loads left are those of a hard, near-vertical step taken at 40 km/h.
  They are still high, because a wheel here has no side to its tire and no rim.
  Ground for a car to drive on should not have such steps.
- The goldens and the recorded determinism laps are unchanged.
