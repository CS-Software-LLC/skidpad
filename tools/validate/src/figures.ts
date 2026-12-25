// Checks for cars from figures (ADR-0047), ported from Contact Patch's
// FiguresTests.cpp: the figures a spec sheet prints, random figures inside
// a class's limits, and a scripted drive through three manoeuvres that
// reports whether the divergence guard ever fired.
import type { Skidpad, VehicleDefinition, VehicleInput } from "@skidpad/core";
import {
  classFigureLimits,
  classFigures,
  DRIVE_LAYOUTS,
  NUMERIC_FIGURES,
  TIRE_TYPES,
  type PresetId,
  type VehicleFigures,
} from "@skidpad/presets";

function roundTo(v: number, step: number): number {
  return Math.round(v / step) * step;
}

/**
 * A class's figures as a spec sheet prints them: mass to 10 kg, shares to
 * 1 %, lengths to 1 cm, power to 1 kW, engine speed to 100 rpm.
 */
export function publishedFigures(sp: Skidpad, id: PresetId): VehicleFigures {
  const f = classFigures(sp, id);
  return {
    ...f,
    mass: roundTo(f.mass, 10),
    frontWeightShare: roundTo(f.frontWeightShare, 0.01),
    wheelbase: roundTo(f.wheelbase, 0.01),
    trackWidth: roundTo(f.trackWidth, 0.01),
    bodyLength: roundTo(f.bodyLength, 0.01),
    bodyWidth: roundTo(f.bodyWidth, 0.01),
    bodyHeight: roundTo(f.bodyHeight, 0.01),
    peakPower: roundTo(f.peakPower, 1000),
    peakPowerRpm: roundTo(f.peakPowerRpm, 100),
    frontWheelRadius: roundTo(f.frontWheelRadius, 0.01),
    rearWheelRadius: roundTo(f.rearWheelRadius, 0.01),
  };
}

/** splitmix64: the same sequence on every platform. */
export class Rng {
  private state: bigint;
  constructor(seed: number | bigint) {
    this.state = BigInt.asUintN(64, BigInt(seed));
  }
  next(): bigint {
    this.state = BigInt.asUintN(64, this.state + 0x9e3779b97f4a7c15n);
    let z = this.state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }
  uniform(lo: number, hi: number): number {
    return lo + (hi - lo) * Number(this.next() >> 11n) * (1 / 9007199254740992);
  }
  pick<T>(items: readonly T[]): T {
    return items[Number(this.next() % BigInt(items.length))]!;
  }
}

/** Random figures inside a class's limits, every choice the class offers equally likely. */
export function randomFigures(sp: Skidpad, id: PresetId, rng: Rng): VehicleFigures {
  const lim = classFigureLimits(sp, id);
  const f = classFigures(sp, id);
  for (const key of NUMERIC_FIGURES) {
    if (key === "frontalArea") continue;
    f[key] = rng.uniform(lim[key][0], lim[key][1]);
  }
  f.frontalArea = rng.pick([0, 1]) === 0 ? 0 : rng.uniform(lim.frontalArea[0], lim.frontalArea[1]);
  f.drive = rng.pick(DRIVE_LAYOUTS.filter((d) => lim.drive.includes(d)));
  f.tires = rng.pick(TIRE_TYPES.filter((t) => lim.tires.includes(t)));
  f.gearbox = rng.pick(["automatic", "manual"] as const);
  return f;
}

export type Manoeuvre = "zeroTo100" | "braking" | "stepSteer";

export interface DriveOutcome {
  /** The divergence guard fired in any manoeuvre. */
  reset: boolean;
  /** Manoeuvres that did not finish, for any reason. */
  failures: Manoeuvre[];
  /** 0–100 km/h time, s; `null` when it did not get there. */
  accelTime: number | null;
}

const HOST_DT = 1 / 240;
const KMH = 1 / 3.6;

/**
 * Drive a definition through three manoeuvres on the builtin flat ground,
 * each on a fresh car after a 1 s settle, at 240 Hz (Contact Patch's rate):
 * 0–100 km/h at full throttle (40 s at most), a full stop from 100 km/h
 * (or from the fastest it got), and a 0.1 s steering step at 80 km/h held
 * for 3 s. A manual gearbox gets a scripted driver that slips the clutch
 * off the line and shifts at 92 % of the redline's road speed, at most every 0.5 s.
 */
export function driveManoeuvres(sp: Skidpad, def: VehicleDefinition): DriveOutcome {
  const out: DriveOutcome = { reset: false, failures: [], accelTime: null };
  const pu = def.drivetrain.powerUnit;
  const manual = def.drivetrain.transmission.mode === "manual";
  const gears = def.drivetrain.transmission.gears.length;
  const redlineRpm =
    pu.kind === "combustion" ? (pu.redlineRpm ?? 0) : pu.kind === "electric" ? (pu.maxRpm ?? 0) : 0;
  const idleRpm = pu.kind === "combustion" ? (pu.idleRpm ?? 0) : 0;
  const redlineRad = (redlineRpm * 2 * Math.PI) / 60;
  const ratios = def.drivetrain.transmission.gears;
  const finalDrive = def.drivetrain.transmission.finalDrive;
  const drivenAxle = def.axles[1]!.driven ? def.axles[1]! : def.axles[0]!;
  const radius =
    drivenAxle.tire.model === "feel"
      ? (drivenAxle.tire.radius ?? 0.31)
      : (drivenAxle.tire.unloadedRadius ?? 0.31);

  for (const m of ["zeroTo100", "braking", "stepSteer"] as const) {
    const w = sp.createWorld(1);
    try {
      const car = w.addVehicle(def);
      let gear = manual ? 1 : 0;
      let t = 0;
      let lastShift = -1;
      const step = (input: Partial<VehicleInput>): void => {
        let clutch = 0;
        if (manual) {
          // Shift on road speed, not engine speed: the engine flares while
          // the clutch is open in a shift. One shift at a time.
          const v = w.read(car, "Speed");
          const gearSpeed = (g: number): number =>
            (redlineRad * radius) / (ratios[g - 1]! * finalDrive);
          const ready = t - lastShift > 0.5;
          if (ready && input.throttle && gear < gears && v > 0.92 * gearSpeed(gear)) {
            gear++;
            lastShift = t;
          } else if (ready && !input.throttle && gear > 1 && v < 0.4 * gearSpeed(gear)) {
            gear--;
            lastShift = t;
          }
          // Off the line: slip the clutch over the first second of drive;
          // braking to a stop: open it near idle so the engine keeps running.
          const rpm = w.read(car, "EngineRpm");
          const launch = input.throttle ? Math.max(0, 1 - t) : 0;
          const stalling = !input.throttle && rpm < 1.2 * idleRpm;
          clutch = stalling ? 1 : launch;
        }
        w.setInput(car, { steer: 0, throttle: 0, brake: 0, handbrake: 0, clutch, gear, ...input });
        w.step(HOST_DT);
        t += HOST_DT;
      };
      const speed = (): number => w.read(car, "Speed");

      for (let k = 0; k < 240; k++) step({ brake: 1 });
      t = 0;
      lastShift = -1;

      if (m === "zeroTo100") {
        for (let k = 0; k < 40 / HOST_DT; k++) {
          step({ throttle: 1 });
          if (speed() >= 100 * KMH) {
            out.accelTime = t;
            break;
          }
        }
        if (out.accelTime === null) out.failures.push(m);
      } else if (m === "braking") {
        let best = 0;
        for (let k = 0; k < 40 / HOST_DT && speed() < 100 * KMH; k++) {
          step({ throttle: 1 });
          best = Math.max(best, speed());
        }
        let stopped = false;
        for (let k = 0; k < 20 / HOST_DT; k++) {
          step({ brake: 1 });
          if (speed() < 0.05) {
            stopped = true;
            break;
          }
        }
        if (!stopped || best < 10) out.failures.push(m);
      } else {
        const target = 80 * KMH;
        let reached = false;
        for (let k = 0; k < 40 / HOST_DT; k++) {
          step({ throttle: 1 });
          if (speed() >= target) {
            reached = true;
            break;
          }
        }
        // Hold the speed with a proportional throttle, then the step.
        const hold = (steer: number, seconds: number): void => {
          for (let k = 0; k < seconds / HOST_DT; k++) {
            const err = target - speed();
            step({
              steer,
              throttle: Math.min(1, Math.max(0, 0.3 + 0.5 * err)),
              brake: err < -2 ? 0.2 : 0,
            });
          }
        };
        hold(0, 1);
        const steps = Math.round(0.1 / HOST_DT);
        for (let k = 1; k <= steps; k++) hold((0.05 * k) / steps, HOST_DT);
        hold(0.05, 3);
        const yaw = w.read(car, "YawRate");
        if (!reached || !Number.isFinite(yaw) || Math.abs(yaw) < 1e-3) out.failures.push(m);
      }
      out.reset = out.reset || w.health(car).recoveries > 0;
    } finally {
      w.free();
    }
  }
  return out;
}
