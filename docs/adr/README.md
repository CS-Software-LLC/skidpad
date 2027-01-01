# Architecture Decision Records

One record per non-obvious choice, numbered in order of acceptance. ADRs are
written in public and double as devlog material. Copy `0000-template.md` to
start a new one. Status is one of Proposed, Accepted, Superseded (by NNNN), or
Rejected.

| #                                                       | Title                                                                   | Status                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------- |
| [0001](0001-rust-core-wasm-typescript.md)               | Rust core compiled to WebAssembly, TypeScript everywhere else           | Accepted                  |
| [0002](0002-chassis-proxy.md)                           | Substep-rate chassis proxy with end-of-step impulse application         | Accepted                  |
| [0003](0003-raw-wasm-abi.md)                            | Plain C-style WASM ABI instead of wasm-bindgen glue                     | Accepted                  |
| [0004](0004-docs-site.md)                               | VitePress for the documentation site                                    | Accepted                  |
| [0005](0005-tire-low-speed-handling.md)                 | Low-speed and standstill tire handling                                  | Accepted, amended by 0010 |
| [0006](0006-f64-and-deterministic-math.md)              | f64 throughout and a vendored software math module                      | Accepted                  |
| [0007](0007-tire-sign-convention.md)                    | ISO sign convention for slip and tire forces                            | Accepted                  |
| [0008](0008-feel-tire-parameterisation.md)              | Feel tire model parameterisation                                        | Accepted                  |
| [0009](0009-raycast-suspension-and-host-contract.md)    | Raycast suspension on the chassis proxy, and the external host contract | Accepted                  |
| [0010](0010-contact-patch-deflection-at-standstill.md)  | Contact-patch deflection at standstill                                  | Accepted                  |
| [0011](0011-drivetrain-graph.md)                        | Drivetrain as a constrained rotational system solved implicitly         | Accepted, amended         |
| [0012](0012-steering-geometry-and-rack-force.md)        | Steering geometry, rack force and jacking                               | Accepted                  |
| [0013](0013-assists-layer.md)                           | Driving assists as a stateless stage inside the core                    | Accepted                  |
| [0014](0014-surface-table.md)                           | Surface table, with the surface scaling the tire inside the core        | Accepted                  |
| [0015](0015-aero-lift-and-drag-height.md)               | Aero lift per axle and the drag line of action                          | Accepted                  |
| [0016](0016-solid-axles-and-roll-centres.md)            | Solid axles and roll-centre heights on the raycast suspension           | Accepted, amended by 0026 |
| [0017](0017-static-toe.md)                              | Static toe per axle                                                     | Accepted, amended by 0026 |
| [0018](0018-anti-dive-and-anti-squat.md)                | Anti-dive and anti-squat on the raycast suspension                      | Accepted, amended by 0026 |
| [0019](0019-level-of-detail.md)                         | Level of detail by switching models at runtime                          | Accepted                  |
| [0020](0020-path-following-driver.md)                   | A path-following driver inside the core                                 | Accepted                  |
| [0021](0021-replays-and-ghosts.md)                      | Replays as inputs plus keyframes, ghosts as pose tracks                 | Accepted                  |
| [0022](0022-worker-mode.md)                             | Worker mode by message passing, inputs out and telemetry back           | Accepted                  |
| [0023](0023-jolt-host-adapter.md)                       | A Jolt Physics host adapter on the same host contract                   | Accepted                  |
| [0024](0024-finite-suspension-rays.md)                  | Restrict suspension contacts to the finite forward ray                  | Proposed                  |
| [0025](0025-part-throttle-shift-schedule.md)            | A part-throttle shift schedule for the automatic                        | Proposed                  |
| [0026](0026-travel-dependent-geometry.md)               | Suspension geometry that changes with travel                            | Proposed                  |
| [0027](0027-compliance-steer.md)                        | Compliance steer under kingpin torque and lateral force                 | Proposed                  |
| [0028](0028-unsprung-mass.md)                           | Unsprung mass as an option on independent axles                         | Proposed                  |
| [0029](0029-power-assist-boost-curve.md)                | Power assist boost curve                                                | Proposed                  |
| [0030](0030-steering-lift-self-centring.md)             | Self-centring from the steering axis lift                               | Proposed                  |
| [0031](0031-force-feedback-torque-channels.md)          | Force-feedback torque channels: the step mean and the breakdown         | Proposed                  |
| [0032](0032-sub-frame-torque-playout.md)                | Sub-frame steering torque for force-feedback playout                    | Proposed                  |
| [0033](0033-speed-sensitive-column-damping.md)          | Speed-sensitive column damping                                          | Proposed                  |
| [0034](0034-speed-sensitive-power-assist.md)            | Speed-sensitive power assist                                            | Proposed                  |
| [0035](0035-divergence-guard.md)                        | Runtime divergence guard                                                | Proposed                  |
| [0036](0036-road-texture.md)                            | Road texture from surface roughness and ridges                          | Proposed                  |
| [0037](0037-longitudinal-friction-ratio.md)             | Separate longitudinal friction for the feel tire                        | Proposed                  |
| [0038](0038-load-dependent-lateral-relaxation.md)       | Load-dependent lateral relaxation length                                | Proposed                  |
| [0039](0039-parking-twist.md)                           | Parking twist: the contact patch resists turning on the spot            | Proposed                  |
| [0040](0040-on-centre-power-assist.md)                  | On-centre power assist                                                  | Proposed                  |
| [0041](0041-measured-tire-camber-side-and-floors.md)    | Measured tires: camber sign, tire side and load floors                  | Proposed                  |
| [0042](0042-road-presets-fitted-to-road-tests.md)       | Road presets fitted to road tests                                       | Proposed                  |
| [0043](0043-grip-by-surface.md)                         | Grip by surface                                                         | Proposed                  |
| [0044](0044-tire-temperature-and-pressure.md)           | Tire temperature and pressure                                           | Proposed                  |
| [0045](0045-five-road-checks-per-tire.md)               | Five road checks per tire                                               | Proposed                  |
| [0046](0046-validation-scenarios-in-their-own-build.md) | Validation scenarios in their own build                                 | Proposed                  |
| [0047](0047-cars-from-figures.md)                       | Cars from figures, and setup checks                                     | Proposed                  |
| [0048](0048-scanned-track.md)                           | A scanned track in the sandbox, under a made-up name                    | Proposed                  |
| [0049](0049-test-cars.md)                               | Test cars, and the cup roadster                                         | Proposed                  |
| [0050](0050-force-feedback-strength.md)                 | Force-feedback strength by wheel and car                                | Proposed                  |
| [0051](0051-guided-wheel-setup.md)                      | Guided wheel setup, and when a pedal counts                             | Proposed                  |
| [0052](0052-freeze-guard.md)                            | A worker zeroes the wheel when the page hangs                           | Proposed                  |
| [0053](0053-h-shifter.md)                               | H-shifters                                                              | Proposed                  |
| [0054](0054-usb-standard-force-feedback.md)             | Force feedback by the USB standard, on wheels nobody here has driven    | Proposed                  |
| [0055](0055-tire-wear.md)                               | Tire wear                                                               | Proposed                  |
| [0056](0056-grip-loss-with-lean.md)                     | Grip loss with lean for the feel tire                                   | Proposed                  |
| [0057](0057-changing-a-car-while-it-drives.md)          | Changing a car while it drives                                          | Proposed                  |
| [0058](0058-slipstream.md)                              | Slipstream                                                              | Proposed                  |
| [0059](0059-kickdown.md)                                | A kickdown for the automatic                                            | Proposed                  |
| [0060](0060-softer-force-at-a-standstill.md)            | Softer force at a standstill                                            | Proposed                  |
| [0061](0061-downshifts-on-the-brakes.md)                | Downshifts on the brakes                                                | Proposed                  |
| [0062](0062-road-checks-on-a-steep-face.md)             | Road checks on a steep face                                             | Proposed                  |
| [0063](0063-chassis-shape-of-the-hosts.md)              | The hosts' chassis shape                                                | Proposed                  |
| [0064](0064-race-launch.md)                             | A race launch                                                           | Proposed                  |
| [0065](0065-manual-blip-and-over-rev.md)                | Blip and over-rev protection in manual                                  | Proposed                  |
| [0066](0066-climbing-revs-in-a-start.md)                | Climbing revs in a start                                                | Proposed                  |
