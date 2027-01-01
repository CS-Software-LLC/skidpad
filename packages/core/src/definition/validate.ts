import type { DifferentialDefinition, PartialVehicleDefinition, TireDefinition } from "./types.js";
import { CURRENT_FORMAT_VERSION } from "./types.js";

export interface ValidationResult {
  ok: boolean;
  /** Human-readable problems, e.g. "rear spring rate is zero". Empty when ok. */
  errors: string[];
  /** Non-fatal observations. */
  warnings: string[];
}

function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function positive(errors: string[], path: string, v: unknown, required = false): void {
  if (v === undefined) {
    if (required) errors.push(`${path} is required`);
    return;
  }
  if (!isNum(v) || v <= 0) errors.push(`${path} must be a positive number (got ${String(v)})`);
}

function nonNegative(errors: string[], path: string, v: unknown): void {
  if (v === undefined) return;
  if (!isNum(v) || v < 0) errors.push(`${path} must be zero or positive (got ${String(v)})`);
}

function inRange(errors: string[], path: string, v: unknown, lo: number, hi: number): void {
  if (v === undefined) return;
  if (!isNum(v) || v < lo || v > hi)
    errors.push(`${path} must be in [${lo}, ${hi}] (got ${String(v)})`);
}

/** An axle's tire heat properties (ADR-0044), as the core checks them. */
function validateThermal(errors: string[], path: string, t: unknown): void {
  if (t === undefined) return;
  if (typeof t !== "object" || t === null) {
    errors.push(`${path} must be an object`);
    return;
  }
  const v = t as Record<string, unknown>;
  nonNegative(errors, `${path}.ratedLoad`, v.ratedLoad);
  for (const k of ["treadHeatCapacity", "carcassHeatCapacity", "gasHeatCapacity"]) {
    positive(errors, `${path}.${k}`, v[k]);
  }
  for (const k of [
    "treadCarcassConductance",
    "treadRoadConductance",
    "treadAirConductance",
    "carcassAirConductance",
    "carcassGasConductance",
  ]) {
    nonNegative(errors, `${path}.${k}`, v[k]);
  }
  const ranges: Array<[string, number, number]> = [
    ["slidingHeatShare", 0, 1],
    ["warmTreadC", 0, 150],
    ["warmCarcassC", 0, 150],
    ["gripTemperatureWidth", 5, 500],
    ["corneringStiffnessLoss", 0, 0.05],
    ["coldPressure", 1e4, 1e6],
    ["nominalColdPressure", 1e4, 1e6],
    ["pressureVerticalStiffness", 0, 1],
    ["pressureGrip", -2, 2],
    ["pressureCorneringStiffness", -2, 2],
  ];
  for (const [k, lo, hi] of ranges) inRange(errors, `${path}.${k}`, v[k], lo, hi);
}

/** An axle's tire wear (ADR-0055), as the core checks it. */
function validateWear(errors: string[], path: string, w: unknown): void {
  if (w === undefined) return;
  if (typeof w !== "object" || w === null) {
    errors.push(`${path} must be an object`);
    return;
  }
  const v = w as Record<string, unknown>;
  inRange(errors, `${path}.treadDepth`, v.treadDepth, 0.0005, 0.05);
  inRange(errors, `${path}.abradability`, v.abradability, 0, 10);
  inRange(errors, `${path}.hotWearWidth`, v.hotWearWidth, 5, 500);
  inRange(errors, `${path}.wornGripLoss`, v.wornGripLoss, 0, 0.9);
}

/** Largest contact-patch radius the parking twist accepts, m (ADR-0039). */
const CONTACT_RADIUS_MAX = 0.5;

/** The parking twist's two settings (ADR-0039): both must be positive to switch it on. */
function patchTwist(
  errors: string[],
  warnings: string[],
  path: string,
  t: Record<string, unknown>,
): void {
  const a = t.contactRadius;
  if (a !== undefined && (!isNum(a) || a < 0 || a > CONTACT_RADIUS_MAX)) {
    errors.push(
      `${path}.contactRadius must be in [0, ${CONTACT_RADIUS_MAX}] m (got ${String(a)}); zero leaves the parking twist off`,
    );
  }
  const k = t.torsionalStiffness;
  if (k !== undefined && (!isNum(k) || k < 0)) {
    errors.push(
      `${path}.torsionalStiffness must be zero or positive (got ${String(k)}); zero leaves the parking twist off`,
    );
  }
  if (isNum(a) && isNum(k) && a > 0 !== k > 0) {
    warnings.push(
      `${path}: the parking twist needs both contactRadius and torsionalStiffness positive; it is off`,
    );
  }
}

const MIN_CURVE_POINTS = 2;
const MAX_CURVE_POINTS = 16;

/** Value of a travel curve at `travel`, held at the end points (ADR-0025). */
export function evalTravelCurve(
  curve: ReadonlyArray<readonly [number, number]>,
  travel: number,
): number {
  const first = curve[0];
  if (first === undefined) return 0;
  if (!(travel > first[0])) return first[1];
  for (let k = 1; k < curve.length; k++) {
    const [x1, y1] = curve[k]!;
    if (travel < x1) {
      const [x0, y0] = curve[k - 1]!;
      return y0 + ((y1 - y0) * (travel - x0)) / (x1 - x0);
    }
  }
  return curve[curve.length - 1]![1];
}

/** Mirrors `TravelCurve::validate` in `crates/skidpad-core/src/kinematics.rs`. */
function validateTravelCurve(
  errors: string[],
  path: string,
  curve: unknown,
  staticValue: unknown,
  bound: number,
): void {
  if (!Array.isArray(curve)) {
    errors.push(`${path} must be an array of [travel, value] pairs`);
    return;
  }
  if (curve.length < MIN_CURVE_POINTS || curve.length > MAX_CURVE_POINTS) {
    errors.push(
      `${path} must have between ${MIN_CURVE_POINTS} and ${MAX_CURVE_POINTS} points (got ${curve.length})`,
    );
    return;
  }
  if (!curve.every((q) => Array.isArray(q) && q.length === 2)) {
    errors.push(`${path} must be an array of [travel, value] pairs`);
    return;
  }
  const points = curve as Array<[unknown, unknown]>;
  if (!points.every((q) => isNum(q[0]) && isNum(q[1]))) {
    errors.push(`${path} must contain only finite numbers`);
    return;
  }
  const p = points as Array<[number, number]>;
  for (let k = 1; k < p.length; k++) {
    if (!(p[k]![0] > p[k - 1]![0])) {
      errors.push(
        `${path} travel must be strictly increasing (point ${k} at ${p[k]![0]} m follows ${p[k - 1]![0]} m)`,
      );
      return;
    }
  }
  const atZero = evalTravelCurve(p, 0);
  if (!(Math.abs(atZero) <= 1e-9)) {
    errors.push(
      `${path} must pass through zero at zero travel (got ${atZero}); it is an offset from the static value`,
    );
  }
  // Piecewise linear and held at the ends: the extremes are points.
  if (isNum(staticValue)) {
    for (const [travel, value] of p) {
      const total = staticValue + value;
      if (Math.abs(total) > bound) {
        errors.push(
          `${path} plus the static value reaches ${total} at ${travel} m of travel, beyond ±${bound}`,
        );
        break;
      }
    }
  }
}

function validateKinematics(
  errors: string[],
  path: string,
  k: unknown,
  axle: { staticToeDeg?: unknown; staticCamberDeg?: unknown },
  s: {
    kind?: unknown;
    rollCenterHeight?: unknown;
    antiBrake?: unknown;
    antiDrive?: unknown;
  },
): void {
  if (k === undefined) return;
  if (typeof k !== "object" || k === null || Array.isArray(k)) {
    errors.push(`${path} must be an object`);
    return;
  }
  const curves = k as Record<string, unknown>;
  // Missing static fields take the core defaults, which are all zero.
  const solid = s.kind === "solid";
  const entries: Array<[string, unknown, number, boolean]> = [
    ["toeDeg", axle.staticToeDeg ?? 0, 10, true],
    ["camberDeg", axle.staticCamberDeg ?? 0, 45, true],
    ["rollCenterHeight", s.rollCenterHeight ?? 0, 1, false],
    ["antiBrake", s.antiBrake ?? 0, 2, false],
    ["antiDrive", s.antiDrive ?? 0, 2, false],
  ];
  for (const [name, staticValue, bound, angle] of entries) {
    const curve = curves[name];
    if (curve === undefined) continue;
    if (angle && solid) {
      errors.push(
        `${path}.${name} is not allowed on a solid axle; the beam sets the wheel angles (ADR-0016)`,
      );
      continue;
    }
    validateTravelCurve(errors, `${path}.${name}`, curve, staticValue, bound);
  }
}

function validateTire(errors: string[], warnings: string[], path: string, tire: unknown): void {
  if (tire === undefined) return;
  if (typeof tire !== "object" || tire === null) {
    errors.push(`${path} must be an object with a "model" field`);
    return;
  }
  const t = tire as Partial<TireDefinition> & Record<string, unknown>;
  if (t.model === undefined) {
    errors.push(`${path}.model is required ("feel" or "magicFormula")`);
    return;
  }
  if (t.model === "feel") {
    for (const k of [
      "radius",
      "nominalLoad",
      "peakFriction",
      "peakSlipRatio",
      "peakSlipAngleDeg",
      "longitudinalStiffness",
      "corneringStiffness",
      "stiffnessPeakLoad",
      "relaxationLengthLong",
      "relaxationLengthLat",
      "lowSpeedFloor",
      "lowSpeedDampingFade",
    ]) {
      positive(errors, `${path}.${k}`, t[k]);
    }
    nonNegative(errors, `${path}.lowSpeedDamping`, t.lowSpeedDamping);
    const follows = t.lateralRelaxationFollowsLoad;
    if (follows !== undefined && typeof follows !== "boolean") {
      errors.push(
        `${path}.lateralRelaxationFollowsLoad must be true or false (got ${String(follows)})`,
      );
    }
    positive(errors, `${path}.verticalStiffness`, t.verticalStiffness);
    nonNegative(errors, `${path}.verticalDamping`, t.verticalDamping);
    patchTwist(errors, warnings, path, t);
    const lfr = t.longitudinalFrictionRatio;
    if (lfr !== undefined && (!isNum(lfr) || lfr < 0.5 || lfr > 2)) {
      errors.push(`${path}.longitudinalFrictionRatio must be in [0.5, 2] (got ${String(lfr)})`);
    }
    for (const k of ["falloffLong", "falloffLat"]) {
      const v = t[k];
      if (v !== undefined && (!isNum(v) || v <= 0 || v > 1)) {
        errors.push(`${path}.${k} must be in (0, 1] (got ${String(v)})`);
      }
    }
    if (isNum(t.peakSlipRatio) && t.peakSlipRatio >= 1) {
      errors.push(
        `${path}.peakSlipRatio must be below 1 (got ${t.peakSlipRatio}); the braking peak of the theoretical slip is κp / (1 − κp)`,
      );
    }
    if (isNum(t.peakSlipAngleDeg) && t.peakSlipAngleDeg > 45) {
      errors.push(`${path}.peakSlipAngleDeg must be at most 45 (got ${t.peakSlipAngleDeg})`);
    }
    for (const [k, max] of [
      ["camberGripLoss", 20],
      ["camberGripLossFromDeg", 45],
      ["camberGripLossMax", 0.95],
    ] as const) {
      const v = t[k];
      if (v !== undefined && (!isNum(v) || v < 0 || v > max)) {
        errors.push(`${path}.${k} must be in [0, ${max}] (got ${String(v)})`);
      }
    }
    const ls = t.loadSensitivity;
    if (ls !== undefined && (!isNum(ls) || ls < 0 || ls >= 1)) {
      errors.push(`${path}.loadSensitivity must be in [0, 1) (got ${String(ls)})`);
    }
    for (const k of [
      "camberStiffness",
      "pneumaticTrail",
      "rollingResistance",
      "rollingResistanceSpeed",
    ]) {
      nonNegative(errors, `${path}.${k}`, t[k]);
    }
    const tzc = t.trailZeroCrossing;
    if (tzc !== undefined && (!isNum(tzc) || tzc <= 0 || tzc > 5)) {
      errors.push(
        `${path}.trailZeroCrossing must be in (0, 5] multiples of the peak slip angle (got ${String(tzc)})`,
      );
    }
    const tr = t.trailReversal;
    if (tr !== undefined && (!isNum(tr) || tr < 0 || tr > 0.5)) {
      errors.push(
        `${path}.trailReversal must be in [0, 0.5] of the trail at zero slip (got ${String(tr)})`,
      );
    }
    const arm = t.fxMomentArm;
    if (arm !== undefined && (!isNum(arm) || Math.abs(arm) > 1)) {
      errors.push(`${path}.fxMomentArm must be within ±1 m (got ${String(arm)})`);
    }
    if (isNum(t.peakFriction) && t.peakFriction > 2.5) {
      warnings.push(
        `${path}.peakFriction of ${t.peakFriction} is beyond any road tire; fine for arcade use`,
      );
    }
  } else if (t.model === "magicFormula") {
    for (const k of [
      "unloadedRadius",
      "fz0",
      "relaxationLengthLong",
      "relaxationLengthLat",
      "lowSpeedFloor",
      "lowSpeedDampingFade",
      "verticalStiffness",
    ]) {
      positive(errors, `${path}.${k}`, t[k]);
    }
    nonNegative(errors, `${path}.lowSpeedDamping`, t.lowSpeedDamping);
    nonNegative(errors, `${path}.verticalDamping`, t.verticalDamping);
    patchTwist(errors, warnings, path, t);
    nonNegative(errors, `${path}.pty1`, t.pty1);
    nonNegative(errors, `${path}.pty2`, t.pty2);
    if (t.tyreside !== undefined && t.tyreside !== 1 && t.tyreside !== -1 && t.tyreside !== 0) {
      errors.push(
        `${path}.tyreside must be 1 (left), -1 (right) or 0 (never mirrored) (got ${String(t.tyreside)})`,
      );
    }
    const pky1 = t.pky1;
    if (isNum(pky1) && pky1 > 0) {
      errors.push(
        `${path}.pky1 is positive; Skidpad uses the ISO sign convention in which PKY1 is negative (ADR-0007)`,
      );
    }
    for (const [k, v] of Object.entries(t)) {
      if (k === "model") continue;
      if (v !== undefined && !isNum(v))
        errors.push(`${path}.${k} must be a finite number (got ${String(v)})`);
    }
  } else {
    errors.push(`${path}.model must be "feel" or "magicFormula" (got "${String(t.model)}")`);
  }
}

/**
 * Validate a (possibly partial) definition and explain problems in plain
 * language. Partial definitions are fine: missing fields take defaults in
 * the core. This mirrors the checks in `skidpad-core` so problems surface before
 * the WASM boundary.
 */
function validateDrivetrain(
  errors: string[],
  warnings: string[],
  dt: PartialVehicleDefinition["drivetrain"],
): void {
  if (dt === undefined) return;
  if (typeof dt !== "object" || dt === null) {
    errors.push("drivetrain must be an object");
    return;
  }
  const pu = dt.powerUnit as Record<string, unknown> | undefined;
  if (pu !== undefined) {
    if (typeof pu !== "object" || pu === null || typeof pu.kind !== "string") {
      errors.push('drivetrain.powerUnit.kind is required ("direct", "combustion" or "electric")');
    } else if (pu.kind === "direct") {
      nonNegative(errors, "drivetrain.powerUnit.maxWheelTorque", pu.maxWheelTorque);
      positive(errors, "drivetrain.powerUnit.maxWheelSpeed", pu.maxWheelSpeed);
    } else if (pu.kind === "combustion") {
      positive(errors, "drivetrain.powerUnit.idleRpm", pu.idleRpm);
      positive(errors, "drivetrain.powerUnit.redlineRpm", pu.redlineRpm);
      positive(errors, "drivetrain.powerUnit.inertia", pu.inertia);
      if (isNum(pu.idleRpm) && isNum(pu.redlineRpm) && pu.redlineRpm <= pu.idleRpm) {
        errors.push("drivetrain.powerUnit.redlineRpm must exceed idleRpm");
      }
      for (const k of ["engineBrakingIdle", "engineBrakingRedline", "idleTorqueMax"]) {
        nonNegative(errors, `drivetrain.powerUnit.${k}`, pu[k]);
      }
      const drag = pu.engineBrakingCurve;
      if (drag !== undefined) {
        if (!Array.isArray(drag) || drag.length > 32) {
          errors.push("drivetrain.powerUnit.engineBrakingCurve takes at most 32 [rpm, N·m] points");
        } else {
          let prev = -Infinity;
          drag.forEach((p, i) => {
            if (
              !Array.isArray(p) ||
              p.length !== 2 ||
              !isNum(p[0]) ||
              !isNum(p[1]) ||
              p[0] < 0 ||
              p[1] < 0
            ) {
              errors.push(
                `drivetrain.powerUnit.engineBrakingCurve[${i}] must be [rpm ≥ 0, drag N·m ≥ 0]`,
              );
            } else {
              if (p[0] <= prev) {
                errors.push(
                  `drivetrain.powerUnit.engineBrakingCurve[${i}] rpm must increase along the curve`,
                );
              }
              prev = p[0];
            }
          });
        }
      }
      const curve = pu.torqueCurve;
      if (curve !== undefined) {
        if (!Array.isArray(curve) || curve.length === 0 || curve.length > 32) {
          errors.push("drivetrain.powerUnit.torqueCurve needs 1 to 32 [rpm, N·m] points");
        } else {
          let prev = -Infinity;
          curve.forEach((p, i) => {
            if (!Array.isArray(p) || p.length !== 2 || !isNum(p[0]) || !isNum(p[1]) || p[0] < 0) {
              errors.push(`drivetrain.powerUnit.torqueCurve[${i}] must be [rpm ≥ 0, N·m]`);
            } else {
              if (p[0] <= prev) {
                errors.push(
                  `drivetrain.powerUnit.torqueCurve[${i}] rpm must increase along the curve`,
                );
              }
              prev = p[0];
            }
          });
        }
      }
    } else if (pu.kind === "electric") {
      for (const k of ["maxTorque", "maxPower", "maxRpm", "inertia"]) {
        positive(errors, `drivetrain.powerUnit.${k}`, pu[k]);
      }
      nonNegative(errors, "drivetrain.powerUnit.regenTorque", pu.regenTorque);
    } else {
      errors.push(
        `drivetrain.powerUnit.kind must be "direct", "combustion" or "electric" (got "${String(pu.kind)}")`,
      );
    }
  }
  const t = dt.transmission;
  if (t !== undefined) {
    if (t.gears !== undefined) {
      if (!Array.isArray(t.gears) || t.gears.length === 0 || t.gears.length > 10) {
        errors.push("drivetrain.transmission.gears needs 1 to 10 ratios");
      } else {
        t.gears.forEach((g, i) => positive(errors, `drivetrain.transmission.gears[${i}]`, g));
      }
    }
    nonNegative(errors, "drivetrain.transmission.reverse", t.reverse);
    positive(errors, "drivetrain.transmission.finalDrive", t.finalDrive);
    positive(errors, "drivetrain.transmission.clutchMaxTorque", t.clutchMaxTorque);
    for (const k of [
      "shiftTime",
      "shiftHold",
      "clutchEngageTime",
      "clutchBiteRpm",
      "inputInertia",
      "outputInertia",
    ] as const) {
      nonNegative(errors, `drivetrain.transmission.${k}`, t[k]);
    }
    if (t.mode !== undefined && t.mode !== "automatic" && t.mode !== "manual") {
      errors.push(
        `drivetrain.transmission.mode must be "automatic" or "manual" (got "${String(t.mode)}")`,
      );
    }
    if (
      t.shiftUpAt !== undefined &&
      (!isNum(t.shiftUpAt) || t.shiftUpAt <= 0 || t.shiftUpAt > 1.05)
    ) {
      errors.push(
        `drivetrain.transmission.shiftUpAt must be in (0, 1.05] (got ${String(t.shiftUpAt)})`,
      );
    }
    if (isNum(t.shiftDownAt) && isNum(t.shiftUpAt) && t.shiftDownAt >= t.shiftUpAt) {
      errors.push("drivetrain.transmission.shiftDownAt must be below shiftUpAt");
    }
    nonNegative(errors, "drivetrain.transmission.shiftDownAt", t.shiftDownAt);
    if (
      t.shiftLightFactor !== undefined &&
      (!isNum(t.shiftLightFactor) || t.shiftLightFactor <= 0 || t.shiftLightFactor > 1)
    ) {
      errors.push(
        `drivetrain.transmission.shiftLightFactor must be in (0, 1] (got ${String(t.shiftLightFactor)})`,
      );
    }
    nonNegative(errors, "drivetrain.transmission.kickdownAt", t.kickdownAt);
    if (isNum(t.kickdownAt) && t.kickdownAt > 0 && t.kickdownAt >= (t.shiftUpAt ?? 0.9)) {
      errors.push("drivetrain.transmission.kickdownAt must be 0 (off) or below shiftUpAt");
    }
    nonNegative(errors, "drivetrain.transmission.brakeDownAt", t.brakeDownAt);
    if (isNum(t.brakeDownAt) && t.brakeDownAt > 0 && t.brakeDownAt >= (t.shiftUpAt ?? 0.9)) {
      errors.push("drivetrain.transmission.brakeDownAt must be 0 (off) or below shiftUpAt");
    }
    nonNegative(errors, "drivetrain.transmission.launchRpm", t.launchRpm);
    if (isNum(t.launchRpm) && t.launchRpm > 0 && pu?.kind === "combustion") {
      if (
        (isNum(pu.idleRpm) && t.launchRpm <= pu.idleRpm) ||
        (isNum(pu.redlineRpm) && t.launchRpm >= pu.redlineRpm)
      ) {
        errors.push(
          "drivetrain.transmission.launchRpm must be 0 (off) or between idleRpm and redlineRpm",
        );
      }
    }
    nonNegative(errors, "drivetrain.transmission.launchClimb", t.launchClimb);
    if (isNum(t.launchClimb) && t.launchClimb > 0.5) {
      errors.push("drivetrain.transmission.launchClimb must be between 0 (off) and 0.5");
    }
    nonNegative(errors, "drivetrain.transmission.overRevAt", t.overRevAt);
    if (isNum(t.overRevAt) && t.overRevAt > 0 && (t.overRevAt < 0.5 || t.overRevAt > 1.5)) {
      errors.push("drivetrain.transmission.overRevAt must be 0 (off) or between 0.5 and 1.5");
    }
    if (isNum(t.shiftTime) && t.shiftTime > 2) {
      warnings.push(
        `drivetrain.transmission.shiftTime of ${t.shiftTime} s is long; 0.1 to 0.5 s is typical`,
      );
    }
  }
  const diffs: Array<[string, Partial<DifferentialDefinition> | undefined]> = [
    ["front", dt.front],
    ["rear", dt.rear],
    ["center", dt.center],
  ];
  for (const [name, diff] of diffs) {
    if (diff === undefined) continue;
    if (
      diff.kind !== undefined &&
      diff.kind !== "open" &&
      diff.kind !== "locked" &&
      diff.kind !== "lsd"
    ) {
      errors.push(
        `drivetrain.${name}.kind must be "open", "locked" or "lsd" (got "${String(diff.kind)}")`,
      );
    }
    nonNegative(errors, `drivetrain.${name}.preload`, diff.preload);
    for (const k of ["biasDrive", "biasCoast"] as const) {
      const v = diff[k];
      if (v !== undefined && (!isNum(v) || v < 1)) {
        errors.push(`drivetrain.${name}.${k} must be at least 1 (got ${String(v)})`);
      }
    }
  }
  const f = dt.center?.frontTorqueFraction;
  if (f !== undefined && (!isNum(f) || f <= 0 || f >= 1)) {
    errors.push(`drivetrain.center.frontTorqueFraction must be in (0, 1) (got ${String(f)})`);
  }
}

/** Validate a surface table before handing it to the core (ADR-0014). */
export function validateSurfaces(surfaces: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!Array.isArray(surfaces)) {
    return { ok: false, errors: ["surfaces must be an array"], warnings };
  }
  if (surfaces.length > 16)
    errors.push(`a surface table holds at most 16 surfaces (got ${surfaces.length})`);
  surfaces.forEach((s, i) => {
    if (typeof s !== "object" || s === null) {
      errors.push(`surfaces[${i}] must be an object`);
      return;
    }
    const v = s as Record<string, unknown>;
    const grip = v.grip;
    if (grip !== undefined && (!isNum(grip) || grip < 0 || grip > 5)) {
      errors.push(`surfaces[${i}].grip must be between 0 and 5 (got ${String(grip)})`);
    }
    nonNegative(errors, `surfaces[${i}].rollingResistance`, v.rollingResistance);
    const drag = v.drag;
    if (drag !== undefined && (!isNum(drag) || drag < 0 || drag > 1)) {
      errors.push(`surfaces[${i}].drag must be between 0 and 1 (got ${String(drag)})`);
    }
    const slideGrip = v.slideGrip;
    if (slideGrip !== undefined && (!isNum(slideGrip) || slideGrip < 0 || slideGrip > 5)) {
      errors.push(`surfaces[${i}].slideGrip must be between 0 and 5 (got ${String(slideGrip)})`);
    }
    const lockedDrag = v.lockedDrag;
    if (lockedDrag !== undefined && (!isNum(lockedDrag) || lockedDrag < 0 || lockedDrag > 1)) {
      errors.push(`surfaces[${i}].lockedDrag must be between 0 and 1 (got ${String(lockedDrag)})`);
    }
    const roughness = v.roughness;
    if (roughness !== undefined && (!isNum(roughness) || roughness < 0 || roughness > 8192)) {
      errors.push(`surfaces[${i}].roughness must be between 0 and 8192 (got ${String(roughness)})`);
    }
    const ridgeHeight = v.ridgeHeight;
    if (
      ridgeHeight !== undefined &&
      (!isNum(ridgeHeight) || ridgeHeight < 0 || ridgeHeight > 0.05)
    ) {
      errors.push(
        `surfaces[${i}].ridgeHeight must be between 0 and 0.05 m (got ${String(ridgeHeight)})`,
      );
    }
    const ridgeSpacing = v.ridgeSpacing;
    if (isNum(ridgeHeight) && ridgeHeight > 0 && (!isNum(ridgeSpacing) || ridgeSpacing < 0.1)) {
      errors.push(
        `surfaces[${i}].ridgeSpacing must be at least 0.1 m when ridgeHeight is set (got ${String(ridgeSpacing)})`,
      );
    }
  });
  return { ok: errors.length === 0, errors, warnings };
}

export function validateDefinition(def: unknown): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (typeof def !== "object" || def === null || Array.isArray(def)) {
    return { ok: false, errors: ["definition must be a JSON object"], warnings };
  }
  const d = def as PartialVehicleDefinition;

  if (d.formatVersion !== undefined && d.formatVersion !== CURRENT_FORMAT_VERSION) {
    errors.push(
      `formatVersion ${String(d.formatVersion)} is not current (${CURRENT_FORMAT_VERSION}); call migrateDefinition() first`,
    );
  }

  const c = d.chassis ?? {};
  positive(errors, "chassis.mass", c.mass);
  positive(errors, "chassis.yawInertia", c.yawInertia);
  positive(errors, "chassis.rollInertia", c.rollInertia);
  positive(errors, "chassis.pitchInertia", c.pitchInertia);
  positive(errors, "chassis.wheelbase", c.wheelbase);
  positive(errors, "chassis.cgToFrontAxle", c.cgToFrontAxle);
  nonNegative(errors, "chassis.cgHeight", c.cgHeight);
  positive(errors, "chassis.trackWidth", c.trackWidth);
  if (isNum(c.wheelbase) && isNum(c.cgToFrontAxle) && c.cgToFrontAxle >= c.wheelbase) {
    errors.push(
      `chassis.cgToFrontAxle (${c.cgToFrontAxle}) must be less than the wheelbase (${c.wheelbase}); the centre of mass has to sit between the axles`,
    );
  }

  if (d.axles !== undefined) {
    if (!Array.isArray(d.axles)) {
      errors.push("axles must be an array [front, rear]");
    } else {
      if (d.axles.length !== 2) {
        errors.push(
          `axles must contain exactly two entries (front, rear) in this milestone; got ${d.axles.length}`,
        );
      }
      d.axles.forEach((a, i) => {
        const name = i === 0 ? "front" : "rear";
        const path = `axles[${i}] (${name})`;
        if (a && (a.driven === undefined || a.steered === undefined)) {
          warnings.push(
            `${path} omits "driven" or "steered"; the core default for both is the front-axle setting (driven, steered). Set them explicitly.`,
          );
        }
        validateTire(errors, warnings, `${path}.tire`, a?.tire);
        validateThermal(errors, `${path}.thermal`, a?.thermal);
        validateWear(errors, `${path}.wear`, a?.wear);
        positive(errors, `${path}.wheelInertia`, a?.wheelInertia);
        nonNegative(errors, `${path}.maxBrakeTorque`, a?.maxBrakeTorque);
        const camber = a?.staticCamberDeg;
        if (camber !== undefined && (!isNum(camber) || Math.abs(camber) > 45)) {
          errors.push(`${path}.staticCamberDeg must be within ±45 degrees (got ${String(camber)})`);
        }
        const track = a?.trackWidth;
        if (track !== undefined && (!isNum(track) || track < 0)) {
          errors.push(
            `${path}.trackWidth must be zero (use chassis.trackWidth) or positive (got ${String(track)})`,
          );
        }
        const width = a?.tireWidth;
        if (width !== undefined && (!isNum(width) || width < 0.05 || width > 1)) {
          errors.push(`${path}.tireWidth must be between 0.05 and 1 m (got ${String(width)})`);
        }
        const toe = a?.staticToeDeg;
        if (toe !== undefined && (!isNum(toe) || Math.abs(toe) > 10)) {
          errors.push(`${path}.staticToeDeg must be within ±10 degrees (got ${String(toe)})`);
        } else if (toe !== undefined && Math.abs(toe) > 2) {
          warnings.push(
            `${path}.staticToeDeg of ${toe} degrees is far beyond a road alignment (a few tenths); the tires scrub hard`,
          );
        }
        const lc = a?.lateralComplianceSteerDeg;
        if (lc !== undefined && (!isNum(lc) || Math.abs(lc) > 2)) {
          errors.push(
            `${path}.lateralComplianceSteerDeg must be within ±2 deg/kN (got ${String(lc)})`,
          );
        }
        const s = a?.suspension;
        if (s !== undefined) {
          if (typeof s !== "object" || s === null) {
            errors.push(`${path}.suspension must be an object`);
          } else {
            positive(errors, `${path}.suspension.springRate`, s.springRate);
            positive(errors, `${path}.suspension.travelBump`, s.travelBump);
            positive(errors, `${path}.suspension.travelDroop`, s.travelDroop);
            nonNegative(errors, `${path}.suspension.bumpDamping`, s.bumpDamping);
            nonNegative(errors, `${path}.suspension.reboundDamping`, s.reboundDamping);
            nonNegative(errors, `${path}.suspension.antiRollStiffness`, s.antiRollStiffness);
            nonNegative(errors, `${path}.suspension.bumpStopStiffness`, s.bumpStopStiffness);
            nonNegative(errors, `${path}.suspension.unsprungMass`, s.unsprungMass);
            nonNegative(errors, `${path}.suspension.beamRollInertia`, s.beamRollInertia);
            if (
              isNum(s.beamRollInertia) &&
              s.beamRollInertia > 0 &&
              !(s.kind === "solid" && isNum(s.unsprungMass) && s.unsprungMass > 0)
            ) {
              errors.push(
                `${path}.suspension.beamRollInertia applies only to a solid axle with unsprungMass (got ${s.beamRollInertia}); use 0`,
              );
            }
            if (s.kind !== undefined && s.kind !== "independent" && s.kind !== "solid") {
              errors.push(
                `${path}.suspension.kind must be "independent" or "solid" (got "${String(s.kind)}")`,
              );
            }
            for (const k of ["antiBrake", "antiDrive"] as const) {
              const v = s[k];
              if (v !== undefined && (!isNum(v) || Math.abs(v) > 2)) {
                errors.push(`${path}.suspension.${k} must be within ±2 (got ${String(v)})`);
              }
            }
            const rc = s.rollCenterHeight;
            if (rc !== undefined && (!isNum(rc) || Math.abs(rc) > 1)) {
              errors.push(
                `${path}.suspension.rollCenterHeight must be within ±1 m (got ${String(rc)})`,
              );
            }
            validateKinematics(errors, `${path}.suspension.kinematics`, s.kinematics, a, s);
            if (isNum(rc) && isNum(c.cgHeight) && rc > c.cgHeight) {
              warnings.push(
                `${path}.suspension.rollCenterHeight of ${rc} m is above the centre of mass (${c.cgHeight} m); the axle will jack the body outward in a corner`,
              );
            }
            // Static compression beyond the bump travel means the car sits
            // on its bump stops at rest; worth a warning, not an error.
            const mass = c.mass;
            const wb = c.wheelbase;
            const cgf = c.cgToFrontAxle;
            if (
              isNum(mass) &&
              isNum(wb) &&
              isNum(cgf) &&
              isNum(s.springRate) &&
              isNum(s.travelBump)
            ) {
              const share = i === 0 ? (wb - cgf) / wb : cgf / wb;
              const staticLoad = 0.5 * mass * 9.80665 * share;
              const mu = s.unsprungMass;
              if (isNum(mu) && mu > 0 && !(mu * 9.80665 < staticLoad)) {
                errors.push(
                  `axles[${i}].suspension.unsprungMass (${mu} kg) must weigh less than the wheel's static load (${staticLoad.toFixed(0)} N)`,
                );
              }
              const compression = staticLoad / s.springRate;
              if (compression > s.travelBump) {
                warnings.push(
                  `${path}.suspension: the static load of ${staticLoad.toFixed(0)} N compresses the spring ${(compression * 1000).toFixed(0)} mm, more than the ${(s.travelBump * 1000).toFixed(0)} mm of bump travel; the car rests on its bump stops`,
                );
              }
            }
          }
        }
      });
      // Along up the body rolls and pitches with the wheels' share of the
      // inertias taken out (ADR-0028); keep a tenth of each.
      if (d.axles.length === 2 && isNum(c.wheelbase) && isNum(c.cgToFrontAxle)) {
        const x = [c.cgToFrontAxle, c.wheelbase - c.cgToFrontAxle];
        let roll = 0;
        let pitch = 0;
        d.axles.forEach((a, i) => {
          const mu = a?.suspension?.unsprungMass;
          if (!isNum(mu) || !(mu > 0)) return;
          const track = isNum(a?.trackWidth) && a.trackWidth > 0 ? a.trackWidth : c.trackWidth;
          const y = isNum(track) ? 0.5 * track : 0;
          const beam = a?.suspension?.beamRollInertia;
          roll +=
            a?.suspension?.kind === "solid" && isNum(beam) && beam > 0 ? beam : 2 * mu * y * y;
          pitch += 2 * mu * x[i]! * x[i]!;
        });
        if (roll > 0 && isNum(c.rollInertia) && !(roll <= 0.9 * c.rollInertia)) {
          errors.push(
            `the wheels' unsprungMass at the track (${roll.toFixed(1)} kg·m²) must leave at least a tenth of chassis.rollInertia (${c.rollInertia} kg·m²) to the body`,
          );
        }
        if (pitch > 0 && isNum(c.pitchInertia) && !(pitch <= 0.9 * c.pitchInertia)) {
          errors.push(
            `the wheels' unsprungMass at the axles (${pitch.toFixed(1)} kg·m²) must leave at least a tenth of chassis.pitchInertia (${c.pitchInertia} kg·m²) to the body`,
          );
        }
      }
      if (d.axles.length === 2 && d.axles.every((a) => a?.driven === false)) {
        errors.push("at least one axle must be driven");
      }
    }
  }

  const s = d.steering ?? {};
  if (
    s.maxWheelAngleDeg !== undefined &&
    (!isNum(s.maxWheelAngleDeg) || s.maxWheelAngleDeg <= 0 || s.maxWheelAngleDeg > 90)
  ) {
    errors.push(`steering.maxWheelAngleDeg must be in (0, 90] (got ${String(s.maxWheelAngleDeg)})`);
  }
  positive(errors, "steering.ratio", s.ratio);
  if (s.ackermann !== undefined && (!isNum(s.ackermann) || s.ackermann < 0 || s.ackermann > 1)) {
    errors.push(`steering.ackermann must be between 0 and 1 (got ${String(s.ackermann)})`);
  }
  if (
    s.powerAssist !== undefined &&
    (!isNum(s.powerAssist) || s.powerAssist < 0 || s.powerAssist > 1)
  ) {
    errors.push(`steering.powerAssist must be between 0 and 1 (got ${String(s.powerAssist)})`);
  }
  positive(errors, "steering.steeringArm", s.steeringArm);
  for (const k of ["mechanicalTrail", "scrubRadius", "jackingRate"] as const) {
    const v = s[k];
    if (v !== undefined && (!isNum(v) || Math.abs(v) > 0.5)) {
      errors.push(`steering.${k} must be within ±0.5 m (got ${String(v)})`);
    }
  }
  const kpi = s.kingpinInclinationDeg;
  if (kpi !== undefined && (!isNum(kpi) || kpi < 0 || kpi > 25)) {
    errors.push(`steering.kingpinInclinationDeg must be in [0, 25] deg (got ${String(kpi)})`);
  }
  const caster = s.casterDeg;
  if (caster !== undefined && (!isNum(caster) || caster < -10 || caster > 20)) {
    errors.push(`steering.casterDeg must be in [-10, 20] deg (got ${String(caster)})`);
  }
  const pas = s.powerAssistAtSpeed;
  if (pas !== undefined && (!isNum(pas) || pas < 0 || pas > 1)) {
    errors.push(`steering.powerAssistAtSpeed must be in [0, 1] (got ${String(pas)})`);
  }
  const fs = s.powerAssistFadeStart ?? 0;
  const fe = s.powerAssistFadeEnd ?? 0;
  if (!isNum(fs) || !isNum(fe) || fs < 0 || fe < fs || fe > 100) {
    errors.push(
      `steering.powerAssistFadeStart and powerAssistFadeEnd must satisfy 0 ≤ start ≤ end ≤ 100 m/s (got ${String(fs)} and ${String(fe)})`,
    );
  }
  const onset = s.powerAssistOnset;
  if (onset !== undefined && (!isNum(onset) || onset < 0 || onset > 20)) {
    errors.push(`steering.powerAssistOnset must be in [0, 20] N·m (got ${String(onset)})`);
  }
  const poc = s.powerAssistOnCentre;
  if (poc !== undefined && (!isNum(poc) || poc < 0 || poc > 1)) {
    errors.push(`steering.powerAssistOnCentre must be in [0, 1] (got ${String(poc)})`);
  }
  const atc = s.alignTorqueComplianceDeg;
  if (atc !== undefined && (!isNum(atc) || atc < 0 || atc > 30)) {
    errors.push(
      `steering.alignTorqueComplianceDeg must be in [0, 30] deg/kN·m (got ${String(atc)})`,
    );
  }
  nonNegative(errors, "steering.columnFriction", s.columnFriction);
  nonNegative(errors, "steering.columnDamping", s.columnDamping);
  nonNegative(errors, "steering.columnDampingAtSpeed", s.columnDampingAtSpeed);
  const cds = s.columnDampingSpeed;
  if (cds !== undefined && (!isNum(cds) || cds < 0 || cds > 100)) {
    errors.push(`steering.columnDampingSpeed must be in [0, 100] m/s (got ${String(cds)})`);
  }
  nonNegative(errors, "brakes.handbrakeTorque", d.brakes?.handbrakeTorque);
  validateDrivetrain(errors, warnings, d.drivetrain);
  const heat = d.tireHeat;
  if (heat !== undefined) {
    inRange(errors, "tireHeat.ambientC", heat.ambientC, -60, 60);
    inRange(errors, "tireHeat.roadC", heat.roadC, -60, 90);
  }
  const startWorn: unknown = d.tireWear?.startWorn;
  if (startWorn !== undefined) {
    if (!Array.isArray(startWorn) || startWorn.length !== 4) {
      errors.push("tireWear.startWorn must be a list of four numbers");
    } else startWorn.forEach((v, i) => inRange(errors, `tireWear.startWorn[${i}]`, v, 0, 1));
  }
  const as = d.assists;
  if (as !== undefined) {
    const abs = as.abs ?? {};
    if (isNum(abs.slipTarget) && isNum(abs.slipRelease) && abs.slipRelease <= abs.slipTarget) {
      errors.push("assists.abs.slipRelease must exceed slipTarget");
    }
    positive(errors, "assists.abs.slipTarget", abs.slipTarget);
    if (abs.floor !== undefined && (!isNum(abs.floor) || abs.floor < 0 || abs.floor > 1)) {
      errors.push(`assists.abs.floor must be in [0, 1] (got ${String(abs.floor)})`);
    }
    nonNegative(errors, "assists.abs.minSpeed", abs.minSpeed);
    const tc = as.tractionControl ?? {};
    positive(errors, "assists.tractionControl.slipTarget", tc.slipTarget);
    if (isNum(tc.slipTarget) && isNum(tc.slipRelease) && tc.slipRelease <= tc.slipTarget) {
      errors.push("assists.tractionControl.slipRelease must exceed slipTarget");
    }
    const esc = as.stabilityControl ?? {};
    for (const k of ["gain", "deadBand", "throttleCut", "minSpeed"] as const) {
      nonNegative(errors, `assists.stabilityControl.${k}`, esc[k]);
    }
    const ug = esc.understeerGradientDeg;
    if (ug !== undefined && (!isNum(ug) || ug < 0 || ug > 10)) {
      errors.push(
        `assists.stabilityControl.understeerGradientDeg must be 0 to 10 deg/g (got ${String(ug)})`,
      );
    }
    positive(errors, "assists.steeringAssist.latAccelLimit", as.steeringAssist?.latAccelLimit);
  }
  if ((d as Record<string, unknown>).drive !== undefined) {
    warnings.push(
      'the "drive" block was replaced by "drivetrain" (ADR-0011); migrateDefinition() converts it to a direct power unit',
    );
  }
  nonNegative(errors, "aero.dragCoefficient", d.aero?.dragCoefficient);
  nonNegative(errors, "aero.frontalArea", d.aero?.frontalArea);
  nonNegative(errors, "aero.airDensity", d.aero?.airDensity);
  for (const k of ["liftCoefficientFront", "liftCoefficientRear"] as const) {
    const v = d.aero?.[k];
    if (v !== undefined && (!isNum(v) || Math.abs(v) > 10)) {
      errors.push(`aero.${k} must be within ±10 (got ${String(v)})`);
    }
  }
  for (const k of ["slipstreamDragLoss", "slipstreamLiftLoss"] as const) {
    if (d.aero?.[k] !== undefined) inRange(errors, `aero.${k}`, d.aero[k], 0, 1);
  }
  const dh = d.aero?.dragHeightAboveCg;
  if (dh !== undefined && (!isNum(dh) || Math.abs(dh) > 5)) {
    errors.push(`aero.dragHeightAboveCg must be within ±5 m (got ${String(dh)})`);
  }
  const rate = d.simulation?.substepRateHz;
  if (rate !== undefined && (!isNum(rate) || rate < 60 || rate > 10000)) {
    errors.push(`simulation.substepRateHz must be between 60 and 10000 (got ${String(rate)})`);
  }
  if (isNum(rate) && rate < 240) {
    warnings.push(
      `simulation.substepRateHz of ${rate} is low for a player car; 1000 is the sim default`,
    );
  }
  const model = d.simulation?.model;
  if (model !== undefined && model !== "singleTrack" && model !== "fourWheel") {
    errors.push(`simulation.model must be "fourWheel" or "singleTrack" (got "${String(model)}")`);
  }
  const firings = d.sound?.firingsPerRev;
  if (firings !== undefined && (!isNum(firings) || firings < 0 || firings > 16)) {
    errors.push(`sound.firingsPerRev must be between 0 and 16 (got ${String(firings)})`);
  }

  return { ok: errors.length === 0, errors, warnings };
}
