---
"@skidpad/core": minor
"@skidpad/presets": minor
"@skidpad/rapier": minor
"@skidpad/jolt": minor
---

- core: five road checks per tire (ADR-0045). `tireContact.fivePoints` on the vehicle and `axles[].tireWidth` per axle. A round tire rolls over five rays and the leading ray's remembered hits, so kerbs, steps and ledges are met where a real tire meets them, and an edge pushes back. Off, or under a host that casts one ray, bit for bit as before.
- core: `World.contactRays`, `writeWheelContactPoint` and `commitContactPoints` for external hosts; the host-sync record grows a block after the four centre contacts. ABI unchanged.
- rapier, jolt: cast all five rays per tire by default (`fivePoints: false` to cast one).
- presets: real tire widths per class, and five checks on in the four road presets. Nothing changes on the built-in flat ground.
- physics: under the Rapier and Jolt hosts, which now cast five rays by default, the four road presets meet kerbs, steps and ledges earlier and lose speed crossing them. Built-in flat ground, goldens and recorded laps are unchanged.
