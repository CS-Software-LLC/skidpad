# ADR-0042: Road presets fitted to road tests

- Status: Proposed
- Date: 2026-12-24
- Relates to: ADR-0027 (compliance steer), ADR-0037 (braking grip, which
  this partly reverses), ADR-0040 (on-centre power assist), PR #88 (sine
  with dwell). Ported from the C++ port of this core (Contact Patch ADRs
  0009–0014 and 0019), where the owner approved the limits before any run.
  That port matched this core to the printed digits, and the "before"
  figures here reproduce its "before" figures.

## Context

The four road presets were fitted one quantity at a time, and checked
against nothing a driver would recognise as a whole car. Against Car and
Driver's instrumented tests and measured understeer
(`docs/validation/real-world.md`), six of seven checks failed on `main`:

- understeer 0.28–1.07 deg/g, where measured road cars sit at 2.5–3.5
  (Malibu 3.3, two SUVs 2.6 and 2.8); the presets carried ADR-0027's
  compliance fields at zero;
- the braking grip of ADR-0037 was fitted to stops with ABS off and made the
  sports car stop shorter than any tested car;
- three of four presets shipped without ABS and stability control, and
  those three failed FMVSS 126; the controller's reference was the
  neutral-steer yaw rate, so on the sports car it braked in an ordinary
  0.4 g corner;
- the crossover's skidpad grip was above its class.

## Decision

1. **Compliance steer** in all four road presets
   (`alignTorqueComplianceDeg` 1.4–4.4, front/rear
   `lateralComplianceSteerDeg` 0.15/0.05), with `stiffnessPeakLoad` at about
   twice nominal load so cornering stiffness keeps growing with load as
   measured tires do. Each fitted to 3.0 deg/g on the 40 m circle.
2. **ABS and stability control on** in all four road presets, as on every
   car sold in the US since 2012.
3. **Stability control reference with understeer.** New
   `stabilityControl.understeerGradientDeg` (deg/g, default 0, limits 0–10).
   The target yaw rate is `v·tan δ / (L + K·v²)` with
   `K = understeerGradientDeg · π/180 / g` (Gillespie, _Fundamentals of
   Vehicle Dynamics_, ch. 6, steady-state cornering; Rajamani, _Vehicle
   Dynamics and Control_, ch. 8, desired yaw rate [VERIFY equation numbers]). 0 keeps the old neutral-steer reference.
   Presets use 3. With it the controller applies no torque up to 0.5 g at
   50, 80 and 108 km/h.
4. **Stability control gain by yaw inertia**: 1500 for the hatchback and
   sports car, 5000 crossover, 7000 pickup, the lowest that pass FMVSS 126
   with margin.
5. **Braking grip refitted** to 70–0 mph with ABS on:
   `longitudinalFrictionRatio` hatchback 0.97, sports 0.92, crossover 1.02,
   pickup unchanged at 1.07. Crossover `peakFriction` 0.91 for its skidpad.
6. **Kart**: `jackingRate` 0.02 and kingpin inclination 10°, so the inside
   rear lifts in a corner as a real kart's does.
7. **Linear understeer theory includes compliance.** The validation
   reference (`linear_understeer_gradient`) adds Gillespie's compliance
   terms (ch. 6, compliance steer [VERIFY equation numbers]): aligning-torque steer per kN times the
   pneumatic plus mechanical trail, and lateral-force steer per kN at each
   axle. Without them the weave and step steer sized their inputs for a
   car that no longer exists (the weave reached 0.1 g, not 0.2 g).
8. **Hatchback on-centre power assist 0.75 → 0.5.** Compliance softened the
   centre (weave hand-wheel torque per degree 0.29 → 0.17 N·m/deg), and the
   released rim at 100 km/h rested 2.0° off centre against the hands-off
   harness's 1.5° limit. 0.5 gives 0.21 N·m/deg and passes. 0.6 still
   failed, so the margin is thin. **Not driven yet**; the owner judges feel.

Not ported: Contact Patch ADR-0029 (sports car trail 15 mm and flat 52 %
assist), which was fitted for feel on that port's wheel loop.

The sports car description says about 250 kW, which its torque curve
already gives (peak 253 kW); the old text overstated it.

## Consequences

- All seven real-world checks pass (table in `docs/validation/real-world.md`).
- Steering sensitivity drops from 1.8–3.1 to 1.2–1.5 g per 100° of hand
  wheel: the cars need more lock, as road cars do. The double lane change
  passing speed falls for the sports car (110 → 90 km/h) and pickup
  (90 → 80) and rises for the crossover (90 → 100).
- Locked-wheel stops on wet, gravel, snow and ice are longer, because the
  surface table scales the dry grip.
- Step-steer overshoot rises to 5–11 %.
- Goldens and the road-preset determinism laps were regenerated.
- The centre is softer on every road car (0.19–0.21 N·m/deg in the weave).
  All presets pass the hands-off harness, but feel needs a wheel drive.
