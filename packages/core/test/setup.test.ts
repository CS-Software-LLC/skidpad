// Setup checks (ADR-0047), ported from Contact Patch's FiguresTests.cpp
// (warnings section). The presets are read as files: @skidpad/presets
// depends on this package, not the other way round.
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  checkSetup,
  init,
  type PartialVehicleDefinition,
  type SetupContext,
  type SetupWarningCode,
  type Skidpad,
  type VehicleDefinition,
} from "../src/index.js";

const PRESET_DIR = fileURLToPath(new URL("../../presets/src/vehicles/", import.meta.url));

let sp: Skidpad;
let presets: Record<string, VehicleDefinition>;
beforeAll(async () => {
  sp = await init();
  presets = {};
  for (const file of readdirSync(PRESET_DIR).filter((f) => f.endsWith(".json"))) {
    const def = JSON.parse(readFileSync(PRESET_DIR + file, "utf8")) as PartialVehicleDefinition;
    presets[file.replace(/\.json$/, "")] = sp.completeDefinition(def);
  }
});

const ALL_CODES: SetupWarningCode[] = [
  "invalidDefinition",
  "bottomsUnderBraking",
  "springStifferThanTire",
  "rideFrequency",
  "dampingRatio",
  "rolloverRisk",
  "rearBrakesLockFirst",
  "inertiaTooLow",
  "wheelspinInEveryGear",
  "substepRateTooLow",
  "wheelRadiusMismatch",
];

describe("setup checks", () => {
  // One exemption, as in Contact Patch (Colin, 2026-12-21): the kart (rear
  // brakes only) and the pickup may lock their rears first below FMVSS
  // 135's 0.8 g, as their real counterparts do. Nothing else.
  it("the presets raise no warnings", () => {
    expect(Object.keys(presets).length).toBe(6);
    for (const [id, def] of Object.entries(presets)) {
      const exempt = id === "kart" || id === "pickup-4x4";
      const counted = checkSetup(def).filter((w) => !(exempt && w.code === "rearBrakesLockFirst"));
      expect(
        counted.map((w) => `${w.code}: ${w.value} against ${w.limit}`),
        id,
      ).toEqual([]);
    }
  });

  it("each warning has a setup that raises it", () => {
    const base = (): VehicleDefinition => structuredClone(presets["sports-rwd"]!);
    const seen = new Set<SetupWarningCode>();
    const raises = (d: VehicleDefinition, code: SetupWarningCode, ctx?: SetupContext): void => {
      const w = checkSetup(d, ctx).filter((x) => x.code === code);
      expect(w.length, `${code} not raised`).toBeGreaterThan(0);
      for (const x of w) expect(x.message.length).toBeGreaterThan(0);
      seen.add(code);
    };
    let d = base();
    d.chassis.mass = -1;
    raises(d, "invalidDefinition");
    d = base();
    d.axles[0]!.suspension.springRate = 8000; // 1218 N / 8000 = 0.15 m > 0.07 m
    raises(d, "bottomsUnderBraking");
    d = base();
    d.axles[1]!.suspension.springRate = 400000; // tire 280000
    raises(d, "springStifferThanTire");
    d = base();
    d.axles[1]!.suspension.springRate = 2000; // about 0.4 Hz
    raises(d, "rideFrequency");
    d = base();
    d.axles[0]!.suspension.bumpDamping = 200;
    d.axles[0]!.suspension.reboundDamping = 200;
    raises(d, "dampingRatio");
    d = base();
    d.chassis.cgHeight = 0.9; // 1.56 / 1.8
    raises(d, "rolloverRisk");
    d = base();
    d.assists.abs.enabled = false;
    d.axles[0]!.maxBrakeTorque = 2000; // rear share of force 0.74
    d.axles[1]!.maxBrakeTorque = 6000;
    raises(d, "rearBrakesLockFirst");
    d = base();
    d.chassis.yawInertia = 200;
    raises(d, "inertiaTooLow");
    d = base();
    d.drivetrain.transmission.finalDrive = 12;
    raises(d, "wheelspinInEveryGear");
    d = base();
    d.simulation.substepRateHz = 150; // the hop mode is about 20 Hz
    raises(d, "substepRateTooLow");
    raises(base(), "wheelRadiusMismatch", { meshWheelRadius: [0.36, 0] }); // tire 0.33
    expect(checkSetup(base(), { meshWheelRadius: [0.335, 0] })).toEqual([]); // within 5 %
    expect([...seen].sort()).toEqual([...ALL_CODES].sort());
  });

  it("a warning names the field to change and which way", () => {
    const d = structuredClone(presets["sports-rwd"]!);
    d.axles[0]!.suspension.springRate = 8000;
    const w = checkSetup(d).find((x) => x.code === "bottomsUnderBraking");
    expect(w).toBeDefined();
    expect(w!.field).toBe("axles[0].suspension.springRate");
    expect(w!.direction).toBe(1);
    expect(w!.axle).toBe(0);
    expect(w!.value).toBeGreaterThan(w!.limit);
  });
});
