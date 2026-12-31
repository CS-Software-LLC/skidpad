# Tire wear

A four-wheel car can wear its tires, each on its own
([ADR-0055](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0055-tire-wear.md)).
It is off by default, in every preset too.

- **Sliding wears the tread**: the energy the contact force loses to slip,
  times the rubber's abradability. Slip grows with force, so twice the
  cornering wears a tire about four times as fast.
- **An overheated tread wears faster**, if
  [tire temperature](/concepts/tire-temperature) is on as well.
- **Grip falls** in proportion to the tread that is gone.

## Settings

`tireWear` on the vehicle:

| Field       | Unit | Default | Limits | Effect                                                         |
| ----------- | ---- | ------- | ------ | -------------------------------------------------------------- |
| `enabled`   | -    | false   |        | The tires wear.                                                |
| `startWorn` | -    | all 0   | 0 to 1 | Tread already gone at the start and after a reset: FL FR RL RR |

`axles[].wear`:

| Field          | Unit  | Default | Limits         | Effect                                                  |
| -------------- | ----- | ------- | -------------- | ------------------------------------------------------- |
| `treadDepth`   | m     | 0.0064  | 0.0005 to 0.05 | Rubber that can wear away. Higher: lasts longer.        |
| `abradability` | mm³/J | 0.02    | 0 to 10        | Rubber lost per joule of sliding. Higher: wears faster. |
| `hotWearWidth` | K     | 60      | 5 to 500       | Excess over `thermal.warmTreadC` that doubles the wear. |
| `wornGripLoss` | -     | 0.1     | 0 to 0.9       | Share of the grip gone when the tread is.               |

## Putting a car back

`resetVehicle` gives a car the tires its definition names, new ones by
default. To put a car back on the road with the tires it has, read its four
`TireWear_*` channels, reset, and hand each one back with
`world.setTire(vehicle, "FL", { worn })`. The same call with `worn: 0` is a
pit stop: it changes one tire and nothing else about the car
([ADR-0057](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0057-changing-a-car-while-it-drives.md)). With tire
temperature on it can also set `treadC` and `carcassC`.

`setDefinition` on its own never changes the tires a car is on.

## Telemetry

`TireWear_FL` to `_RR`: the share of the tread gone, 0 new to 1 worn out.
They read 0 while the feature is off.

`TireGrip_FL` to `_RR`: the tire's peak grip as a share of the same tire new
and at its best temperature, so it shows wear and heat together. The surface
is not in it.

## How far to trust it

The form follows a published model; the values are estimates. No measured
stint stands behind them. The default grip loss suits a racing tire. A road
tire's dry grip may well rise as it wears.
