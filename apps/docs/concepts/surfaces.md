# Surfaces

A surface is what the ground under a wheel does to the tire: a scale on its
friction, a scale on its rolling resistance, a ploughing drag, and
optionally a road texture of roughness and ridges. The host
tags every wheel contact with a surface id, the world holds a small table
that says what each id means, and the tire models apply the scales inside
their own equations, so the surface is part of the physics, of every replay
and of the state hash
([ADR-0014](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0014-surface-table.md)).

The table holds at most 16 surfaces. Id 0 is the surface the tire
parameters describe, usually dry asphalt, and an id beyond the table reads
as id 0, so a host may tag its colliders before the application has
described every surface. The default table is the reference surface
everywhere: grip 1, rolling resistance 1, drag 0.

## What the scales do

**Grip** multiplies the tire's peak friction the way the Magic Formula's
`λμ` does (Pacejka, _Tire and Vehicle Dynamics_, §4.3.2), which is where
that model puts a change of road surface. In the feel model it scales
`peakFriction`; in the Magic Formula model it scales `lmux` and `lmuy`. The
stiffnesses are untouched, so on a slippery surface the force peaks at a
smaller slip, as a tire on ice does: the car reaches the limit sooner and
with less warning, which is the right behaviour and the reason the scale is
not applied to the force as a whole. The feel tire shrinks its peak slip
ratio and angle by the same grip (Pacejka's similarity method); before
[ADR-0043](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0043-grip-by-surface.md)
it kept the dry peak slip, and so a softer curve on ice.

**Sliding grip** (`slideGrip`, optional) scales the friction of a tire
that slides, when it differs from the peak: wet asphalt keeps more of its
peak grip than of its sliding grip, so locked wheels lose more on a wet
road than ABS does. It defaults to `grip`, and a tire never slides with
more than its peak.

**Rolling resistance** scales the tire's rolling-resistance moment. Gravel
and grass roughly double it; ice is a little below asphalt.

**Drag** is the ploughing resistance of a surface the tire sinks into:
gravel, sand, snow. It is quoted in newtons per newton of load and opposes
the velocity of the contact patch in the contact plane. It acts on the
chassis at the contact, not on the wheel, so it slows the car without
changing the wheel's spin or its slip; the tire still rolls freely over
sand, it is the car that is held back. Below the tire's `lowSpeedFloor` the
force fades linearly to zero with speed, the same treatment rolling
resistance gets ([ADR-0005](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0005-tire-low-speed-handling.md)),
so a car parked on gravel sees a small viscous force and never one that
switches sign.

**Locked drag** (`lockedDrag`, N per N of load, default 0) adds to the drag
in proportion to the share of its travel the tread slides: all of it for a
locked wheel, none for a rolling one. A sliding tire digs into loose ground
and pushes a wedge of it ahead, so on gravel locked wheels stop shorter than
ABS, as measured (ADR-0043).

## Road texture

A surface can also carry a texture
([ADR-0036](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/adr/0036-road-texture.md)),
which is what makes the road felt through the seat and the steering wheel:

- **`roughness`** is the road's class in ISO 8608, the displacement
  spectral density at 0.1 cycles/m in 10⁻⁶ m³: class A (a good road) is up
  to 32, B 32 to 128, C 128 to 512, D 512 to 2048. The core builds a fixed
  random road with that spectrum over wavelengths from 4 m down to 0.25 m;
  class A is under a millimetre RMS, class C a few millimetres.
- **`ridgeHeight`** and **`ridgeSpacing`** (m) add a grid of crests, like a
  kerb's ripples or cobbles. A wheel rolling along a world axis crosses
  crests half the height every spacing; one rolling diagonally, full-height
  crests. The spacing must be at least 0.1 m.

The texture is a height over the world plane, so the same spot is the same
bump every lap and in every replay. Under each four-wheel car's wheels it
raises the ground (the suspension and tire carry it as load), and its
slope pushes the wheel back up a rise and forward down a fall, a force that
reaches the steering through the scrub radius and the kingpin inclination.
That is the kick through the rim when one side runs over a kerb; with both
front wheels on the same ridges the kicks cancel through the rack. The
single-track model ignores texture. All three default to 0, which costs
nothing and changes nothing.

Texture costs about 3 µs per car per substep natively on a textured
surface, so a world with many full-detail cars on rough ground pays for it.

## Where the id comes from

On the built-in host, `world.setSurface(vehicle, id)` sets the surface of
the flat ground under every wheel of that vehicle; the sandbox's surface
selector calls it. `world.setWheelSurface(vehicle, wheel, id)` sets one
wheel's (`"FL"`, `"FR"`, `"RL"`, `"RR"` or 0 to 3), so a car can drop two
wheels onto the grass without the whole car leaving the road. The
single-track model runs each axle on the mean of its two wheels' surfaces.

An external host tags each contact itself: `WheelContact.surfaceId` is the
last field of the record `writeWheelContact` fills in, and defaults to 0.
The Rapier adapter takes a `surfaceId` callback that maps the collider a
wheel ray hit to an id (see [Driving a Rapier body](/guide/rapier#surfaces)).

`world.setSurfaces(list)` replaces the table: entry `i` is surface id `i`.
Each entry is `{ grip, slideGrip, rollingResistance, drag, lockedDrag,
roughness, ridgeHeight, ridgeSpacing }`, missing fields take the reference
values, and the whole list is validated before anything changes (grip and
sliding grip 0 to 5, drag and locked drag 0 to 1 N/N, roughness 0 to 8192,
ridge height 0 to 0.05 m).

```ts
import { surfaceTable, surfaceId } from "@skidpad/presets";

world.setSurfaces(surfaceTable({ texture: true }));
world.setSurface(car, surfaceId("gravel"));
```

## The reference table

`@skidpad/presets` exports `surfaces`, the table below in id order, with
`surfaceTable()` giving the plain entries for `setSurfaces` (with the
texture only when called as `surfaceTable({ texture: true })`, so a table
that ran before texture existed runs unchanged) and
`surfaceId("snow")` the index of a named surface. Grip is the friction
coefficient of the surface relative to dry asphalt. Wet asphalt, grass,
wet grass, gravel, snow and ice are fitted to measured stops
(ADR-0043, [surface grip validation](https://github.com/CS-Software-LLC/skidpad/blob/main/docs/validation/surface-grip.md));
the others come from the ranges published for passenger-car tires (J. Y.
Wong, _Theory of Ground Vehicles_, ch. 1; T. D. Gillespie, _Fundamentals of
Vehicle Dynamics_, ch. 10). The fits are shares of the sports car's own dry
grip, so a car on weaker tires stops a little longer than the measurements.
Rolling-resistance scales follow Wong's coefficients by surface relative to
a hard road. The ploughing drag is an order-of-magnitude figure for the
motion resistance of a tire on a deformable surface (Wong ch. 2), chosen so
a car coasts to a stop on sand in a few car lengths.

| Id  | Name         | Grip | Sliding | Rolling resistance | Drag (N/N) | Locked drag | Source                                                                                                               |
| --- | ------------ | ---- | ------- | ------------------ | ---------- | ----------- | -------------------------------------------------------------------------------------------------------------------- |
| 0   | `asphaltDry` | 1    | 1       | 1                  | 0          | 0           | The reference surface the tire parameters describe.                                                                  |
| 1   | `concrete`   | 0.95 | 0.95    | 0.9                | 0          | 0           | Wong ch. 1: peak coefficients on dry concrete a little below dry asphalt; rolling resistance slightly lower.         |
| 2   | `asphaltWet` | 0.91 | 0.76    | 1.1                | 0          | 0           | Fitted to NHTSA's driver braking study: from 100 km/h, wet 55 m against dry 50 m with ABS, 66 m against 54 m locked. |
| 3   | `cobbles`    | 0.75 | 0.75    | 1.6                | 0          | 0           | Wong ch. 1: dry cobbles 0.6–0.8 of asphalt; rolling resistance well above asphalt.                                   |
| 4   | `gravel`     | 0.45 | 0.45    | 2                  | 0.02       | 0.3         | Stops in the published 0.4–0.7 g; locked drag fitted to NHTSA's 27 % longer ABS stops (SAE 1999-01-1287).            |
| 5   | `dirt`       | 0.65 | 0.65    | 1.5                | 0.01       | 0           | Wong ch. 1: hard-packed earth road 0.6–0.7 of asphalt.                                                               |
| 6   | `grass`      | 0.36 | 0.37    | 2.5                | 0.03       | 0           | Sliding fitted to locked stops on dry ryegrass, 0.36–0.38 g (Cenek et al.); peak an estimate.                        |
| 7   | `sand`       | 0.4  | 0.4     | 3                  | 0.12       | 0           | Wong ch. 2: the motion resistance of a tire sinking into loose sand is of the order of a tenth of the load.          |
| 8   | `snow`       | 0.33 | 0.33    | 1.5                | 0.04       | 0           | Wong ch. 1, Gillespie ch. 10: packed snow 0.2–0.35; NHTSA's braking tests 0.24–0.37.                                 |
| 9   | `ice`        | 0.18 | 0.18    | 0.8                | 0          | 0           | Alaska tests (TRR 1501): 39.0 m to stop from 40.3 km/h on all-season tires.                                          |
| 10  | `kerb`       | 0.9  | 0.9     | 1.2                | 0          | 0           | Painted concrete kerbing, a little below dry asphalt.                                                                |
| 11  | `grassWet`   | 0.21 | 0.21    | 2.5                | 0.03       | 0           | Fitted to locked stops on wet ryegrass, 0.21–0.24 g (Cenek et al.).                                                  |
| 12  | `kerbWet`    | 0.55 | 0.35    | 1.2                | 0          | 0           | Estimate, guided by NHTSA's wet epoxy and wet road-marking tests.                                                    |

Full source links are in each entry's `source` field.

The texture of each entry (roughness as an ISO 8608 class, and ridges) is
an estimate:

| Name         | Roughness (10⁻⁶ m³) | Ridges            |
| ------------ | ------------------- | ----------------- |
| `asphaltDry` | 8 (class A)         |                   |
| `concrete`   | 8 (class A)         |                   |
| `asphaltWet` | 8 (class A)         |                   |
| `cobbles`    | 256 (class C)       | 6 mm every 0.15 m |
| `gravel`     | 256 (class C)       |                   |
| `dirt`       | 128 (class B/C)     |                   |
| `grass`      | 128 (class B/C)     |                   |
| `sand`       | 64 (class B)        |                   |
| `snow`       | 64 (class B)        |                   |
| `ice`        | 2                   |                   |
| `kerb`       | 8 (class A)         | 12 mm every 0.5 m |
| `grassWet`   | 128 (class B/C)     |                   |
| `kerbWet`    | 8 (class A)         | 12 mm every 0.5 m |

The table is a starting point, not a measurement of any particular road.
An application is free to build its own, or to use the ids for its own
materials and leave the entries it does not need at the reference values.

## Telemetry

`SurfaceId_FL` to `SurfaceId_RR` report the id each wheel ran on during the
last substep and `SurfaceGrip_FL` to `SurfaceGrip_RR` the grip scale it
resolved to, which is the quickest way to see whether a host is tagging its
colliders as intended.

## In the validation table

The [validation page](/validation/) repeats the 100–0 km/h stop on wet
asphalt, gravel, snow and ice for every preset, with locked wheels and with
the ABS assist. Braking distance scales roughly with the inverse of the
grip: the hatchback's dry stop of under 50 m becomes about 60 m on wet
asphalt with locked wheels and about 250 m on ice. On gravel, locked wheels
stop shorter than ABS. A car with rear-only
brakes, such as the kart, locks its rear wheels on a slippery surface and
swaps ends; the scenario reports `spun` and the distance it travelled
before coming to rest, and the table shows "spins" for that cell.
