# ADR-0047: Cars from figures, and setup checks

- Status: Proposed
- Date: 2026-12-25
- Ported from Contact Patch ADR-0008 (Colin's own C++ port of this
  engine), without its overrides or live retune.

## Context

A game needs more cars than six presets, and the people adding them have a
spec sheet, not a tire model: mass, weight split, wheelbase, track, body
size, power and its engine speed, drive, gearbox, tires and wheel size. A
definition derived from first principles would throw away the presets'
tuning and their validation.

## Decision

- **Scale the class preset.** `fromFigures(sp, classId, figures)` in
  `@skidpad/presets` returns a complete definition whose every scaled value
  is the preset's value times ratios of figures to the class's own
  (`classFigures`). The class's own figures give back the preset exactly
  (tested by deep equality and a bit-for-bit drive), so a car can only move
  as far from its preset as its figures do.
- **What scales with what**, sources beside each equation in
  `packages/presets/src/figures.ts`, the same as Contact Patch: centre of
  mass from statics; its height and the inertias from the body box
  [DERIVED]; springs, dampers and bump stops with the sprung corner mass
  (ride frequency and damping ratio kept); bars so each axle's roll
  stiffness scales with m h (roll gradient and front share kept); unsprung
  mass, wheel inertia, tire loads and vertical rate with wheel load;
  brakes with load × radius × tire friction (class bias kept); the torque
  curve stretched to the peak-power speed and scaled to the power; frontal
  area from the body box unless given; stability control's gain with the
  yaw inertia; gearing so a slower car is never geared short of its class.
- **Tire sets** are the five presets' tires (road, sport, semi-slick,
  off-road, kart slick), adapted to the car's loads and wheel size. A set
  brings its tread width and heat properties. Skidpad addition: Contact
  Patch has neither field.
- **Limits per class** (for example mass −15 % to +20 %, power −40 % to
  +50 %) and the drive layouts and tire sets each class offers.
  `validateFigures` reports figures outside them; `fromFigures` clamps.
- **`checkSetup(def)`** in `@skidpad/core` returns plain-language warnings
  with a code, the field to change and which way: bottoming under braking,
  spring stiffer than tire, ride frequency, damping ratio, rollover risk,
  rear brakes locking first, inertia too low, wheelspin in every gear,
  substep rate too low, and the tire radius against the mesh's. The
  presets raise none, apart from the kart's and pickup's rear brakes,
  which lock first below FMVSS 135's 0.8 g as the real ones do (Contact
  Patch's exemption, Colin 2026-12-21).
- **TypeScript, not the core.** Derivation and checks are a data transform
  on a definition, run once before a car is added, never in a physics step.
  In TypeScript they cost the WASM nothing and need no serialiser for
  definitions in the core. Every operation is a ratio, a sum, a square
  root or a `ceil`, which IEEE 754 gives identically everywhere, so the
  same figures make the same definition in every engine.

## Not ported

- Overrides (Contact Patch `ApplyOverrides`): in TypeScript a caller edits
  the returned definition.
- Live retune of a car in motion: Skidpad replaces the vehicle.

## Consequences

- The presets anchor everything: retuning a preset retunes every car
  derived from its class, with no change here.
- Checks ported with Contact Patch's tolerances: published figures (rounded
  as a spec sheet prints them) drive within 10 % of the preset on
  0–100 km/h and braking, 0.5 deg/g on the understeer gradient and 15 % on
  step-steer gain, settle, and pass the timestep sweep. 500 random figure
  sets per class (`SKIDPAD_FIGURES_SETS=500`; CI runs 40) drove three
  manoeuvres with no divergence-guard reset at all. Warnings raised: the EV
  crossover with one driven axle spins its wheels in its single gear (270
  of 500), tall pickups fall below a static stability factor of 1 (16),
  karts' rear brakes (all), low kart inertia (15), wheelspin in a few
  sports cars and open-wheelers. 33 low-power karts cannot reach 100 km/h
  in 40 s, which is not a reset.
- Known failure, reported: the kart's released wheel at 30 km/h keeps
  swinging about 10° in the G PRO loop once the kart is 168 kg or more
  (its preset is 165 kg, its published figure 170 kg). The preset with
  only its mass raised does the same, so it is the kart's steering, not
  the derivation. A fix changes the kart's feel and waits for a drive on
  the wheel; the sandbox test that records it flips when it is fixed.
