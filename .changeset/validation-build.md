---
"@skidpad/core": minor
---

- core (breaking): the validation scenarios ship in their own build (ADR-0046). `runScenario` on the main entry's core now throws; import `init` from `@skidpad/core/validation` to run them. The main entry's core drops from 227.5 KB to 196.6 KB gzipped.
