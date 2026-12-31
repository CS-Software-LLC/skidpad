import { expect, it } from "vitest";
import { init, type PartialVehicleDefinition, validateDefinition } from "../src/index.js";

const car = (tire: object): PartialVehicleDefinition =>
  ({ axles: [{ tire: { model: "feel", ...tire } }, {}] }) as PartialVehicleDefinition;

it("accepts the grip loss with lean, and rejects values outside its limits (ADR-0056)", async () => {
  const sp = await init();
  const world = sp.createWorld(1);
  const good = car({ camberGripLoss: 6.3, camberGripLossFromDeg: 5.73, camberGripLossMax: 0.4 });
  expect(validateDefinition(good).ok).toBe(true);
  world.addVehicle(good);
  for (const [field, value] of [
    ["camberGripLoss", 21],
    ["camberGripLossFromDeg", -1],
    ["camberGripLossMax", 1],
  ] as const) {
    const bad = car({ [field]: value });
    const js = validateDefinition(bad);
    expect(js.ok).toBe(false);
    expect(js.errors.join()).toContain(field);
    // The core says the same.
    expect(() => sp.createWorld(1).addVehicle(bad)).toThrow(field);
  }
  world.free();
});
