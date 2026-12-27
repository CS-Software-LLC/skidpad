---
layout: home
hero:
  name: Skidpad
  text: Deterministic, sim-grade vehicle physics for the web.
  tagline: Slip-based tires, an implicit drivetrain, and bit-exact results on every browser. Built in public, from the literature.
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
features:
  - title: Sim-grade tires
    details: Feel model for tuning by intuition, Magic Formula 5.2 subset with .tir import, combined slip, load sensitivity, relaxation length, aligning torque.
  - title: Deterministic by construction
    details: Rust core compiled to WebAssembly with a vendored software math module. Same inputs, same bits, in Chrome, Firefox, Safari, and Node.
  - title: Vibed, then validated
    details: Built with heavy use of AI, then checked against linear theory, a research simulator, and instrumented tests of two real cars, with the misses published. Standard manoeuvres run in CI on every commit.
  - title: Observable
    details: Every value that influences the simulation is a telemetry channel, exportable as CSV and JSON with iRacing-style names.
---
