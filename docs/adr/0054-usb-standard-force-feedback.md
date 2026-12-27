# ADR-0054: Force feedback by the USB standard, on wheels nobody here has driven

- Status: Proposed. Tested against a simulated wheel only, including in the
  sandbox in Chromium.
- Date: 2026-12-27

## Context

Force feedback reached Logitech wheels only. MOZA, Simucube, Asetek, Cammus,
VRS and others follow a public standard, USB's "Device Class Definition for
Physical Interface Devices (PID)" 1.0, so one driver could serve them all.

The project owns one wheel, a Logitech G PRO. The bases this would drive
reach 32 N·m, and nobody here can try one.

## Decision

**`PidWebHidSink` speaks the standard, written from the standard.** The
layout is read from the report descriptor the browser provides. Ids of known
wheels come from the Linux kernel and the linux-steering-wheels list.

**A wheel nobody has driven is held to 2.5 N·m**, about a G29's full force
and 57 % of what the G PRO got before anyone turned it up. The limit is
divided by the wheel's listed peak, and by 32 N·m, the strongest base known,
for a wheel not in the list. So a wrong guess makes the wheel weaker, not
stronger. No option raises it. A row's `torqueCap` goes when an owner has
driven it.

**No force until the wheel has been seen to turn**, on every connect. The
sink itself enforces it, not only the sandbox. The standard's text does not
settle which way a positive force pushes, so the wheel has to show it. The
sandbox runs the check only once the wheel is mapped (the guided setup). An
unmapped wheel reads 0° however far it turns, so nothing would end the push:
in the browser test it ran a simulated wheel to its end stop.

**No force without a damper that resists.** In the harness, a released wheel
with neither friction nor damping keeps swinging in every car, even at 2.5 N·m.
So the wheel must accept a damper, and the direction check switches it on
while the rim still coasts. A damper with its sign reversed speeds the rim up,
and then the wheel is refused.

**Damping does not fall with the gain below 0.5.** The gain here is 0.28, and
damping scaled by it is too weak to settle the wheel.

**A stop ends the effects, and the next force starts them again**, damper
first. The standard keeps a stopped effect silent whatever its magnitude, so
a game that stops for a pause would otherwise never get its force back.

**The shared parts moved to `WebHidSink`.** Scaler, playout, watchdog, freeze
guard, runaway guard and measurements are the ones driven on the G PRO. The
Logitech sink's reports were compared before and after, over the same drive,
checks and settings, and are identical.

### Reading the descriptor on Windows

Windows does not hand out the descriptor, so Chromium rebuilds one. Three
things differ from what the wheel declared:

- The collections that name each report are gone. Reports are recognised by
  the fields they hold.
- The choices in an array field come in reverse
  ([Microsoft](https://learn.microsoft.com/en-us/windows-hardware/drivers/hid/button-capability-arrays)),
  and Chromium's sort may shuffle them. The sink undoes the reversal, and
  falls back to the usual order. LibreCorsa's notes report the same reversal
  on a MOZA R9, where a constant force went out as a friction.
- Single-bit flags lose their range.

A wrong effect type leaves the wheel still, and then the direction check
passes no force.

## Alternatives considered

- **Take 40 % of the peak, as on Logitech wheels.** That is 12.8 N·m on the
  strongest base, untested.
- **Let the driver raise the limit.** It would be the first thing tried on a
  wheel that feels weak, before anyone knows the driver is right.
- **Give each force a lifetime**, which the standard has, so the wheel lets go
  even if the browser crashes. Renewing it means restarting the effect many
  times a second, and how wheels take that is unknown. Worth measuring with an
  owner.

## Consequences

- The force will feel light on a strong base. That is the point until reports
  come in.
- If the whole browser crashes, the wheel may keep its last force, up to
  2.5 N·m. Same as on the G PRO.
- These wheels don't answer reports, so the freeze guard knows its zero was
  sent, not that it arrived.
- With a rim of 0.06 kg·m² and no friction in the base, the open-wheeler still
  swings about 37° at 140 km/h when released. If a wheel's damper is half as
  strong as assumed, more cars do (docs/validation/ffb-hands-off.md).
- Fanatec, Thrustmaster and Simagic are not covered: they use their own
  protocols.
- Tests: `packages/input/test/pidWheel.test.ts`, `ffbLoop.test.ts`.
