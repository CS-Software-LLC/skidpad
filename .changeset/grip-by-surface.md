---
"@skidpad/core": minor
"@skidpad/presets": minor
---

- core: surfaces take `slideGrip` (the sliding friction's scale, default `grip`) and `lockedDrag` (extra ploughing drag from a sliding tire, N per N, default 0). ADR-0043.
- physics: on a slippery surface the feel tire now peaks at a smaller slip with its stiffness kept, as the Magic Formula already did. The reference surface is unchanged.
- physics: the reference surface table is fitted to measured stops: wet asphalt 0.91 peak / 0.76 sliding, grass 0.36, gravel 0.45 with locked drag 0.3 (locked wheels stop shorter than ABS), snow 0.33, ice 0.18. New rows `grassWet` and `kerbWet` at ids 11 and 12; existing ids are unchanged. docs/validation/surface-grip.md.
