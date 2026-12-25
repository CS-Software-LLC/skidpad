// Cars from figures (ADR-0047): the driving checks, ported from Contact
// Patch's FiguresTests.cpp with its tolerances (Contact Patch
// docs/m4-plan.md section 4, approved by Colin before that code was
// written):
//
// - Round trip: each class's published figures derive a car within 10 % of
//   the preset on 0–100 km/h and braking, within 0.5 deg/g (same sign) on
//   the understeer gradient and within 15 % on step-steer gain. The derived
//   car settles, passes the timestep sweep and never resets.
// - Random figures inside the limits: each drives the manoeuvres without a
//   divergence-guard reset, or raises a setup warning.
//
// Contact Patch runs 500 random sets per class; so does this file with
// SKIDPAD_FIGURES_SETS=500 (about 7 minutes). The default, 40 per class, is
// the same sequence's first 40, sized for CI.
import { beforeAll, describe, expect, it } from "vitest";
import { checkSetup } from "@skidpad/core";
import { init, type Skidpad } from "@skidpad/core/validation";
import { fromFigures, preset, presetIds } from "@skidpad/presets";
import { driveManoeuvres, publishedFigures, randomFigures, Rng } from "./figures.js";

const SETS = Number(process.env.SKIDPAD_FIGURES_SETS ?? 40);

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
});

describe("cars from figures", () => {
  it("each class's published figures drive like its preset", () => {
    for (const id of presetIds) {
      const p = sp.completeDefinition(preset(id));
      const d = fromFigures(sp, id, publishedFigures(sp, id));
      const line = (def: typeof p) => sp.runScenario({ scenario: "straightLine", definition: def });
      const us = (def: typeof p) =>
        sp.runScenario({ scenario: "understeerGradient", definition: def }).gradientDegPerG;
      const step = (def: typeof p) =>
        sp.runScenario({ scenario: "stepSteer", definition: def }).yawRateGain;
      const [lp, ld] = [line(p), line(d)];
      const [up, ud] = [us(p), us(d)];
      const [stepP, stepD] = [step(p), step(d)];
      expect(lp.accelTime, id).not.toBeNull();
      expect(ld.accelTime, id).not.toBeNull();
      expect(Math.abs(ld.accelTime! - lp.accelTime!), `${id} 0-100`).toBeLessThanOrEqual(
        0.1 * lp.accelTime!,
      );
      expect(
        Math.abs(ld.brakingDistance - lp.brakingDistance),
        `${id} braking`,
      ).toBeLessThanOrEqual(0.1 * lp.brakingDistance);
      expect(Math.abs(ud - up), `${id} understeer`).toBeLessThanOrEqual(0.5);
      expect(ud >= 0, `${id} understeer sign`).toBe(up >= 0);
      expect(Math.abs(stepD - stepP), `${id} step gain`).toBeLessThanOrEqual(
        0.15 * Math.abs(stepP),
      );
    }
  });

  it("each class's published figures settle and pass the timestep sweep", () => {
    for (const id of presetIds) {
      const d = fromFigures(sp, id, publishedFigures(sp, id));
      const w = sp.createWorld(1);
      const car = w.addVehicle(d);
      for (let k = 0; k < 300; k++) w.step(0.01);
      let sum = 0;
      for (let k = 0; k < 200; k++) {
        w.step(0.01);
        sum += w.read(car, "Speed") ** 2;
      }
      expect(Math.sqrt(sum / 200), `${id} settled`).toBeLessThan(1e-4);
      expect(w.health(car).recoveries, id).toBe(0);
      w.free();

      const s = sp.runScenario({ scenario: "timestepSweep", definition: d });
      expect(s.allFinite, id).toBe(true);
      expect(s.cleanStops, id).toBe(true);
      expect(s.gradientSpreadDegPerG, id).toBeLessThan(0.02);
      // The sports car keeps Contact Patch's 0.1 m; the others 1 %.
      const brakeLimit = id === "sportsRwd" ? 0.1 / s.reference.brakingDistance : 0.01;
      expect(s.brakingDistanceSpread, id).toBeLessThan(brakeLimit);
      const creep = Math.max(...s.cells.map((c) => c.parkedCreepSpeed));
      expect(creep, id).toBeLessThan(1e-3);
      expect(driveManoeuvres(sp, d), id).toMatchObject({ reset: false, failures: [] });
    }
  }, 120_000);

  it(`random figures inside the limits drive without a reset, or warn (${SETS} per class)`, () => {
    for (const [c, id] of presetIds.entries()) {
      const rng = new Rng(0xc0117ac7n + BigInt(c));
      const unexplained: string[] = [];
      for (let i = 0; i < SETS; i++) {
        const f = randomFigures(sp, id, rng);
        const d = fromFigures(sp, id, f);
        const warned = checkSetup(sp.completeDefinition(d)).length > 0;
        const o = driveManoeuvres(sp, d);
        if (o.reset && !warned) unexplained.push(`set ${i}: ${JSON.stringify(f)}`);
      }
      expect(unexplained, id).toEqual([]);
    }
  }, 600_000);
});
