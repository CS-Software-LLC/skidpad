---
"@skidpad/core": minor
"@skidpad/presets": minor
---

- presets: cars from figures (ADR-0047). `fromFigures(sp, classId, figures)` scales a class preset to a spec sheet's mass, weight split, wheelbase, track, body size, power, drive, gearbox, tires and wheel size; `classFigures`, `classFigureLimits`, `validateFigures` and `clampFigures` go with it. The class's own figures give back the preset exactly.
- core: `checkSetup(def, context?)` returns plain-language setup warnings, each with the field to change and which way. Helpers `staticWheelLoad`, `peakPower`, `dragLimitedTopSpeed` and `stiffestModeFrequency` are exported too.
