/**
 * Test cars (ADR-0049): complete definitions of one real car each, built
 * from its published figures. Unlike the class presets nothing scales from
 * them. They live in the sandbox only; whether a package ships them is the
 * owner's call.
 */
import type { PartialVehicleDefinition } from "@skidpad/core";
import cupRoadsterJson from "./cup-roadster.json";

/** A club racing roadster on slicks. Sources: docs/validation/cup-roadster.md. */
export const CUP_ROADSTER = cupRoadsterJson as unknown as PartialVehicleDefinition;

export const TEST_CAR_IDS = ["cupRoadster"] as const;
export type TestCarId = (typeof TEST_CAR_IDS)[number];

export const TEST_CARS: Record<TestCarId, PartialVehicleDefinition> = {
  cupRoadster: CUP_ROADSTER,
};

/**
 * The same car with a gearbox that shifts itself, for checks that give no
 * gear input. The car itself is manual.
 */
export function selfShifting(
  car: PartialVehicleDefinition = CUP_ROADSTER,
): PartialVehicleDefinition {
  const drivetrain = car.drivetrain ?? {};
  return {
    ...car,
    drivetrain: { ...drivetrain, transmission: { ...drivetrain.transmission, mode: "automatic" } },
  };
}
