---
"@skidpad/core": minor
"@skidpad/presets": minor
---

- core: tire temperature and pressure (ADR-0044). `tireHeat` on the vehicle (`enabled`, `coldStart`, `ambientC`, `roadC`) and `axles[].thermal` per axle. Three temperatures per tire, tread, carcass and inside air; grip peaks at a warm tread, cornering stiffness falls as the carcass warms, pressure follows the gas law. Off by default, and bit for bit as before when off. Four-wheel model only.
- core: telemetry channels `TireTreadTemp_*`, `TireCarcassTemp_*` and `TirePressure_*` per wheel.
- physics: the four road presets ship with tire heat on, starting warm, so a warm car drives as before and the tires change as they heat and cool.
