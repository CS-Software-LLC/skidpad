# Tire temperature

A four-wheel car can track three temperatures per tire, the tread, the
carcass and the air inside, and the inflation pressure that follows the air
([ADR-0044](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0044-tire-temperature-and-pressure.md)).
The four road presets ship with it on; the kart and the open-wheeler, and
any definition without a `tireHeat` block, run at their warm figures as
before.

## What heats and cools a tire

- **Sliding** heats the tread: the power the contact force loses to slip,
  of which about 38 % enters the tire and the rest the road.
- **Rolling** heats the carcass: the rolling-resistance moment times the
  wheel's spin. A surface's extra rolling resistance (grass, gravel) is work
  done on the ground and does not heat the tire.
- **The air** cools the tread and the carcass, more with speed.
- **The road** cools the tread, more with speed and load.
- **The inside air** follows the carcass, and the pressure follows the
  inside air by the gas law.

The heat step is implicit, so it is stable at any substep rate, and heat in,
out and stored balance exactly.

## What temperature does to a tire

- **Grip** peaks at a warm tread (`warmTreadC`, 45 °C) and falls by 10 %
  `gripTemperatureWidth` (50 K) either side of it.
- **Cornering stiffness** falls as the carcass warms, about 20 to 25 % from
  cold to hot, and the lateral relaxation length with it.
- **Vertical stiffness** follows the pressure, for cars with unsprung mass.

At the warm state every effect is exactly 1, so turning the feature on does
not move a warm car. Cars start warm unless `tireHeat.coldStart` is set.
In the C++ port of this core, from cold at 0 °C the road presets lost
about 0.05 to 0.08 g on the skidpad and stopped 4 to 5 m longer from 70 mph
until the tires warmed.

## Settings

`tireHeat` on the vehicle:

| Field       | Unit | Default | Limits    | Effect                                     |
| ----------- | ---- | ------- | --------- | ------------------------------------------ |
| `enabled`   | -    | false   |           | Temperatures change the tires.             |
| `coldStart` | -    | false   |           | Tires start at `ambientC` instead of warm. |
| `ambientC`  | °C   | 25      | −60 to 60 | Hotter air: hotter tires.                  |
| `roadC`     | °C   | 25      | −60 to 90 | Hotter road: hotter tread.                 |

`axles[].thermal` holds each axle's tire properties. The defaults suit a
passenger-car tire of any size, because heat capacities and conductances
scale with `ratedLoad` (the tire's nominal load over 0.8 when 0). The ones
a tuner is most likely to touch:

| Field                    | Unit | Default | Effect                                            |
| ------------------------ | ---- | ------- | ------------------------------------------------- |
| `warmTreadC`             | °C   | 45      | Tread temperature of peak grip.                   |
| `gripTemperatureWidth`   | K    | 50      | Smaller: a narrower working range.                |
| `corneringStiffnessLoss` | 1/K  | 0.0064  | Higher: sharper when cold, softer when hot.       |
| `coldPressure`           | Pa   | 230 000 | Pressure set cold; more pressure, a stiffer tire. |
| `treadHeatCapacity`      | J/K  | 5600    | Higher: the tread warms and cools slower.         |

The full list, with limits, is in the definition schema and in ADR-0044.

## Telemetry

`TireTreadTemp_FL` to `_RR` and `TireCarcassTemp_FL` to `_RR` (°C) and
`TirePressure_FL` to `_RR` (Pa gauge). They read 0 while the feature is
off.

## How far to trust it

It is fitted to one warm-up curve, Calspan's average of 12 radial tires at
50 mph, and checked against ten tires it was not fitted to: their pressures
come out within 1 psi, but their inside air reads about 7 °C too hot on
average, probably because the test room was cooler than the report lets us
assume ([docs/validation/tire-temperature.md](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/validation/tire-temperature.md)).
No measured data stands behind the shape of grip against temperature.
