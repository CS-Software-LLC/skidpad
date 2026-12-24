import {
  smoothWave,
  type LaneChangeAttempt,
  type ParkedConfig,
  type ParkedResult,
  type Skidpad,
  type StepSteerResult,
  type WeaveResult,
  type CoastDownResult,
  type SweepCell,
  type VehicleDefinition,
} from "@skidpad/core";
import { presetIds, preset, surfaces, type PresetId, type SurfaceId } from "@skidpad/presets";

/** One standstill case of the parked scenario (ADR-0005, ADR-0010). */
export interface ParkedCase {
  /** Mean creep speed over the 10 s hold, m/s. */
  creepSpeed: number;
  /** Velocity RMS over the last 5 s of the hold, m/s. */
  velocityRms: number;
  /** Settled, no drift, no oscillation. */
  holds: boolean;
}

/**
 * The standstill cases every preset runs. `null` marks a case the vehicle
 * cannot hold physically (no handbrake), which is skipped rather than
 * failed.
 */
export interface ParkedResults {
  flatRest: ParkedCase;
  grade10Brake: ParkedCase;
  grade20Brake: ParkedCase;
  grade30Brake: ParkedCase;
  grade10Handbrake: ParkedCase | null;
  grade20Handbrake: ParkedCase | null;
  cross20Brakes: ParkedCase;
}

export const PARKED_CASES: Record<keyof ParkedResults, ParkedConfig> = {
  flatRest: {},
  grade10Brake: { grade: 0.1, brake: 1 },
  grade20Brake: { grade: 0.2, brake: 1 },
  grade30Brake: { grade: 0.3, brake: 1 },
  grade10Handbrake: { grade: 0.1, handbrake: 1 },
  grade20Handbrake: { grade: 0.2, handbrake: 1 },
  cross20Brakes: { crossSlope: 0.2, brake: 1, handbrake: 1 },
};

function parkedCase(r: ParkedResult): ParkedCase {
  return { creepSpeed: r.creepSpeed, velocityRms: r.velocityRms, holds: r.holds };
}

export function runParked(sp: Skidpad, def: VehicleDefinition): ParkedResults {
  const run = (config: ParkedConfig): ParkedCase =>
    parkedCase(sp.runScenario({ scenario: "parkedOnSlope", definition: def, config }));
  const handbrake = (def.brakes?.handbrakeTorque ?? 0) > 0;
  return {
    flatRest: run(PARKED_CASES.flatRest),
    grade10Brake: run(PARKED_CASES.grade10Brake),
    grade20Brake: run(PARKED_CASES.grade20Brake),
    grade30Brake: run(PARKED_CASES.grade30Brake),
    grade10Handbrake: handbrake ? run(PARKED_CASES.grade10Handbrake) : null,
    grade20Handbrake: handbrake ? run(PARKED_CASES.grade20Handbrake) : null,
    cross20Brakes: run(PARKED_CASES.cross20Brakes),
  };
}

export interface VehicleResults {
  /** Which model produced `understeer` and `straightLine`. */
  model: string;
  understeer: ReturnType<Skidpad["runScenario"]> & {
    gradientDegPerG: number;
    analyticGradientDegPerG: number;
    ackermannAngle: number;
    fittedIntercept: number;
  };
  /**
   * The same manoeuvre on the single-track model, as a cross-check: it has
   * no lateral load transfer, so it should sit closest to linear theory,
   * and the four-wheel result should differ from it only by the load
   * sensitivity under lateral transfer.
   */
  understeerSingleTrack: {
    gradientDegPerG: number;
  };
  straightLine: {
    accelTime: number | null;
    quarterMileTime: number | null;
    brakingDistance: number;
    meanDeceleration: number;
    wheelLocked: boolean;
    /** Locked-brake behaviour (milestone 3): when the wheels lock they lock once … */
    lockTime: number | null;
    /** … and never release while moving (chatter), … */
    lockReleases: number;
    /** … the deceleration on sliding friction is smooth, … */
    lockedDecelRipple: number;
    /** … and the car springs back a few centimetres and comes to rest on the brake. */
    restSpeed: number;
    settledSpeed: number;
    /** The same stop with the anti-lock assist enabled (ADR-0013), m. */
    brakingDistanceAbs: number;
  };
  /** Standstill: at rest on flat ground and parked on slopes. */
  parked: ParkedResults;
  /**
   * Timestep sweep: the skidpad, a locked-wheel stop and a parked hold at
   * 250 to 2000 Hz internally and 30 to 240 Hz host steps, against the
   * reference cell the other scenarios run at.
   */
  timestepSweep: TimestepSweepSummary;
  /**
   * Step steer after ISO 7401 (milestone 6): 80 km/h, a step to 4 m/s² of
   * lateral acceleration, the yaw-rate response.
   */
  stepSteer: StepSteerSummary;
  /**
   * Double lane change after ISO 3888-1 (milestone 6): one attempt per
   * entry speed and the highest that kept every wheel between the cones.
   */
  laneChange: LaneChangeSummary;
  /**
   * On-centre weave after ISO 13674-1: 100 km/h, 0.2 Hz, sized for 0.2 g,
   * with Norman's steering-feel numbers (driver torque includes the
   * device's column friction and damping).
   */
  weave: WeaveSummary;
  /**
   * Coast-down from 80 mph in neutral, fitted as `F = A + B·v + C·v²` like
   * EPA's road-load targets (compared with real cars in `epaRoadLoad.ts`).
   */
  coastDown: CoastDownResult;
  /**
   * Sine with dwell after FMVSS 126, on the road cars only (the kart and
   * the open-wheeler are outside the regulation): as the preset ships, and
   * with stability control on as the test requires.
   */
  sineWithDwell?: { asShipped: SineWithDwellSummary; escOn: SineWithDwellSummary };
  /**
   * The 100–0 km/h stop on other surfaces of the reference table
   * (ADR-0014), locked wheels and with the ABS.
   */
  surfaces: Record<string, SurfaceBraking>;
  /** State hash after a fixed scripted drive. Any physics change moves it. */
  scriptedDriveHash: string;
}

export interface StepSteerSummary {
  steerAngle: number;
  yawRate: number;
  yawRateGain: number;
  yawRateOvershoot: number;
  yawRateResponseTime: number | null;
  latAccel: number;
  latAccelResponseTime: number | null;
  bodySlipAngle: number;
  roll: number;
  completed: boolean;
}

export interface LaneChangeSummary {
  /** Highest entry speed that passed, m/s; `null` when none did. */
  maxPassingSpeed: number | null;
  attempts: Array<
    Pick<
      LaneChangeAttempt,
      "entrySpeed" | "passed" | "coneOverlap" | "maxLatAccel" | "maxYawRate" | "maxBodySlipAngle"
    >
  >;
}

export interface SurfaceBraking {
  /** Grip scale of the surface. */
  grip: number;
  /** 100–0 km/h braking distance with locked wheels, m. */
  brakingDistance: number;
  /** The same stop with the ABS, m. */
  brakingDistanceAbs: number;
  /** The wheels locked once and stayed locked; the car came to rest within 1 mm/s. */
  cleanStop: boolean;
  /** The car swapped ends during the stop (rear-only brakes on a slippery surface). */
  spun: boolean;
}

/** Surfaces the braking comparison runs on, besides the reference. */
export const BRAKING_SURFACES: SurfaceId[] = ["asphaltWet", "gravel", "snow", "ice"];

export function runStepSteer(sp: Skidpad, def: VehicleDefinition): StepSteerSummary {
  const r: StepSteerResult = sp.runScenario({ scenario: "stepSteer", definition: def });
  return {
    steerAngle: r.steerAngle,
    yawRate: r.yawRate,
    yawRateGain: r.yawRateGain,
    yawRateOvershoot: r.yawRateOvershoot,
    yawRateResponseTime: r.yawRateResponseTime,
    latAccel: r.latAccel,
    latAccelResponseTime: r.latAccelResponseTime,
    bodySlipAngle: r.bodySlipAngle,
    roll: r.roll,
    completed: r.completed,
  };
}

export type WeaveSummary = Omit<WeaveResult, "speed">;

/** The presets FMVSS 126 applies to. */
export const SINE_WITH_DWELL_PRESETS: readonly PresetId[] = [
  "hatchbackFwd",
  "sportsRwd",
  "pickup4x4",
  "crossoverEv",
];

/** A sine-with-dwell series without its per-run list; angles in degrees. */
export interface SineWithDwellSummary {
  stabilityControl: boolean;
  amplitudeADeg: number;
  runs: number;
  worstYawRatio1: number;
  worstYawRatio175: number;
  minLateralDisplacement: number;
  /** Smallest hand-wheel amplitude that failed, degrees; null when all passed. */
  firstFailureDeg: number | null;
  passed: boolean;
  completed: boolean;
}

export function runSineWithDwell(
  sp: Skidpad,
  def: VehicleDefinition,
  forceStabilityControl: boolean,
): SineWithDwellSummary {
  const r = sp.runScenario({
    scenario: "sineWithDwell",
    definition: def,
    config: { forceStabilityControl },
  });
  const deg = (x: number) => (x * 180) / Math.PI;
  return {
    stabilityControl: r.stabilityControl,
    amplitudeADeg: deg(r.amplitudeA),
    runs: r.runs.length,
    worstYawRatio1: r.worstYawRatio1,
    worstYawRatio175: r.worstYawRatio175,
    minLateralDisplacement: r.minLateralDisplacement,
    firstFailureDeg: r.firstFailure === null ? null : deg(r.firstFailure),
    passed: r.passed,
    completed: r.completed,
  };
}

export function runWeave(sp: Skidpad, def: VehicleDefinition): WeaveSummary {
  const { speed: _speed, ...rest } = sp.runScenario({ scenario: "weave", definition: def });
  return rest;
}

export function runLaneChange(sp: Skidpad, def: VehicleDefinition): LaneChangeSummary {
  const r = sp.runScenario({ scenario: "doubleLaneChange", definition: def });
  return {
    maxPassingSpeed: r.maxPassingSpeed,
    attempts: r.attempts.map((a) => ({
      entrySpeed: a.entrySpeed,
      passed: a.passed,
      coneOverlap: a.coneOverlap,
      maxLatAccel: a.maxLatAccel,
      maxYawRate: a.maxYawRate,
      maxBodySlipAngle: a.maxBodySlipAngle,
    })),
  };
}

export function runSurfaces(
  sp: Skidpad,
  def: VehicleDefinition,
  withAbs: VehicleDefinition,
): Record<string, SurfaceBraking> {
  const out: Record<string, SurfaceBraking> = {};
  for (const id of BRAKING_SURFACES) {
    const surface = surfaces.find((s) => s.id === id)!;
    // The friction and drag only: the goldens are stops on a smooth
    // surface, and road texture (ADR-0036) is a feel feature.
    const { grip, slideGrip, rollingResistance, drag, lockedDrag } = surface;
    const config = {
      maxAccelTime: 0,
      surface: {
        grip,
        ...(slideGrip !== undefined && { slideGrip }),
        rollingResistance,
        drag,
        ...(lockedDrag !== undefined && { lockedDrag }),
      },
    };
    const locked = sp.runScenario({ scenario: "straightLine", definition: def, config });
    const abs = sp.runScenario({ scenario: "straightLine", definition: withAbs, config });
    out[id] = {
      grip: surface.grip,
      brakingDistance: locked.brakingDistance,
      brakingDistanceAbs: abs.brakingDistance,
      cleanStop: locked.lockReleases === 0 && locked.settledSpeed < 1e-3,
      spun: locked.spun,
    };
  }
  return out;
}

export interface TimestepSweepSummary {
  /** Largest |cell − reference| of the understeer gradient, deg/g. */
  gradientSpreadDegPerG: number;
  /** Largest relative |cell − reference| of the braking distance. */
  brakingDistanceSpread: number;
  allFinite: boolean;
  allHold: boolean;
  cleanStops: boolean;
  stable: boolean;
  /** The cells, `"substep/host"` keyed, with their two headline numbers. */
  cells: Record<string, { gradientDegPerG: number; brakingDistance: number }>;
}

export function runTimestepSweep(sp: Skidpad, def: VehicleDefinition): TimestepSweepSummary {
  const r = sp.runScenario({ scenario: "timestepSweep", definition: def });
  const cells: TimestepSweepSummary["cells"] = {};
  for (const c of r.cells as SweepCell[]) {
    cells[`${c.substepRateHz}/${c.hostRateHz}`] = {
      gradientDegPerG: c.gradientDegPerG,
      brakingDistance: c.brakingDistance,
    };
  }
  return {
    gradientSpreadDegPerG: r.gradientSpreadDegPerG,
    brakingDistanceSpread: r.brakingDistanceSpread,
    allFinite: r.allFinite,
    allHold: r.allHold,
    cleanStops: r.cleanStops,
    stable: r.stable,
    cells,
  };
}

export interface ValidationReport {
  coreVersion: string;
  mathSelftestHash: string;
  vehicles: Record<string, VehicleResults>;
}

/** A deterministic scripted drive used both for regression and determinism. */
export function scriptedDriveHash(sp: Skidpad, def: VehicleDefinition, steps = 1800): string {
  const w = sp.createWorld(1);
  const i = w.addVehicle(def);
  for (let k = 0; k < steps; k++) {
    const t = k / 60;
    // Basic arithmetic only (no Math.sin): the hash must match across engines.
    w.setInput(i, {
      steer: 0.5 * smoothWave(k, 540),
      throttle: t < 20 ? 0.8 : 0,
      brake: t >= 20 && t < 26 ? 0.9 : 0,
      handbrake: t >= 27 ? 1 : 0,
    });
    w.step(1 / 60);
  }
  const h = w.stateHash(i);
  w.free();
  return h;
}

/** A copy of `def` with the anti-lock assist switched on or off. */
function withAbsEnabled(def: VehicleDefinition, enabled: boolean): VehicleDefinition {
  const out = structuredClone(def) as VehicleDefinition & {
    assists?: Partial<VehicleDefinition["assists"]>;
  };
  out.assists = {
    ...(out.assists ?? {}),
    abs: { ...(out.assists?.abs ?? {}), enabled },
  } as VehicleDefinition["assists"];
  return out;
}

export function runAll(sp: Skidpad, ids: PresetId[] = presetIds): ValidationReport {
  const vehicles: Record<string, VehicleResults> = {};
  for (const id of ids) {
    const def = sp.completeDefinition(preset(id));
    const understeer = sp.runScenario({ scenario: "understeerGradient", definition: def });
    // The locked-wheel stop and the same stop with the anti-lock assist on,
    // whatever the preset ships with (presets leave `assists` at the core
    // defaults, so the block may be absent).
    const noAbs = withAbsEnabled(def, false);
    const withAbs = withAbsEnabled(def, true);
    const sl = sp.runScenario({ scenario: "straightLine", definition: noAbs });
    const slAbs = sp.runScenario({
      scenario: "straightLine",
      definition: withAbs,
      config: { maxAccelTime: 0 },
    });
    const single = structuredClone(def);
    single.simulation.model = "singleTrack";
    const understeerSingle = sp.runScenario({
      scenario: "understeerGradient",
      definition: single,
    });
    vehicles[id] = {
      model: def.simulation.model,
      understeer,
      understeerSingleTrack: { gradientDegPerG: understeerSingle.gradientDegPerG },
      straightLine: {
        accelTime: sl.accelTime,
        quarterMileTime: sl.quarterMileTime,
        brakingDistance: sl.brakingDistance,
        meanDeceleration: sl.meanDeceleration,
        wheelLocked: sl.wheelLocked,
        lockTime: sl.lockTime,
        lockReleases: sl.lockReleases,
        lockedDecelRipple: sl.lockedDecelRipple,
        restSpeed: sl.restSpeed,
        settledSpeed: sl.settledSpeed,
        brakingDistanceAbs: slAbs.brakingDistance,
      },
      parked: runParked(sp, def),
      timestepSweep: runTimestepSweep(sp, def),
      stepSteer: runStepSteer(sp, def),
      laneChange: runLaneChange(sp, def),
      weave: runWeave(sp, def),
      coastDown: sp.runScenario({ scenario: "coastDown", definition: def }),
      ...(SINE_WITH_DWELL_PRESETS.includes(id) && {
        sineWithDwell: {
          asShipped: runSineWithDwell(sp, def, false),
          escOn: runSineWithDwell(sp, def, true),
        },
      }),
      surfaces: runSurfaces(sp, noAbs, withAbs),
      scriptedDriveHash: scriptedDriveHash(sp, def),
    };
  }
  return { coreVersion: sp.version, mathSelftestHash: sp.mathSelftestHash(), vehicles };
}

export interface Tolerance {
  /** Relative tolerance for scalar results. */
  rel: number;
  /** Absolute floor for values near zero. */
  abs: number;
}

export interface Difference {
  path: string;
  golden: unknown;
  current: unknown;
}

/** Compare a report against a golden one. Hashes must match exactly. */
export function compare(
  golden: ValidationReport,
  current: ValidationReport,
  tol: Tolerance,
): Difference[] {
  const diffs: Difference[] = [];
  const walk = (path: string, g: unknown, c: unknown): void => {
    if (typeof g === "number" && typeof c === "number") {
      const d = Math.abs(g - c);
      if (d > tol.abs && d > tol.rel * Math.abs(g)) diffs.push({ path, golden: g, current: c });
      return;
    }
    if (typeof g === "string" || typeof g === "boolean" || g === null || c === null) {
      if (g !== c) diffs.push({ path, golden: g, current: c });
      return;
    }
    if (Array.isArray(g) && Array.isArray(c)) {
      if (g.length !== c.length) {
        diffs.push({ path: `${path}.length`, golden: g.length, current: c.length });
        return;
      }
      g.forEach((v, i) => walk(`${path}[${i}]`, v, c[i]));
      return;
    }
    if (typeof g === "object" && typeof c === "object" && g && c) {
      const keys = new Set([...Object.keys(g), ...Object.keys(c)]);
      for (const k of keys) {
        if (k === "coreVersion") continue;
        walk(
          path ? `${path}.${k}` : k,
          (g as Record<string, unknown>)[k],
          (c as Record<string, unknown>)[k],
        );
      }
      return;
    }
    if (g !== c) diffs.push({ path, golden: g, current: c });
  };
  walk("", golden, current);
  return diffs;
}

export const DEFAULT_TOLERANCE: Tolerance = { rel: 0.02, abs: 1e-4 };
