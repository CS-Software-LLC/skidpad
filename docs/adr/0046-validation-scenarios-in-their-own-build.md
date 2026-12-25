# ADR-0046: Validation scenarios in their own build

- Status: Proposed
- Date: 2026-12-25
- Changes ADR-0026 (WASM size budget). Was proposal 3 of the 2026-12-01
  review.

## Context

The shipped core carried nine validation scenarios (understeer gradient,
straight line, parked, timestep sweep, step steer, lane change, weave,
coast-down, sine with dwell): about 35 KB of its 227.5 KB gzipped, against
a 224 KB budget. A game never runs them, and five road checks per tire
(ADR-0045) did not fit in what was left.

## Decision

- `skidpad-wasm` gains a cargo feature, `validation`. Two builds come from
  the same sources: the lean core (`packages/core/wasm/skidpad.wasm`, the
  budget applies) and the validation build
  (`skidpad-validation.wasm`, no budget).
- The lean core keeps the `sp_run_scenario` export and answers it with an
  error naming `@skidpad/core/validation`, so the export list and ABI stay
  the same.
- `@skidpad/core/validation` is a new entry with the main entry's API that
  loads the validation build. The validation runner, the core's scenario
  tests and anything else that calls `runScenario` use it.
- `prebuilt/` holds both binaries.

## Consequences

- **Breaking:** `runScenario` on the main entry's core now throws. Import
  `init` from `@skidpad/core/validation` instead.
- The shipped core is 196.6 KB gzipped with ADR-0045 in it, 27 KB under
  the budget.
- Both builds simulate identically (a test checks a drive on each). The
  benchmark gate compares the lean core against the base branch's
  prebuilt core, which before this change was the full one.
- The WASM build takes two cargo builds.
