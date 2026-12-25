# Five road checks per tire

One ray under each hub finds the road, so a kerb is felt only when the hub
is over its edge, and then all at once. With `tireContact.fivePoints` on,
each tire looks at the road five times: under the hub, ahead, behind and
near each edge of the tread. A round tire of the wheel's radius rolls over
what they find, so a kerb is met where a real tire meets it, about 17 cm
ahead of the hub for a 5 cm kerb, and the load moves across the tread when
one edge stands on a ledge (ADR-0045).

It is on in the four road presets. On smooth ground it changes nothing.

| Setting                  | Unit | Default | Valid       | Effect                                                                     |
| ------------------------ | ---- | ------- | ----------- | -------------------------------------------------------------------------- |
| `tireContact.fivePoints` |      | false   | true, false | Five checks per tire instead of one                                        |
| `axles[].tireWidth`      | m    | 0.225   | 0.05 to 1   | Tread width. Wider: meets a ledge beside it sooner, moves its load further |

Kerbs then slow the car, as they should, and push the steering harder.

## Hosts

The built-in flat ground needs one check. Under an external host the core
uses five only in a step where the host wrote them:

- `world.contactRays(car, out)` gives the 20 rays for the coming step, in
  the body frame, four wheels of five (`TIRE_POINTS`: centre, ahead,
  behind, left, right). They follow the steer angle, so ask each step.
- `world.writeWheelContactPoint(car, wheel, point, hit)` writes each hit,
  or `null` for a miss; point 0 is the same record as `writeWheelContact`.
- `world.commitContactPoints(car)` says the step's points are all written.

`@skidpad/rapier` and `@skidpad/jolt` do all of this by default; pass
`fivePoints: false` to cast one ray per tire for cars that do not use them.

Results: `docs/validation/tire-contact-points.md`.
