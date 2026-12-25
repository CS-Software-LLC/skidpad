---
"@skidpad/input": minor
---

- `WheelSetup`: a guided setup that finds the steering, pedals and shifters of any wheel by having the driver move each one (ADR-0051). `withBuiltinProfiles` and `needsDirectionCheck` go with it. Pedals it found count only once seen released (`WheelInput.blocked`, `recheckPedals`).
- `wheelForce(model, options)`: gain, limit and slew for a strength (ADR-0050). An Xbox / PC G PRO defaults to 60 % of its peak and can go to 100 %; every other wheel, cars without power steering and slow host loops stay at 40 %. The sink's own defaults are unchanged.
- `LogitechWebHidSink.checkDirection()` finds which way a force turns the wheel. `pulse()` now uses at most 1.1 N·m.
- The runaway guard counts the wheel as pushed from 0.22 N·m when that is less than 5 % of full output.
- Types: `WheelProfile.throttle` and `brake` are now optional, as a skipped step leaves them out.
