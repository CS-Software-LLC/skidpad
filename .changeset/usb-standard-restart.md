---
"@skidpad/input": patch
---

`PidWebHidSink` plays its force and damper again after `stop()`. Before, a game that stopped the force for a pause got none back until the wheel was reconnected.
