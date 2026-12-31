---
"@skidpad/core": minor
"@skidpad/rapier": minor
"@skidpad/jolt": minor
---

physics: Cars are no longer thrown up by steep steps and banks. With five road checks per tire (`tireContact.fivePoints`), a tire whose hub stood over the face of a step was pushed up with up to 100 tonnes. Ground lower than the one under the hub no longer lifts it (ADR-0062). Nothing changes on ground less steep than 50 %, but laps that go over the edges of kerbs can come out different.

physics: The default chassis shape of `createChassisBody` now rises at both ends, so the wheels meet a bank before the nose does (ADR-0063). A size of your own is still a plain box.
