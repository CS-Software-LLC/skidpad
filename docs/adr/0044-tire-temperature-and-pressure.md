# ADR-0044: Tire temperature and pressure

- Status: Proposed
- Date: 2026-12-24
- Ported from the C++ port of this core (Contact Patch ADR-0021). There the
  owner approved the plan and its limits on 2026-12-21, drove it the same
  day, and approved it on by default for the four road presets.
- Relates to: ADR-0038 (lateral relaxation follows load), ADR-0043 (grip by
  surface).

## Context

The tires had the same grip and stiffness whether cold, warm or
overheated. Real ones lose 20 to 25 % of cornering stiffness from cold to
hot, and grip moves too. For a game this is also what makes an out lap,
a cold-tire spin and tire pressures mean something.

## Decision

- **Three temperatures per tire:** tread, carcass and inside air
  (`tire/thermal.rs`, which carries the equations and the source of every
  value). Sliding heats the tread, flexing heats the carcass, and road and
  air cool them. Pressure follows the inside air by the gas law.
- **Three effects:** grip peaks at a warm tread, cornering stiffness (and
  the lateral relaxation length with it) falls as the carcass warms, and
  vertical stiffness follows pressure (cars with unsprung mass). Pressure's
  effects on grip and cornering stiffness exist but are zero by default,
  because published tires disagree on their direction.
- **Today's figures are a warm tire's.** At the warm state every effect is
  exactly 1, so turning the feature on doesn't move a warm car. Cars start
  warm unless `tireHeat.coldStart` is set.
- **On in the four road presets, off elsewhere** (`tireHeat.enabled`). Off,
  the car is bit for bit as before, and its snapshot and state hash are
  unchanged. On, the snapshot carries the twelve temperatures and each tire's
  air factor.
- **Heat properties scale with rated load,** so one set of values serves
  every car. Each axle can override them (`axles[].thermal`).
- **Both tire models.** Temperature multiplies grip through the tire
  input's grip and cornering stiffness through a new `cornering_scale`. A
  `.tir` tire's data is taken as warm and at nominal pressure.
- **The heat step is implicit** (backward Euler with the tread and gas rows
  eliminated into the carcass's), so it is stable at any substep, and its
  heat flows balance exactly.
- **The effects are worked out from the temperatures at the start of each
  substep,** so a restored snapshot reproduces a run exactly.
- **Cost.** At first the heat step made a full car about 20 % slower, over
  the benchmark gate's 15 %. Most of that was the `pow` in the air's
  speed^0.8 law, so each tire's air factor now follows its speed 100 times
  a second rather than every substep, and the step shares its few
  divisions. Heat moves through a tire over seconds, so the checks give
  the same results. A full car is now about 9 % slower with heat on.
  Stepping the whole heat model at 100 Hz would save the rest but needs
  each tire's heat banked between steps, so it was left out.
- Four-wheel model only; the single-track model ignores `tireHeat`.

## Checks

Limits, method and results: `docs/validation/tire-temperature.md`. All pass
except the held-back tires' air temperature, which reads 7.3 °C too hot on
average against a limit of 4 °C, exactly as in the port. The likely cause
is a cooler test room than assumed, which the report doesn't state. It is
recorded as a miss, and the test fails if it changes.

## Alternatives considered

- **Temperature across and through the tread.** Needed for camber wear and
  flash temperature, but there is no open data to fit it to.
- **Fitting to all the tires.** It would have removed the miss and the only
  independent check with it.

## Consequences

- With the feature on and warm, the road presets' validation figures move
  in the last printed digit at most; every real-world check still passes.
- Twelve new telemetry channels: tread and carcass temperature and pressure
  per wheel. They read 0 while the feature is off.
- Not modelled: rolling resistance changing with temperature or pressure,
  longitudinal slip stiffness changing with temperature, wear (now
  ADR-0055), brake heat,
  the tread's own temperature spread, melting. In a very long burnout the
  tread gets hotter than a real one would; the grip loss stops at 70 %.
- What would change this: a tire measured at several temperatures, speeds
  and pressures.
