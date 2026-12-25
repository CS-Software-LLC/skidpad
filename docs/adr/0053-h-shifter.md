# ADR-0053: H-shifters

- Status: Proposed. Tested headless and in Chromium with simulated devices;
  not yet with a shifter.
- Date: 2026-12-25

## Context

The guided setup (ADR-0051) knew paddles only. An H-shifter holds one switch
closed for as long as the lever is in a slot. It can reach the browser as more
buttons on the wheel base it is plugged into, or as a device of its own.

## Decision

**The setup asks for each gear in turn**, 1st to 7th and then reverse. Skipping
1st means there is no H-shifter; skipping a later one goes to reverse. A slot
counts after 0.3 s in it, so a paddle or a slot passed over does not. The
profile stores a button for each gear (`WheelProfile.hShifter`), so any
layout and either way of connecting works.

**In a slot the lever wins; in neutral the paddles still work.** Leaving a slot
selects neutral once. A shifter that is unplugged is neutral.

**The sandbox gives the car a manual gearbox while an H-shifter is
connected**, because an automatic takes only drive and reverse from it. Cars
with one gear stay as they are, and a checkbox turns it off. The packages do
not do this: an app sets `transmission.mode` itself. The clutch already works
by itself in the core, so no pedal is needed.

**Above 2 m/s forward, reverse is neutral in the sandbox**, in place of a real
gearbox's lockout. 2 m/s is our own choice.

## Alternatives considered

- **Built-in button numbers for known shifters.** We have no source for the
  numbers behind a G PRO base, and a wrong one is a wrong gear.
- **Refuse a shift without the clutch pedal.** More real, but it makes the
  pedal a requirement. It can be added later.

## Consequences

- A profile now holds the wheel, a pedal set and a shifter. This replaces the
  two-device limit in ADR-0051.
- A shifter that reports the lever as an axis is not found.
- With its shifter unplugged from the base, the wheel looks like one in
  neutral. The checkbox gives the automatic back.
- Tests: `packages/input/test/wheelSetup.test.ts`.
