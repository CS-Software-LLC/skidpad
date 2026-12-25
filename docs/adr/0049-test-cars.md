# ADR-0049: Test cars, and the cup roadster

- Status: Proposed
- Date: 2026-12-25
- Ported from Contact Patch ADR-0024 and ADR-0028 (Colin's own C++ port of
  this engine). Relates to ADR-0047 (cars from figures). Checked headless;
  not yet driven on the wheel in Skidpad.

## Context

Colin wants a real car to compare with the same car in other simulators.
The class presets are generic on purpose, and cars from figures (ADR-0047)
only scale one of them. A race car on slicks, with known springs, tires and
alignment, is outside what scaling a road class reaches. Contact Patch built
one and Colin drove it there.

## Decision

- **A test car is a complete definition of one real car**, a JSON file in
  `apps/sandbox/src/cars/`. It is not a preset: nothing scales from it and
  the class presets and their tests are untouched.
- **The first is the cup roadster**, Contact Patch's car value for value,
  including the steering Colin chose on his G PRO (Contact Patch ADR-0028:
  15 mm of mechanical trail, 50 % power assist at every speed, column
  damping at speed 0.42), so the wheel goes light before the front lets go.
  [cup-roadster.md](../validation/cup-roadster.md) gives every value, its
  source and how sure it is.
- **No maker's name or likeness** in the car's name, its model or the
  sandbox. The real car is named only in the validation report, as the
  source of the figures. It is drawn with the sports car's model.
- **Sandbox only.** No published package carries it. Whether one should is
  Colin's call.
- **Its checks run in the Rust tests and the sandbox tests**, with Contact
  Patch's limits, written there before the car first ran. The definition is
  read from the same JSON by both. One limit is reported instead of
  checked: the rim's peak force within 10 % of 5.0 N·m, which is Contact
  Patch's default wheel strength, not Skidpad's.
- **Nothing comes from a simulator.** Other simulators are only for
  comparing how the cars behave.
- **Tire temperature off, five road checks on**, as in Contact Patch: the
  heat model was fitted to a road tire.

## Alternatives considered

- **A seventh preset.** A preset needs class figures and limits (ADR-0047)
  and is published. One real car has neither.
- **Overrides on the sports preset.** They would have to replace almost
  every value.

## Consequences

- The car can be wrong wherever a value is an estimate, above all the tire's
  curve, the gear ratios and the dampers.
- The sandbox's car list now holds a car id that is not a preset id
  (`CarId`); best laps and ghosts are stored under it.
- Another test car is one JSON file and one line in `cars/index.ts`.
