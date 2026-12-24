---
"@skidpad/core": patch
---

- physics: Magic Formula (`.tir`) tires now push toward their camber lean. The formula took the vehicle's camber (positive leaning to +y) where the file's ISO inclination angle is positive leaning to −y, so every file's camber thrust was reversed. Feel tires and every preset are unchanged. ADR-0041.
- core: `tyreside` on Magic Formula tires (1 left, the default; −1 right; 0 never mirrored). `importTir` reads `TYRESIDE`. A four-wheel car uses the mirror image of the tire on the other side, so ply steer and conicity no longer steer the car. Set `tyreside: 0` for the old behaviour.
- core: Magic Formula friction and longitudinal stiffness stop at 5 % of nominal, and the cornering-stiffness load shape at zero, far past a file's measured loads, where the straight-line fits would make the tire push the car.
