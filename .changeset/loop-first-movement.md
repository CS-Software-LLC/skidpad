---
"@skidpad/input": patch
---

`measureLoop()` no longer takes a resting rim that creeps over a sensor step for the first effect of its push, which could make `firstSeenMs` shorter than the wheel's delay.
