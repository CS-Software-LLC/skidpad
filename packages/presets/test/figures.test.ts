// Cars from figures (ADR-0047), ported from Contact Patch's
// FiguresTests.cpp (derivation section). The driving checks are in
// tools/validate/src/figures.test.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { init, staticWheelLoad, peakPower, validateDefinition, type Skidpad } from "@skidpad/core";
import {
  classFigureLimits,
  classFigures,
  fromFigures,
  NUMERIC_FIGURES,
  preset,
  presetIds,
  validateFigures,
  type VehicleFigures,
} from "../src/index.js";

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
});

/** A fixed pseudo-random sequence (mulberry32), enough for figures inside limits. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("cars from figures", () => {
  it("the class's own figures give back the preset exactly, and it drives the same", () => {
    for (const id of presetIds) {
      const full = sp.completeDefinition(preset(id));
      const derived = sp.completeDefinition(fromFigures(sp, id, classFigures(sp, id)));
      delete full.dataSheet;
      expect(derived, id).toEqual(full);

      const w = sp.createWorld(2);
      const a = w.addVehicle(full);
      const b = w.addVehicle(derived);
      for (let k = 0; k < 1500; k++) {
        const input = {
          steer: 0.2 * Math.sin(0.01 * k),
          throttle: k < 800 ? 1 : 0,
          brake: k >= 800 ? 1 : 0,
        };
        w.setInput(a, input);
        w.setInput(b, input);
        w.step(0.01);
      }
      for (const ch of ["Speed", "YawRate", "LatAccel"] as const) {
        expect(Object.is(w.read(a, ch), w.read(b, ch)), `${id} ${ch}`).toBe(true);
      }
      w.free();
    }
  });

  it("the class's own figures are inside its limits", () => {
    for (const id of presetIds) {
      expect(validateFigures(sp, id, classFigures(sp, id)), id).toEqual([]);
    }
  });

  it("what the figures say is what the car is", () => {
    for (const [c, id] of presetIds.entries()) {
      const r = rng(1000 + c);
      const lim = classFigureLimits(sp, id);
      const f: VehicleFigures = { ...classFigures(sp, id) };
      for (const key of NUMERIC_FIGURES) {
        if (key === "frontalArea") continue;
        f[key] = lim[key][0] + (lim[key][1] - lim[key][0]) * r();
      }
      f.drive = lim.drive[Math.floor(r() * lim.drive.length)]!;
      f.tires = lim.tires[Math.floor(r() * lim.tires.length)]!;
      f.gearbox = r() < 0.5 ? "automatic" : "manual";
      const d = sp.completeDefinition(fromFigures(sp, id, f));
      const v = validateDefinition(d);
      expect(v.ok, `${id}: ${v.errors.join("; ")}`).toBe(true);
      expect(d.chassis.mass).toBeCloseTo(f.mass, 9);
      expect((staticWheelLoad(d, 0) * 2) / (d.chassis.mass * 9.80665)).toBeCloseTo(
        f.frontWeightShare,
        9,
      );
      expect(d.chassis.wheelbase).toBeCloseTo(f.wheelbase, 9);
      const radius = (a: number): number => {
        const t = d.axles[a]!.tire;
        return t.model === "feel" ? t.radius! : NaN;
      };
      expect(radius(0)).toBeCloseTo(f.frontWheelRadius, 9);
      expect(radius(1)).toBeCloseTo(f.rearWheelRadius, 9);
      expect(Math.abs(peakPower(d.drivetrain.powerUnit).power - f.peakPower)).toBeLessThan(
        1e-6 * f.peakPower,
      );
      expect(d.axles[0]!.driven, id).toBe(f.drive !== "rearWheelDrive");
      expect(d.axles[1]!.driven, id).toBe(f.drive !== "frontWheelDrive");
      expect(d.drivetrain.transmission.mode).toBe(f.gearbox);
    }
  });

  it("stability control's gain follows the yaw inertia", () => {
    for (const id of presetIds) {
      const f = classFigures(sp, id);
      const ref = sp.completeDefinition(preset(id));
      const d = fromFigures(sp, id, { ...f, mass: f.mass * 1.1 });
      expect(d.assists.stabilityControl.gain, id).toBeCloseTo(
        1.1 * ref.assists.stabilityControl.gain,
        6,
      );
      expect(d.assists.stabilityControl.understeerGradientDeg).toBe(
        ref.assists.stabilityControl.understeerGradientDeg,
      );
    }
  });

  it("figures outside the class's limits are reported and clamped", () => {
    const f: VehicleFigures = {
      ...classFigures(sp, "sportsRwd"),
      mass: 1e6,
      frontWeightShare: Number.NaN,
      drive: "allWheelDrive",
    };
    // A kart offers rear drive only.
    expect(validateFigures(sp, "kart", f).length).toBeGreaterThan(0);
    const d = sp.completeDefinition(fromFigures(sp, "kart", f));
    expect(validateDefinition(d).ok).toBe(true);
    expect(d.chassis.mass).toBeCloseTo(classFigureLimits(sp, "kart").mass[1], 9);
    expect(d.axles[0]!.driven).toBe(false);
    expect(d.axles[1]!.driven).toBe(true);
  });
});
