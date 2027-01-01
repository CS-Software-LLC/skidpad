import { beforeAll, describe, expect, it } from "vitest";
import {
  init,
  type PartialVehicleDefinition,
  type Skidpad,
  SkidpadError,
  validateDefinition,
} from "../src/index.js";

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
});

const STEP = 1 / 60;
const drive = { steer: 0, throttle: 1, brake: 0, handbrake: 0, clutch: 0, gear: 1 };

describe("changing a car while it drives (ADR-0057)", () => {
  const def: PartialVehicleDefinition = {
    tireWear: { enabled: true },
    tireHeat: { enabled: true },
  };

  it("fits one new tire and leaves the rest of the car alone", () => {
    const w = sp.createWorld(1);
    const v = w.addVehicle(def);
    for (let i = 0; i < 300; i++) {
      w.setInput(v, drive);
      w.step(STEP);
    }
    const speed = w.read(v, "Speed");
    const right = w.read(v, "TireWear_FR");
    expect(w.read(v, "TireWear_FL")).toBeGreaterThan(0);
    w.setTire(v, "FL", { worn: 0, treadC: 80, carcassC: 80 });
    w.step(1e-4);
    expect(w.read(v, "TireWear_FL")).toBeLessThan(1e-5);
    expect(w.read(v, "TireWear_FR")).toBeCloseTo(right, 6);
    expect(w.read(v, "TireTreadTemp_FL")).toBeCloseTo(80, 0);
    expect(w.read(v, "Speed")).toBeCloseTo(speed, 1);
    w.free();
  });

  it("carries extra mass on its tires until told otherwise", () => {
    const w = sp.createWorld(1);
    const v = w.addVehicle(def);
    const load = () => {
      for (let i = 0; i < 240; i++) w.step(STEP);
      return (["FL", "FR", "RL", "RR"] as const).reduce(
        (sum, k) => sum + w.read(v, `TireLoad_${k}`),
        0,
      );
    };
    const empty = load();
    w.setExtraMass(v, 80);
    expect((load() - empty) / 9.80665).toBeCloseTo(80, 0);
    expect(w.read(v, "ExtraMass")).toBe(80);
    w.resetVehicle(v, 0, 0, 0);
    w.step(STEP);
    expect(w.read(v, "ExtraMass")).toBe(80);
    w.free();
  });

  it("refuses what it cannot do", () => {
    const w = sp.createWorld(2);
    const v = w.addVehicle(def);
    const plain = w.addVehicle({});
    expect(() => w.setTire(v, "FL", { worn: Number.NaN })).toThrow(/worn/);
    expect(() => w.setTire(v, "FL", { worn: 2 })).toThrow(SkidpadError);
    expect(() => w.setTire(plain, "FL", { worn: 0 })).toThrow(SkidpadError);
    expect(() => w.setExtraMass(v, 1e6)).toThrow(SkidpadError);
    expect(() => w.setExtraMass(v, Number.NaN)).toThrow(SkidpadError);
    w.free();
  });
});

describe("slipstream (ADR-0058)", () => {
  it("acts on the car behind, and only once it is on", () => {
    const w = sp.createWorld(2);
    const lead = w.addVehicle({});
    const behind = w.addVehicle({});
    w.resetVehicle(lead, 10, 0);
    for (let i = 0; i < 120; i++) {
      w.setInput(lead, drive);
      w.setInput(behind, drive);
      w.step(STEP);
    }
    expect(w.read(behind, "SlipstreamDrag")).toBe(0);
    w.setSlipstream(true);
    w.step(STEP);
    expect(w.read(behind, "SlipstreamDrag")).toBeGreaterThan(0.05);
    expect(w.read(behind, "SlipstreamLift")).toBeGreaterThan(w.read(behind, "SlipstreamDrag"));
    expect(w.read(lead, "SlipstreamDrag")).toBe(0);
    w.free();
  });

  it("names bad values", () => {
    const d = sp.defaultDefinition();
    const errors = (aero: object) =>
      validateDefinition({ ...d, aero: { ...d.aero, ...aero } }).errors.join();
    expect(errors({})).toBe("");
    expect(errors({ slipstreamDragLoss: 1.1 })).toContain("aero.slipstreamDragLoss");
    expect(errors({ slipstreamLiftLoss: -0.1 })).toContain("aero.slipstreamLiftLoss");
  });
});

describe("kickdown (ADR-0059)", () => {
  it("is off by default and must stay below the upshift point", () => {
    const d = sp.defaultDefinition();
    expect(d.drivetrain.transmission.kickdownAt).toBe(0);
    const errors = (kickdownAt: number) =>
      validateDefinition({
        ...d,
        drivetrain: {
          ...d.drivetrain,
          transmission: { ...d.drivetrain.transmission, kickdownAt },
        },
      }).errors.join();
    expect(errors(0.8)).toBe("");
    expect(errors(0.9)).toContain("kickdownAt");
    expect(errors(-0.1)).toContain("kickdownAt");
  });
});

describe("downshifts on the brakes (ADR-0061)", () => {
  it("are off by default and must stay below the upshift point", () => {
    const d = sp.defaultDefinition();
    expect(d.drivetrain.transmission.brakeDownAt).toBe(0);
    const errors = (brakeDownAt: number) =>
      validateDefinition({
        ...d,
        drivetrain: {
          ...d.drivetrain,
          transmission: { ...d.drivetrain.transmission, brakeDownAt },
        },
      }).errors.join();
    expect(errors(0.8)).toBe("");
    expect(errors(0.9)).toContain("brakeDownAt");
    expect(errors(-0.1)).toContain("brakeDownAt");
  });
});

describe("race launch (ADR-0064)", () => {
  it("is off by default and must lie between idle and redline", () => {
    const d = sp.defaultDefinition();
    expect(d.drivetrain.transmission.launchRpm).toBe(0);
    const errors = (launchRpm: number) =>
      validateDefinition({
        ...d,
        drivetrain: {
          ...d.drivetrain,
          powerUnit: {
            kind: "combustion",
            torqueCurve: [[1000, 200]],
            idleRpm: 900,
            redlineRpm: 7000,
          },
          transmission: { ...d.drivetrain.transmission, launchRpm },
        },
      }).errors.join();
    expect(errors(4500)).not.toContain("launchRpm");
    expect(errors(900)).toContain("launchRpm");
    expect(errors(7000)).toContain("launchRpm");
    expect(errors(-1)).toContain("launchRpm");
  });
});

describe("blip and over-rev protection in manual (ADR-0065)", () => {
  it("is off by default, and the limit must be near redline", () => {
    const d = sp.defaultDefinition();
    expect(d.drivetrain.transmission.autoBlip).toBe(false);
    expect(d.drivetrain.transmission.overRevAt).toBe(0);
    const errors = (overRevAt: number) =>
      validateDefinition({
        ...d,
        drivetrain: {
          ...d.drivetrain,
          transmission: { ...d.drivetrain.transmission, overRevAt },
        },
      }).errors.join();
    expect(errors(1)).not.toContain("overRevAt");
    expect(errors(0.3)).toContain("overRevAt");
    expect(errors(2)).toContain("overRevAt");
    expect(errors(-1)).toContain("overRevAt");
  });
});

describe("climbing revs in a start (ADR-0066)", () => {
  it("is off by default and at most 0.5", () => {
    const d = sp.defaultDefinition();
    expect(d.drivetrain.transmission.launchClimb).toBe(0);
    const errors = (launchClimb: number) =>
      validateDefinition({
        ...d,
        drivetrain: {
          ...d.drivetrain,
          transmission: { ...d.drivetrain.transmission, launchClimb },
        },
      }).errors.join();
    expect(errors(0.3)).not.toContain("launchClimb");
    expect(errors(0.6)).toContain("launchClimb");
    expect(errors(-0.1)).toContain("launchClimb");
  });
});
