# ADR-0060: Softer force at a standstill

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0010 (contact-patch deflection at standstill), ADR-0039
  (parking twist), ADR-0050 (force-feedback strength).

## Context

A G PRO driver in Skidpad Sim, with the limit raised to the full 11 N·m,
found the force aggressive when stopped, more so on pressing the brake
further, and said that at a race start it could come on out of nowhere.

Both are in the model. A stopped car's tires stay deflected (ADR-0010), so
the front axle keeps whatever torque it stopped with. When the car pulls away
that torque lets go and rolling builds another, often the other way. On a
car's own rack this goes mostly into friction; a direct-drive motor holds it
as a steady push.

Rebuilt with the game's cars on its tracks, a rim held by a spring or let go,
11 N·m limit and the strength slider at its end:

- **Race start.** GT car at Holzbachring, wheel a little off centre: up to
  3.2 N·m at the rim waiting on the grid, then from 3.9 one way to 2.5 the
  other within 0.3 s of pulling away.
- **Stopped.** GT car on grass with the wheel let go: 2.8 N·m once stopped,
  3.8 while the brake went from 12 % to 100 %, 7.8 in the two seconds after,
  and the wheel wound itself to the lock. On asphalt the force stayed as it
  was when the pedal moved.

## Decision

The WebHID sinks ease the motor's torque off with the car's speed.
`standstillForce` is the share left at rest, **0.2 by default**; 1 turns it
off. The torque is whole again at 5 m/s (18 km/h), and follows a smoothstep
between, so there is no step or corner. Both numbers are this project's own
**[DERIVED]**: the share leaves enough to feel that the wheel is alive, and a
car at full throttle passes 5 m/s after a second or so, which is how long the
force then takes to come in.

- `ffbFrameFromTelemetry` puts the car's speed on the frame. A host that
  builds its own frames without `speed` sees no change.
- Friction, damping and the parking twist, which goes out as friction, stay
  whole. They only resist the hand.
- It only ever lowers the force. The slew limit, the runaway guard, the
  watchdog and the freeze guard are as before.
- The core and its telemetry are unchanged; so is gamepad rumble.

## Checks

`packages/input/test` has the curve and the sink; `apps/sandbox/src/ffbLoop.test.ts`
releases every preset's wheel at 0, 1 and 3 m/s. The same runs in the game's
cars, in a throwaway copy that is not in this repository's tests:

| Rim torque, N·m                               | Off              | On             |
| --------------------------------------------- | ---------------- | -------------- |
| GT on the grid, at most                       | 3.2              | 0.6            |
| GT pulling away, first 0.3 s                  | 3.9 to −0.4      | 0.8 to 0.0     |
| GT 1.5 s after pulling away                   | 2.9              | 2.9            |
| GT stopped on grass, wheel let go, full brake | 7.8, to the lock | 1.3, stays put |

**Not yet on a wheel.**

What it costs: a parked wheel let go at 90° stays there. At full torque the
kart, the crossover and the hatchback bring it most of the way back to the
centre (ADR-0030), the pickup to 30°. The harness keeps testing the full
torque, which is its default.

## Alternatives considered

- **A limit in N·m at rest.** It clips instead of scaling, so small torques
  would stay as strong as before and a turn of the strength slider would not
  change it.
- **Fading in by time after a stop.** It needs a clock and a rule for when a
  stop has happened; speed says the same without either.
- **Letting the tires relax in the core.** It would change the physics, and
  a car parked on a slope needs the force that holds it.
