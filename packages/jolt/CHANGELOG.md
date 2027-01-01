# @skidpad/jolt

## 0.23.0

### Patch Changes

- Updated dependencies [3c53d43]
- Updated dependencies [1bed3c2]
  - @skidpad/core@0.23.0

## 0.22.0

### Minor Changes

- b8704c2: physics: Cars are no longer thrown up by steep steps and banks. With five road checks per tire (`tireContact.fivePoints`), a tire whose hub stood over the face of a step was pushed up with up to 100 tonnes. Ground lower than the one under the hub no longer lifts it (ADR-0062). Nothing changes on ground less steep than 50 %, but laps that go over the edges of kerbs can come out different.

  physics: The default chassis shape of `createChassisBody` now rises at both ends, so the wheels meet a bank before the nose does (ADR-0063). A size of your own is still a plain box.

### Patch Changes

- Updated dependencies [5e2cb86]
- Updated dependencies [b8704c2]
  - @skidpad/core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [2fd0b3c]
  - @skidpad/core@0.21.0

## 0.20.0

### Patch Changes

- @skidpad/core@0.20.0

## 0.19.0

### Minor Changes

- b5dbea2: Change a car while it drives, and follow another one (ADR-0057, ADR-0058). `World.setTire` changes one tire's wear or temperatures without resetting the car, `World.setExtraMass` adds fuel or ballast, and `World.setSlipstream` gives a car close behind another less drag and less downforce, as much as `aero.slipstreamDragLoss` and `aero.slipstreamLiftLoss` allow. New channels: `TireGrip_*` (grip left with wear and heat), `ExtraMass`, `SlipstreamDrag` and `SlipstreamLift`. `RapierVehicle.setExtraMass` and `JoltVehicle.setExtraMass` change the host's body as well.

  physics: none unless one of these is called; every preset and validation figure is unchanged.

### Patch Changes

- Updated dependencies [15ba9c4]
- Updated dependencies [b5dbea2]
  - @skidpad/core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [50bcc4a]
  - @skidpad/core@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [8063c9e]
  - @skidpad/core@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [3e1f456]
  - @skidpad/core@0.16.0

## 0.15.1

### Patch Changes

- Updated dependencies [ec28054]
  - @skidpad/core@0.15.1

## 0.15.0

### Patch Changes

- @skidpad/core@0.15.0

## 0.14.0

### Minor Changes

- 676c10e: - core: five road checks per tire (ADR-0045). `tireContact.fivePoints` on the vehicle and `axles[].tireWidth` per axle. A round tire rolls over five rays and the leading ray's remembered hits, so kerbs, steps and ledges are met where a real tire meets them, and an edge pushes back. Off, or under a host that casts one ray, bit for bit as before.
  - core: `World.contactRays`, `writeWheelContactPoint` and `commitContactPoints` for external hosts; the host-sync record grows a block after the four centre contacts. ABI unchanged.
  - rapier, jolt: cast all five rays per tire by default (`fivePoints: false` to cast one).
  - presets: real tire widths per class, and five checks on in the four road presets. Nothing changes on the built-in flat ground.
  - physics: under the Rapier and Jolt hosts, which now cast five rays by default, the four road presets meet kerbs, steps and ledges earlier and lose speed crossing them. Built-in flat ground, goldens and recorded laps are unchanged.

### Patch Changes

- Updated dependencies [8411a43]
- Updated dependencies [676c10e]
- Updated dependencies [0cde379]
- Updated dependencies [5acc172]
- Updated dependencies [6a75275]
- Updated dependencies [b597d7f]
- Updated dependencies [676c10e]
  - @skidpad/core@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [66f418f]
- Updated dependencies [bfe0e3b]
- Updated dependencies [fe4fcda]
- Updated dependencies [eb0c72c]
- Updated dependencies [7e20b64]
- Updated dependencies [240be23]
- Updated dependencies [db0774a]
- Updated dependencies [8062a9a]
- Updated dependencies [f3b6ebb]
  - @skidpad/core@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [348c086]
  - @skidpad/core@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [4fdd76f]
- Updated dependencies [d84f818]
  - @skidpad/core@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [4d307e7]
- Updated dependencies [ce60316]
- Updated dependencies [42a2ccb]
- Updated dependencies [50a4b6e]
- Updated dependencies [199e026]
- Updated dependencies [c1cd84d]
  - @skidpad/core@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [e678655]
- Updated dependencies [ad29b23]
- Updated dependencies [9f63e1b]
- Updated dependencies [e0a1f6d]
- Updated dependencies [4387e31]
- Updated dependencies [0c81cc1]
- Updated dependencies [0f666ac]
- Updated dependencies [1fdebfa]
- Updated dependencies [22a18a0]
  - @skidpad/core@0.9.0

## 0.8.0

### Minor Changes

- 446d725: Definitions are typed for what they are:

  - Breaking (types only): `presets.*` and `preset()` are typed as `PresetDefinition`, a partial definition with a complete `name` and `chassis`, instead of a full `VehicleDefinition` they never were (no preset carries static toe or per-axle track widths, and `hatchbackFwd`, `kart` and `pickup4x4` carry no `assists`, so every assist is off on them). Reading `preset("kart").assists.abs` no longer type-checks and then throws. The package docs list which presets ship which assists.
  - `sp.completeDefinition(def)` returns a partial definition completed with the core's defaults exactly as `addVehicle` reads it.
  - `createChassisBody` in `@skidpad/rapier` and `@skidpad/jolt` takes a partial definition and reads the chassis sizes it needs, with an error pointing at `completeDefinition` when one is missing.
  - `@skidpad/rapier` types Rapier structurally, so `@dimforge/rapier3d-deterministic-compat` works without a cast and without installing the standard build; both are optional peer dependencies. `surfaceIdsByHandle(map)` builds the `surfaceId` callback from a collider-handle map, and the option's docs no longer suggest collider user data, which Rapier colliders do not have.

### Patch Changes

- 875ff5b: Every package now ships a README (install, a minimal example, links to the guide), so the npm pages are no longer empty; the core's covers bundling a Node server.

  Breaking (types only): `World.read` and `WorkerWorld.read` take a `ChannelName`, the union of every telemetry channel name, so a typo such as `"Speeed"` fails to compile instead of throwing at runtime; `readAll` returns `Record<ChannelName, number>`. `CHANNEL_NAMES` lists them at runtime. Per-wheel names compose from `WHEEL_ORDER` (`` `SlipRatio_${WHEEL_ORDER[i]}` ``); a name held in a plain `string` needs a `ChannelName` type, or use `sp.channel(name)` and `telemetryView` to probe.

- Updated dependencies [a69723f]
- Updated dependencies [4365732]
- Updated dependencies [df5031b]
- Updated dependencies [5f88288]
- Updated dependencies [446d725]
- Updated dependencies [875ff5b]
- Updated dependencies [78cd842]
- Updated dependencies [f48a141]
- Updated dependencies [a69723f]
- Updated dependencies [d61b245]
  - @skidpad/core@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [af4ad45]
  - @skidpad/core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [9e42f48]
  - @skidpad/core@0.6.0

## 0.5.0

### Minor Changes

- 7cec8a8: Milestone 7, scale. Core: per-vehicle level of detail (`setLod`: full,
  single-track, frozen, with a substep-rate override) that carries a car's
  motion across a model switch, `stepMany` for batched stepping, and a
  path-following driver inside the step (`setAi`, `aiStatus`, `clearAi`) with
  a curvature and braking speed profile; `LodController` picks levels by
  distance with hysteresis. A snapshot of the other model restores by
  switching to it. WASM ABI version 5. New packages: `@skidpad/replay`
  (deterministic replays as inputs plus keyframes, seekable, and pose-track
  ghosts, with binary formats), `@skidpad/worker` (a world in a Web Worker or
  Node worker thread), and `@skidpad/jolt` (Jolt Physics host adapter). A
  Babylon.js example on Jolt.

### Patch Changes

- 375b78b: Every `@skidpad/*` package now releases at one shared version. The packages
  that build on `@skidpad/core` depend on it with a caret range (`^0.5.0`)
  instead of an exact version, so an app's own `@skidpad/core` is shared rather
  than installed twice.
- Updated dependencies [e578005]
- Updated dependencies [c9afbb2]
- Updated dependencies [8502c19]
- Updated dependencies [7cec8a8]
- Updated dependencies [43ef906]
  - @skidpad/core@0.5.0
