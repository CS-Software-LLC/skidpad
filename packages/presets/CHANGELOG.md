# @skidpad/presets

## 0.23.0

### Patch Changes

- Updated dependencies [3c53d43]
- Updated dependencies [1bed3c2]
  - @skidpad/core@0.23.0

## 0.22.0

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

### Minor Changes

- 3e1f456: Sound no longer has to be guessed (F-30):

  - An optional `sound` block in the definition carries `firingsPerRev`, the combustion firings per crankshaft revolution, so an engine note's fundamental is `EngineRpm / 60 × firingsPerRev` Hz. 0 to 16; the default 0 means not given. The core validates it (same message from Rust and TypeScript), keeps it through `completeDefinition`, and never simulates it, so no result moves. The JSON schema lists it.
  - Two telemetry channels for shift and rev-limiter events: `ShiftTimer`, the time left in the current shift (it jumps to `shiftTime + shiftHold` when a gear engages and counts down, with the torque cut while it is above `shiftHold`), so a shift is seen even when reading once per frame; and `RevLimiter`, how far into the rev limiter's cut the engine is, 0 at or below redline to 1 where the throttle is fully cut (always 0 without a combustion engine). Both follow a restore. The channels are appended, so existing indices do not move; the telemetry stride grows by two.
  - Every preset sets `sound.firingsPerRev`: hatchback and open-wheeler 2, sports car 3, pickup 4, kart 1, electric crossover 0.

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

- 8411a43: - presets: cars from figures (ADR-0047). `fromFigures(sp, classId, figures)` scales a class preset to a spec sheet's mass, weight split, wheelbase, track, body size, power, drive, gearbox, tires and wheel size; `classFigures`, `classFigureLimits`, `validateFigures` and `clampFigures` go with it. The class's own figures give back the preset exactly.
  - core: `checkSetup(def, context?)` returns plain-language setup warnings, each with the field to change and which way. Helpers `staticWheelLoad`, `peakPower`, `dragLimitedTopSpeed` and `stiffestModeFrequency` are exported too.
- 676c10e: - core: five road checks per tire (ADR-0045). `tireContact.fivePoints` on the vehicle and `axles[].tireWidth` per axle. A round tire rolls over five rays and the leading ray's remembered hits, so kerbs, steps and ledges are met where a real tire meets them, and an edge pushes back. Off, or under a host that casts one ray, bit for bit as before.
  - core: `World.contactRays`, `writeWheelContactPoint` and `commitContactPoints` for external hosts; the host-sync record grows a block after the four centre contacts. ABI unchanged.
  - rapier, jolt: cast all five rays per tire by default (`fivePoints: false` to cast one).
  - presets: real tire widths per class, and five checks on in the four road presets. Nothing changes on the built-in flat ground.
  - physics: under the Rapier and Jolt hosts, which now cast five rays by default, the four road presets meet kerbs, steps and ledges earlier and lose speed crossing them. Built-in flat ground, goldens and recorded laps are unchanged.
- 0cde379: - core: surfaces take `slideGrip` (the sliding friction's scale, default `grip`) and `lockedDrag` (extra ploughing drag from a sliding tire, N per N, default 0). ADR-0043.
  - physics: on a slippery surface the feel tire now peaks at a smaller slip with its stiffness kept, as the Magic Formula already did. The reference surface is unchanged.
  - physics: the reference surface table is fitted to measured stops: wet asphalt 0.91 peak / 0.76 sliding, grass 0.36, gravel 0.45 with locked drag 0.3 (locked wheels stop shorter than ABS), snow 0.33, ice 0.18. New rows `grassWet` and `kerbWet` at ids 11 and 12; existing ids are unchanged. docs/validation/surface-grip.md.
- 6a75275: - core: `assists.stabilityControl.understeerGradientDeg` (deg/g, 0–10, default 0). The controller's target yaw rate follows `v·tan δ / (L + K·v²)`, so it no longer brakes an understeering car in an ordinary corner. 0 keeps the neutral-steer reference. ADR-0042.
  - core: the validation runner's linear understeer theory includes compliance steer, so the weave and step steer size their inputs correctly on compliant cars.
  - physics: the four road presets understeer at 3.0 deg/g with compliance steer, ship ABS and stability control on, and match Car and Driver's 0–60 mph, 70–0 mph and skidpad figures (docs/validation/real-world.md). Braking grip is refitted with ABS on (hatchback 0.97, sports 0.92, crossover 1.02), the crossover's grip is 0.91, and the hatchback's on-centre power assist is 0.5. The kart's inside rear lifts in corners (jacking 0.02, kingpin 10°). ADR-0042.
- b597d7f: - core: tire temperature and pressure (ADR-0044). `tireHeat` on the vehicle (`enabled`, `coldStart`, `ambientC`, `roadC`) and `axles[].thermal` per axle. Three temperatures per tire, tread, carcass and inside air; grip peaks at a warm tread, cornering stiffness falls as the carcass warms, pressure follows the gas law. Off by default, and bit for bit as before when off. Four-wheel model only.
  - core: telemetry channels `TireTreadTemp_*`, `TireCarcassTemp_*` and `TirePressure_*` per wheel.
  - physics: the four road presets ship with tire heat on, starting warm, so a warm car drives as before and the tires change as they heat and cool.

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

### Minor Changes

- 66f418f: - core: the feel tire has a `longitudinalFrictionRatio` (default 1), the peak braking and traction friction as a multiple of `peakFriction`, which then sets the cornering peak only (ADR-0037). Definitions without it run as before.
  - physics: presets: the hatchback, crossover, pickup and sports car set `longitudinalFrictionRatio` (1.12, 1.08, 1.07, 1.05) and the hatchback's front brakes go from 3000 to 3400 N·m, so their 100–0 km/h ABS stops land on their `dataSheet` targets (38.3, 37.2, 44.1 and 33.9 m, were 42.6, 40.1, 47.1 and 35.5 m) while their skidpad figures stay put. Stops on wet, gravel, snow and ice shorten in proportion, and traction-limited launches are slightly quicker.
- fe4fcda: - core: the lateral relaxation length can follow the tire's load (ADR-0038): the feel tire's `lateralRelaxationFollowsLoad` scales `relaxationLengthLat` with the cornering stiffness, and a Magic Formula tire with `PTY1` and `PTY2` (now read from `.tir` files) uses the MF 5.2 form. Both are off by default; definitions without them run as before.
  - physics: presets: the hatchback, crossover, pickup and sports car turn `lateralRelaxationFollowsLoad` on. Step-steer yaw overshoot falls a little (hatchback 4.1 → 3.5 %, pickup 2.4 → 1.9 %); response times, gradients and lane-change pass speeds are unchanged.
- eb0c72c: - core: `steering.powerAssistOnCentre` (0 … 1, default 0): the share of the power assist that already works on centre. With the boost curve the hand torque's slope on centre is `1 − powerAssist × powerAssistOnCentre` of the manual one instead of all of it; with `powerAssistFadeStart` set it comes in from rest to that speed, so a parked wheel is unchanged. ADR-0040.
  - presets: the hatchback, sports car, crossover and pickup get an on-centre share (0.75 to 0.9) and more assist at speed (0.6 to 0.7), for 0.22 to 0.30 N·m per degree of hand wheel on centre at 100 km/h, from 0.4 to 0.7. This is what made a released direct-drive wheel swing at speed. Peak steering torque on a ramp steer at 80 km/h falls from 9 to 15 N·m to 6 to 9 N·m. The hatchback's `columnDampingAtSpeed` goes from 0.16 to 0.24.
  - physics: no simulated behaviour changes; `SteeringTorque` and the weave scenario's torque metrics change on the four assisted presets (goldens updated).
- 5060e0d: - physics: the pickup's road load now sits inside the EPA coast-down range of real full-size 4x4 pickups at 50 and 100 km/h. Rolling resistance 0.013 -> 0.008, drag coefficient 0.45 -> 0.40 and frontal area 3.4 -> 3.25 m². Its understeer gradient moves from 0.93 to 0.91 deg/g and 0–100 km/h from 7.4 s to 7.3 s; braking is unchanged.
- db0774a: - core: the feel tire's rolling resistance can grow with speed. `rollingResistanceSpeed` (default 0) adds `rollingResistanceSpeed · |vx| / 16.7 m/s` to the coefficient, as the Magic Formula's QSY3 does; a coast-down shows it as the `B` term.
  - physics: the sports car's tires have `rollingResistanceSpeed` 0.004, which puts its road load inside the EPA coast-down range of its class at 50 and 100 km/h (it was 13 % low at 100 km/h). Its understeer gradient moves from 0.71 to 0.72 deg/g. The other presets are unchanged.
- 600f3a7: - presets: more column damping at speed, so a released wheel settles on a direct-drive base: `columnDampingAtSpeed` 0.3 on the sports car and crossover (from 0.2) and the open-wheeler (from 0.12), and the kart gets 0.6 by 10 m/s (it had none). Tuned in the hands-off harness with the rim inertia and delay measured on a G PRO.
  - physics: no simulated behaviour changes; the weave test's driver torque includes the column damping, so its torque at 0 g rises by 0.01 to 0.02 N·m on those presets.
  - input: `columnEffects` no longer clamps the damper's coefficient at `maxOutput` (its force is still capped there by the saturation), which had flattened any damping above `maxOutput / damperRate`.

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

### Minor Changes

- 348c086: - physics: road texture (ADR-0036). A surface can carry a `roughness` (ISO 8608 road class, the displacement spectral density at 0.1 cycles/m in 10⁻⁶ m³) and a grid of ridges (`ridgeHeight`, `ridgeSpacing`), all 0 by default. Under a four-wheel car the texture raises the ground under each wheel and its slope pushes the wheel back up a rise, so the road reaches the suspension, the loads and the steering torque: kerbs kick through the rim through the scrub radius and kingpin inclination. Smooth surfaces run bit for bit as before.
  - presets: every reference surface has an estimated texture (asphalt class A, gravel class C, kerb ripples 12 mm every 0.5 m, and so on). `surfaceTable()` still returns friction and drag only; `surfaceTable({ texture: true })` adds the texture.
  - input: `FfbScaler` takes `detail` (default 1) and `detailCutoff` (default 10 Hz), a gain on the fast part of the torque for stronger road feel without heavier steering.

### Patch Changes

- 93ed807: - physics: presets: the kart's rear brake is 200 N·m at full pedal (was 320), so its rear locks from about 0.88 of the pedal on dry asphalt and 0.6 on wet instead of 0.55 and a third. It still swaps ends once the rear locks, as a kart without front brakes does; the road texture of ADR-0036 only made that visible, it does not cause it.
- Updated dependencies [348c086]
  - @skidpad/core@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [4fdd76f]
- Updated dependencies [d84f818]
  - @skidpad/core@0.11.0

## 0.10.0

### Minor Changes

- 50a4b6e: - core: speed-sensitive power assist (ADR-0034). `steering.powerAssistAtSpeed`, `powerAssistFadeStart` and `powerAssistFadeEnd` (default 0, off) fade the assist fraction linearly with road speed. It acts at the hand wheel only, so motion and hashes are unchanged.
  - physics: presets: the hatchback, crossover, pickup and sports car fade from full assist at 4 m/s to about 60 % of it at 28 m/s, so `SteeringTorque` grows at speed. Their motion does not change.
- 199e026: - core: speed-sensitive column damping (ADR-0033). `steering.columnDampingAtSpeed` and `steering.columnDampingSpeed` (default 0, off) raise the force-feedback column damping linearly with speed. The `ColumnDamping` channel reports the current value. The column is not simulated, so state and hashes are unchanged.
  - input: `ffbFrameFromTelemetry` sends `ColumnDamping`. `LogitechWebHidSink` re-sends the damper only when it moves by more than about 5 %.
  - presets: the hatchback, sports car, crossover, pickup and open-wheeler reach four times their parking damping by 20 m/s.

### Patch Changes

- Updated dependencies [4d307e7]
- Updated dependencies [ce60316]
- Updated dependencies [42a2ccb]
- Updated dependencies [50a4b6e]
- Updated dependencies [199e026]
- Updated dependencies [c1cd84d]
  - @skidpad/core@0.10.0

## 0.9.0

### Minor Changes

- 4387e31: - physics: power assist boost curve (ADR-0029). `steering.powerAssistOnset` (N·m of manual hand-wheel torque, default 0) makes the assist stay out of the way on centre and come in as the load builds: `SteeringTorque = (1 − a)·Tm + a·Tm / √(1 + (Tm/T₀)²)`. The torque always rises with load. Zero keeps the constant fraction bit for bit. Only `SteeringTorque` changes; the hand-wheel torque does not feed the physics.
  - presets: the assisted presets (hatchback, sports, crossover, pickup) set `powerAssistOnset: 1`, which roughly doubles their on-centre steering torque at 0.04 g.
- 0c81cc1: - physics: self-centring from the steering axis lift (ADR-0030). `steering.kingpinInclinationDeg` and `steering.casterDeg` (default 0) tilt the kingpin axis; each steered wheel adds `Fz · dh/dδ` to its kingpin torque, from the exact height of the turned wheel's lowest point. This gives the return to centre a parked or slow car has. It enters `SteeringTorque`, `RackForce` and the kingpin torque behind compliance steer. Zero angles run bit for bit as before. The presets' scripted-drive hashes change because the state holds the kingpin torque; their motion does not (none of them uses compliance steer).
  - presets: the hatchback, crossover, pickup and sports car get typical inclination and caster angles.
- 0f666ac: - physics: the presets now carry unsprung mass (ADR-0028) on their independent axles, with tire vertical rates and damping; the kart's and the pickup's solid rears stay massless for now. Body roll in the step steer grows by 20 to 45 % (the tires now have vertical compliance), the pickup's understeer gradient falls from 0.94 to 0.86 deg/g and the kart's from −0.21 to −0.27, and the kart no longer spins in the locked-wheel stop on snow. Golden results, README tables and determinism laps are regenerated; see `docs/validation/unsprung-presets.md`.
  - physics: with unsprung mass on, each wheel now takes its corner's acceleration from the body's heave, roll and pitch (the sprung inertias), and each strut is stepped against the reduced mass of its wheel and that corner. This fixes wheels hopping at a 250 Hz substep on light bodies such as the open-wheeler. Validation rejects unsprung mass that leaves the body less than a tenth of its roll or pitch inertia.
- 1fdebfa: - physics: solid axles take unsprung mass (ADR-0028). The two wheels' mass becomes one beam that heaves and rolls, with an optional `suspension.beamRollInertia` (kg·m², default: the mass at the wheels) that sets its roll (tramp) frequency apart from its hop. A beam with mass stands its wheels square to the line through its hubs. Validation takes the beam's roll inertia into the body's tenth.
  - physics: the kart and pickup presets' solid rears now carry beams with mass. The pickup's understeer gradient returns to 0.93 deg/g (0.86 with only the front massive) and the kart's to −0.16; step-steer roll grows on both. The kart spins in the locked-wheel stop on snow again. The other four presets are unchanged.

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

- 5f88288: physics: the automatic has a part-throttle shift schedule (ADR-0025). Before, it upshifted only at `shiftUpAt × redline` whatever the throttle, so a car holding a moderate speed stayed in a low gear at high revs. The hatchback held by the AI at 12 m/s sat in first at about 5,560 rpm on both models (F-25). A new transmission parameter, `shiftLightFactor` (default 0.55, range (0, 1]), sets both shift points on a closed throttle as a fraction of `shiftUpAt` and `shiftDownAt`. The points move linearly with the driver's pedal (the throttle before traction or stability control), back to the full-throttle points at full throttle. Upshifts are held back so the new gear lands at least 15 % above its downshift point, at the throttle that gear needs, so the gearbox does not hunt. Pressing the pedal raises the downshift point, and that is the kickdown. With the brake on, the automatic uses the full-throttle points. Full-throttle runs are bit-identical, so 0–100 km/h and the straight-line results do not change. The 12 m/s hatchback now cruises in second at about 3,060 rpm on both models. Validation results that hold part throttle move (lane change, step steer, timestep sweep, scripted drive hash). The presets set `shiftLightFactor` explicitly: hatchback 0.55, pickup 0.55, sports 0.6, open-wheeler 0.65, and 1 on the single-speed kart and EV. Set it to 1 to restore the old fixed points.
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

### Minor Changes

- b91cbc9: physics: the open-wheeler preset is retuned to be drivable. Full throttle with any steering below about 100 km/h spun it, because the engine overpowers the rear slicks before the wings add grip. The rear tires now model the class's wider rear slick (grip 1.62 → 1.75, cornering stiffness 23 → 30), taking the understeer gradient from 0.15 to 0.64 deg/g, and ABS, traction control and stability control are on in the preset. 0–100 km/h drops from 3.2 s to 2.9 s with traction control holding the launch. Engine, gearing and differential are unchanged; turn the assists off in `assists` for an unassisted car.

### Patch Changes

- Updated dependencies [af4ad45]
  - @skidpad/core@0.7.0

## 0.6.0

### Minor Changes

- 1fe432f: physics: the RWD sports car preset is retuned to be drivable. Peak engine torque stays at 405 N·m (about 250 kW at 7000 rpm); the rear limited-slip differential is milder (preload 20 N·m, 1.6:1 drive, 1.2:1 coast); the rear tires gain grip (1.2) and cornering stiffness (26), taking the understeer gradient from 0.27 to 0.72 deg/g. ABS, traction control and stability control are now on in the preset. The data sheet's weight split and power figures now match the numbers. The validate tool runs the locked-wheel stop with ABS off whatever the preset ships with.

### Patch Changes

- Updated dependencies [9e42f48]
  - @skidpad/core@0.6.0

## 0.5.0

### Minor Changes

- c9afbb2: Milestone 5: steering geometry, assists, wheels and force feedback.

  - physics: steering geometry (ADR-0012). `steering` gains `mechanicalTrail`, `scrubRadius`, `steeringArm`, `powerAssist`, `columnFriction`, `columnDamping` and `jackingRate`. The hand-wheel torque is now the kingpin torque of both steered wheels (aligning moment, mechanical trail on the lateral force, scrub radius on the longitudinal force) through the ratio and the assist, in the sign of the steer input; `RackForce` is new. Jacking moves the front contacts along their rays with steer so a kart's solid axle unloads its inner rear wheel. Vehicle motion is unchanged for `jackingRate: 0`; the presets get trail, scrub and assist values and the kart a jacking rate, so its results move.
  - physics: an automatic now lifts the throttle while its clutch is open for a shift, so the engine falls toward the next gear's speed instead of dumping its inertia into the wheels on re-engagement. 0–100 km/h times move by a tenth; scripted-drive hashes and recorded laps change.
  - Driving assists (ADR-0013), off by default and stateless inside the core: `assists.abs`, `assists.tractionControl`, `assists.stabilityControl` and `assists.steeringAssist`, with telemetry `AbsActivity`, `TcActivity`, `EscYawError`, `EscBrakeTorque`, `SteerAssistScale` and `ThrottleEffective`. The sandbox's speed-sensitive steering moved into the core. The validate tool reports the 100–0 km/h stop with the ABS beside the locked-wheel stop.
  - `@skidpad/input`: axis calibration (`AxisCalibrator`, `calibrateCentred`, `calibratePedal`), wheel profiles stored as JSON (`WheelProfile`, `loadProfiles`, `saveProfiles`, built-in Logitech G PRO, G29/G923 and generic profiles), `WheelInput` over the Gamepad API with steering scaled by the car's lock and paddle shifting, `AxisFinder` for assigning controls by moving them, `TouchInput` on-screen controls, and force feedback: `FfbFrame`, `FfbSink`, `FfbScaler`, `ffbFrameFromTelemetry`, `GamepadRumbleSink`, and `LogitechWebHidSink` (HID++ 0x8123 for the G PRO / G923 / G920, classic seven-byte protocol for the G29 / G27 / G25) with a diagnostics log. Protocol constants are reconstructed from open-source drivers and marked [VERIFY] until tried on hardware. `clamp`, `Ramp` and friends moved to a `filters` module (re-exported).
  - Sandbox: a Wheel setup panel (devices, assign and calibrate controls, connect force feedback, gain, test pulse, log, assists toggles); touch driving on the canvas.

- 8502c19: Milestone 6: surfaces, aero lift, solid axles and roll centres, the full validation runner, reference vehicles, a tuning editor.

  - physics: surface table (ADR-0014). A world holds up to 16 surfaces (`grip`, `rollingResistance`, `drag`) set with `World.setSurfaces()`; wheel contacts index it through their `surfaceId` (the Rapier adapter's `surfaceId` option, or `World.setSurface()` for the built-in ground). Grip scales the tire's peak and sliding friction like the Magic Formula `λμ`, rolling resistance scales the rolling-resistance moment, and drag is a ploughing resistance on the chassis. `TireInput` gains `grip` and `rollingResistance`. Telemetry `SurfaceId_*`, `SurfaceGrip_*`. The reference table (every id → scales of 1) changes nothing. `@skidpad/presets` ships an eleven-surface reference table with sources (`surfaces`, `surfaceTable()`, `surfaceId()`); its former placeholder `gripScale` / `rollingResistanceScale` fields are renamed `grip` / `rollingResistance`.
  - physics: aero lift (ADR-0015). `aero.liftCoefficientFront`, `aero.liftCoefficientRear` (on `frontalArea`, negative is downforce) act at each axle along the body's up axis and reach the tires through the springs; `aero.dragHeightAboveCg` puts the drag on a line above the centre of mass. Telemetry `AeroLift_F`, `AeroLift_R`. Defaults reproduce the previous physics.
  - physics: solid axles and roll centres (ADR-0016). `suspension.kind` (`"independent"` | `"solid"`): a solid axle's wheels stay upright to the line through its two contacts while the body rolls. `suspension.rollCenterHeight` moves the share `h_rc / h_cg` of an axle's lateral load transfer through the links as a couple on the contacts instead of rolling the body. Telemetry `GeometricTransfer_F`, `GeometricTransfer_R`. The snapshot grows by two values (format version 3). The presets get published roll-centre heights and small lift coefficients, the kart a solid rear axle, so every golden result, scripted-drive hash and recorded lap moves.
  - Validation: step steer after ISO 7401 (`stepSteer`) and the double lane change after ISO 3888-1, with the ISO 3888-2 course as an option (`doubleLaneChange`): a preview driver with practice runs reports the highest entry speed at which every wheel stayed between the cones. The straight-line scenario takes a `surface` and reports `spun` and `finalYaw`; it measures the stop by speed over ground. The validate tool and the docs validation page report the step steer, the lane change and the 100–0 km/h stop on wet asphalt, gravel, snow and ice for every preset.
  - Three reference vehicles with data sheets: `pickup4x4` (solid rear axle with a high roll centre, full-time four-wheel drive), `crossoverEv` (dual-motor electric, modelled as one unit), `openWheeler` (winged single-seater with downforce). The determinism harness replays a recorded lap for every preset.
  - Sandbox: a Tuning panel that edits every definition parameter live (units and ranges from the JSON schema, reset to preset, copy, download and load JSON), and a surface selector for the built-in ground and the Rapier scene.
  - ABI version 4 (`sp_world_set_surfaces`, `sp_world_set_surface`).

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

## 0.4.0

### Minor Changes

- 0fdace3: Milestone 4: the drivetrain (ADR-0011).

  - physics: the interim `drive` torque law is replaced by a drivetrain solved each substep as one constrained rotational system in the wheel speeds plus the engine speed: a power unit (`direct`, `combustion` with a torque curve, engine braking, idle governor and rev limiter, or `electric` with constant torque then constant power and lift-off regeneration), a clutch with an automatic law, a gearbox with reverse and a final drive, open, locked and clutch-pack limited-slip differentials, and a centre differential for all-wheel drive. Shafts have no speed state; their inertias are reflected onto the wheels and the clutch, differential locks and brakes are bounded constraints solved jointly, so the exact brake lock of milestone 3 is kept and a locked clutch or spool is stable at every substep rate. Every preset gets a drivetrain (hatchback: five-speed automatic on an open front differential; sports car: six-speed with a clutch-pack LSD; kart: single speed with a centrifugal-style clutch and a solid rear axle), so 0–100 km/h now includes the launch and the shifts. Golden results, scripted-drive hashes and the recorded laps change.
  - Definitions: `drive` is gone; `drivetrain: { powerUnit, transmission, front, rear, center }` takes its place with defaults (a `direct` power unit). `migrateDefinition()` and `World.addVehicle()` convert a legacy `drive` block; the format version stays 1.
  - Inputs gain `clutch` (0 engaged … 1 open) and `gear` (negative reverse, 0 neutral or drive, positive gear). Input stride 6, WASM ABI version 3. `@skidpad/input` maps Q / E (or the Shift keys) to one gear per press and C to the clutch.
  - Telemetry gains `EngineRpm`, `EngineTorque`, `Gear`, `ClutchSlip`, `ClutchTorque`, `DiffLockTorque_F`, `DiffLockTorque_R`, `CenterLockTorque` and `Clutch`; `DriveTorque_*` is now the half-shaft torque per wheel. Snapshot format version 2 adds the drivetrain state.
  - The understeer scenario reduces each point by the Ackermann angle of the path actually driven (ISO 4138) and holds speed with a PI controller, so part-throttle speed errors no longer bias the gradient; the single-track gradients move within a few hundredths of a degree per g of the previous values.
  - The sandbox HUD shows the engine's rpm and gear from telemetry and the engine note follows them; the benchmark baseline is refreshed for the added solve (about 0.5 µs per vehicle-substep on the four-wheel model).

### Patch Changes

- Updated dependencies [ad985bc]
- Updated dependencies [0fdace3]
  - @skidpad/core@0.4.0

## 0.3.0

### Minor Changes

- 023714b: Milestone 2: four wheels, suspension, Rapier host.

  - physics: the default vehicle model is now `simulation.model = "fourWheel"`: four wheels on independent raycast suspension (spring, bump and rebound damping, anti-roll bar, bump stop) over a six-degree-of-freedom chassis proxy with roll and pitch inertia, Ackermann steering and per-wheel camber. The planar single-track model stays as `"singleTrack"`. Golden validation results, the scripted-drive hashes and the determinism scenario hashes change.
  - physics: low-speed handling (ADR-0005) gains a damping term on the wheel-tire mode and a rolling-resistance moment that is smooth through zero, so a nudged parked car no longer rings. New tire parameter `lowSpeedDamping` (damping ratio, default 0.3).
  - Definitions gain `chassis.rollInertia`, `chassis.pitchInertia`, `axles[].suspension`, `steering.ackermann` and `simulation.model`, all with defaults; the format version stays 1.
  - Telemetry gains body pose channels (`PosZ`, `Roll`, `Pitch`, rates, `Quat*`) and per-wheel channels (`_FL`, `_FR`, `_RL`, `_RR`) for load, slips, forces, camber, suspension travel, rate and force, steer, contact, lock and spin angle. The `_F`/`_R` channels are now axle sums (forces) and means (speeds, slips).
  - External host contract (ADR-0002, ADR-0009): `World.setHostMode`, `writeHostBody`, `writeWheelContact`, `clearWheelContact`, `readHostImpulse`, `wheelRays`, `wheelPositionsView`. WASM ABI version 2.
  - New package `@skidpad/rapier` with `RapierVehicle` and `createChassisBody`, driving a Rapier 3D rigid body in a y-up or z-up scene, including moving platforms.
  - Presets carry suspension rates, roll and pitch inertia.

### Patch Changes

- Updated dependencies [7ae5798]
- Updated dependencies [a933c50]
- Updated dependencies [023714b]
- Updated dependencies [d719a01]
  - @skidpad/core@0.3.0

## 0.2.0

### Minor Changes

- 183e243: Initial public release of the foundation (milestone 0) and the tire lab with the single-track model (milestone 1).

  physics: feel and Magic Formula 5.2 tire models with combined slip, load sensitivity, relaxation-length transients and aligning moment; planar single-track vehicle with longitudinal load transfer, implicit wheel spin, constraint brakes and aerodynamic drag; ISO 4138 understeer-gradient and straight-line validation scenarios with golden results.

### Patch Changes

- Updated dependencies [183e243]
  - @skidpad/core@0.2.0
