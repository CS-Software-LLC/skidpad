# ADR-0057: Changing a car while it drives

- Status: Proposed
- Date: 2026-12-31
- Relates to: ADR-0002 (chassis proxy), ADR-0044 (tire heat), ADR-0055 (tire
  wear).

## Context

Skidpad Sim, the game built on these packages, has race weekends with tire
wear, fuel and pit stops. Three things a race does had no call in the core:

- **New tires at a pit stop.** Only `resetVehicle` fitted tires, and it also
  stops the car, its engine and its suspension.
- **Fuel.** Mass is part of the definition. The game wrote a new definition
  every few seconds, and the body on an external host kept its old mass.
- **How much grip a tire has left.** The game copied the heat and wear
  formulas to show it, and a copy goes wrong when the original changes.

## Decision

**`World.setTire(vehicle, wheel, { worn, treadC, carcassC })`** changes one
tire and nothing else. A field left out stays as it is. The air inside takes
the carcass temperature. It is refused where it could have no effect: on the
single-track model, `worn` without `tireWear.enabled`, temperatures without
`tireHeat.enabled`.

**`World.setExtraMass(vehicle, kg)`** adds mass to the definition's, or takes
some away.

- The three inertias grow in the same proportion as the mass, which is right
  for mass spread like the car's own, and the centre of mass does not move
  **[DERIVED]**. Fuel in a tank low between the axles moves both a little;
  that needs a tank position, which nobody has asked for.
- The springs keep the preload that holds the definition's mass at its ride
  height, so a heavier car sits lower, as a real one does.
- Total mass must stay between half and twice the definition's. Beyond that
  it is another car, and its springs and brakes do not fit it.
- It stays through `resetVehicle`, `setDefinition` and `setLod`, because fuel
  does. It is not in a snapshot: like the definition, it is something the
  host owns and sets.

`RapierVehicle.setExtraMass` and `JoltVehicle.setExtraMass` do the same and
give the host's body the same mass and inertia.

**`TireGrip_FL` to `_RR`** is the tire's peak grip as a share of the same tire
new and at its best temperature. The surface is not in it: that is
`SurfaceGrip_*`. **`ExtraMass`** is the mass on board, kg.

## Checks

`crates/skidpad-core/tests/race_car_tests.rs`, limits set before the code,
`packages/core/test/race-car.test.ts` and the tests of the Rapier and Jolt
adapters, which compare the body's mass and inertia with the core's.

Without a call to either, every result is bit for bit as before.

## Consequences

- Replays store neither call. A game that uses them repeats them in
  `beforeStep`, and re-applies the extra mass after a seek.
- The definition no longer has to change for fuel, so ride height does not
  jump back up when the springs' preload is worked out again.

## Alternatives considered

- **Mass through `setDefinition`.** It works out the preload for the new
  mass, so the car never sits lower, and it reads a whole definition as JSON.
- **Fuel as a core feature**, with a tank and a consumption map. The core
  would need data per engine. The host can work out what it burned from the
  telemetry and set the mass.
- **In the snapshot.** It would change the snapshot's format for a number the
  host already has.
