/**
 * A closed force-feedback loop with nobody holding the wheel: a rim with
 * inertia, the firmware's column friction and damper, the wheel's angle
 * read once per host step into the core, the core's torque through the
 * scaler, and the motor holding each output until the next one. Every
 * filter change in the force-feedback path can be checked here for the
 * classic failure of a wheel that oscillates when released, before it
 * reaches a real wheel.
 *
 * The rim is integrated at 1 kHz between host steps:
 * `J·θ̈ = T_motor − c·θ̇ − f·sign(θ̇)` with the friction as a stick-slip
 * Coulomb term, angles positive right like the steer input.
 */
import type { PartialVehicleDefinition, Skidpad, VehicleDefinition, World } from "@skidpad/core";
import {
  FfbScaler,
  TorquePlayout,
  applyDeadzone,
  ffbFrameFromTelemetry,
  softenAtStandstill,
  type FfbScalerOptions,
} from "@skidpad/input";

/**
 * An external host for the harness (ADR-0045): ground with kerbs under the
 * car, cast by a physics engine. `before` and `after` wrap every world step;
 * `release` is called once, as the wheel is let go.
 */
export interface HarnessHost {
  before(): void;
  after(dt: number): void;
  release?(): void;
  free(): void;
}

export interface ReleaseOptions {
  /** Ground under the car; the built-in flat ground when missing. */
  host?: (world: World, car: number, def: VehicleDefinition) => HarnessHost;
  /** Car speed when the wheel is let go, m/s (held with the throttle). */
  speed: number;
  /** Rim angle when released, rad (default 90°). */
  releaseAngle?: number;
  /**
   * Turn the rim by hand from centre to the release angle over this many
   * seconds before letting go (default 0: the car starts with the wheel
   * already there). With the parking twist (ADR-0039) this winds the
   * contact patches up the way a driver does.
   */
  windUp?: number;
  /** Seconds to simulate after the release (default 4). */
  seconds?: number;
  /** Host step, s (default 1/60). */
  hostDt?: number;
  /**
   * Rim inertia with the wheel fitted, kg·m² (default 0.03, the order of a
   * direct-drive base with a 300 mm rim [VERIFY on the G PRO]).
   */
  inertia?: number;
  /** Torque at full output, N·m: peak × maxOutput (default 11 × 0.4). */
  fullScale?: number;
  /** Multiplier on the car's column friction and damping (default 1). */
  columnScale?: number;
  /**
   * The device's end stops, rad either side (default 540°, a 1080° wheel):
   * a stiff spring past them, as the firmware's bump stop.
   */
  endStop?: number;
  /**
   * Play the step's torque slices out at the rim's 1 kHz, one step behind
   * (ADR-0032), instead of holding one value per step.
   */
  playout?: boolean;
  /**
   * Share of the motor's torque left at a standstill (ADR-0060). Default 1,
   * the car's own torque; the sinks ship `STANDSTILL_FORCE`.
   */
  standstillForce?: number;
  /** Scaler options over the defaults (gain, smoothing, slew). */
  scaler?: FfbScalerOptions;
  /**
   * The wheel axis's centre dead zone, a fraction of half the rotation,
   * which is matched to the car's lock (default 0, as the wheel profiles
   * now ship): rim angles inside it read as straight ahead.
   */
  deadzone?: number;
  /**
   * The base's own friction at the rim, N·m (default 0): it is there
   * whatever the gain and the column scale.
   */
  baseFriction?: number;
  /**
   * Age of the rim angle when the host reads it, s (default 0): the
   * browser's gamepad polling and the device's report interval.
   */
  inputDelay?: number;
  /**
   * Time from the host's output to the motor's torque, s (default 0): the
   * report's way to the device and its firmware.
   */
  outputDelay?: number;
}

export interface ReleaseTrace {
  /** Time after the release of each host step, s. */
  time: number[];
  /** Rim angle at each host step, rad. */
  angle: number[];
  /** Rim speed at each host step, rad/s. */
  rate: number[];
  /** The car's yaw rate at each host step, rad/s. */
  yawRate: number[];
}

/**
 * The loop around a Logitech G PRO as `measureLoop()` found it
 * (2026-11-18): the rim's inertia, the base's friction (from the damper
 * measurement, ADR-0032), and the 15 ms from asking for a torque to the
 * page seeing its effect, split as 5 ms of angle age (the page's reading
 * updates at 208 Hz) and 10 ms to the motor.
 */
export const G_PRO_LOOP = {
  inertia: 0.016,
  baseFriction: 0.13,
  inputDelay: 0.005,
  outputDelay: 0.01,
} as const;

/**
 * The sandbox's fast wheel loop for the harness: 240 Hz host steps, each
 * step's mean torque sent as it is (no playout), and 2.5 ms more on the way
 * out, the mean wait for the wheel's reply to the report before (5 ms on a
 * G PRO). Spread after `G_PRO_LOOP`.
 */
export const FAST_WHEEL_LOOP = {
  hostDt: 1 / 240,
  playout: false,
  outputDelay: G_PRO_LOOP.outputDelay + 0.0025,
} as const;

const RIM_DT = 1 / 1000;
/** Bump stop stiffness, N·m/rad, and damping, N·m·s/rad, past the end stop. */
const END_STOP_RATE = 50;
const END_STOP_DAMPING = 1;

/**
 * Bring the car to `speed` in a straight line, then let the wheel go from
 * `releaseAngle` and record the rim.
 */
export function releaseWheel(
  sp: Skidpad,
  partial: PartialVehicleDefinition,
  o: ReleaseOptions,
): ReleaseTrace {
  const def = sp.completeDefinition(partial);
  const hostDt = o.hostDt ?? 1 / 60;
  const lockRad = (def.steering.ratio * def.steering.maxWheelAngleDeg * Math.PI) / 180;
  const world = sp.createWorld(1);
  const car = world.addVehicle(def);
  const host = o.host?.(world, car, def);
  const step = () => {
    host?.before();
    world.step(hostDt);
    host?.after(hostDt);
  };
  // Up to speed with the path follower on a straight line, then hold it
  // with a throttle that only knows the speed error.
  if (o.speed > 0) {
    world.setAi(
      car,
      [
        [0, 0],
        [5000, 0],
      ],
      { maxSpeed: o.speed, closed: false },
    );
    for (let k = 0; k < 60 / hostDt && world.read(car, "Speed") < o.speed - 0.3; k++) {
      step();
    }
    world.clearAi(car);
  }
  const holdThrottle = () =>
    o.speed > 0 ? Math.max(0, Math.min(1, 0.3 + 0.5 * (o.speed - world.read(car, "Speed")))) : 0;

  const scaler = new FfbScaler({ maxTorque: o.fullScale ?? 11 * 0.4, ...o.scaler });
  const inertia = o.inertia ?? 0.03;
  const col = o.columnScale ?? 1;
  let damping = scaler.gain * col * def.steering.columnDamping;
  const base = Math.max(0, o.baseFriction ?? 0);
  let friction = base + scaler.gain * col * def.steering.columnFriction;
  const endStop = o.endStop ?? (540 * Math.PI) / 180;
  const release = o.releaseAngle ?? Math.PI / 2;
  let angle = release;
  let rate = 0;
  const windSteps = Math.round((o.windUp ?? 0) / hostDt);
  for (let k = 1; k <= windSteps; k++) {
    // The hand moves the rim; the motor's torque goes into the hand.
    angle = (release * k) / windSteps;
    world.setInput(car, {
      steer: applyDeadzone(Math.max(-1, Math.min(1, angle / lockRad)), o.deadzone ?? 0),
      throttle: holdThrottle(),
    });
    step();
  }
  let motor = 0;
  // The rim's angle and the scaler's output at each 1 kHz rim step, so
  // either can be read a delay late.
  const inLag = Math.max(0, Math.round((o.inputDelay ?? 0) / RIM_DT));
  const outLag = Math.max(0, Math.round((o.outputDelay ?? 0) / RIM_DT));
  const angles: number[] = [];
  const outputs: number[] = [];
  const lagged = (xs: number[], lag: number, now: number): number =>
    lag === 0 ? now : (xs[xs.length - lag] ?? xs[0] ?? now);
  const playout = new TorquePlayout();
  const trace: ReleaseTrace = { time: [], angle: [], rate: [], yawRate: [] };
  const read = (c: string) => world.read(car, c as "Speed");
  const substeps = Math.max(1, Math.round(hostDt / RIM_DT));
  host?.release?.();
  for (let k = 0; k < (o.seconds ?? 4) / hostDt; k++) {
    // The host reads the wheel, steps the car and updates the motor.
    const seen = lagged(angles, inLag, angle);
    world.setInput(car, {
      steer: applyDeadzone(Math.max(-1, Math.min(1, seen / lockRad)), o.deadzone ?? 0),
      throttle: holdThrottle(),
    });
    step();
    const frame = softenAtStandstill(
      ffbFrameFromTelemetry(read, def.steering, (seen * 180) / Math.PI),
      o.standstillForce ?? 1,
    );
    // The firmware damper follows the car's (speed-sensitive) column damping.
    damping = scaler.gain * col * frame.damping;
    // The parking twist as wheel friction (ADR-0039), a physical torque.
    // The firmware caps it at full output, like the motor.
    friction = Math.min(
      o.fullScale ?? 11 * 0.4,
      base + scaler.gain * (col * frame.friction + (frame.twistFriction ?? 0)),
    );
    if (o.playout) {
      scaler.watch(hostDt, frame.wheelAngle);
      playout.push(frame.samples!, hostDt, k * hostDt);
    } else {
      scaler.scale(frame.torque, hostDt, frame.wheelAngle);
    }
    // The rim between host steps, the motor held or played out.
    const h = hostDt / substeps;
    for (let s = 0; s < substeps; s++) {
      if (o.playout) scaler.shape(playout.at(k * hostDt + s * h), h);
      motor = lagged(outputs, outLag, scaler.sent);
      outputs.push(scaler.sent);
      angles.push(angle);
      if (outputs.length > outLag + 1) outputs.shift();
      if (angles.length > inLag + 1) angles.shift();
      // Past the end stop, a stiff damped spring.
      const over = Math.abs(angle) - endStop;
      const stop =
        over > 0 ? -Math.sign(angle) * END_STOP_RATE * over - END_STOP_DAMPING * rate : 0;
      let v = rate + (h * (motor + stop - damping * rate)) / inertia;
      const stick = (h * friction) / inertia;
      v = Math.abs(v) <= stick ? 0 : v - Math.sign(v) * stick;
      rate = v;
      angle += h * rate;
    }
    trace.yawRate.push(world.read(car, "YawRate"));
    trace.time.push((k + 1) * hostDt);
    trace.angle.push(angle);
    trace.rate.push(rate);
  }
  host?.free();
  world.free();
  return trace;
}

/**
 * The successive peaks of |angle| between zero crossings (one per half
 * cycle); a release that settles has them shrinking.
 */
export function halfCyclePeaks(angle: readonly number[]): number[] {
  const peaks: number[] = [];
  let peak = 0;
  let sign = Math.sign(angle[0] ?? 0);
  for (const a of angle) {
    const s = Math.sign(a);
    if (s !== 0 && sign !== 0 && s !== sign) {
      peaks.push(peak);
      peak = 0;
    }
    if (s !== 0) sign = s;
    peak = Math.max(peak, Math.abs(a));
  }
  peaks.push(peak);
  return peaks;
}

/** How a release ended: settled, still moving, or swinging wider each half cycle. */
export type ReleaseVerdict = "settled" | "moving" | "growing";

/**
 * A release grows when any half-cycle peak above `floor` (rad, default
 * half a degree) exceeds the one before by more than 2 %, and has settled
 * when the rim is at rest at the end. Below the floor a swing is the rim
 * finding its rest against the friction, not an oscillation.
 */
export function releaseVerdict(trace: ReleaseTrace, floor = (0.5 * Math.PI) / 180): ReleaseVerdict {
  const p = halfCyclePeaks(trace.angle);
  if (p.some((x, i) => i > 0 && x > floor && x > 1.02 * p[i - 1]!)) return "growing";
  return Math.abs(trace.rate.at(-1) ?? 0) < 0.05 ? "settled" : "moving";
}
