---
"@skidpad/input": minor
---

Force feedback for wheels that follow the USB standard (MOZA, Simucube, Asetek, Cammus, VRS, PXN and others): `PidWebHidSink`. It has run only against a simulated wheel, so every wheel is held to 2.5 N·m and gets no force until `checkDirection()` has seen it turn (ADR-0054).

`WebHidSink` is the part every WebHID wheel shares, split out of `LogitechWebHidSink`. What a Logitech wheel is sent does not change.
