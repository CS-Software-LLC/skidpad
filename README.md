# Skidpad

**Deterministic, simulation-style vehicle physics for the web.** A Rust core compiled
to WebAssembly, TypeScript everywhere else, built in public from the published
literature.

[![CI](https://github.com/CS-Software-LLC/skidpad/actions/workflows/ci.yml/badge.svg)](https://github.com/CS-Software-LLC/skidpad/actions/workflows/ci.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](#license)

> The name comes from the skidpad, the constant-radius circle used to measure a
> car's grip and balance, and the manoeuvre this project's validation runner
> runs on every commit (ISO 4138).

**Built with heavy use of AI (Claude), directed by Colin and tested on a real
force feedback wheel.**
That's why the validation is published, misses included: see
[What "validated" means here](#what-validated-means-here).

## Why another vehicle physics package

Existing web options (Rapier's raycast vehicle, cannon-es, Jolt's wheeled
vehicle, assorted demos) each cover part of the problem. Skidpad aims to
win on specific, measurable axes, together:

1. **Simulation-style models.** Slip-based tires with combined slip, load
   sensitivity, transient response, and aligning torque. A coupled drivetrain
   (engine or motor, clutch, gearbox, differentials) solved implicitly with
   the wheels. Checked against linear vehicle-dynamics theory and against an
   independent multibody simulator on standard manoeuvres, with the results
   and the misses published. Checked against one real car's instrumented
   handling tests only with its setup partly estimated and partly fitted;
   see [What "validated" means here](#what-validated-means-here).
2. **Stability.** No jitter at rest, no explosions across the supported
   timestep range, cars park on slopes, brakes lock without chatter. Tested
   like a feature.
3. **Cross-browser bit-exact determinism.** Same inputs, byte-identical state
   in every browser engine, by construction: plain WebAssembly float
   arithmetic plus software transcendentals (ADR-0006). CI checks it in
   Chromium, Firefox, WebKit and Node on x86 Linux; ARM and shipping Safari
   are expected by design but not yet tested in CI. Replays, ghosts,
   verifiable leaderboards, lockstep and rollback multiplayer follow from it.
4. **Performance at scale.** One player car at 1 kHz for a small fraction of a
   frame; dozens of AI cars at lower detail through the same API.
5. **Host- and renderer-agnostic.** Rapier first, Jolt next, a built-in
   minimal host for headless use. Three.js, R3F, and Babylon through thin
   adapters.
6. **Arcade to sim from one model.** Assists sit on top of the same physics.
7. **The best tooling.** Telemetry from day one, a live tuning editor, a
   headless validation runner, interactive docs, force-feedback signals.

## Status

Milestones 0 to 7 are done and milestone 8, dogfooding, is under way. The
core runs a four-wheel model with independent suspension on a
six-degree-of-freedom chassis proxy, a Rapier adapter hosts that chassis in
a real scene, and the planar single-track model stays as the level-of-detail
model. Stability is a tested feature: parked
cars hold on slopes, brakes lock once and stay locked, the manoeuvres agree
across the supported timestep range, and snapshots restore the full model
exactly. Milestone 4 added the drivetrain: a combustion engine or electric
motor, a clutch, a gearbox with reverse, open, locked and limited-slip
differentials and a centre differential, solved implicitly with the wheels.
Milestone 5 added steering geometry (mechanical trail, scrub radius, power
assist, jacking) so the steering torque is a force-feedback signal, a
stateless assists layer (ABS, traction and stability control, speed-sensitive
steering) that replays reproduce, and in `@skidpad/input` calibrated wheel
profiles, touch controls and force-feedback sinks over WebHID, Logitech
first. Milestone 6 added a surface table (grip, rolling resistance and
ploughing drag per contact, looked up inside the tire models), aero lift per
axle with the drag on a line above the centre of mass, solid axles that keep
their wheels upright to the road, roll-centre heights that send part of the
lateral load transfer through the links, the step-steer and double-lane-change
manoeuvres, three more reference vehicles (a solid-axle pickup, an electric
crossover, a winged open-wheeler) and a live tuning editor in the sandbox.
Milestone 7 added level of detail, batched stepping, a worker mode, replays
and ghosts, a path-following driver, the Jolt adapter and a Babylon example.
Since then, unsprung mass is an opt-in second mass at each corner (a beam
with its own heave and roll on a solid axle) that the presets turn on
(ADR-0028), and the steering torque has grown what a wheel needs to feel
settled: a power-assist boost curve that fades with speed, self-centring
from kingpin inclination and caster, column damping that rises with speed,
and force-feedback channels averaged over the host step or sliced within it
(ADR-0029 to ADR-0034).
Every number below comes from the validation runner that CI executes on each
commit.

| Vehicle (preset)       | Understeer gradient, four-wheel | Single-track | Linear theory with trail | 0–100 km/h | 100–0 km/h, no ABS        |
| ---------------------- | ------------------------------- | ------------ | ------------------------ | ---------- | ------------------------- |
| Light FWD hatchback    | 2.99 deg/g                      | 2.95 deg/g   | 2.92 deg/g               | 9.8 s      | 48.2 m (43.9 m with ABS)  |
| RWD sports car         | 2.98 deg/g                      | 2.90 deg/g   | 2.86 deg/g               | 5.2 s      | 41.8 m (38.4 m with ABS)  |
| Kart                   | -0.21 deg/g (solid axle push)   | 0.31 deg/g   | 0.36 deg/g               | 10.9 s     | 57.1 m (rear brakes only) |
| Pickup 4x4             | 2.97 deg/g                      | 2.71 deg/g   | 2.68 deg/g               | 7.3 s      | 49.1 m (44.2 m with ABS)  |
| Electric crossover AWD | 3.00 deg/g                      | 3.04 deg/g   | 2.98 deg/g               | 5.0 s      | 47.8 m (43.2 m with ABS)  |
| Open-wheeler           | 0.65 deg/g                      | 0.60 deg/g   | 0.66 deg/g               | 2.9 s      | 24.0 m (22.5 m with ABS)  |

The four road cars are fitted to 3.0 deg/g with compliance steer, the middle
of measured road cars, and checked against Car and Driver road tests for
0–60 mph, 70–0 mph and skidpad grip
([docs/validation/real-world.md](docs/validation/real-world.md), ADR-0042).
The four-wheel gradient sits above the single-track one by the load
sensitivity cost of lateral load transfer, which the single-track model does
not have; the kart's solid rear axle on a locked differential pushes at low
speed, which the single-track model, with one wheel per axle, does not see.
The 0–100 km/h times run through each preset's drivetrain: launch on the
clutch, wheelspin, shifts.

Transient handling and surfaces, from the same runner: the ISO 7401 step
steer at 80 km/h (yaw-rate response time to 90 % and overshoot), the highest
entry speed at which the ISO 3888-1 double lane change keeps every wheel
between the cones, and the 100–0 km/h stop with locked wheels on the
reference surface table:

| Vehicle (preset)       | Step steer response | Lane change passes up to | Wet asphalt | Gravel | Snow  | Ice   |
| ---------------------- | ------------------- | ------------------------ | ----------- | ------ | ----- | ----- |
| Light FWD hatchback    | 0.19 s, 11 %        | 100 km/h                 | 59 m        | 59 m   | 125 m | 252 m |
| RWD sports car         | 0.19 s, 5 %         | 90 km/h                  | 51 m        | 54 m   | 111 m | 224 m |
| Kart                   | 0.15 s, 2 %         | 80 km/h                  | 67 m        | 77 m   | spins | spins |
| Pickup 4x4             | 0.19 s, 11 %        | 80 km/h                  | 60 m        | 59 m   | 127 m | 258 m |
| Electric crossover AWD | 0.19 s, 9 %         | 100 km/h                 | 59 m        | 58 m   | 126 m | 259 m |
| Open-wheeler           | 0.14 s, 0 %         | 100 km/h                 | 30 m        | 36 m   | 65 m  | 123 m |

The kart brakes on its rear axle only, so on snow and ice it swaps ends; the
runner reports that rather than a distance. The wet asphalt, gravel, snow and
ice rows are fitted to measured stops (ADR-0043,
[docs/validation/surface-grip.md](docs/validation/surface-grip.md)); on
loose gravel locked wheels dig in and stop shorter than ABS, as they do on a
real car.

On-centre steering feel, from the same runner: the ISO 13674-1 weave at
100 km/h and 0.2 Hz, sized for 0.2 g, with the driver torque including the
column friction and damping a force-feedback wheel adds
([docs/validation/on-centre-weave.md](docs/validation/on-centre-weave.md)):

| Vehicle (preset)       | Torque at 0 g | Torque gradient at 0 g | At 0.1 g | Sensitivity    |
| ---------------------- | ------------- | ---------------------- | -------- | -------------- |
| Light FWD hatchback    | 0.48 N·m      | 15 N·m/g               | 10 N·m/g | 1.4 g per 100° |
| RWD sports car         | 0.52 N·m      | 12 N·m/g               | 11 N·m/g | 1.5 g per 100° |
| Kart                   | 0.45 N·m      | 13 N·m/g               | 13 N·m/g | 17 g per 100°  |
| Pickup 4x4             | 0.69 N·m      | 17 N·m/g               | 13 N·m/g | 1.2 g per 100° |
| Electric crossover AWD | 0.56 N·m      | 13 N·m/g               | 11 N·m/g | 1.4 g per 100° |
| Open-wheeler           | 0.35 N·m      | 17 N·m/g               | 17 N·m/g | 3.4 g per 100° |

Road load, from the same runner: a coast-down from 80 mph in neutral, fitted
as `F = A + B·v + C·v²` like EPA's coast-down targets, against the 2025
targets of three or four real cars of each class
([docs/validation/epa-coast-down.md](docs/validation/epa-coast-down.md)):

| Vehicle (preset)       | Road load at 50 km/h (EPA class) | At 100 km/h (EPA class) |
| ---------------------- | -------------------------------- | ----------------------- |
| Light FWD hatchback    | 221 N (205–292 N)                | 456 N (453–585 N)       |
| RWD sports car         | 275 N (241–329 N)                | 534 N (510–641 N)       |
| Pickup 4x4             | 339 N (300–353 N)                | 798 N (781–846 N)       |
| Electric crossover AWD | 263 N (235–258 N)                | 514 N (477–564 N)       |

Stability control, from the same runner: the FMVSS 126 sine with dwell, as
each preset ships and with stability control turned on as the test requires
([docs/validation/sine-with-dwell.md](docs/validation/sine-with-dwell.md)):

| Vehicle (preset)       | As shipped             | Stability control on       |
| ---------------------- | ---------------------- | -------------------------- |
| Light FWD hatchback    | no ESC: spins from 88° | passes                     |
| RWD sports car         | ESC: passes            | passes                     |
| Pickup 4x4             | no ESC: spins from 96° | fails from 96° (gain 1500) |
| Electric crossover AWD | no ESC: spins from 67° | fails from 75° (gain 1500) |

The presets are generic vehicle classes, not specific cars, and their tire
parameters were tuned toward typical road-test figures for each class. With
ABS, the hatchback stops from 100 km/h in 38.3 m against a ~38 m target, the
electric crossover in 37.2 m against ~37 m, the pickup in 44.1 m against
~44 m and the sports car in 33.9 m against ~34 m. One friction value could
not meet both the skidpad and the stop, so the road presets give their tires
more grip in braking than in cornering (`longitudinalFrictionRatio`,
ADR-0037). The targets are in each preset's `dataSheet`. Treat the tables as
what this model produces for these definitions, not as predictions for a
real vehicle.

Stability, from the same runner (all six presets, both models):

| Check                                                                         | Result                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Parked on 10, 20, 30 % grades (brake), 10, 20 % (handbrake), 20 % cross slope | holds, creep below 1e-10 m/s                                                 |
| 100–0 km/h without ABS                                                        | wheels lock once at 0.06–0.79 s, zero releases, deceleration ripple ≤ 0.03 % |
| Stop on the held brake                                                        | spring-back ≤ 0.31 m/s and ≤ 6 cm, at rest (< 1e-4 m/s) after 2 s            |
| Timestep sweep, 250–2000 Hz internal × 30–240 Hz host                         | understeer gradient within 0.005 deg/g, braking distance within 0.7 %        |

Benchmarks on a Node 22 x64 Linux container (CI class, not M1), 60 Hz host
step, release build, CI on 2026-10-23:

| Case                                    | ms per step |
| --------------------------------------- | ----------- |
| 1 car, four-wheel, 1 kHz internal       | 0.075       |
| 20 cars, four-wheel, 1 kHz internal     | 1.15        |
| 50 cars, four-wheel, 500 Hz internal    | 1.38        |
| 200 cars, single-track, 240 Hz internal | 1.32        |

Targets: under 0.2 ms for one car and under 3 ms for twenty on M1-class
hardware (not yet measured there); under 2 ms for two hundred traffic cars; core WASM under 224 KB
gzipped (currently 196.6 KB; the validation scenarios ship separately in `@skidpad/core/validation`, ADR-0046). Every pull request runs `pnpm bench:compare`,
which times the base branch's core and the pull request's back to back on the
same runner and fails above 1.15× in any case. `apps/bench/baseline` holds the
numbers above, for reference across machines.

An independent check drives Skidpad and Project Chrono's multibody BMW E90
through the same eight manoeuvres, with the Skidpad car built from Chrono's
published constants. Steady-state handling and the step-steer response
agree within a few percent once static toe, anti-dive and anti-squat, a
measured engine-braking curve and per-axle tracks are carried over
(ADR-0017, ADR-0018). Roll centres and pitch geometry that change with
travel, derived from Chrono's hardpoints (ADR-0026), bring the braking
pitch and the pitch in a turn into line. The remaining gaps, mostly the
ride height while toe-in forces jack the car and roll that grows faster
with lateral acceleration, are in
[docs/validation/chrono-bmw-e90.md](docs/validation/chrono-bmw-e90.md).
A second reference car, Chrono's front-wheel-drive Sedan on a Magic Formula
tire, is built with nothing fitted to its behaviour and agrees on 22 of 27
metrics. Its report covers the patterns the two cars share, the two
tire-import bugs the Sedan found, and why the parked Chrono car is not at
its equilibrium: [docs/validation/chrono-sedan.md](docs/validation/chrono-sedan.md).

The determinism check runs a 50 s scripted drive of three vehicles, then a
recorded lap of the sandbox track for each of the six presets (real driving
inputs, replayed open-loop), in Chromium, Firefox, WebKit (Playwright's
build, not shipping Safari), and Node on x86 Linux, and asserts identical
state hashes.

### What "validated" means here

"Validated" covers four different checks. Skidpad has done three of them
and started the fourth:

| Level                 | Question                                                        | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-consistency      | Same answer every run, stable across timesteps, no regressions? | Yes. The golden results in `tools/validate/golden` are the model's own earlier output, so they catch changes, not errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Analytic theory       | Does it reduce to the textbook result where one exists?         | Yes. The single-track understeer gradient matches linear theory with trail (table above).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Independent simulator | Does it agree with a research-grade simulator on the same car?  | Partly. Against Project Chrono's multibody BMW E90, 22 of 25 metrics and 9 of 13 traces are within tolerances set before the run; two metrics were fitted. Chrono's E90 is itself a model, not a measured car.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Measured vehicle data | Does it match instrumented tests of a real car and tire?        | Started. Against NHTSA's instrumented 1997 Jeep Cherokee (handling tests digitised from SAE 2000-01-0700), with three unknowns fitted on one test (one of them the steering's compliance steer, ADR-0027), all 12 predicted metrics and every trace are within tolerances set before the run. With unsprung mass on its beams the fitted front anti-roll bar rises from 27 to 41 kN/m, high for this car, so one of the estimates is likely off. Its mass, centre of mass and inertias are NHTSA's measurements of a 1997 Cherokee (SAE 1999-01-1336); its suspension and tire data are not public, so the rest of its setup is estimated. See [docs/validation/nhtsa-jeep-cherokee.md](docs/validation/nhtsa-jeep-cherokee.md). A second car, NHTSA's 1994 Ford Taurus (SAE 970563), is an estimated build with only its steering ratio fitted on a J-turn: the J-turn and the lateral acceleration's phase match, the gain at another speed is 20–30 % high and the car's yaw rate lags far more at high frequency than the model's ([docs/validation/nhtsa-ford-taurus.md](docs/validation/nhtsa-ford-taurus.md)). |

Skidpad aims to be physically plausible and internally consistent for
games, training and tooling. It is not a substitute for an engineering
simulator, and its numbers should not be used for engineering decisions.

## Quick start

```sh
pnpm add @skidpad/core @skidpad/presets
```

```ts
import { init } from "@skidpad/core";
import { preset } from "@skidpad/presets";

const sp = await init();
const world = sp.createWorld(1);
const car = world.addVehicle(preset("sportsRwd"));
world.setInput(car, { throttle: 1, steer: 0.2 });
world.step(1 / 60);
console.log(world.read(car, "Speed"), world.stateHash(car));
```

See `examples/headless-node` and the docs' getting-started guide for the
Three.js / React Three Fiber pattern. To let a Rapier rigid body be the car,
add `@skidpad/rapier`:

```ts
import { createChassisBody, RapierVehicle } from "@skidpad/rapier";

const body = createChassisBody(RAPIER, scene, def); // mass, inertia, chassis box
const host = new RapierVehicle(RAPIER, world, car, body, scene);
// each frame
host.beforeStep(); // pose and wheel rays into the core
world.step(1 / 60);
host.afterStep(1 / 60); // tire and suspension impulse onto the body
scene.step();
```

Jolt works the same way through `@skidpad/jolt` (`createChassisBody`,
`JoltVehicle`); `examples/babylon` runs it in Babylon.js.

For many cars, a vehicle can drop to the single-track model or freeze and
come back without a jump, the core can drive cars along a path by itself,
and a world can take many steps in one call:

```ts
world.setLod(trafficCar, "singleTrack", 240);
world.setAi(trafficCar, centreline, { maxSpeed: 25, lateralOffset: 2 });
world.stepMany(1 / 60, 600);
```

`@skidpad/replay` records replays (inputs plus keyframes, re-simulated bit
for bit and seekable) and ghosts (pose tracks), and `@skidpad/worker` runs a
world in a Web Worker. The docs' guides cover each.

## Repository layout

```
crates/skidpad-math      deterministic software math (ADR-0006)
crates/skidpad-core      the simulation: tires, surfaces, drivetrain, vehicle, world, snapshots, validation
crates/skidpad-wasm      plain C-style WASM ABI (ADR-0003)
packages/core       @skidpad/core: loader, World, Tire, definitions, schema, migrations
packages/presets    reference vehicles with data sheets, the surface table
packages/rapier     @skidpad/rapier: Rapier 3D host adapter
packages/jolt       @skidpad/jolt: Jolt Physics host adapter
packages/replay     @skidpad/replay: deterministic replays and ghosts
packages/worker     @skidpad/worker: run a world in a Web Worker
packages/telemetry  ring-buffer recorder, CSV and JSON export
packages/input      @skidpad/input: keyboard, gamepad, wheel and touch input, force feedback over WebHID
apps/home           the site's home page, with a live skidpad
apps/sandbox        Vite + React Three Fiber playground
apps/docs           VitePress docs with interactive explainers
apps/bench          benchmark page and Node runner
tools/validate      headless validation CLI with golden results
tools/chrono-compare  behavioural comparison against Project Chrono's multibody BMW E90 and Sedan
tools/nhtsa-compare   comparison against NHTSA's instrumented 1997 Jeep Cherokee and 1994 Ford Taurus tests
tests/determinism   cross-browser determinism harness (Playwright), recorded laps
examples/headless-node  a world in plain Node
examples/babylon    Babylon.js on Jolt: AI traffic with level of detail, a lap ghost
docs/adr            architecture decision records
docs/validation     validation reports (analytic, Magic Formula, Chrono, NHTSA, force feedback)
docs/plans          design plans for larger changes
```

## Developing

Requirements: Node 20+ with pnpm (`corepack enable`). Rust is optional: the
repository ships a prebuilt core in `prebuilt/`, and the preflight uses it
when `cargo` is not installed. You only need Rust
([rustup](https://rustup.rs)) to change `crates/`; the pinned toolchain and
the `wasm32-unknown-unknown` target install themselves the first time cargo
runs in the repository.

```sh
pnpm install
pnpm bootstrap             # install the core (Rust build or prebuilt) and build the packages
pnpm dev:sandbox           # drive a car (http://localhost:5173)
pnpm dev:docs              # docs with the tire explorer
```

`pnpm dev:*` runs a preflight that builds anything missing or stale (sources
newer than their build, as after a `git pull`), so after a fresh clone or a
pull the two commands above are enough. `pnpm preflight` reports what is
missing or stale without building.

Everything else:

```sh
pnpm build                 # release WASM, TypeScript packages, tools
pnpm test:rust             # cargo test --workspace
pnpm test                  # vitest across packages, tools and tests
pnpm validate              # standard manoeuvres vs golden results
pnpm bench                 # Node benchmark
pnpm bench:compare         # this core against origin/main, same machine
pnpm test:determinism      # Playwright: Chromium, Firefox, WebKit
pnpm dev:packages          # rebuild packages on change while an app is running
```

The apps import the _built_ packages, so after editing anything under
`packages/` run `pnpm build` or keep `pnpm dev:packages` running. After
editing `crates/` run `pnpm build:wasm`, and before opening the PR run
`pnpm prebuilt:update` and commit `prebuilt/`; CI fails when the prebuilt core
is out of sync with the Rust sources.

### Troubleshooting

- **"Failed to resolve entry for package @skidpad/core"** or a blank
  sandbox: the packages are not built. Run `pnpm bootstrap`.
- **"cargo not found"** in the preflight output: fine unless you are
  changing `crates/`; the prebuilt core is used. To build the core yourself,
  install Rust from https://rustup.rs and open a new terminal.
- **"the prebuilt core may be stale"**: the Rust sources changed after the
  last `pnpm prebuilt:update`. Harmless for app work; ask someone with Rust
  to refresh `prebuilt/`.
- **The docs explorer says "failed to load"**: the WASM or the compat
  build is missing. Run `pnpm bootstrap`, then restart `pnpm dev:docs`.
- **Changes to a package are not showing in the sandbox**, or the sandbox
  fails with something like `Cannot read properties of undefined (reading
'powerUnit')` after pulling: the apps read `packages/*/dist`, which was
  built from older sources. The preflight behind `pnpm dev:*` rebuilds any
  package whose sources are newer than its build (and reinstalls a stale
  core), so re-run the dev command, or run `pnpm build` or
  `pnpm dev:packages` yourself.
- **A dependency build script was skipped** (pnpm prints a notice about
  esbuild): harmless; the repo allows the ones it needs.

Contributors who only know TypeScript can work on everything outside
`crates/`. See [CONTRIBUTING.md](CONTRIBUTING.md).

### Sandbox

`pnpm dev:sandbox` opens a scene with a car on a looped track, a 40 m
skidpad, and a set of obstacles. A finger on the screen drives first, then
a connected wheel, then a gamepad while it is being moved, else the
keyboard:

- **Keyboard.** WASD or arrows drive, Space is the handbrake, Q and E shift
  (the presets are automatics; E from neutral is drive, Q below first is
  reverse), C is the clutch.
- **Gamepad.** Left stick steers, right trigger is throttle, left trigger
  brake, the bottom face button the handbrake, the bumpers shift and the
  top face button toggles reverse. The stick goes through a square
  response curve and the wheel turns toward where it points over time
  (0.75 s from centre to full lock, quicker back to centre), so a flick
  cannot snap the wheels across; the **Pad steering** slider in the
  toolbar sets that time (0.1 to 1.5 s). The lock full stick reaches also
  falls with speed, to half at the **Pad at speed** slider's speed
  (default 72 km/h), so small corrections stay small on track. The
  browser remembers both.
- **Wheel.** The **Wheel setup & assists** panel assigns and calibrates a
  wheel's controls by moving them, and connects force feedback over WebHID
  (Chromium): gain, max output, a **Column feel** multiplier on the car's
  column friction and damping, a test pulse, a hands-off **Measure
  damping** run, sub-frame torque playout, slew and smoothing presets for
  direct-drive and belt wheels, matching the wheel's rotation to the car's
  lock, a live torque graph and a diagnostics log. See the
  [input and force-feedback guide](apps/docs/guide/force-feedback.md) and the
  [list of tested wheels](https://skidpad.dev/docs/guide/wheels). If yours
  isn't on it,
  [report your wheel](https://github.com/CS-Software-LLC/skidpad/issues/new?template=wheel_report.yml).
- **Touch.** The left half of the screen steers, the right half is the
  pedals.

The same panel toggles the assists (ABS, traction control, stability
control, speed-sensitive steering). They start from what each preset ships
(the sports car and open-wheeler have ABS, traction and stability control
on, the crossover traction control) and follow the car when the preset,
map or tuning changes. Speed-sensitive steering is off by default; turn it
on for keyboard driving at speed. The **Tuning** panel edits every definition parameter
live, with units and ranges from the JSON schema, and exports or loads the
definition as JSON. The surface selector puts the car on wet asphalt,
gravel, grass, snow or ice. The host selector switches between the built-in
flat-ground host and a Rapier scene where the speed bumps, the ramp and the
kerb are real. The overlay shows speed, lateral g, roll and pitch, slip
angles, steering torque, step cost, the live state hash, and per wheel the
load, suspension travel and slips; the graph scrolls telemetry; buttons
export CSV and record a WebM clip. A sound toggle adds a synthesised engine
note and tire squeal (Web Audio, no samples): the note follows the core's
engine speed and gear, and the squeal follows each wheel's combined slip
past its force peak. It is sound only and does not touch the simulation.
The map selector adds a circuit: an original 2.3 km road course with 18 m of
elevation change, a hairpin, climbing esses, a blind crest, a banked
sweeper, a downhill compression into a double apex and a chicane. Kerbs,
grass and gravel change the grip under each wheel, walls and tyre barriers
stop the car, and lap and sector timing (counted in simulation steps, so it
is repeatable) shows a live delta to the best lap, whose ghost drives
alongside and is kept per preset in the browser. A lap is invalid once all
four wheels leave the asphalt and kerbs; R puts the car back on the track,
G back on the grid. The circuit runs on the Rapier host.
The site deploys to GitHub Pages on every merge to `main`, and CI uploads a
preview build of the sandbox, docs, and bench page for every pull request.

## Repository settings for CI

Two workflows need one-time settings that only the repository owner can
change:

- **Deploy site** publishes the home page, sandbox, docs, and benchmark
  dashboard to GitHub Pages, built for whatever address Pages serves them from.
  After changing the custom domain, run the workflow again. The workflow tries to enable Pages itself; if that is refused,
  turn it on under Settings → Pages → Source: GitHub Actions.
- **Release** maintains a "chore: version packages" pull request from the
  pending changesets. Allow it under Settings → Actions → General → Workflow
  permissions → "Allow GitHub Actions to create and approve pull requests".
  When that pull request merges, it publishes the new versions to npm through
  [trusted publishing](https://docs.npmjs.com/trusted-publishers): on npm, each
  package names this repository and `release.yml` as its trusted publisher, with
  direct `npm publish` allowed. A new package has to be published once by hand
  before it can be linked this way.

## Roadmap

| Milestone | Scope                                                                                                                                                                                                                                                                          | Status      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| M0        | Monorepo, CI with cross-browser determinism, licences and community files, deterministic math, sandbox, docs, bench skeleton                                                                                                                                                   | done        |
| M1        | Feel and Magic Formula tires with `.tir` import, combined slip, load sensitivity, aligning moment, single-track model, tire explorer, understeer validation                                                                                                                    | done        |
| M2        | Four wheels, suspension, Rapier adapter, chassis proxy, R3F track, telemetry overlay, benchmark baseline                                                                                                                                                                       | done        |
| M3        | Standstill and slope stability, locked brakes, timestep sweep, snapshot and hash on the full model, cross-browser test on a real drive                                                                                                                                         | done        |
| M4        | Drivetrain graph with implicit solver: engine, clutch, gearboxes, differentials, AWD, electric                                                                                                                                                                                 | done        |
| M5        | Steering geometry, rack force and jacking; assists (ABS, traction and stability control, speed-sensitive steering); input calibration, wheel profiles, touch; force feedback over WebHID                                                                                       | done        |
| M6        | Surfaces, aero, solid axles, tuning editor, full validation runner, reference vehicles                                                                                                                                                                                         | done        |
| M7        | LOD, batched stepping, worker mode, replays and ghosts, AI helper, Jolt, Babylon                                                                                                                                                                                               | done        |
| M8        | Dogfooding: publish 0.x to npm; build a small game outside this repo on the published packages; fix the API, packaging and docs friction it exposes; drive the sandbox on keyboard, gamepad and wheel and tune the feel; try the [VERIFY] force-feedback constants on hardware | in progress |
| M9        | Hardening: clear errors for invalid and extreme definitions, NaN guards, long-run soak tests, performance at realistic car counts, docs gaps found in M8                                                                                                                       | later       |

### 1.0

1.0 has no date. It comes after the packages have been used for real, and
means an API freeze and format version 1. The bar:

- At least one project outside this repository built on the published
  packages.
- One minor release with no breaking API or format change.
- Definition, snapshot and replay formats settled at version 1, with
  migrations from 0.x.
- Every public API documented; performance targets met or revised.
- Force feedback verified on hardware, or the unverified devices listed as
  such.

Until then the packages stay 0.x and breaking changes go in changesets.

Not before 1.0: multibody suspension, tire thermals and wear, damage,
motorcycles and trailers, netcode, a full racing AI, native bindings.
Geometry that changes with travel does not wait for multibody suspension:
toe, camber, roll-centre and anti-pitch curves against wheel travel are in
the definition format now (ADR-0026), and so is compliance steer under the
kingpin torque and each wheel's lateral force (ADR-0027).

### Force feedback platform

The core produces the steering torque; getting it to a wheel is the input
package's job, and the web has no standard channel for it. The Gamepad API
reads wheels and pedals everywhere but outputs only rumble. So the target
is **WebHID in Chromium-based browsers**, which can send a wheel its own
reports after a permission prompt. Each wheel speaks its own protocol, so
support is per device: the **Logitech G PRO** (direct drive) is first, over
Logitech's HID++ force-feedback feature as documented by open-source
drivers, with the G923 and G29 families expected to follow on the same
code path. Wheels that follow the USB standard for force feedback (MOZA,
Simucube, Asetek and others) have a sink too, held to a low force because
nobody has tried it on one yet (ADR-0054). Makers' own protocols belong in
separate community packages, not in the core. A torque-to-rumble fallback covers gamepads, and an
Electron example with `node-hid` is the route to a desktop build. Protocol
constants are marked **[VERIFY]** until tested on hardware.

## Principles

Tires and drivetrain are the simulation. Stable beats accurate (and gets an
ADR). Deterministic by construction. SI units inside. Plain data in, plain
data out. Everything observable. Clean room with cited sources: see
[docs/clean-room.md](docs/clean-room.md) and [data/PROVENANCE.md](data/PROVENANCE.md).

Decisions live in [docs/adr](docs/adr/README.md).

## License

Dual licensed under MIT or Apache-2.0, at your option. See
[LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).
