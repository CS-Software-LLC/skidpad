import { beforeAll, describe, expect, it } from "vitest";
import {
  init,
  type PartialVehicleDefinition,
  type Skidpad,
  validateDefinition,
} from "../src/index.js";

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
});

const WEAR = ["TireWear_FL", "TireWear_FR", "TireWear_RL", "TireWear_RR"] as const;

describe("tire wear (ADR-0055)", () => {
  it("wears the driven tires in a burnout, and keeps them through a reset when asked", () => {
    const w = sp.createWorld(1);
    const def: PartialVehicleDefinition = { tireWear: { enabled: true } };
    const v = w.addVehicle(def);
    const worn = () => WEAR.map((c) => w.read(v, c)) as [number, number, number, number];
    expect(worn()).toEqual([0, 0, 0, 0]);
    for (let i = 0; i < 300; i++) {
      w.setInput(v, { steer: 0, throttle: 1, brake: 0, handbrake: 0, clutch: 0, gear: 1 });
      w.step(1 / 60);
    }
    const used = worn();
    expect(used[0]).toBeGreaterThan(used[2]);
    w.setDefinition(v, { tireWear: { enabled: true, startWorn: used } });
    w.resetVehicle(v, 0, 0, 0);
    // Not bit for bit: the core's JSON reader may be off in a number's last digit.
    worn().forEach((share, i) => expect(share / used[i]!).toBeCloseTo(1, 12));
    w.free();
  });

  it("names bad values", () => {
    const errors = (d: unknown) =>
      validateDefinition({ ...sp.defaultDefinition(), ...(d as object) }).errors.join();
    expect(errors({})).toBe("");
    expect(errors({ tireWear: { enabled: true, startWorn: [0, 0, 2, 0] } })).toContain(
      "tireWear.startWorn[2]",
    );
    expect(errors({ tireWear: { enabled: true, startWorn: [0, 0] } })).toContain("four numbers");
    const axles = sp.defaultDefinition().axles.map((a) => ({ ...a, wear: { wornGripLoss: 1 } }));
    expect(errors({ axles })).toContain("wear.wornGripLoss");
  });
});
