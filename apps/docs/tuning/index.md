# Tuning guide

Symptom first. Each entry names the parameter, where it lives, and why it
helps. Parameters are per tire unless noted.

## Car understeers on entry

- Soften the front `antiRollStiffness` or stiffen the rear. The axle with
  the larger share of roll stiffness takes more lateral load transfer and
  loses more grip to load sensitivity.
- Lower the rear `corneringStiffness` or raise the front. Balance is the
  ratio of front to rear cornering stiffness per unit load.
- Raise the front `stiffnessPeakLoad` (less saturation on the heavy axle) or
  lower the rear.
- Move `chassis.cgToFrontAxle` rearward. Less static front load means less
  front saturation.

## Car oversteers under power

- The driven axle loses lateral grip while it spins; lower the engine's
  `torqueCurve` or a tall first gear in `transmission.gears`, or raise the
  rear `peakSlipRatio` so the force peak sits at a larger slip.
- Raise the rear `falloffLong` so the tire keeps more grip past the peak.
- A limited-slip differential (`rear.kind: "lsd"`) with a high `biasDrive`
  drives the inner and outer wheels together and turns wheelspin into a yaw
  moment; lower the bias or the `preload` for a more forgiving exit.
- `assists.tractionControl` scales the throttle on drive slip; see
  [assists](/concepts/assists).

## Body rolls or pitches too much

- Raise `springRate` on both axles together to keep the balance, or raise
  `antiRollStiffness` to add roll stiffness without stiffening the ride.
- Raise `chassis.rollInertia` or `pitchInertia` to slow the motion rather
  than reduce it.
- Lower `chassis.cgHeight`: both transfers scale with it.
- For pitch alone, add `antiBrake` on both axles (anti-dive at the front,
  anti-lift at the rear) and `antiDrive` on the driven axle. Values of 0.2
  to 0.5 are typical. They change only the body's pitch, not the tire loads
  ([anti-dive](/concepts/suspension#anti-dive-and-anti-squat)).

## Wheels skip over bumps and kerbs, or ride feels too smooth

- Set `suspension.unsprungMass` on independent axles (35–45 kg per corner
  for a road car, 5–10 kg for a kart) to give the wheels their own motion
  ([unsprung mass](/concepts/suspension#unsprung-mass)). Tire load then
  rises and falls over rough ground and a wheel can skip.
- Lower the tire's `verticalStiffness` or raise the dampers to calm the
  wheel hop; a heavier wheel hops lower and longer.

## Car rolls too much in corners but rides well

- Raise `rollCenterHeight` on one or both axles. The share
  `rollCenterHeight / cgHeight` of that axle's lateral load transfer goes
  through the links instead of the springs, so the body rolls less for the
  same cornering force without a stiffer ride
  ([roll centres](/concepts/suspension#roll-centres)). It also moves the
  balance: the axle with the higher roll centre takes a larger share of
  the transfer, like a stiffer bar, so raise the rear for less understeer
  and the front for more.

## Car lifts or squats in corners, or darts over bumps

- A body that rises in long corners is jacking: the axle's roll centre is
  high, or rises in bump, so the loaded outer link pushes the body up
  (`JackingForce_F`, `JackingForce_R`). Lower `rollCenterHeight`, or make
  its `kinematics.rollCenterHeight` curve fall in bump. Static toe-in also
  lifts a car with a roll-centre curve; reduce it if the car rises on the
  straight.
- A car that steers itself over bumps or in roll has bump steer: flatten
  the `kinematics.toeDeg` curve. Toe-out in bump at the rear is roll
  oversteer, so the car turns in more as it rolls; toe-in in bump at the
  rear steadies it
  ([geometry that changes with travel](/concepts/suspension#geometry-that-changes-with-travel)).
- To make an axle's share of load transfer fall as the car rolls further,
  give its roll centre a curve that falls in bump.

## Car bounces after a bump or a landing

- Raise `bumpDamping` and `reboundDamping`. A damping ratio near 0.3 of
  critical (`c = 2 · 0.3 · √(k · m_corner)`) is a road-car starting point;
  rebound a third higher than bump.
- Check `travelBump`: if the car sits on its bump stops at rest,
  `validateDefinition()` warns about it.

## Inner front wheel spins out of corners

- That is an open differential doing what it does under power with the
  inner wheel unloaded. Set `drivetrain.front.kind` to `"lsd"`: `preload`
  (N·m) is what it locks with at zero torque, `biasDrive` how much more
  torque the slower wheel may carry than the spinning one under power
  (2 to 3 is a road-car range), `biasCoast` the same on the overrun. A
  `"locked"` differential is a spool and pushes in tight corners.

## Car launches lazily or bogs down

- The automatic clutch bites between idle and `clutchBiteRpm` above it; a
  smaller value engages sooner and stalls less speed off the engine, a
  larger one lets the engine rev first (a kart's centrifugal clutch). Raise
  `clutchMaxTorque` if the clutch slips at full throttle in first.
- If the revs stand still while the car pulls away, set `launchClimb` to 0.3.
  They then rise with the car's speed until the clutch locks.
- For a start at set revs, set `launchRpm`, off by default. Flooring it from a stop in
  first then holds the engine at this speed until the car has caught up, in
  manual too. Start near the speed of most torque. Go lower if the driven
  wheels spin, and higher if the car starts lazily.
- `shiftUpAt` and `shiftDownAt` are fractions of redline on the gearbox
  input speed at full throttle; a long `shiftTime` is a visible torque hole.

## Rear steps out on a downshift in manual

- Set `autoBlip`. Without it the driven wheels drag the engine up to the lower
  gear's speed, which locks them for a moment under braking.
- Set `overRevAt` to 1 to refuse a downshift that would take the engine past
  its redline.

## Automatic holds a low gear at part throttle, or short-shifts too early

- `shiftLightFactor` scales both shift points on a closed throttle, and they
  move linearly with the throttle up to `shiftUpAt` and `shiftDownAt`. Lower
  it to cruise in a higher gear at lower revs. Raise it toward 1 for a car
  that holds gears like a race box (1 shifts at the full-throttle points
  whatever the throttle). Upshifts are kept far enough above the next gear's
  downshift point that the car does not hunt, and pressing the pedal raises
  the downshift point, which is the kickdown.

## Automatic stays in too high a gear at full throttle

- Set `kickdownAt`, off by default. With the pedal on the floor the automatic
  then takes the lower gear that pulls hardest, as long as it stays below this
  fraction of redline. Keep it a little below `shiftUpAt`; too close and the
  car shifts straight up again. For a racing car, 0.9 with `shiftUpAt` 0.97.
- If it shifts up when you ease off in a corner, raise `shiftLightFactor`
  toward 1.
- If it shifts down too late when you brake for a corner, set `brakeDownAt`, off
  by default. With the brake on the automatic then shifts down as soon as the
  next lower gear stays below this fraction of redline. Keep it below
  `shiftUpAt`, with `shiftLightFactor` 1. For a racing car, 0.9 to 0.96 with
  `shiftUpAt` 0.97.
- A `direct` power unit has none of this and pulls from rest at its full
  `maxWheelTorque`; use it for traffic.

## Engine drags the car on a closed throttle

- `engineBrakingIdle` and `engineBrakingRedline` set the closed-throttle
  drag; lower them for a car that coasts further. An electric motor's
  lift-off drag is `regenTorque`.
- A measured motoring map rises faster than a line at high revs. Give it
  as `engineBrakingCurve`, `[rpm, N·m]` points with the drag positive; it
  then replaces the two end values.

## Steering feels numb

- Lower `relaxationLengthLat` for a faster lateral response.
- Raise `pneumaticTrail` for more aligning torque at small slip, or
  `steering.mechanicalTrail` for torque that also stays when the pneumatic
  trail fades at the limit (more caster).
- Lower `steering.powerAssist`; it removes that fraction of the rack torque
  at the hand wheel.
- Light enough to park but too light on the motorway: set
  `steering.powerAssistAtSpeed` below `powerAssist`, with
  `powerAssistFadeStart` and `powerAssistFadeEnd` (m/s) where it fades.
- The wheel swings back and forth quickly when let go at speed, or the
  steering is heavy for every degree off centre: the centre is too stiff.
  Set `steering.powerAssistOnCentre` (0.75 to 0.9 on the road presets) and
  enough assist at speed for 0.2 to 0.35 N·m per degree of hand wheel at
  100 km/h. The slope on centre is `1 − powerAssist × powerAssistOnCentre`
  of the manual one.
- It still swings, slowly, at motorway speeds: set
  `steering.columnDampingAtSpeed` (a few times `columnDamping`) and
  `steering.columnDampingSpeed` (m/s, about 20). The damping then rises
  with speed and stays light when parking.
- No return to centre at parking speeds: set `steering.kingpinInclinationDeg`
  (10 to 15 on a road car) and `steering.casterDeg` (3 to 7). The car's
  weight then turns the wheel back as the steering lifts it.
- Vague or floaty on centre with assist: set `steering.powerAssistOnset`
  (N·m, about 1 for a passenger car). The assist then stays out of the way
  below that much manual torque, so the small aligning torque near centre
  reaches the hand in full, and comes in as the load builds.
- Reduce `steering.ratio` for more road-wheel angle per hand-wheel degree.

## Steering tugs under power or over bumps

- That is the scrub radius: `steering.scrubRadius` turns any left to right
  difference in longitudinal force into torque. Lower it, or soften the
  front differential's `biasDrive` if the pull comes with the throttle.

## A keyboard driver cannot keep the car straight at speed

- Turn on `assists.steeringAssist`; `latAccelLimit` is the lateral
  acceleration full lock aims for, so lower it for gentler steering at speed.
- `assists.stabilityControl` catches the slide itself; raise `gain` for a
  firmer hand, widen `deadBand` to let the car move around first. A heavy
  car needs more `gain` for the same correction: the road presets use 1500
  for the hatchback and sports car, 5000 for the crossover and 7000 for the
  pickup, which pass the FMVSS 126 sine with dwell.
- Set `stabilityControl.understeerGradientDeg` to the car's own understeer
  (3 for the road presets). The controller's target yaw rate then follows
  the car's natural response, `v·tan δ / (L + K·v²)`, and it does not brake
  an understeering car in an ordinary corner. 0 (the default) aims at the
  neutral-steer rate.

## Wheels spin up on the launch

- `assists.tractionControl` scales the throttle on drive slip between
  `slipTarget` and `slipRelease`; set the target a little below the rear
  tire's `peakSlipRatio`.

## The car coasts down too slowly or too quickly at speed

- Compare with an EPA coast-down: `runScenario({ scenario: "coastDown" })`
  on the core from `@skidpad/core/validation` fits the road load as `A + B·v + C·v²` (`docs/validation/epa-coast-down.md`).
- `A` is the rolling resistance, `rollingResistance × m × g`; `C` is the
  drag, `½ × airDensity × dragCoefficient × frontalArea`.
- Real cars' load also grows in proportion to speed (`B`), mostly from the
  tires. Set `rollingResistanceSpeed` (feel tire) for it: `B` is
  `rollingResistanceSpeed × m × g / 16.7`. The sports car uses 0.004.

## Braking distance is longer than road-test figures

- Road tests have ABS; turn on `assists.abs`. Its `slipTarget` should sit at
  the tire's `peakSlipRatio`; the `floor` is how much brake stays when a
  wheel runs away.
- If the mean deceleration already sits near `peakFriction` g, the tire is
  the limit. Raise `longitudinalFrictionRatio` (feel tire) rather than
  `peakFriction`: it adds braking and traction grip without moving the
  skidpad. The road presets use 0.92 to 1.07, fitted to Car and Driver's
  70–0 mph stops with ABS on (ADR-0042).
- Check that `maxBrakeTorque` can still lock the axle at the new grip:
  front torque below `radius × μx × front load under braking` leaves grip
  unused.

## Steering does not go light before the limit

- The trail crosses zero at `trailZeroCrossing` times the peak slip angle
  (default 1.0). Steering torque peaks at about 0.4 of that and is zero at
  the crossing, so with the default the wheel goes light while lateral grip
  is still rising and is weightless at the lateral peak. Raise the crossing
  (1.2 moves the torque peak to about 0.47 of the peak slip angle) for a
  wheel that stays loaded closer to the limit; lower it for an earlier
  warning.
- `trailReversal` (default 0.1) is how far the trail goes negative past the
  crossing, as a fraction of `pneumaticTrail`. The torque reverses by
  roughly a fifth of its peak at 1.5 peak slip angles with the default;
  raise it for a stronger "pulling into the slide" past the limit, set it
  near zero for a wheel that just goes dead.
- Braking or drive shortens the trail through the combined equivalent slip
  angle, so the wheel also lightens under trail braking. `fxMomentArm`
  (default 0) adds the Magic Formula `SSZ2` effect, where the longitudinal
  force acting off the wheel centre plane adds its own moment; a few
  centimetres is a road-tire value.

## Wheels lock under braking

- Lower `maxBrakeTorque` on the axle that locks, or shift bias toward the
  front where braking load goes. Dive moves load forward through the
  springs; stiffer front springs do not change the steady-state transfer. Mean deceleration in the validation table
  tells you when you are at the tire's limit.
- `assists.abs` holds each wheel at its slip target; the validation table
  reports the stop with and without it.

## Car feels like it is on ice

- Check the `SurfaceGrip_*` channels first: if they read below 1 the car
  is on a surface, not a tire problem.
- Raise `peakFriction`. Values above 1.2 are beyond road tires; fine for
  arcade.
- Lower `loadSensitivity` so load transfer costs less total grip.

## Car is loose at high speed only

- That is aero. A road car's small positive `liftCoefficientRear` unloads
  the rear with the square of speed; set it lower, or negative for
  downforce, and keep `liftCoefficientFront` in proportion to the static
  weight distribution so the balance stays put as speed rises
  ([aerodynamics](/concepts/aero)).
- `dragHeightAboveCg` moves load rearward at speed, which helps a little;
  it is a real effect only on tall cars and winged ones.
- If it happens only close behind another car, that is the slipstream taking
  downforce away: `SlipstreamLift` shows how much. Lower
  `aero.slipstreamLiftLoss`.

## Following another car helps too much, or too little

- Nothing happens unless `World.setSlipstream(true)` is on.
- `aero.slipstreamDragLoss` sets how much faster the car behind is on the
  straight, `aero.slipstreamLiftLoss` how much grip it loses in fast corners.
  A car without downforce loses hardly any grip whatever the second one says.

## Car is undrivable on ice or gravel

- Probably correct: ice is 0.12 of dry grip in the reference table and the
  tire peaks at a correspondingly smaller slip. Raise the surface's `grip`
  in your own table, or pick a kinder entry (`snow` is 0.3, `gravel` 0.6),
  before touching the tire ([surfaces](/concepts/surfaces)).
- `assists.abs` and `assists.tractionControl` are what make low grip
  drivable from a keyboard; `assists.stabilityControl` catches the yaw.
- A car with rear-only brakes swaps ends on ice; give the front axle some
  `maxBrakeTorque`.
- The ploughing `drag` of gravel, sand and snow holds the car back
  through the chassis; lower it in your table if the car will not reach
  speed.

## Outer wheel cambers off the road in corners

- On an independent axle the wheels lean with the body, so more roll is
  more positive camber on the outer tire and less grip. Add negative
  `staticCamberDeg`, reduce the roll (above), or declare the axle
  `suspension.kind: "solid"`, which keeps both wheels upright to the road
  whatever the body does ([solid axles](/concepts/suspension#solid-axles)).
  A solid axle tilts both wheels together over a one-wheel bump, which is
  the trade.

## Car rolls over on a kerb instead of sliding

- A kerb can lift the inside wheels, and a car on two wheels then stands on
  leaning tires. The feel tire keeps its whole grip at any lean unless
  `camberGripLoss` is set, so a car with slicks can trip over its own tires.
- `camberGripLoss` is the peak cornering friction lost per radian squared of
  lean away from the corner (0 to 20, default 0, off). 6.3 is measured on a
  small race slick; the sandbox's cup roadster uses it.
- `camberGripLossFromDeg` is the lean the loss starts from (0 to 45 degrees,
  default 0). Set it just above the most a loaded tire leans in flat
  cornering, about 5.7 for a race car, and the car handles as before until a
  wheel lifts.
- `camberGripLossMax` caps the loss (0 to 0.95, default 0.4). A cap too low
  leaves a very grippy car able to tip over.
- The presets leave it off: their grip is too low to tip them, and it changed
  nothing in their tests (ADR-0056). `TireFmax_*` shows the grip left.

## Turn-in is too sharp, or the car is nervous on the straight

- Add a little toe-in, `staticToeDeg` of 0.1 to 0.3 degrees per wheel. The
  car answers the wheel a little later and settles with less overshoot. On
  the rear axle toe-in also steadies the car under braking and on lift-off.
- Toe-out on the front does the opposite and sharpens turn-in. Either way
  the scrub costs a little straight-line speed
  ([toe](/concepts/suspension#toe)).
- `relaxationLengthLat` sets how far a tire rolls before its side force
  builds; longer answers later and overshoots more. With
  `lateralRelaxationFollowsLoad` it is the length at `nominalLoad`, and a
  loaded tire relaxes over a longer distance than a light one, as real
  tires do. Magic Formula tires read the same from the `.tir` file's `PTY1`
  and `PTY2`.

## Car on a `.tir` tire pulls to one side

- A measured tire can make side force at zero slip (ply steer and
  conicity). The tire's `tyreside` (from the file's `TYRESIDE`, left if
  the file says nothing) makes the car use its mirror image on the other
  side, so the two sides cancel. Set it to the side the file was measured
  on; 0 uses the same tire on both sides, which steers the car (ADR-0041).

## Car understeers more at speed than the steering ratio suggests

- Real steering gives under load. Measured against NHTSA's Jeep Cherokee
  (`docs/validation/nhtsa-jeep-cherokee.md`), a fixed ratio that matched at 40 km/h gave 16–29 % too much response at 80 km/h. Add
  `steering.alignTorqueComplianceDeg` (1 to 2 for a firm rack, up to about
  10 for a soft recirculating-ball box) rather than slowing the ratio: the
  compliance grows with cornering force, a ratio with steering angle.
- `lateralComplianceSteerDeg` on the rear axle (a few hundredths to a tenth)
  steadies a car that feels loose in fast corners without dulling its
  turn-in at low speed ([compliance steer](/concepts/steering#compliance-steer)).

## Steering is too light when parked

- Without help the only parked torque is the kingpin lift, about 1 N·m at
  the hand wheel. Set `contactRadius` and `torsionalStiffness` on the
  steered tires for the parking twist (ADR-0039): the contact patch twists
  like a spring, then slides at `⅔·μ·Fz·a`, and the effect fades out by
  `lowSpeedDampingFade`. A larger `contactRadius` makes the slide heavier;
  a stiffer patch reaches it after less wheel turn. The sandbox's Tuning
  panel has a "Parking twist" switch that sets both from the car's static
  load as a starting point. Power assist lightens it like any other
  steering torque.

## The car jitters or creeps when parked

- It should not. Raise `lowSpeedDamping` (the damping ratio of the
  contact-patch spring on the corner mass at standstill, default 0.7) or
  `lowSpeedDampingFade` (the rolling speed at which that damping is gone,
  default 2 m/s), and file an issue with a telemetry export; standstill
  stability is a feature we test, on 30 % grades and 20 % cross slopes.
- A car placed on a slope moves a few millimetres while its tire springs
  wind up, then holds. If it keeps moving, the brakes cannot hold it: check
  `maxBrakeTorque` and `brakes.handbrakeTorque` against
  `m · g · sin θ · radius`.
- `lowSpeedFloor` only shapes the slip channels in telemetry near standstill
  and the point at which a pushed car goes from stiction to sliding.

## Tires last too long, or not long enough

- Tires stay new unless `tireWear.enabled` is on ([tire wear](/concepts/tire-wear)).
  Lower `axles[].wear.abradability` to make a set last longer, in proportion;
  `wornGripLoss` sets how much slower the car is by the end of it.
- One axle worn out well before the other is the car's balance: the end that
  slides more wears more.
- `TireGrip_*` shows how much grip wear and heat have left each tire.
- If pushing hard costs too little, check that `tireHeat` is on as well, and
  lower `hotWearWidth`.

## Tuning editor

The sandbox has a Tuning panel that lists every parameter of the current
definition with the units from the schema. Edits apply live through
`World.setDefinition`, which replaces the definition while keeping the
car's state, so you can change a spring rate mid-corner and feel it. Reset
returns the preset; copy, download and load move the definition as JSON, so
a tune made in the sandbox goes straight into your own application. Curves
(the engine's torque map, a suspension's `kinematics`) show read-only;
edit them in the JSON and load it back. The
surface selector in the sandbox controls sets the ground under the car from
the [reference table](/concepts/surfaces).
