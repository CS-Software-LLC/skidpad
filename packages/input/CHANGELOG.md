# @skidpad/input

## 0.23.0

## 0.22.0

## 0.21.0

## 0.20.0

### Minor Changes

- ef97acd: A force-feedback wheel goes easy when the car stands still (ADR-0060), on by default. The WebHID sinks bring the motor's torque down to a fifth at rest and back to all of it by 18 km/h, so a stopped car no longer pushes the wheel and a race start no longer begins with a kick. `standstillForce` sets the share left at rest; 1 turns it off. Column friction and damping stay as they are. `ffbFrameFromTelemetry` now fills in `FfbFrame.speed`, which this needs.

  physics: none.

## 0.19.0

## 0.18.0

## 0.17.0

### Patch Changes

- e0a9b88: The freeze guard stands down while its page is hidden. Before, a second tab with the wheel connected cut the force of the tab that was driving about once a second, because browsers slow a hidden page's timers and its guard took the page for hung.
- a9bc1bc: `LogitechWebHidSink` plays its force, damper and friction again after `stop()` on a HID++ wheel (G PRO, G923, G920). Before, a game that stopped the force for a pause got none back until the wheel was reconnected.

## 0.16.0

## 0.15.1

## 0.15.0

### Minor Changes

- 5174712: Force feedback for wheels that follow the USB standard (MOZA, Simucube, Asetek, Cammus, VRS, PXN and others): `PidWebHidSink`. It has run only against a simulated wheel, so every wheel is held to 2.5 N·m and gets no force until `checkDirection()` has seen it turn (ADR-0054).

  `WebHidSink` is the part every WebHID wheel shares, split out of `LogitechWebHidSink`. What a Logitech wheel is sent does not change.

### Patch Changes

- b6aefe5: `measureLoop()` no longer takes a resting rim that creeps over a sensor step for the first effect of its push, which could make `firstSeenMs` shorter than the wheel's delay.
- 5835c09: `PidWebHidSink` plays its force and damper again after `stop()`. Before, a game that stopped the force for a pause got none back until the wheel was reconnected.

## 0.14.0

### Minor Changes

- a02f084: - Freeze guard (ADR-0052): pass `guard: () => new Worker(...)` to `LogitechWebHidSink`, on a module whose body is `import "@skidpad/input/force-guard"`, and the wheel's force is zeroed about 0.15 s after the page hangs. `guardState` says whether it is on, and `testGuard()` hangs the page to check it.
  - After any gap in the updates long enough for the force to have been zeroed, it comes back over half a second.
  - H-shifters (ADR-0053): the guided setup asks for each gear, and `WheelProfile.hShifter` holds the slots. `WheelInput.hShifter` says whether one is connected. `WheelSetupStep` has a new step, `gear`, with the gear asked for in `WheelSetup.gear`. A host that shows the steps must add it.
  - `DeviceRole` has a third value, `shifter`, for a shifter on its own USB lead.
- 67646d5: - `WheelSetup`: a guided setup that finds the steering, pedals and shifters of any wheel by having the driver move each one (ADR-0051). `withBuiltinProfiles` and `needsDirectionCheck` go with it. Pedals it found count only once seen released (`WheelInput.blocked`, `recheckPedals`).
  - `wheelForce(model, options)`: gain, limit and slew for a strength (ADR-0050). An Xbox / PC G PRO defaults to 60 % of its peak and can go to 100 %; every other wheel, cars without power steering and slow host loops stay at 40 %. The sink's own defaults are unchanged.
  - `LogitechWebHidSink.checkDirection()` finds which way a force turns the wheel. `pulse()` now uses at most 1.1 N·m.
  - The runaway guard counts the wheel as pushed from 0.22 N·m when that is less than 5 % of full output.
  - Types: `WheelProfile.throttle` and `brake` are now optional, as a skipped step leaves them out.

### Patch Changes

- 813cc5c: - `GamepadRumbleSink` keeps a steady torque rumbling: a held level is renewed before its effect runs out, where it used to stop after 0.1 s. It also sends at most about 30 effects a second, no longer adds the constant column friction on the weak motor, and ignores a pad that rejects the effect.

## 0.13.0

### Minor Changes

- fcda1c0: - input: `FfbScaler` keeps the car's peak steering torque over the last minute (`carPeak`, a new `TorquePeak` window) and `autoGain()` returns the gain that puts it at 90 % of the rim's limit (`rimLimit`), within 0.05 to 2, after 10 s of driving. It never sets the gain itself; the defaults are unchanged.
- cd2ccee: - input: `LogitechWebHidSink` gains `forceTimeout` (seconds, default 0: off). With it set, every HID++ constant-force report carries that lifetime and renews it, so the wheel ends the force by itself when the page stops sending (paused at a breakpoint, hung or crashed), which the sink's own watchdog cannot catch.
  - input: `sink.reportRate` is the constant-force reports the wheel took in the last second, and `sink.measureLoop(readAngleDeg)` measures, hands off, the report rate and round trip, the delay from asking for a torque to the page seeing its effect (`fitPulse`), how often the angle updates, the rim's inertia, and whether the firmware honours a force's lifetime (`timeoutExpires`, `timeoutRenews`).
  - input: `WheelInput.readAngleDeg()` reads the hand-wheel angle from the browser afresh, without touching button state.
- 7e20b64: - core: two telemetry channels for the parking twist (ADR-0039 amendment A): `SteerTwist`, its share of `SteeringTorque`, and `SteerTwistFriction`, the hand-wheel torque that slides the parked contact patches. Both are zero without the twist.
  - input: `ffbFrameFromTelemetry` takes the parking twist out of the motor torque and sends it as wheel friction (`FfbFrame.twistFriction`), which the Logitech sink adds to the friction effect. As motor torque the twist was a stiff spring one host step late and set a parked wheel swinging.

### Patch Changes

- bf9e402: - input: `LogitechWebHidSink.update()` without playout now sends one report at a time and the newest level next, so a host that steps faster than the wheel answers (a G PRO takes 200 reports a second) no longer stacks reports up behind one another.
  - sandbox: **Fast wheel loop** (on by default): while a force-feedback wheel is connected the simulation steps at 240 Hz from a timer, reads the wheel and sends its torque every step, with no playout. About halves the delay around the rim (40 ms to 20 ms on a G PRO). Lap timing, the ghost and the telemetry recorder stay at 60 Hz.
  - physics: no simulated behaviour changes.
- 600f3a7: - presets: more column damping at speed, so a released wheel settles on a direct-drive base: `columnDampingAtSpeed` 0.3 on the sports car and crossover (from 0.2) and the open-wheeler (from 0.12), and the kart gets 0.6 by 10 m/s (it had none). Tuned in the hands-off harness with the rim inertia and delay measured on a G PRO.
  - physics: no simulated behaviour changes; the weave test's driver torque includes the column damping, so its torque at 0 g rises by 0.01 to 0.02 N·m on those presets.
  - input: `columnEffects` no longer clamps the damper's coefficient at `maxOutput` (its force is still capped there by the saturation), which had flattened any damping above `maxOutput / damperRate`.

## 0.12.0

### Minor Changes

- 348c086: - physics: road texture (ADR-0036). A surface can carry a `roughness` (ISO 8608 road class, the displacement spectral density at 0.1 cycles/m in 10⁻⁶ m³) and a grid of ridges (`ridgeHeight`, `ridgeSpacing`), all 0 by default. Under a four-wheel car the texture raises the ground under each wheel and its slope pushes the wheel back up a rise, so the road reaches the suspension, the loads and the steering torque: kerbs kick through the rim through the scrub radius and kingpin inclination. Smooth surfaces run bit for bit as before.
  - presets: every reference surface has an estimated texture (asphalt class A, gravel class C, kerb ripples 12 mm every 0.5 m, and so on). `surfaceTable()` still returns friction and drag only; `surfaceTable({ texture: true })` adds the texture.
  - input: `FfbScaler` takes `detail` (default 1) and `detailCutoff` (default 10 Hz), a gain on the fast part of the torque for stronger road feel without heavier steering.

### Patch Changes

- 0abcf48: - input: wheel steering axes have no centre dead zone (was 2 % of half the rotation, up to ±11° of rim with the rotation matched to a car's lock). Inside it the car went straight and the core sent no aligning torque, so the rim could sit turned at speed. Profiles saved with the old 2 % load with none; `CENTRED_DEADZONE` is exported.

## 0.11.0

### Minor Changes

- cc6ab8d: Gamepad steering turns the wheel over time instead of capping the lock. Full stick asks for full lock again (`steerSensitivity` now defaults to 1, was 0.75), and the wheel winds toward the stick at `steerRate` (default 2 full locks a second, was 5; now a live property) and unwinds toward centre at the faster `steerReturnRate` (new, default 5). Wheels, keyboard and touch are unchanged.
- 909400b: Gamepad steering asks for less lock as speed rises, so small corrections stay small at track speed. Set `GamepadInput.speed` (m/s) before each read; full stick then gives half lock at `steerSpeedHalf` (default 20 m/s, a live property, `Infinity` for off) and falls as `1 / (1 + (v / half)²)`. Left at speed 0 nothing changes. The default wind-on rate is now 4/3 full locks a second (0.75 s to full lock, was 0.5 s). Wheels, keyboard and touch are unchanged.

### Patch Changes

- 2135cf9: - input: the G PRO models carry a measured `damperRate` of 8.5 rad/s (`G_PRO_DAMPER_RATE`, from `measureDamper()` on a G PRO); `LogitechWebHidSink.damperRate` defaults to the attached model's value, else 10, and setting it to `undefined` goes back to the model's. The sandbox's wheel panel now starts with the settings driven on a G PRO: Column feel 2×, sub-frame playout at 500 Hz, the direct-drive slew and smoothing, and the rotation matched to the car.
  - input: the G PRO profile's paddles were swapped (up was button 5, down 4); up is now 4 and down 5, and a G PRO profile saved with the old pair is corrected on load.

## 0.10.0

### Minor Changes

- 228d8a0: - input: `LogitechWebHidSink.measureDamper()` measures the firmware damper's units with the hands off. It spins the rim at three constant torques with the damper at a known coefficient, then `fitDamper` fits `T = c·ω + f` for the damping, the friction and the sink's `damperRate`. The sandbox's wheel panel has a "Measure damping" button, and it remembers the result in this browser.
- ce60316: - core: `SteeringTorqueSlice0` … `SteeringTorqueSlice7`, the host step's steering torque in eight equal slices of time (ADR-0032). Telemetry only; state and determinism hashes are unchanged.
  - input: `LogitechWebHidSink` can play the slices out between host steps (`playoutRate`, Hz, default 0 = off) through the new `TorquePlayout`; `FfbScaler.scale` is split into `watch` (the runaway guard, once per host step) and `shape`. `setRotation()` sets the wheel's rotation, clamped to the model's `maxRotationDeg` (1080° on the G PRO); `WheelInput.rotationDeg` follows it, and a car lock wider than the wheel is then reached at the wheel's end stop. `DIRECT_DRIVE_SCALER` holds the slew and smoothing suggested for a direct-drive base. All off by default until tried on a wheel.
- 42a2ccb: - core: force-feedback torque channels (ADR-0031). `SteeringTorqueMean` is the mean of `SteeringTorque` over the host step's substeps, and `SteerTorqueMz`, `SteerTorqueTrail`, `SteerTorqueScrub`, `SteerTorqueLift` and `SteerTorqueAssist` split `SteeringTorque` by source at the hand wheel. Telemetry only; state and determinism hashes are unchanged.
  - input: `ffbFrameFromTelemetry` sends `SteeringTorqueMean` instead of the last substep's torque, which aliased anything above half the host rate. `FfbScaler` reports `requested`, `sent`, `lastClipped` and `peak`; `FfbSink` has an optional `scaler`.
- 1f795f8: Gamepad steering is gentler by default. `GamepadInput` now asks for 75 % of full lock at full stick (`steerSensitivity`, also a live property), uses a square response curve (`steerExponent` default 2, was 1.5), and rate limits the steering output to 5 lock fractions per second (`steerRate`, `Infinity` for off) so a flicked stick no longer snaps the front wheels across in one frame. `map()` and `poll()` take an optional `dt` (default 1/60 s). Wheels, keyboard and touch are unchanged.
- 199e026: - core: speed-sensitive column damping (ADR-0033). `steering.columnDampingAtSpeed` and `steering.columnDampingSpeed` (default 0, off) raise the force-feedback column damping linearly with speed. The `ColumnDamping` channel reports the current value. The column is not simulated, so state and hashes are unchanged.
  - input: `ffbFrameFromTelemetry` sends `ColumnDamping`. `LogitechWebHidSink` re-sends the damper only when it moves by more than about 5 %.
  - presets: the hatchback, sports car, crossover, pickup and open-wheeler reach four times their parking damping by 20 m/s.

## 0.9.0

### Minor Changes

- bb3a2f7: - Force feedback: `LogitechWebHidSink` now sends the definition's `steering.columnFriction` and `steering.columnDamping` to the wheel's own friction and damper effects over HID++ (they were downloaded at zero and never updated, which left the wheel free around the centre). Both scale with `gain` and a new `columnScale` option (default 1), are capped at `maxOutput` by the effect saturation, are sent only when they change, and stay on when the runaway guard or the watchdog cuts the constant force. A new `damperRate` option (default 10 rad/s, [VERIFY] on hardware) sets the hand-wheel rate of full damper output. `columnEffects()` exposes the mapping. The classic protocol does not send them yet.

## 0.8.0

### Minor Changes

- 66ca12a: Devices compose, and gears follow the car:

  - `GearSelector` holds one requested gear for every device. In `"automatic"` mode it only moves between reverse (−1) and drive (0), so a keyboard can no longer count up to gear 10 that the automatic ignores and then need ten presses to reach reverse; in `"manual"` mode (the default) it counts −1 to `maxGear`. `KeyboardInput`, `GamepadInput` and `WheelInput` take it as `gears` (and keep a `gear` property); `KeyboardMapping` gains an optional `reverse` key list.
  - `InputMixer` reads several devices each frame and passes on the one the player touched last, with the shared gear.
  - `GamepadInput` shifts: bumpers shift up and down and the top face button toggles reverse (all configurable, `-1` for none). `poll()` reads the first pad with the standard mapping (`pick` to choose otherwise) instead of whatever pad comes first, which was the wheel when one was plugged in, and leaves it in `lastPad` for a rumble sink.
  - `WheelInput.match` leaves standard-mapping gamepads out (`matchStandardPads` to include them), so the generic wheel profile's `046d` no longer matches a Logitech gamepad. The G PRO profile no longer matches every Logitech device: its pattern `046d.*(PRO|Pro)` matched the "Product:" in Chromium's ids, so a G29 got the G PRO profile.
  - `AxisFinder.result(threshold, exclude)` leaves out assigned axes and reports the raw range seen; `AxisFinder.binding(found, centred, rest)` makes a calibrated binding from it. The `(?i)` prefix of profile patterns is documented, and a stale doc comment on `GamepadInput` is gone.

- c7e6be9: `LogitechWebHidSink` picks its protocol from the wheel's product id. The new default `protocol: "auto"` looks the device up in `LOGITECH_WHEELS` (ids from the Linux drivers; `logitechWheel(productId)` exposes the lookup) when it attaches, so a G29 now gets the classic protocol instead of HID++, and an unknown wheel still falls back to HID++. `peakTorque` is now derived from the attached wheel, or from the protocol actually in use, instead of being fixed by the constructor, so forcing `sink.protocol` before `attach()` no longer leaves the torque scale four times off.

  Breaking: `attach()` and `connect()` now reject, closing the device again, when the force path cannot be set up (the HID++ force-feedback feature does not answer, or the wheel refuses the constant-force effect). Before, the sink reported `connected` and silently sent nothing. The new `ready` getter says whether forces are being sent, and `wheel` names the recognised model.

### Patch Changes

- deb3519: Send HID++ 2.0 force-feedback commands as long (0x11) or very long (0x12) reports instead of short (0x10) ones, which the G PRO refuses with "NotAllowedError: Failed to write the report". `connect()` now picks the wheel interface that declares HID++ output reports (new `pickHidppDevice` and `outputReportIds` helpers), and the diagnostics log lists the output reports of the opened interface.
- 875ff5b: Every package now ships a README (install, a minimal example, links to the guide), so the npm pages are no longer empty; the core's covers bundling a Node server.

  Breaking (types only): `World.read` and `WorkerWorld.read` take a `ChannelName`, the union of every telemetry channel name, so a typo such as `"Speeed"` fails to compile instead of throwing at runtime; `readAll` returns `Record<ChannelName, number>`. `CHANNEL_NAMES` lists them at runtime. Per-wheel names compose from `WHEEL_ORDER` (`` `SlipRatio_${WHEEL_ORDER[i]}` ``); a name held in a plain `string` needs a `ChannelName` type, or use `sp.channel(name)` and `telemetryView` to probe.

## 0.7.0

### Minor Changes

- b36e9e2: input: safer force-feedback defaults. The Logitech sink caps every level at `maxOutput` (default 0.4 of the device's peak, about 4.4 N·m on a G PRO; `maxTorque` now reports the capped torque and `peakTorque` the device's), `FfbScaler` defaults to a gain of 0.5 and a rate limit of 5 full scales per second, and a runaway guard latches the output at zero when the hand wheel moves away from the centre faster than 10 rad/s under force, until `scaler.rearm()`. Pass the hand-wheel angle as `ffbFrameFromTelemetry`'s new third argument to enable the guard. The sink also zeroes the force when the page is hidden or closed and when updates stop for 0.25 s. The HID++ constant force's sign is flipped to match a G PRO on hardware, and the test pulse is gentler and bypasses the scaler.

### Patch Changes

- 281cb14: input: the Logitech HID++ force-feedback sink now follows the byte layout of the Linux driver's G920 / G923 path. Every effect command leads with its slot byte, which was missing, so each field landed one byte early and the wheel ignored the forces. Connecting now replaces the firmware's centring spring with a zero-strength one; a reset alone left it on and held the wheel stiffly to the centre. Effect states use play 0x02 and stop 0x01, the global gain no longer sets boost, condition effects go out in very long (0x12) reports, replies are matched to their request, and HID++ error codes and send failures appear in the diagnostics log.

## 0.6.0

## 0.5.0

### Minor Changes

- c9afbb2: Milestone 5: steering geometry, assists, wheels and force feedback.

  - physics: steering geometry (ADR-0012). `steering` gains `mechanicalTrail`, `scrubRadius`, `steeringArm`, `powerAssist`, `columnFriction`, `columnDamping` and `jackingRate`. The hand-wheel torque is now the kingpin torque of both steered wheels (aligning moment, mechanical trail on the lateral force, scrub radius on the longitudinal force) through the ratio and the assist, in the sign of the steer input; `RackForce` is new. Jacking moves the front contacts along their rays with steer so a kart's solid axle unloads its inner rear wheel. Vehicle motion is unchanged for `jackingRate: 0`; the presets get trail, scrub and assist values and the kart a jacking rate, so its results move.
  - physics: an automatic now lifts the throttle while its clutch is open for a shift, so the engine falls toward the next gear's speed instead of dumping its inertia into the wheels on re-engagement. 0–100 km/h times move by a tenth; scripted-drive hashes and recorded laps change.
  - Driving assists (ADR-0013), off by default and stateless inside the core: `assists.abs`, `assists.tractionControl`, `assists.stabilityControl` and `assists.steeringAssist`, with telemetry `AbsActivity`, `TcActivity`, `EscYawError`, `EscBrakeTorque`, `SteerAssistScale` and `ThrottleEffective`. The sandbox's speed-sensitive steering moved into the core. The validate tool reports the 100–0 km/h stop with the ABS beside the locked-wheel stop.
  - `@skidpad/input`: axis calibration (`AxisCalibrator`, `calibrateCentred`, `calibratePedal`), wheel profiles stored as JSON (`WheelProfile`, `loadProfiles`, `saveProfiles`, built-in Logitech G PRO, G29/G923 and generic profiles), `WheelInput` over the Gamepad API with steering scaled by the car's lock and paddle shifting, `AxisFinder` for assigning controls by moving them, `TouchInput` on-screen controls, and force feedback: `FfbFrame`, `FfbSink`, `FfbScaler`, `ffbFrameFromTelemetry`, `GamepadRumbleSink`, and `LogitechWebHidSink` (HID++ 0x8123 for the G PRO / G923 / G920, classic seven-byte protocol for the G29 / G27 / G25) with a diagnostics log. Protocol constants are reconstructed from open-source drivers and marked [VERIFY] until tried on hardware. `clamp`, `Ramp` and friends moved to a `filters` module (re-exported).
  - Sandbox: a Wheel setup panel (devices, assign and calibrate controls, connect force feedback, gain, test pulse, log, assists toggles); touch driving on the canvas.

## 0.4.0

### Minor Changes

- 0fdace3: Milestone 4: the drivetrain (ADR-0011).

  - physics: the interim `drive` torque law is replaced by a drivetrain solved each substep as one constrained rotational system in the wheel speeds plus the engine speed: a power unit (`direct`, `combustion` with a torque curve, engine braking, idle governor and rev limiter, or `electric` with constant torque then constant power and lift-off regeneration), a clutch with an automatic law, a gearbox with reverse and a final drive, open, locked and clutch-pack limited-slip differentials, and a centre differential for all-wheel drive. Shafts have no speed state; their inertias are reflected onto the wheels and the clutch, differential locks and brakes are bounded constraints solved jointly, so the exact brake lock of milestone 3 is kept and a locked clutch or spool is stable at every substep rate. Every preset gets a drivetrain (hatchback: five-speed automatic on an open front differential; sports car: six-speed with a clutch-pack LSD; kart: single speed with a centrifugal-style clutch and a solid rear axle), so 0–100 km/h now includes the launch and the shifts. Golden results, scripted-drive hashes and the recorded laps change.
  - Definitions: `drive` is gone; `drivetrain: { powerUnit, transmission, front, rear, center }` takes its place with defaults (a `direct` power unit). `migrateDefinition()` and `World.addVehicle()` convert a legacy `drive` block; the format version stays 1.
  - Inputs gain `clutch` (0 engaged … 1 open) and `gear` (negative reverse, 0 neutral or drive, positive gear). Input stride 6, WASM ABI version 3. `@skidpad/input` maps Q / E (or the Shift keys) to one gear per press and C to the clutch.
  - Telemetry gains `EngineRpm`, `EngineTorque`, `Gear`, `ClutchSlip`, `ClutchTorque`, `DiffLockTorque_F`, `DiffLockTorque_R`, `CenterLockTorque` and `Clutch`; `DriveTorque_*` is now the half-shaft torque per wheel. Snapshot format version 2 adds the drivetrain state.
  - The understeer scenario reduces each point by the Ackermann angle of the path actually driven (ISO 4138) and holds speed with a PI controller, so part-throttle speed errors no longer bias the gradient; the single-track gradients move within a few hundredths of a degree per g of the previous values.
  - The sandbox HUD shows the engine's rpm and gear from telemetry and the engine note follows them; the benchmark baseline is refreshed for the added solve (about 0.5 µs per vehicle-substep on the four-wheel model).

## 0.3.0

### Patch Changes

- 023714b: Milestone 2: four wheels, suspension, Rapier host.

  - physics: the default vehicle model is now `simulation.model = "fourWheel"`: four wheels on independent raycast suspension (spring, bump and rebound damping, anti-roll bar, bump stop) over a six-degree-of-freedom chassis proxy with roll and pitch inertia, Ackermann steering and per-wheel camber. The planar single-track model stays as `"singleTrack"`. Golden validation results, the scripted-drive hashes and the determinism scenario hashes change.
  - physics: low-speed handling (ADR-0005) gains a damping term on the wheel-tire mode and a rolling-resistance moment that is smooth through zero, so a nudged parked car no longer rings. New tire parameter `lowSpeedDamping` (damping ratio, default 0.3).
  - Definitions gain `chassis.rollInertia`, `chassis.pitchInertia`, `axles[].suspension`, `steering.ackermann` and `simulation.model`, all with defaults; the format version stays 1.
  - Telemetry gains body pose channels (`PosZ`, `Roll`, `Pitch`, rates, `Quat*`) and per-wheel channels (`_FL`, `_FR`, `_RL`, `_RR`) for load, slips, forces, camber, suspension travel, rate and force, steer, contact, lock and spin angle. The `_F`/`_R` channels are now axle sums (forces) and means (speeds, slips).
  - External host contract (ADR-0002, ADR-0009): `World.setHostMode`, `writeHostBody`, `writeWheelContact`, `clearWheelContact`, `readHostImpulse`, `wheelRays`, `wheelPositionsView`. WASM ABI version 2.
  - New package `@skidpad/rapier` with `RapierVehicle` and `createChassisBody`, driving a Rapier 3D rigid body in a y-up or z-up scene, including moving platforms.
  - Presets carry suspension rates, roll and pitch inertia.

## 0.2.0

### Minor Changes

- 183e243: Initial public release of the foundation (milestone 0) and the tire lab with the single-track model (milestone 1).

  physics: feel and Magic Formula 5.2 tire models with combined slip, load sensitivity, relaxation-length transients and aligning moment; planar single-track vehicle with longitudinal load transfer, implicit wheel spin, constraint brakes and aerodynamic drag; ISO 4138 understeer-gradient and straight-line validation scenarios with golden results.
