# @skidpad/core

## 0.23.0

### Minor Changes

- 3c53d43: Climbing revs in a start (ADR-0066), off by default. The automatic clutch holds the engine at one speed until the car has caught up, which feels like lag. With `transmission.launchClimb` set, 0.3 for example, the revs rise with the car's speed instead until the clutch locks. Revving freely with the brakes held still works.

  physics: none unless `launchClimb` is set; every preset and validation figure is unchanged.

- 1bed3c2: Two options for manual gearboxes that work like a racing car's paddles (ADR-0065), both off by default. `transmission.autoBlip` brings the engine up to the lower gear's speed on a downshift, so it no longer drags the driven wheels. `transmission.overRevAt` refuses a gear in which the engine would turn faster than that fraction of redline.

  physics: none unless one of them is set; every preset and validation figure is unchanged.

## 0.22.0

### Minor Changes

- 5e2cb86: A race launch for cars with an engine (ADR-0064), off by default. With `transmission.launchRpm` set, flooring the pedal from a stop holds the engine at that speed by slipping the clutch until the car has caught up, instead of letting it hang at low revs. With the brakes held as well, the revs wait there for the start. It works in manual and automatic.

  physics: none unless `launchRpm` is set; every preset and validation figure is unchanged.

- b8704c2: physics: Cars are no longer thrown up by steep steps and banks. With five road checks per tire (`tireContact.fivePoints`), a tire whose hub stood over the face of a step was pushed up with up to 100 tonnes. Ground lower than the one under the hub no longer lifts it (ADR-0062). Nothing changes on ground less steep than 50 %, but laps that go over the edges of kerbs can come out different.

  physics: The default chassis shape of `createChassisBody` now rises at both ends, so the wheels meet a bank before the nose does (ADR-0063). A size of your own is still a plain box.

## 0.21.0

### Minor Changes

- 2fd0b3c: The automatic can shift down earlier on the brakes (ADR-0061), off by default. With `transmission.brakeDownAt` set and the brake on, it shifts down as soon as the next lower gear stays below this fraction of redline, whatever the step between the two gears. A racing car has the right gear before it turns in.

  physics: none unless `brakeDownAt` is set; every preset and validation figure is unchanged.

## 0.20.0

## 0.19.0

### Minor Changes

- 15ba9c4: The automatic can kick down (ADR-0059), off by default. With `transmission.kickdownAt` set and the pedal on the floor, it takes the lower gear that pulls hardest in one shift, as long as that gear stays below this fraction of redline. A racing car no longer sits in a tall gear out of a slow corner or up a hill.

  physics: none unless `kickdownAt` is set; every preset and validation figure is unchanged.

- b5dbea2: Change a car while it drives, and follow another one (ADR-0057, ADR-0058). `World.setTire` changes one tire's wear or temperatures without resetting the car, `World.setExtraMass` adds fuel or ballast, and `World.setSlipstream` gives a car close behind another less drag and less downforce, as much as `aero.slipstreamDragLoss` and `aero.slipstreamLiftLoss` allow. New channels: `TireGrip_*` (grip left with wear and heat), `ExtraMass`, `SlipstreamDrag` and `SlipstreamLift`. `RapierVehicle.setExtraMass` and `JoltVehicle.setExtraMass` change the host's body as well.

  physics: none unless one of these is called; every preset and validation figure is unchanged.

## 0.18.0

### Minor Changes

- 50bcc4a: The feel tire can lose cornering grip when it leans away from the corner, off by default (ADR-0056). `camberGripLoss` is the loss per radian squared of lean (the Magic Formula's `PDY3`), `camberGripLossFromDeg` the lean it starts from and `camberGripLossMax` its cap. With it, a car on slicks that a kerb puts on two wheels slides back down instead of tripping over its own tires.

  physics: none unless `camberGripLoss` is set; every preset and validation figure is unchanged.

## 0.17.0

### Minor Changes

- 8063c9e: Tire wear, off by default (ADR-0055). With `tireWear.enabled`, sliding wears each tire's tread, faster when it is overheated and `tireHeat` is on, and grip falls as the tread goes. `axles[].wear` sets the tire, `tireWear.startWorn` the wear at the start and after a reset, and four new channels, `TireWear_FL` to `TireWear_RR`, report it.

  physics: none unless `tireWear.enabled` is set; every preset and validation figure is unchanged.

## 0.16.0

### Minor Changes

- 3e1f456: Sound no longer has to be guessed (F-30):

  - An optional `sound` block in the definition carries `firingsPerRev`, the combustion firings per crankshaft revolution, so an engine note's fundamental is `EngineRpm / 60 × firingsPerRev` Hz. 0 to 16; the default 0 means not given. The core validates it (same message from Rust and TypeScript), keeps it through `completeDefinition`, and never simulates it, so no result moves. The JSON schema lists it.
  - Two telemetry channels for shift and rev-limiter events: `ShiftTimer`, the time left in the current shift (it jumps to `shiftTime + shiftHold` when a gear engages and counts down, with the torque cut while it is above `shiftHold`), so a shift is seen even when reading once per frame; and `RevLimiter`, how far into the rev limiter's cut the engine is, 0 at or below redline to 1 where the throttle is fully cut (always 0 without a combustion engine). Both follow a restore. The channels are appended, so existing indices do not move; the telemetry stride grows by two.
  - Every preset sets `sound.firingsPerRev`: hatchback and open-wheeler 2, sports car 3, pickup 4, kart 1, electric crossover 0.

## 0.15.1

### Patch Changes

- ec28054: The release workflow moves to npm trusted publishing. No code changes.

## 0.15.0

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
- 676c10e: - core (breaking): the validation scenarios ship in their own build (ADR-0046). `runScenario` on the main entry's core now throws; import `init` from `@skidpad/core/validation` to run them. The main entry's core drops from 227.5 KB to 196.6 KB gzipped.

### Patch Changes

- 5acc172: - physics: Magic Formula (`.tir`) tires now push toward their camber lean. The formula took the vehicle's camber (positive leaning to +y) where the file's ISO inclination angle is positive leaning to −y, so every file's camber thrust was reversed. Feel tires and every preset are unchanged. ADR-0041.
  - core: `tyreside` on Magic Formula tires (1 left, the default; −1 right; 0 never mirrored). `importTir` reads `TYRESIDE`. A four-wheel car uses the mirror image of the tire on the other side, so ply steer and conicity no longer steer the car. Set `tyreside: 0` for the old behaviour.
  - core: Magic Formula friction and longitudinal stiffness stop at 5 % of nominal, and the cornering-stiffness load shape at zero, far past a file's measured loads, where the straight-line fits would make the tire push the car.

## 0.13.0

### Minor Changes

- 66f418f: - core: the feel tire has a `longitudinalFrictionRatio` (default 1), the peak braking and traction friction as a multiple of `peakFriction`, which then sets the cornering peak only (ADR-0037). Definitions without it run as before.
  - physics: presets: the hatchback, crossover, pickup and sports car set `longitudinalFrictionRatio` (1.12, 1.08, 1.07, 1.05) and the hatchback's front brakes go from 3000 to 3400 N·m, so their 100–0 km/h ABS stops land on their `dataSheet` targets (38.3, 37.2, 44.1 and 33.9 m, were 42.6, 40.1, 47.1 and 35.5 m) while their skidpad figures stay put. Stops on wet, gravel, snow and ice shorten in proportion, and traction-limited launches are slightly quicker.
- bfe0e3b: - core: a coast-down validation scenario (`runScenario({ scenario: "coastDown" })`): from 80 mph in neutral to 15 mph on flat ground, fitted as `F = A + B·v + C·v²` in SI and EPA units. The validation runner compares the presets' road load with EPA's 2025 coast-down targets for real cars of each class (`docs/validation/epa-coast-down.md`). No simulated behaviour changes.
- fe4fcda: - core: the lateral relaxation length can follow the tire's load (ADR-0038): the feel tire's `lateralRelaxationFollowsLoad` scales `relaxationLengthLat` with the cornering stiffness, and a Magic Formula tire with `PTY1` and `PTY2` (now read from `.tir` files) uses the MF 5.2 form. Both are off by default; definitions without them run as before.
  - physics: presets: the hatchback, crossover, pickup and sports car turn `lateralRelaxationFollowsLoad` on. Step-steer yaw overshoot falls a little (hatchback 4.1 → 3.5 %, pickup 2.4 → 1.9 %); response times, gradients and lane-change pass speeds are unchanged.
- eb0c72c: - core: `steering.powerAssistOnCentre` (0 … 1, default 0): the share of the power assist that already works on centre. With the boost curve the hand torque's slope on centre is `1 − powerAssist × powerAssistOnCentre` of the manual one instead of all of it; with `powerAssistFadeStart` set it comes in from rest to that speed, so a parked wheel is unchanged. ADR-0040.
  - presets: the hatchback, sports car, crossover and pickup get an on-centre share (0.75 to 0.9) and more assist at speed (0.6 to 0.7), for 0.22 to 0.30 N·m per degree of hand wheel on centre at 100 km/h, from 0.4 to 0.7. This is what made a released direct-drive wheel swing at speed. Peak steering torque on a ramp steer at 80 km/h falls from 9 to 15 N·m to 6 to 9 N·m. The hatchback's `columnDampingAtSpeed` goes from 0.16 to 0.24.
  - physics: no simulated behaviour changes; `SteeringTorque` and the weave scenario's torque metrics change on the four assisted presets (goldens updated).
- 7e20b64: - core: two telemetry channels for the parking twist (ADR-0039 amendment A): `SteerTwist`, its share of `SteeringTorque`, and `SteerTwistFriction`, the hand-wheel torque that slides the parked contact patches. Both are zero without the twist.
  - input: `ffbFrameFromTelemetry` takes the parking twist out of the motor torque and sends it as wheel friction (`FfbFrame.twistFriction`), which the Logitech sink adds to the friction effect. As motor torque the twist was a stiff spring one host step late and set a parked wheel swinging.
- 240be23: - core: parking twist (ADR-0039). A steered tire with `contactRadius` and `torsionalStiffness` both set resists being turned on the spot: its contact patch twists like a spring, then slides at `⅔·μ·Fz·a`, and the effect fades out by walking pace. The moment adds to the aligning moment, so it reaches the hand wheel. Off by default and in every preset; definitions without the two settings run bit for bit as before. The sandbox's Tuning panel has a switch to try it.
- db0774a: - core: the feel tire's rolling resistance can grow with speed. `rollingResistanceSpeed` (default 0) adds `rollingResistanceSpeed · |vx| / 16.7 m/s` to the coefficient, as the Magic Formula's QSY3 does; a coast-down shows it as the `B` term.
  - physics: the sports car's tires have `rollingResistanceSpeed` 0.004, which puts its road load inside the EPA coast-down range of its class at 50 and 100 km/h (it was 13 % low at 100 km/h). Its understeer gradient moves from 0.71 to 0.72 deg/g. The other presets are unchanged.
- 8062a9a: - core: an FMVSS 126 sine-with-dwell validation scenario (`runScenario({ scenario: "sineWithDwell" })`): the slowly increasing steer for `A`, then 0.7 Hz sines with a 500 ms dwell from 1.5A up to 6.5A or 270°, both ways, judged on the regulation's yaw-rate ratios and lateral displacement. The validation runner runs it on the road presets as shipped and with stability control on (`docs/validation/sine-with-dwell.md`). No simulated behaviour changes.
- f3b6ebb: - core: a `weave` validation scenario (ISO 13674-1 on-centre weave) reports Norman's steering-feel metrics: torque at 0 g, torque gradient at 0 g and 0.1 g, steering sensitivity and angle hysteresis, with the driver torque including the device's column friction and damping. The validation runner prints them for every preset (docs/validation/on-centre-weave.md). No simulated behaviour changes.

## 0.12.0

### Minor Changes

- 348c086: - physics: road texture (ADR-0036). A surface can carry a `roughness` (ISO 8608 road class, the displacement spectral density at 0.1 cycles/m in 10⁻⁶ m³) and a grid of ridges (`ridgeHeight`, `ridgeSpacing`), all 0 by default. Under a four-wheel car the texture raises the ground under each wheel and its slope pushes the wheel back up a rise, so the road reaches the suspension, the loads and the steering torque: kerbs kick through the rim through the scrub radius and kingpin inclination. Smooth surfaces run bit for bit as before.
  - presets: every reference surface has an estimated texture (asphalt class A, gravel class C, kerb ripples 12 mm every 0.5 m, and so on). `surfaceTable()` still returns friction and drag only; `surfaceTable({ texture: true })` adds the texture.
  - input: `FfbScaler` takes `detail` (default 1) and `detailCutoff` (default 10 Hz), a gain on the fast part of the torque for stronger road feel without heavier steering.

## 0.11.0

### Minor Changes

- 4fdd76f: Runtime divergence guard. After every step the core checks each car; a NaN or infinite state value, or a speed or spin rate no car reaches, resets the car to rest at its last healthy pose (keeping its clock) and zeroes its impulse to an external body for that step. `world.health(car)` reports the recoveries, the step of the last one, the cause and the first bad telemetry channel; `world.clearHealth(car)` forgets them; the new `Diverged` telemetry channel carries the count. Healthy cars and their hashes are unchanged. NaN inputs now read as zero and a NaN step length is ignored. The sandbox shows a notice naming the last tuning edit when it happens.
- d84f818: - physics: the Magic Formula tire uses the MF 6.x camber equations when the `.tir` file's `FITTYP` is 61 or 62 (or, with no `FITTYP`, its `PROPERTY_FILE_FORMAT` is `MF61`/`MF62`). Camber thrust comes from the camber stiffness `PKY6`, `PKY7` (scaled by `LKYC`) as in MF 6.x, `γ* = sin γ` replaces `λγ γ`, and the import now reads `PKY5`–`PKY7`, `PEY5`, `RBX3`, `RBY4`, `QBZ6`, `QDZ10`, `QDZ11`, `LKYC` and `LKZC`. In the aligning moment the trail acts on the side force at zero camber, and camber reaches `Mz` through the residual moment. A 6.x file previously ran with MF 5.2's camber and ignored `PKY6`/`PKY7`, so its camber thrust was not the one the file intends. MF 5.2 files (`PAC2002`, or no `FITTYP`) run bit for bit as before; the import warns about keys that belong to the other version. New parameter `fittyp` (default 52). See `docs/validation/magic-formula.md`.

## 0.10.0

### Minor Changes

- ce60316: - core: `SteeringTorqueSlice0` … `SteeringTorqueSlice7`, the host step's steering torque in eight equal slices of time (ADR-0032). Telemetry only; state and determinism hashes are unchanged.
  - input: `LogitechWebHidSink` can play the slices out between host steps (`playoutRate`, Hz, default 0 = off) through the new `TorquePlayout`; `FfbScaler.scale` is split into `watch` (the runaway guard, once per host step) and `shape`. `setRotation()` sets the wheel's rotation, clamped to the model's `maxRotationDeg` (1080° on the G PRO); `WheelInput.rotationDeg` follows it, and a car lock wider than the wheel is then reached at the wheel's end stop. `DIRECT_DRIVE_SCALER` holds the slew and smoothing suggested for a direct-drive base. All off by default until tried on a wheel.
- 42a2ccb: - core: force-feedback torque channels (ADR-0031). `SteeringTorqueMean` is the mean of `SteeringTorque` over the host step's substeps, and `SteerTorqueMz`, `SteerTorqueTrail`, `SteerTorqueScrub`, `SteerTorqueLift` and `SteerTorqueAssist` split `SteeringTorque` by source at the hand wheel. Telemetry only; state and determinism hashes are unchanged.
  - input: `ffbFrameFromTelemetry` sends `SteeringTorqueMean` instead of the last substep's torque, which aliased anything above half the host rate. `FfbScaler` reports `requested`, `sent`, `lastClipped` and `peak`; `FfbSink` has an optional `scaler`.
- 50a4b6e: - core: speed-sensitive power assist (ADR-0034). `steering.powerAssistAtSpeed`, `powerAssistFadeStart` and `powerAssistFadeEnd` (default 0, off) fade the assist fraction linearly with road speed. It acts at the hand wheel only, so motion and hashes are unchanged.
  - physics: presets: the hatchback, crossover, pickup and sports car fade from full assist at 4 m/s to about 60 % of it at 28 m/s, so `SteeringTorque` grows at speed. Their motion does not change.
- 199e026: - core: speed-sensitive column damping (ADR-0033). `steering.columnDampingAtSpeed` and `steering.columnDampingSpeed` (default 0, off) raise the force-feedback column damping linearly with speed. The `ColumnDamping` channel reports the current value. The column is not simulated, so state and hashes are unchanged.
  - input: `ffbFrameFromTelemetry` sends `ColumnDamping`. `LogitechWebHidSink` re-sends the damper only when it moves by more than about 5 %.
  - presets: the hatchback, sports car, crossover, pickup and open-wheeler reach four times their parking damping by 20 m/s.

### Patch Changes

- 4d307e7: - core: about 30 % less time per step in every benchmark case, with bit-identical results. A vehicle now works out its tires' load-independent constants (the curve shape factors, the stiffness shape at the nominal load, the peak-slip tangents) and its steering axis once per definition instead of on every substep, and shares one load-dependent stiffness between the tire evaluation, the low-speed damping and the wheel-spin integration. Determinism hashes and validation results are unchanged.
- c1cd84d: The WASM core is about 11 % smaller gzipped (221,831 to 197,262 bytes; 664 KB to 540 KB raw). `runScenario` requests are now read in two passes, the scenario name first, instead of as a serde enum tagged by `scenario`, which compiled the whole vehicle definition's parser a second time. Requests and results are unchanged; a malformed request's error message may now include a line and column. The build also maps `CARGO_HOME` to a fixed path, so a local release build is byte-identical to CI's. No simulation result changes.

## 0.9.0

### Minor Changes

- ad29b23: - physics: compliance steer (ADR-0027). `steering.alignTorqueComplianceDeg` turns the steered wheels by degrees per kN·m of the axle's kingpin torque, as the steering system winds up with the hand wheel held; `axles[].lateralComplianceSteerDeg` turns each wheel by degrees per kN of its own lateral force, positive understeer on either axle. Both default to 0, act through the previous substep's forces, and are carried by the four-wheel and single-track models. `WheelSteer_*` includes the compliance angle; new channels `ComplianceSteer_FL` … `ComplianceSteer_RR` report it alone. Definitions without the fields run bit for bit as before (the presets' scripted drives match the previous core exactly); the golden state hashes change only because the state now holds the lagged kingpin torque.
  - Breaking: the snapshot format is version 6 (the previous kingpin torque joins the state, and the single-track model's previous axle lateral forces), so snapshots and replay keyframes saved by earlier versions do not restore.
- e0a1f6d: - physics: the Magic Formula tire takes Pacejka's lateral slip `α* = tan α` (eq. 4.E3) instead of the slip angle itself, and the aligning moment's combined-slip equivalent slips take the matching `α*` form. Lateral force moves by at most about 0.2 % and the aligning moment by up to about 1.6 % of its peak at 15° of slip; the feel tire is unchanged. See `docs/validation/magic-formula.md`.
- 4387e31: - physics: power assist boost curve (ADR-0029). `steering.powerAssistOnset` (N·m of manual hand-wheel torque, default 0) makes the assist stay out of the way on centre and come in as the load builds: `SteeringTorque = (1 − a)·Tm + a·Tm / √(1 + (Tm/T₀)²)`. The torque always rises with load. Zero keeps the constant fraction bit for bit. Only `SteeringTorque` changes; the hand-wheel torque does not feed the physics.
  - presets: the assisted presets (hatchback, sports, crossover, pickup) set `powerAssistOnset: 1`, which roughly doubles their on-centre steering torque at 0.04 g.
- 0c81cc1: - physics: self-centring from the steering axis lift (ADR-0030). `steering.kingpinInclinationDeg` and `steering.casterDeg` (default 0) tilt the kingpin axis; each steered wheel adds `Fz · dh/dδ` to its kingpin torque, from the exact height of the turned wheel's lowest point. This gives the return to centre a parked or slow car has. It enters `SteeringTorque`, `RackForce` and the kingpin torque behind compliance steer. Zero angles run bit for bit as before. The presets' scripted-drive hashes change because the state holds the kingpin torque; their motion does not (none of them uses compliance steer).
  - presets: the hatchback, crossover, pickup and sports car get typical inclination and caster angles.
- 0f666ac: - physics: the presets now carry unsprung mass (ADR-0028) on their independent axles, with tire vertical rates and damping; the kart's and the pickup's solid rears stay massless for now. Body roll in the step steer grows by 20 to 45 % (the tires now have vertical compliance), the pickup's understeer gradient falls from 0.94 to 0.86 deg/g and the kart's from −0.21 to −0.27, and the kart no longer spins in the locked-wheel stop on snow. Golden results, README tables and determinism laps are regenerated; see `docs/validation/unsprung-presets.md`.
  - physics: with unsprung mass on, each wheel now takes its corner's acceleration from the body's heave, roll and pitch (the sprung inertias), and each strut is stepped against the reduced mass of its wheel and that corner. This fixes wheels hopping at a 250 Hz substep on light bodies such as the open-wheeler. Validation rejects unsprung mass that leaves the body less than a tenth of its roll or pitch inertia.
- 1fdebfa: - physics: solid axles take unsprung mass (ADR-0028). The two wheels' mass becomes one beam that heaves and rolls, with an optional `suspension.beamRollInertia` (kg·m², default: the mass at the wheels) that sets its roll (tramp) frequency apart from its hop. A beam with mass stands its wheels square to the line through its hubs. Validation takes the beam's roll inertia into the body's tenth.
  - physics: the kart and pickup presets' solid rears now carry beams with mass. The pickup's understeer gradient returns to 0.93 deg/g (0.86 with only the front massive) and the kart's to −0.16; step-steer roll grows on both. The kart spins in the locked-wheel stop on snow again. The other four presets are unchanged.
- 22a18a0: - physics: unsprung mass (ADR-0028). `axles[].suspension.unsprungMass` (kg per wheel, part of `chassis.mass`) gives each wheel of an independent axle its own vertical motion on the tire's vertical spring: the two-mass quarter car, with wheel hop and tire-load fluctuation over rough ground. Tires gain `verticalStiffness` and `verticalDamping`, and the `.tir` import reads `VERTICAL_STIFFNESS` and `VERTICAL_DAMPING`. Ride height and static loads are unchanged by the option, external hosts need no change, and the default of 0 runs bit for bit as before (presets, goldens and determinism hashes unchanged). Solid axles reject it for now.
  - New telemetry channels `TireDeflection_FL` … `TireDeflection_RR`.
  - Snapshots of a vehicle with unsprung mass carry 8 more values; the format version stays 6 and every existing snapshot still restores.

### Patch Changes

- e678655: physics: an automatic no longer lifts the throttle through a downshift. It lifted whenever the clutch was open for a shift, which brings the engine down for an upshift. On a downshift the engine fell away from the lower gear's speed, and the re-engaging clutch dragged it up with the driven wheels: a drive-torque reversal that spun the NHTSA Jeep Cherokee comparison car when it kicked down near the cornering limit. While the clutch is open the automatic now keeps the driver's throttle until the engine reaches the new gear's speed (ADR-0025, amendment). Full-throttle and constant-throttle runs are bit-identical. The hatchback and pickup understeer gradients move by less than 0.001 deg/g, and their timestep sweeps and scripted drive hashes change; the goldens are regenerated.
- 9f63e1b: - physics: the Magic Formula reads `PKY4` from `.tir` files (MF 6.x), the curvature of the cornering stiffness against load. It defaults to 2, the fixed value of MF 5.2, so existing tires run bit for bit as before.

## 0.8.0

### Minor Changes

- a69723f: Close a batch of API gaps found building a game on the packages:

  - `world.setWheelSurface(vehicle, wheel, id)` sets the built-in ground's surface under one wheel, so two wheels on the grass no longer means the whole car is on the grass. The single-track model runs each axle on the mean of its wheels' surfaces. Also on `WorkerWorld`.
  - `world.resetVehicle(vehicle, x, y, [dx, dy])` accepts a heading direction as well as a yaw angle; the core converts it with its own deterministic `atan2`. Also on `WorkerWorld`.
  - `wheelPositionsView` is filled in by `addVehicle`, `resetVehicle`, `restore`, `setLod`, `setDefinition` and `setHostMode`, instead of reading zero until the first step and staying stale after a restore. `restore` now also rewrites the vehicle's telemetry, so its pose channels follow the restore immediately.
  - `world.snapshotWorld()` / `restoreWorld(bytes)` snapshot every vehicle plus the step counter, and `world.setStepCount(n)` sets the counter, so `worldHash()` after a seek matches straight playback.
  - Breaking: `Skidpad.version` is now the npm version of `@skidpad/core` (it reported the Rust crate's `0.1.0`). The crate version moved to `crateVersion`, and the new `simulationVersion` is a hash of the sources the WASM was built from: equal values simulate identically. Every package now exports `./package.json`.
  - `@skidpad/core/compat` exports the same API as the main entry (it lacked `LodController`, `chooseLod`, `validateSurfaces`, `migrateLegacyDrive` and `InitOptions`); only `defaultWasmUrl` stays main-entry only. Its `init()` accepts `{ wasm }`.
  - The main entry documents how to bundle a Node server (keep `@skidpad/core` external, use `/compat`, or pass `init({ wasm })`), and `VehicleInput.gear` documents how gear requests map onto an automatic.

  physics: an automatic transmission without a reverse ratio (the kart preset) now treats a reverse request (`gear < 0`) as neutral; it used to drive forwards. No validation result moves.

- 4365732: New per-wheel telemetry channels: `TireFmax_FL` … `TireFmax_RR`, each tire's friction limit at its load and surface (the axle channels `TireFmax_F`/`_R` are their sums), and `PeakSlip_FL` … `PeakSlip_RR`, the combined slip relative to the slip of the tire's peak force: below 1 the tire grips, above 1 it slides. For tire sound and grip meters without reading tire parameters. The channels are appended, so existing channel indices do not move; the telemetry stride grows by eight.
- 5f88288: physics: the automatic has a part-throttle shift schedule (ADR-0025). Before, it upshifted only at `shiftUpAt × redline` whatever the throttle, so a car holding a moderate speed stayed in a low gear at high revs. The hatchback held by the AI at 12 m/s sat in first at about 5,560 rpm on both models (F-25). A new transmission parameter, `shiftLightFactor` (default 0.55, range (0, 1]), sets both shift points on a closed throttle as a fraction of `shiftUpAt` and `shiftDownAt`. The points move linearly with the driver's pedal (the throttle before traction or stability control), back to the full-throttle points at full throttle. Upshifts are held back so the new gear lands at least 15 % above its downshift point, at the throttle that gear needs, so the gearbox does not hunt. Pressing the pedal raises the downshift point, and that is the kickdown. With the brake on, the automatic uses the full-throttle points. Full-throttle runs are bit-identical, so 0–100 km/h and the straight-line results do not change. The 12 m/s hatchback now cruises in second at about 3,060 rpm on both models. Validation results that hold part throttle move (lane change, step steer, timestep sweep, scripted drive hash). The presets set `shiftLightFactor` explicitly: hatchback 0.55, pickup 0.55, sports 0.6, open-wheeler 0.65, and 1 on the single-speed kart and EV. Set it to 1 to restore the old fixed points.
- 446d725: Definitions are typed for what they are:

  - Breaking (types only): `presets.*` and `preset()` are typed as `PresetDefinition`, a partial definition with a complete `name` and `chassis`, instead of a full `VehicleDefinition` they never were (no preset carries static toe or per-axle track widths, and `hatchbackFwd`, `kart` and `pickup4x4` carry no `assists`, so every assist is off on them). Reading `preset("kart").assists.abs` no longer type-checks and then throws. The package docs list which presets ship which assists.
  - `sp.completeDefinition(def)` returns a partial definition completed with the core's defaults exactly as `addVehicle` reads it.
  - `createChassisBody` in `@skidpad/rapier` and `@skidpad/jolt` takes a partial definition and reads the chassis sizes it needs, with an error pointing at `completeDefinition` when one is missing.
  - `@skidpad/rapier` types Rapier structurally, so `@dimforge/rapier3d-deterministic-compat` works without a cast and without installing the standard build; both are optional peer dependencies. `surfaceIdsByHandle(map)` builds the `surfaceId` callback from a collider-handle map, and the option's docs no longer suggest collider user data, which Rapier colliders do not have.

- 875ff5b: Every package now ships a README (install, a minimal example, links to the guide), so the npm pages are no longer empty; the core's covers bundling a Node server.

  Breaking (types only): `World.read` and `WorkerWorld.read` take a `ChannelName`, the union of every telemetry channel name, so a typo such as `"Speeed"` fails to compile instead of throwing at runtime; `readAll` returns `Record<ChannelName, number>`. `CHANNEL_NAMES` lists them at runtime. Per-wheel names compose from `WHEEL_ORDER` (`` `SlipRatio_${WHEEL_ORDER[i]}` ``); a name held in a plain `string` needs a `ChannelName` type, or use `sp.channel(name)` and `telemetryView` to probe.

- f48a141: Suspension geometry that changes with travel (ADR-0026). An optional `suspension.kinematics` block carries piecewise-linear curves of toe, camber, roll-centre height, anti-brake and anti-drive against each wheel's travel (metres, positive in bump), as offsets from the static fields. Each curve has 2 to 16 points, is zero at zero travel, and is mirrored to the right wheel. Toe and camber curves are rejected on solid axles. The Rust and TypeScript validators give the same messages, and `evalTravelCurve` is exported. New telemetry: `Toe_FL` … `Toe_RR` and `JackingForce_F` / `JackingForce_R`. The core WASM budget rises from 200 KB to 224 KB gzipped.

  - physics: an axle with a roll-centre curve takes each wheel's lateral force through its own link at its own roll-centre height, so unequal forces jack the body. Definitions without curves simulate bit for bit as before.
  - physics: the hatchback, sports car, crossover, pickup (front) and open-wheeler presets carry illustrative roll-centre curves, and the road cars camber gain. The road cars understeer up to 5 % less; lane-change limits, braking distances and every stability result are unchanged. Golden results and the determinism laps of those presets are regenerated.
  - physics: snapshot format version 5. Each wheel's previous lateral force is now part of the state, so every state hash changes. The golden scripted-drive hashes are regenerated, and no other validation result moves.

### Patch Changes

- df5031b: - physics: the Magic Formula cornering stiffness applies the nominal-load scale `LFZO` once, as Pacejka's eq. 4.E25 does (`F'z0 = λFz0·Fz0`), instead of twice. A `.tir` with `LFZO` other than 1 gave a cornering stiffness `LFZO` times too small: 19 % too small for Project Chrono's Sedan tire (`LFZO = 0.81`), which found it. No preset sets `LFZO`, so no validation result moves.
- 78cd842: - physics: `.tir` import reads the nominal load from `FNOMIN`, the key PAC2002 and MF-Tyre files use in `[VERTICAL]`; `FZ0` is still accepted. Before, a real `.tir` kept the default 4000 N nominal load with only a warning, which shifts every load-dependent coefficient. Definitions that do not import a `.tir` are unaffected.
- a69723f: The WASM build now re-encodes the module with `wasm-opt` (binaryen is a dev dependency), which drops the padded integers the linker leaves: about 7 % smaller, with the gzipped size about 1 % smaller. No optimisation passes run, so the code is unchanged. The WASM ABI version is 6.
- d61b245: `WorkerWorld.lodTarget` is a synchronous `LodTarget`, so a `LodController` can drive a worker world: it keeps each vehicle's level locally, sends changes without waiting, and follows `restore`. `WorkerWorld.lod()` and `restore()` keep the local levels up to date. The `LodController` doc example now matches its signature (`pin()` the player's car, `update(distance)`), and the worker guide explains why Rapier- and Jolt-hosted cars cannot run in a `WorkerWorld`.

## 0.7.0

### Patch Changes

- af4ad45: physics: restrict four-wheel suspension contacts to the finite forward ray. Behind-origin plane intersections during rapid steering and rollover could generate enormous contact lever arms and nonfinite chassis motion. Valid forward contacts and bump stops keep their existing behavior. The built-in host still has no chassis collision body; external hosts remain responsible for rollover collisions. Snapshot and definition formats are unchanged.

## 0.6.0

### Patch Changes

- 9e42f48: physics: an automatic no longer flares the engine after an upshift. The throttle came straight back to full once the shift time ended, while the re-engaging clutch could barely carry any torque, so the engine revved back up toward the shift point before the clutch dragged it down to the new gear's speed (heard in the sandbox as a flat-foot shift). Until the engine has come down to the gearbox input speed, the engine now makes at most 70 % of what the clutch can carry. Accelerating from 0 to 100 km/h takes slightly longer on the combustion presets (sports 6.58 → 6.62 s, hatchback 9.52 → 9.82 s, pickup 7.26 → 7.44 s, open-wheeler 3.16 → 3.19 s), because the flywheel no longer dumps a rev flare into the wheels.

## 0.5.0

### Minor Changes

- e578005: - physics: anti-dive and anti-squat (ADR-0018). `suspension.antiBrake` and `suspension.antiDrive`, fractions of the load transfer each axle's braking or driving force causes that its links carry straight to the tires, default 0, bounded at ±2. New telemetry `PitchLinkLoad_F` and `PitchLinkLoad_R`. Snapshot format version 4: the previous substep's axle longitudinal forces are part of the state, so state hashes change; the golden scripted-drive hashes are regenerated and no other validation result moves.
  - physics: measured engine braking (ADR-0011 amendment). `powerUnit.engineBrakingCurve`, `[rpm, N·m]` drag points that replace the `engineBrakingIdle`–`engineBrakingRedline` line when given.
  - `axles[].trackWidth`: an axle's own track, 0 (default) for `chassis.trackWidth`. The four-wheel model, roll-centre transfer, Ackermann geometry, lane-change course and sandbox use it.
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
- 43ef906: - physics: static toe per axle (ADR-0017). `axles[].staticToeDeg`, degrees per wheel, positive toe-in, default 0, bounded at ±10. The four-wheel model adds it to each wheel's road-wheel angle, so `WheelSteer_*` includes it and `SteerAngle` does not; the single-track model ignores it. Definitions without it are unchanged, and so are the golden results.

## 0.4.0

### Minor Changes

- ad985bc: Milestone 3: stability and determinism as tested features.

  - New validation scenario `timestepSweep`: the skidpad, a locked-wheel stop from 100 km/h and a parked hold on a 30 % grade at every combination of substep rate (250, 500, 1000, 2000 Hz) and host rate (30, 60, 120, 240 Hz), against a reference cell at the definition's rate and a 100 Hz host. Reports the gradient and braking-distance spreads and a `stable` verdict; every preset is within 0.001 deg/g and 1 %.
  - The `straightLine` scenario measures the locked-brake behaviour: `lockTime`, `lockTransitions` and `lockReleases` (lock chatter), `lockedDecelRipple` (relative RMS of the sliding deceleration about a 0.2 s moving average), and after the stop, with the brake held for `restTime` (new config, default 2 s), `restSpeed`, `restDistance` and `settledSpeed`. `maxAccelTime: 0` now skips the acceleration phase.
  - The skidpad controller of the `understeerGradient` scenario normalises its gains by the kinematic yaw-rate gain `V / L`, so it is stable for every vehicle at every host rate (the single-track kart defeated it at a 30 Hz host step). Not a physics change: the golden gradients move by less than 0.001 deg/g and the scripted-drive hashes are unchanged.
  - The validate tool reports the lock and sweep results per preset and its golden file carries them.
  - Determinism harness: three recorded laps of the sandbox track (one per preset, driven once by a closed-loop driver and stored as integer input traces) are replayed in Chromium, Firefox, WebKit and Node alongside the scripted drive.
  - Snapshot and hash coverage on the four-wheel model: restore-and-continue in built-in and external host mode, hash sensitivity to every state value, mixed-model worlds.

- 0fdace3: Milestone 4: the drivetrain (ADR-0011).

  - physics: the interim `drive` torque law is replaced by a drivetrain solved each substep as one constrained rotational system in the wheel speeds plus the engine speed: a power unit (`direct`, `combustion` with a torque curve, engine braking, idle governor and rev limiter, or `electric` with constant torque then constant power and lift-off regeneration), a clutch with an automatic law, a gearbox with reverse and a final drive, open, locked and clutch-pack limited-slip differentials, and a centre differential for all-wheel drive. Shafts have no speed state; their inertias are reflected onto the wheels and the clutch, differential locks and brakes are bounded constraints solved jointly, so the exact brake lock of milestone 3 is kept and a locked clutch or spool is stable at every substep rate. Every preset gets a drivetrain (hatchback: five-speed automatic on an open front differential; sports car: six-speed with a clutch-pack LSD; kart: single speed with a centrifugal-style clutch and a solid rear axle), so 0–100 km/h now includes the launch and the shifts. Golden results, scripted-drive hashes and the recorded laps change.
  - Definitions: `drive` is gone; `drivetrain: { powerUnit, transmission, front, rear, center }` takes its place with defaults (a `direct` power unit). `migrateDefinition()` and `World.addVehicle()` convert a legacy `drive` block; the format version stays 1.
  - Inputs gain `clutch` (0 engaged … 1 open) and `gear` (negative reverse, 0 neutral or drive, positive gear). Input stride 6, WASM ABI version 3. `@skidpad/input` maps Q / E (or the Shift keys) to one gear per press and C to the clutch.
  - Telemetry gains `EngineRpm`, `EngineTorque`, `Gear`, `ClutchSlip`, `ClutchTorque`, `DiffLockTorque_F`, `DiffLockTorque_R`, `CenterLockTorque` and `Clutch`; `DriveTorque_*` is now the half-shaft torque per wheel. Snapshot format version 2 adds the drivetrain state.
  - The understeer scenario reduces each point by the Ackermann angle of the path actually driven (ISO 4138) and holds speed with a PI controller, so part-throttle speed errors no longer bias the gradient; the single-track gradients move within a few hundredths of a degree per g of the previous values.
  - The sandbox HUD shows the engine's rpm and gear from telemetry and the engine note follows them; the benchmark baseline is refreshed for the added solve (about 0.5 µs per vehicle-substep on the four-wheel model).

## 0.3.0

### Minor Changes

- 7ae5798: Standstill: contact-patch deflection instead of a floored relaxation (ADR-0010, amends ADR-0005).

  - physics: the tire transient is now the contact-patch deflection driven by the slip velocity and decaying at the true rolling speed, integrated linearly implicitly. At speed it is the same relaxation as before up to discretisation; at standstill the tire is a spring, so parked cars hold on slopes instead of creeping at millimetres per second (every preset holds 10/20/30 % grades on the service brake, 10/20 % on the handbrake and a 20 % cross slope, at 250 to 2000 Hz). The deflection is capped at the force peak, so a car pushed past its grip slides at the falloff force; low-speed damping is a damping ratio on the corner mass that fades out by `lowSpeedDampingFade`. The implicit wheel-spin integration is re-derived for the new state. Straight-line figures move by well under 1 %, understeer gradients by less than 0.01 deg/g; scripted-drive hashes change.
  - New validation scenario `parkedOnSlope` and `World.setGroundSlope(vehicle, grade, cross)`: road grade and cross slope as a gravity component on the built-in host (ignored by an external host, which has its own gravity). The validate tool and the docs table report the standstill cases per preset.
  - `lowSpeedDamping` changes meaning (damping ratio of the contact-patch spring on the corner mass) and default (0.3 → 0.7); new `lowSpeedDampingFade` (m/s, default 2). `lowSpeedFloor` keeps its role for the kinematic slip only. `TireOutput` gains `fxSlide`/`fySlide` in Rust; the WASM tire-sweep record is unchanged.
  - physics: the feel tire's direction-of-travel sign for the theoretical slips is taken smoothly over ±`lowSpeedFloor` instead of switching at zero speed, which removed a sustained 3 Hz micro-oscillation (4e-5 m/s) of a car parked across a slope. Nothing changes at or above the speed floor.

- a933c50: Feel tire: aligning moment that goes light at the limit (ADR-0008 amendment B).

  - physics: the feel tire's pneumatic trail now follows `t0·(1 − x²)/(1 + k·x⁴)` on the combined equivalent slip angle, so it crosses zero at the lateral peak, dips negative past it and shortens under braking or drive. The aligning moment (and so the steering torque) peaks at about 0.41 of the peak slip angle, is zero at the peak and reverses by about a fifth of its peak past it, which is the "going light" cue. Understeer golden results move by less than 0.01 deg/g; the scripted-drive hashes change; the straight-line results do not.
  - New feel-tire parameters, all with defaults: `trailZeroCrossing` (1.0, multiples of the peak slip angle), `trailReversal` (0.1 of `pneumaticTrail`) and `fxMomentArm` (0 m, the Magic Formula `SSZ2` contact-patch shift, opt-in). `TireOutput.trail` and the `Trail_*` telemetry channels can now be negative.

- 023714b: Milestone 2: four wheels, suspension, Rapier host.

  - physics: the default vehicle model is now `simulation.model = "fourWheel"`: four wheels on independent raycast suspension (spring, bump and rebound damping, anti-roll bar, bump stop) over a six-degree-of-freedom chassis proxy with roll and pitch inertia, Ackermann steering and per-wheel camber. The planar single-track model stays as `"singleTrack"`. Golden validation results, the scripted-drive hashes and the determinism scenario hashes change.
  - physics: low-speed handling (ADR-0005) gains a damping term on the wheel-tire mode and a rolling-resistance moment that is smooth through zero, so a nudged parked car no longer rings. New tire parameter `lowSpeedDamping` (damping ratio, default 0.3).
  - Definitions gain `chassis.rollInertia`, `chassis.pitchInertia`, `axles[].suspension`, `steering.ackermann` and `simulation.model`, all with defaults; the format version stays 1.
  - Telemetry gains body pose channels (`PosZ`, `Roll`, `Pitch`, rates, `Quat*`) and per-wheel channels (`_FL`, `_FR`, `_RL`, `_RR`) for load, slips, forces, camber, suspension travel, rate and force, steer, contact, lock and spin angle. The `_F`/`_R` channels are now axle sums (forces) and means (speeds, slips).
  - External host contract (ADR-0002, ADR-0009): `World.setHostMode`, `writeHostBody`, `writeWheelContact`, `clearWheelContact`, `readHostImpulse`, `wheelRays`, `wheelPositionsView`. WASM ABI version 2.
  - New package `@skidpad/rapier` with `RapierVehicle` and `createChassisBody`, driving a Rapier 3D rigid body in a y-up or z-up scene, including moving platforms.
  - Presets carry suspension rates, roll and pitch inertia.

- d719a01: Feel tire: theoretical-slip combined slip (ADR-0008 amendment A).

  - physics: the feel tire combines slips through the brush model's theoretical slips `σx = κ/(1+κ)` and `σy = tan α/(1+κ)` instead of the raw slip ratio and slip angle. Pure braking, pure drive and pure cornering are unchanged to better than 1e-9 relative, so the straight-line golden results stay; combined slip now has the braking/driving asymmetry of a real tire (a braked tire reaches its lateral peak at a smaller slip angle), reverse travel mirrors forward travel, and a locked wheel is fully sliding at any slip ratio at or below −1. Understeer golden results and the scripted-drive hashes move slightly.
  - `peakSlipRatio` must now be below 1 and `peakSlipAngleDeg` at most 45; every shipped preset and the defaults already comply.

## 0.2.0

### Minor Changes

- 183e243: Initial public release of the foundation (milestone 0) and the tire lab with the single-track model (milestone 1).

  physics: feel and Magic Formula 5.2 tire models with combined slip, load sensitivity, relaxation-length transients and aligning moment; planar single-track vehicle with longitudinal load transfer, implicit wheel spin, constraint brakes and aerodynamic drag; ISO 4138 understeer-gradient and straight-line validation scenarios with golden results.
