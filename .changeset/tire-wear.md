---
"@skidpad/core": minor
---

Tire wear, off by default (ADR-0055). With `tireWear.enabled`, sliding wears each tire's tread, faster when it is overheated and `tireHeat` is on, and grip falls as the tread goes. `axles[].wear` sets the tire, `tireWear.startWorn` the wear at the start and after a reset, and four new channels, `TireWear_FL` to `TireWear_RR`, report it.

physics: none unless `tireWear.enabled` is set; every preset and validation figure is unchanged.
