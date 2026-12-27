/**
 * How hard a wheel may push (ADR-0050): the force limit, gain and slew that
 * go together at a chosen strength.
 */
import { DIRECT_DRIVE_SCALER, type WheelModel } from "./webHidSink.js";

/** Strength every wheel gets unless it is known to take more: fraction of its peak torque. */
export const STANDARD_STRENGTH = 0.4;
/** The least a driver can choose. */
export const MIN_STRENGTH = 0.1;
/** Gain per unit of strength: 0.5 at the standard 0.4, 0.75 at 0.6, 1.25 at 1. */
const GAIN_PER_STRENGTH = 1.25;
/** Slew of gear and belt wheels, full scales per second (`FfbScaler`'s default). */
const GEAR_SLEW = 5;
/** Least power assist at speed for a car to go above the standard strength. */
export const MIN_ASSIST_FOR_STRENGTH = 0.5;
/** Longest host step for a car to go above the standard strength, s (200 Hz). */
export const MAX_STEP_FOR_STRENGTH = 1 / 200;

/** The steering fields {@link wheelForce} reads, as in a vehicle definition. */
export interface AssistFields {
  powerAssist: number;
  powerAssistAtSpeed: number;
  powerAssistFadeEnd: number;
}

export interface WheelForceOptions {
  /**
   * The driver's choice, as a fraction of the wheel's peak torque, 0.1 … 1.
   * Default: the wheel's own (`WheelModel.strength`). Ignored on a
   * wheel without one.
   */
  strength?: number | undefined;
  /** The car's steering. Without it the strength stays at the standard. */
  steering?: AssistFields | undefined;
  /** The host's step, s. Without it the strength stays at the standard. */
  hostDt?: number | undefined;
}

export interface WheelForce {
  /** The strength in effect, after the caps: the sink's `maxOutput`. */
  maxOutput: number;
  /** The scaler's `gain`. */
  gain: number;
  /** The scaler's `slewRate`, full scales per second. */
  slewRate: number;
  /** Why the strength is below what was asked for, if it is. */
  capped: "light-assist" | "slow-loop" | undefined;
}

/**
 * The force settings for a wheel and a car. A wheel that nobody has driven
 * at more keeps the standard 0.4 of its peak. On one with its own
 * `strength`, gain and limit rise together, so the car's torque clips at the
 * same place, and the slew falls so the force never changes faster in
 * N·m/s than at the standard strength.
 *
 * Above the standard strength a released wheel only settles in the
 * hands-off harness with a car that has power assist and a host loop of
 * 200 Hz or more, so without both the strength is held at the standard.
 */
export function wheelForce(model: WheelModel | undefined, o: WheelForceOptions = {}): WheelForce {
  if (model?.torqueCap !== undefined) return cappedForce(model, model.torqueCap);
  const own = model?.strength;
  const chosen = o.strength !== undefined && Number.isFinite(o.strength) ? o.strength : own;
  let s = own === undefined ? STANDARD_STRENGTH : Math.min(1, Math.max(MIN_STRENGTH, chosen!));
  let capped: WheelForce["capped"];
  if (s > STANDARD_STRENGTH) {
    const st = o.steering;
    const assist = !st ? 0 : st.powerAssistFadeEnd > 0 ? st.powerAssistAtSpeed : st.powerAssist;
    if (!(assist >= MIN_ASSIST_FOR_STRENGTH)) capped = "light-assist";
    else if (!(o.hostDt !== undefined && o.hostDt <= MAX_STEP_FOR_STRENGTH)) capped = "slow-loop";
    if (capped) s = STANDARD_STRENGTH;
  }
  const slew = model?.directDrive ? DIRECT_DRIVE_SCALER.slewRate : GEAR_SLEW;
  return {
    maxOutput: s,
    gain: GAIN_PER_STRENGTH * s,
    slewRate: Math.min(slew, (slew * STANDARD_STRENGTH) / s),
    capped,
  };
}

/** Rim torque the standard gain of 0.5 was set for, N·m: a G PRO at 40 %. */
const STANDARD_TORQUE = 4.4;

/**
 * A wheel held to a fixed torque (ADR-0054): the gain falls with the limit,
 * so the car's torque clips at the same place as on any other wheel.
 */
function cappedForce(model: WheelModel, cap: number): WheelForce {
  const maxOutput = Math.min(STANDARD_STRENGTH, cap / model.peakTorque);
  return {
    maxOutput,
    gain: (GAIN_PER_STRENGTH * STANDARD_STRENGTH * maxOutput * model.peakTorque) / STANDARD_TORQUE,
    slewRate: model.directDrive ? DIRECT_DRIVE_SCALER.slewRate : GEAR_SLEW,
    capped: undefined,
  };
}
