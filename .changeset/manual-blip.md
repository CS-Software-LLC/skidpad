---
"@skidpad/core": minor
---

Two options for manual gearboxes that work like a racing car's paddles (ADR-0065), both off by default. `transmission.autoBlip` brings the engine up to the lower gear's speed on a downshift, so it no longer drags the driven wheels. `transmission.overRevAt` refuses a gear in which the engine would turn faster than that fraction of redline.

physics: none unless one of them is set; every preset and validation figure is unchanged.
