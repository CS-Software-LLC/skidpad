---
"@skidpad/input": minor
---

- Freeze guard (ADR-0052): pass `guard: () => new Worker(...)` to `LogitechWebHidSink`, on a module whose body is `import "@skidpad/input/force-guard"`, and the wheel's force is zeroed about 0.15 s after the page hangs. `guardState` says whether it is on, and `testGuard()` hangs the page to check it.
- After any gap in the updates long enough for the force to have been zeroed, it comes back over half a second.
- H-shifters (ADR-0053): the guided setup asks for each gear, and `WheelProfile.hShifter` holds the slots. `WheelInput.hShifter` says whether one is connected. `WheelSetupStep` has a new step, `gear`, with the gear asked for in `WheelSetup.gear`. A host that shows the steps must add it.
- `DeviceRole` has a third value, `shifter`, for a shifter on its own USB lead.
