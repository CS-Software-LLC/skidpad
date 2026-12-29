---
"@skidpad/input": patch
---

`LogitechWebHidSink` plays its force, damper and friction again after `stop()` on a HID++ wheel (G PRO, G923, G920). Before, a game that stopped the force for a pause got none back until the wheel was reconnected.
