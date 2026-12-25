# ADR-0050: Force-feedback strength by wheel and car

- Status: Proposed. Checked headless; not yet driven on a wheel in Skidpad.
- Date: 2026-12-25
- Ported from Contact Patch ADR-0026 and ADR-0032, with changes.

## Context

Every wheel got at most 0.4 of its peak torque and a gain of 0.5: 4.4 N·m on
a G PRO. In Contact Patch the owner found that too weak to trust near the
limit. He approved 0.6 (6.6 N·m) with gain 0.75 as a G PRO's default and a
driver's own choice up to its full 11 N·m, drove both, and asked for the same
here.

## Decision

**`wheelForce(model, options)` sets limit, gain and slew together.** Gain is
1.25 times the strength, so the car's torque clips at the same 8.8 N·m at any
strength.

**Only the Xbox / PC G PRO goes above 0.4.** Its default is 0.6 and the driver
can choose 0.1 to 1, remembered in the browser. The PlayStation G PRO and
every other wheel keep 0.4 and 0.5: nobody has driven them at more.

**No other protection gets weaker.** These worked in fractions of the limit:

- The slew falls as the strength rises, so the force still changes no faster
  than 220 N·m/s.
- The runaway guard counts the wheel as pushed from 0.22 N·m, or 5 % of the
  limit if that is less.
- The test pulse pushes with at most 1.1 N·m.

**A car without power steering, or a slow host loop, stays at 0.4.** At 0.6
the open-wheeler's released wheel swings 16° at 140 km/h with 5 ms more delay
than measured, where at 0.4 it settles. In the 60 Hz loop it and the kart
swing at the measured delay. The harness has flattered the real wheel before,
so that margin matters. The line is half assist at speed, as in Contact Patch.

**The sink's own defaults do not change.** An app that uses
`LogitechWebHidSink` gets more only by calling `wheelForce`.

## Alternatives considered

- **0.6 for the kart and open-wheeler too, as Contact Patch does.** It loses
  the margin above. The sliders still allow it by hand.
- **Raise the limit only.** The gain decides how strong an ordinary corner
  feels; the limit alone changes nothing below 8.8 N·m of car torque.
- **Take the G PRO's own friction off the column friction**, as Contact Patch
  does. The sandbox runs column feel at 2×, where it matters less. Left for
  after a drive.

## Consequences

- The assisted cars are half again stronger on a G PRO, friction and damping
  included.
- The page's watchdog is a timer on the page's own thread, and the G PRO
  ignores a force's lifetime. If the page hangs, the last force stays on the
  wheel until it recovers, and that force can now be 6.6 N·m, or 11 at full
  strength, instead of 4.4. A watchdog in a worker closes this
  (ADR-0052).
- Tests: `packages/input/test/strength.test.ts`, `ffbLoop.test.ts` and
  docs/validation/ffb-hands-off.md.
