---
"@skidpad/input": patch
---

- `GamepadRumbleSink` keeps a steady torque rumbling: a held level is renewed before its effect runs out, where it used to stop after 0.1 s. It also sends at most about 30 effects a second, no longer adds the constant column friction on the weak motor, and ignores a pad that rejects the effect.
