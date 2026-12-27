# ADR-0051: Guided wheel setup, and when a pedal counts

- Status: Accepted (used on a G PRO with an H-shifter, 2026-12-25). Other wheels
  are untested.
- Date: 2026-12-25
- Ported from Contact Patch ADR-0031, with changes for the browser.

## Context

The sandbox had three built-in profiles and four Assign buttons. Those could
not set the shift paddles, the rotation or a reversed steering axis, and gave
three seconds to move a control.

The limit the owner approved in Contact Patch: swapped, reversed or missing
pedals never press the throttle or brake by themselves.

## Decision

**The driver shows each control once.** `WheelSetup` watches every axis and
button through a quarter turn right, each pedal and each shifter. It needs no
list of wheel models. The result is an ordinary `WheelProfile`, matched to
exactly those devices and marked `configured`.

**A pedal is recognised by going there and back.** Its two ends are measured,
so inverted, combined and short-travel load-cell pedals work.

**A pedal from the setup counts only once seen released.** One first seen
fully pressed is blocked until `recheckPedals()`: a foot on the pedal and a
pedal that now works backwards look the same, and the backwards one would
press itself when let go. A missing device reads zero and never falls back to
the wheel's axes.

**No force during the setup, and none after it until the direction is known.**
`checkDirection()` pushes gently right and compares with the angle the car
sees, so the two can't disagree. A G PRO on its usual axis skips it, because
its direction is known, and there a left turn in step 2 is refused.

**What the browser changes:**

- It reports zero for a control until its first event. A jump no hand could
  make, during the quarter turn, is taken as that first event.
- A hat switch reads outside −1 to 1 at rest, and is left out.
- The wheel is whichever device turned; nothing says which one has the motor.
- With force feedback connected the rotation is already known, since the page
  set it, so the quarter turn only finds the axis.

## Alternatives considered

- **Pedal checks on the built-in and hand-assigned profiles too.** Safer, but
  it could leave a pedal dead on a setup that works today. Running the guided
  setup turns them on.
- **Accept a reversed pedal after some time at rest.** A driver holding a dead
  throttle down to see why nothing happens would pass that test.

## Consequences

- A driver who opens the page with a foot on a pedal must let go and press
  **Check again**.
- A profile holds the wheel and one other device. A separate shifter as well
  as separate pedals is not supported (it is since ADR-0053).
- On a wheel other than a G PRO, the direction check is needed after every
  page load, as the sandbox does not remember **invert**.
- `WheelProfile.throttle` and `brake` can now be missing.
- The thresholds are our own choices. Other wheels will show whether they fit.
