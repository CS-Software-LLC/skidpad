# ADR-0055: Tire wear

- Status: Proposed
- Date: 2026-12-29
- Relates to: ADR-0044 (tire temperature and pressure).

## Context

A race needs tires that run down: push hard early and the last laps are
slower. ADR-0044 has the heat, but a tire that cools is as good as new.
A game cannot add wear from outside, because grip per tire is not something
a host can set.

## Decision

- **Each tire loses tread in proportion to its sliding energy**
  (`tire/wear.rs`): the rubber's abradability, in mm³ per joule, times the
  power the contact force loses to slip, spread over the tread. ADR-0044
  already works that power out.
- **An overheated tread wears faster**, by the square of its excess over the
  warm temperature, doubling at `hotWearWidth`. Only with `tireHeat` on.
- **Grip falls in proportion to the tread gone**, down to
  `1 − wornGripLoss` when it is worn out. It falls no further after that.
- **Off by default, in every preset too** (`tireWear.enabled`). Off, the car
  is bit for bit as before, and so are its snapshot and state hash. On, the
  snapshot carries four more values.
- **It works without tire heat**, for a game that wants wear only.
- **`tireWear.startWorn` sets each tire's wear at the start and after a
  reset.** A reset means a car as defined, so it would otherwise fit new
  tires to a car that is only put back on the road. No new WASM call.
- Four-wheel model only. As with heat, a car reduced to the single-track
  model and back starts again.

The source for the form is West and Limebeer, "Optimal Tyre Management of a
Formula One Car" (IFAC 2020), section 2.2. Two things differ:

- Their wear goes with frictional power to the 1.6; here it is 1. Their
  exponent was chosen for one car, whose power it is scaled by, and
  proportional wear is the textbook definition and gives the same result at
  any substep. Harder driving still costs more than in proportion, because
  slip grows with force: in the tests, twice the cornering wears 4.5 times
  as much over the same distance.
- Their heat term is added, so a hot tire wears even when nothing slides.
  Here it multiplies.

## Checks

Written before the model, in `crates/skidpad-core/tests/tire_wear_tests.rs`,
and all met:

| Check                                             | Limit       | Result    |
| ------------------------------------------------- | ----------- | --------- |
| Off, against a car with odd wear settings         | bit for bit | identical |
| Rubber gone against energy times abradability     | 0.01 %      | met       |
| Cornering, worn out with 20 % loss, against fresh | 80 ± 2 %    | 80.9 %    |
| Braking, the same                                 | 80 ± 2 %    | 81.5 %    |
| Wear at 0.7 g against 0.35 g, same distance       | over 3×     | 4.5×      |
| Wear at 1 kHz against 2 kHz                       | 5 %         | under 1 % |
| Parked for a minute                               | 1e-6        | met       |

**No measurement of a wearing tire stands behind it.** The default
abradability is an estimate from a passenger tire's life, and the grip lost
is a judgement. The default loss suits a racing tire; a road tire's dry grip
may well rise as it wears.

The benchmark gate, with wear off as in every case it runs: within 0.6 % of
before.

## Alternatives considered

- **Cornering stiffness rising as the tread gets thinner, and a thin tread
  heating faster.** Both are real. Neither has a number to go by yet.
- **Graining**, which wears a cold tread faster. In the paper, but it is a
  property of a few compounds.
- **Wear across the tread**, so camber would show. Needs the temperature
  across the tread too, which ADR-0044 left out.

## Consequences

- Four new telemetry channels, `TireWear_FL` to `_RR`, 0 new to 1 worn out.
  They read 0 while the feature is off.
- Not modelled: the surface's own abrasiveness, flat spots, punctures.
- What would change this: a stint of a real car with lap times, temperatures
  and tread depths.
