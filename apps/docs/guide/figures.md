# Cars from figures

A new car usually starts as a spec sheet: mass, weight split, wheelbase,
track, body size, power, drive, gearbox, tires and wheel size.
`fromFigures` in `@skidpad/presets` turns those figures into a complete
definition by scaling the closest class preset, so the new car keeps the
preset's tuning and validation (ADR-0047).

```ts
import { init, checkSetup } from "@skidpad/core";
import { classFigures, fromFigures, validateFigures } from "@skidpad/presets";

const sp = await init();
const figures = { ...classFigures(sp, "hatchbackFwd"), mass: 1310, peakPower: 110e3 };
console.log(validateFigures(sp, "hatchbackFwd", figures)); // [] when inside the class's limits
const def = fromFigures(sp, "hatchbackFwd", figures);
console.log(checkSetup(def)); // [] when nothing looks wrong
```

## The figures

All in SI units. Start from `classFigures(sp, classId)`, the class's own,
and change what the spec sheet gives.

| Figure                                  | Unit   | What it changes                                                                                        |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------ |
| `mass`                                  | kg     | Springs, dampers, bars, brakes, tire loads and inertias scale with it.                                 |
| `frontWeightShare`                      | 0 to 1 | Where the centre of mass sits along the wheelbase.                                                     |
| `wheelbase`, `trackWidth`               | m      | Axle positions; a wider track transfers less load.                                                     |
| `bodyLength`, `bodyWidth`, `bodyHeight` | m      | The render mesh's box. Height sets the centre-of-mass height; all three the inertias and frontal area. |
| `peakPower`                             | W      | The torque curve or motor scales to it.                                                                |
| `peakPowerRpm`                          | rpm    | Combustion only: the torque curve, idle and redline stretch to it.                                     |
| `drive`                                 |        | `frontWheelDrive`, `rearWheelDrive` or `allWheelDrive`.                                                |
| `gearbox`                               |        | `automatic` or `manual`.                                                                               |
| `tires`                                 |        | `road`, `sport`, `semiSlick`, `offRoad` or `kartSlick`: one preset's tire set.                         |
| `frontWheelRadius`, `rearWheelRadius`   | m      | Gearing, brake torque and wheel inertia follow.                                                        |
| `frontalArea`                           | m²     | 0 scales the class's area by the body's width and height.                                              |

Each class allows a band around its own figures, from
`classFigureLimits(sp, classId)`: for example mass −15 % to +20 % and power
−40 % to +50 %, and only the drives and tire sets that suit it (a kart is
rear drive on kart slicks). `fromFigures` clamps to the band; outside it,
pick another class.

## Setup checks

`checkSetup(def, { meshWheelRadius })` from `@skidpad/core` works on any
complete definition, derived or not. Each warning has a `code`, a plain
`message`, the `field` to change and a `direction` (+1 raise it, −1 lower
it):

- `bottomsUnderBraking`: the front springs reach the bump stops at 1 g.
- `springStifferThanTire`: the wheel will skip over bumps.
- `rideFrequency`, `dampingRatio`: outside the band a car drives well in.
- `rolloverRisk`: track over twice the centre-of-mass height below 1.
- `rearBrakesLockFirst`: without ABS, the rears lock before the fronts below 0.8 g.
- `inertiaTooLow`: far below a solid box of the car's size.
- `wheelspinInEveryGear`: the top-gear drive force beats the tires.
- `substepRateTooLow`: fewer than ten substeps per period of the stiffest mode.
- `wheelRadiusMismatch`: the tire radius is more than 5 % off the mesh's wheel.

The presets raise none, apart from the kart's and the pickup's rear
brakes, which lock first as their real counterparts do.
