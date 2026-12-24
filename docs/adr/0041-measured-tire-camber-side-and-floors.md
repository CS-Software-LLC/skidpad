# ADR-0041: Measured tires: camber sign, tire side and load floors

- Status: Proposed
- Date: 2026-12-24
- Relates to: ADR-0007 (tire signs), ADR-0014 (surfaces), PR #71 (MF 6.x
  camber). Found by the C++ port of this core (Contact Patch ADR-0020),
  which checked the same code against the `.tir` axis system.

## Context

Three things in the Magic Formula tire were wrong for real `.tir` files.
No preset uses a `.tir` tire, so no shipped car was affected; the Chrono
sedan comparison and any user who imports a file were.

1. **Camber pushed away from the lean.** A `.tir` file's inclination
   angle is ISO 8855's: a right-hand rotation about +x (forward), so a
   positive angle leans the top toward −y. `TireInput::camber` is
   positive leaning toward +y (the feel tire's sign, and the one the
   vehicle computes). The formula took the vehicle's camber unchanged, so
   every file's camber thrust came out reversed. The file's own numbers
   confirm the axis system: published files have negative `PVY3` (MF 5.2)
   or `PKY6` (MF 6.x) with negative `PKY1`, which pushes toward −y for a
   positive angle, that is toward the lean, as real tires do (Gillespie,
   _Fundamentals of Vehicle Dynamics_, ch. 10). Chrono's sedan file has
   `PVY3 = −0.33`.
2. **One tire on both sides.** Ply steer and conicity give side force at
   zero slip. A file says which side it was measured on (`TYRESIDE`), and
   tire programs use the mirror image on the other side [VERIFY against
   the MF-Tyre documentation; the format's default side is left]. Skidpad
   used the same tire everywhere, so a car on an asymmetric file steered
   itself.
3. **Fits against load turn negative.** Friction (`PDX1 + PDX2·dfz`,
   `PDY1 + PDY2·dfz`) and the longitudinal stiffness (`PKX1 + PKX2·dfz`)
   are straight lines in load. Far past the measured range, in a hard
   landing, they cross zero and the tire pushes the car. The cornering
   stiffness's load shape `sin(PKY4·atan(…))` does the same when `PKY4`
   is above 2.

## Decision

- **The formula takes `γ = −camber`.** One line in
  `MagicFormulaParams::eval`; every camber term, `Mx` included, now reads
  the file's own sign. The exact-answer tests keep checking the book's
  equations in the file's γ: their helper passes `camber: −γ`.
- **`tyreside`**, a new Magic Formula field: 1 left (default), −1 right,
  0 never mirrored. Import reads `TYRESIDE = 'LEFT' | 'RIGHT' |
'SYMMETRIC'` and warns on anything else. A four-wheel car evaluates a
  wheel on the other side with slip angle and camber reflected, and
  reflects `Fy`, `Mz` and `Mx` back. The single-track model has no sides
  and is unchanged.
- **Floors.** Friction and longitudinal stiffness stop at 5 % of their
  nominal value (when that value is positive), as the feel tire's
  friction does; the camber factor `1 − PDY3·γ²` stops at 5 %; the
  cornering-stiffness load shape stops at zero. Inside the measured range
  nothing changes.

Not taken from Contact Patch: it refuses a file with non-SI units or a
missing main coefficient. Skidpad warns and carries on, which suits a
sandbox where people drop files in; that is a separate decision.

## Checks

`tests/tire_side_tests.rs`, limits from Contact Patch ADR-0020 where it
set them:

- Camber thrust toward the lean in both camber versions, at three loads.
  The MF 6.1 tire with `PKY6 = −0.9` gives 0.9 per radian per unit load,
  inside 0.3 to 1.5.
- `TYRESIDE` import, `mirrored_on`, and the validation message.
- A symmetric tire is its own mirror image to 1e-9.
- The default car on a tire with ply steer and conicity (`PHY1` 0.004,
  `PVY1` 0.02), 5 s at 30 m/s with the steering held: under 1 mm off line
  mirrored; unmirrored it drifts more than 5 cm.
- Forces keep their direction from 0.5 to 40 times nominal load with
  load fits that would otherwise turn negative.

The preset goldens are unchanged (all presets use the feel tire). The
Chrono sedan comparison moved by under 2 points on the rows that changed;
`docs/validation/chrono-sedan.md` is updated.

## Consequences

- A user's `.tir` car now leans into its camber thrust; with static
  negative camber this adds a little cornering grip and changes its
  straight-line toe/camber balance.
- Definitions saved with a Magic Formula tire get `tyreside` 1 by default:
  their right-hand tires are now mirrored. Set 0 to get the old
  behaviour.
- Mirroring a whole measured tire also reverses its ply steer on the other
  side, which a physically remounted tire would not. That is the format's
  convention; a file measured on both sides would settle it.
