# ADR-0043: Grip by surface

- Status: Proposed
- Date: 2026-12-24
- Builds on ADR-0014 (surface table). Ported from the C++ port of this core
  (Contact Patch ADR-0023), where the owner approved the plan and its pass
  limits on 2026-12-21 before the code was written, approved the fitted
  values the same day, and drove it on 2026-12-22.

## Context

Each surface had one grip number from textbook ranges, and every surface
was a guess rather than a fit. Published tests show peak and sliding grip
changing differently: NHTSA measured 10 % longer stops on wet asphalt with
ABS and 22 % longer with locked wheels. On loose gravel locked wheels stop
shorter than ABS, because the sliding tire digs in.

ADR-0014 also says a slippery surface makes the tire peak at a smaller
slip. The Magic Formula does, but the feel tire placed its peak at the dry
peak slip whatever the grip, so on ice it was a soft dry tire.

## Decision

1. **Sliding grip.** `Surface.slideGrip` (0–5, default: the surface's
   `grip`) scales the friction of a sliding tire. In the feel tire it scales
   the falloffs; in the Magic Formula it changes the shape factor `C` so the
   curve's large-slip end, `D·sin(C·π/2)`, moves by the same share with the
   peak kept [DERIVED]. A tire never slides with more than its peak.
2. **Similarity.** The feel tire's peak slip ratio and angle scale with the
   surface's grip, so the stiffness stays and the tire lets go sooner
   (Pacejka's similarity method, _Tire and Vehicle Dynamics_, ch. 4). The
   Magic Formula already did this through `λμ`.
3. **Locked drag.** `Surface.lockedDrag` (N per N of load, 0–1, default 0)
   adds ploughing drag in proportion to the share of its travel the tread
   slides: `F = (drag·r + lockedDrag·min(s, r))·Fz`, with
   `r = min(v / max(v, floor), 1)` and `s = min(v_slip / max(v, floor), 1)`.
   The shape is an estimate (slip sinkage and bulldozing, Wong, _Theory of
   Ground Vehicles_, ch. 2); its size is fitted. It acts on the chassis at
   the contact and fades out at rest like the plain drag.
4. **The reference table refitted** to measured stops, with the port's
   values: wet asphalt 0.91 peak / 0.76 sliding (NHTSA's driver study),
   grass 0.36 / 0.37 and new wet grass 0.21 (locked stops on ryegrass,
   Cenek et al.), gravel 0.45 with locked drag 0.3 (NHTSA, SAE
   1999-01-1287), snow 0.33, ice 0.18 (TRR 1501), and a new wet kerb
   (estimate). New rows go at the end, so tagged colliders keep their
   surfaces. Sources in full are in each entry's `source`.

Not ported from the port's ADR: three tread strips per tire with their own
surfaces (it needs five road checks per tire, a later piece of work), and
the Unreal labelling.

## Consequences

- Ground with the reference surface is bit for bit as before, for every
  preset (checked).
- Every check the owner approved passes, with the port's numbers to the
  printed digit (`docs/validation/surface-grip.md`).
- Wet asphalt is grippier than the old 0.65 guess: the hatchback's locked
  stop from 100 km/h is 59 m, not 72 m. Ice is grippier (0.18 against
  0.12) and snow a little grippier; grass and gravel are slipperier.
- The fits are shares of the sports car's dry grip, so a car with weaker
  tires stops a little longer than the measurements.
- ABS and traction control keep their dry slip targets. On ice those lie
  past the tire's smaller peak slip, so the car has less steering left
  than a real system would give. A candidate for later work.
- The port's hands-off harness had four known misses on ice and wet grass,
  where the released car itself slides; Skidpad's harness does not run on
  surfaces, so they are not checked here.
- Not modelled: standing water, wet grip falling with speed, ground that
  deforms, and drag's effect on the steering torque.
