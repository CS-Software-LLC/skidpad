---
"@skidpad/core": minor
---

The feel tire can lose cornering grip when it leans away from the corner, off by default (ADR-0056). `camberGripLoss` is the loss per radian squared of lean (the Magic Formula's `PDY3`), `camberGripLossFromDeg` the lean it starts from and `camberGripLossMax` its cap. With it, a car on slicks that a kerb puts on two wheels slides back down instead of tripping over its own tires.

physics: none unless `camberGripLoss` is set; every preset and validation figure is unchanged.
