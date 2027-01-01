# ADR-0065: Blip and over-rev protection in manual

- Status: Proposed
- Date: 2027-01-01
- Relates to: ADR-0011 (drivetrain), ADR-0053 (H-shifter), ADR-0064 (race launch).

## Context

Colin asked for a manual that behaves like a racing car with paddles. Manual and
automatic share one gearbox model and its automatic clutch; manual only hands
the driver the choice of gear. Flat upshifts already work that way. Two things
were missing, measured in Skidpad Sim's cars:

- **No blip.** On a downshift the closing clutch dragged the engine up with the
  driven wheels, which locked them up to 28 % on the brakes from second to first.
- **No over-rev protection.** Third to first near the limiter went in at once
  and took an engine with a 7,500 rpm redline to 10,300.

## Decision

Two transmission parameters, for `manual` only and **off by default**. Every
preset leaves them off.

**`autoBlip`.** While the clutch is open or closing after a shift and the engine
turns slower than the new gear needs, the throttle is opened for the driver. It
is full until the last 3 % of redline, then fades to what holds the engine at
the gear's speed. The clutch stays open longer than `shiftTime` if the engine
needs it: the rise over what the engine's torque gives its inertia, at most
0.25 s. The driver's own throttle counts where it is higher.

**`overRevAt`**, a fraction of redline. A forward gear whose gearbox input would
turn faster than this is refused and the car stays in the gear it has, or in
neutral. The request is not forgotten: the gear goes in once the car is slow
enough, if it is still asked for. That suits an H-shifter, whose lever stays in
the slot. For paddles the host writes the `Gear` channel back to its gear
selector after each step, so a refused press is dropped and the driver presses
again. The sandbox does this.

The law, the 3 % and the 0.25 s are this project's own **[DERIVED]**.

The longer wait sits in the shift timer that snapshots already hold, so they and
replays keep their format.

The sandbox's cup roadster has both on. Its race launch (ADR-0064) is off again:
Colin did not like it in the game.

## Checks

`crates/skidpad-core/tests/drivetrain_tests.rs`. The limits were set before the
first run: a blip at least halves the clutch's largest drag, never speeds the car
up, and a refused gear keeps the engine within its limiter. The first version
aimed the fade at zero throttle, left the engine 165 rpm short and failed the
first of them; the law was changed, not the limit.

Skidpad Sim's cars on a straight, with a closed throttle. The worst slip of a
rear tire in the 0.4 s after the shift, on half the brake pedal:

| Car          | 3 to 2, off | 3 to 2, on | 2 to 1, off | 2 to 1, on |
| ------------ | ----------- | ---------- | ----------- | ---------- |
| Cup roadster | 19.4 %      | 2.2 %      | 27.7 %      | 2.1 %      |
| GT car       | 12.0 %      | 2.3 %      | 16.7 %      | 2.3 %      |
| Formula car  | 9.5 %       | 2.6 %      | 13.6 %      | 2.8 %      |

Third to first, where first would have been past the redline, was refused in all
three. Without the protection it reached 9,351 rpm of 7,000 in the GT car. These
ran in a throwaway copy of the game with this core, not in this repository's
tests. Nobody has driven it yet.

## Alternatives considered

- **Keeping the clutch open only for `shiftTime`.** The roadster's 0.06 s brings
  its engine up by about 900 rpm of the 2,000 it needs.
- **Going to the lowest gear that is allowed.** It surprises with a lever, and
  with paddles one press asks for one gear.
- **Cutting the engine on upshifts.** The revs touch the limiter for 0.05 s on a
  flat shift, and the clutch takes them down within 0.1 s.
- **A separate transmission model for manual.** These two options close what was
  measured to be missing.
- **On by default.** It changes every manual car that exists.
