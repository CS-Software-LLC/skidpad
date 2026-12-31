/**
 * Force feedback: the core's `SteeringTorque` (N·m at the hand wheel, in the
 * sign of the steer input) plus the definition's column friction and
 * damping, scaled for a device and handed to a sink. Sinks are per device
 * class; this module has the device-independent parts and a torque-to-rumble
 * fallback for gamepads.
 */

/** One frame of force feedback, in physical units. */
export interface FfbFrame {
  /** Torque at the hand wheel, N·m, positive turning the wheel right. */
  torque: number;
  /** Damping to apply at the device, N·m per rad/s of wheel rate. */
  damping: number;
  /** Friction to apply at the device, N·m. */
  friction: number;
  /**
   * Friction of the parked tires' contact patches at the hand wheel, N·m
   * (ADR-0039): the parking twist, sent as wheel friction instead of
   * motor torque because the device runs friction itself, without the
   * host step's delay that makes a stiff spring in the torque oscillate.
   * A physical torque, so a sink scales it like the motor torque, not by
   * its column scale. Zero or absent without the twist.
   */
  twistFriction?: number | undefined;
  /**
   * Hand-wheel angle, rad, positive right, when a wheel is the input. The
   * scaler's runaway guard needs it; without it the guard is off.
   */
  wheelAngle?: number | undefined;
  /**
   * The host step's torque in equal slices of time, oldest first, N·m
   * (ADR-0032), for a sink that plays it out faster than the host rate.
   */
  samples?: readonly number[] | undefined;
  /**
   * The car's speed, m/s, for a sink that eases the torque off as the car
   * stops (`softenAtStandstill`). Absent, the torque is never eased off.
   */
  speed?: number | undefined;
}

/** A device that reproduces the frame. */
export interface FfbSink {
  readonly name: string;
  readonly connected: boolean;
  /** Torque the device reaches at full output, N·m (a guess for rumble). */
  readonly maxTorque: number;
  /** The sink's scaler, for the setup panel's graph and statistics. */
  readonly scaler?: FfbScaler;
  /** Deliver a frame; `dt` is the host step. May be asynchronous. */
  update(frame: FfbFrame, dt: number): void | Promise<void>;
  /** Zero the output and release the device. */
  stop(): void | Promise<void>;
}

/**
 * Read the frame from the core's telemetry and the definition. The torque
 * is `SteeringTorqueMean`, the mean over the host step's substeps (ADR-0031):
 * the last substep's `SteeringTorque` sampled once per host step aliases
 * anything faster than half the host rate into random steps. The parking
 * twist's share (`SteerTwist`) comes out of the torque and its slices and
 * goes to the device as friction (`SteerTwistFriction`, ADR-0039).
 */
export function ffbFrameFromTelemetry(
  read: (channel: string) => number,
  steering: { columnFriction: number; columnDamping: number },
  wheelAngleDeg?: number,
): FfbFrame {
  // The core's speed-sensitive damping (ADR-0033), when it reports it.
  const damping = read("ColumnDamping");
  // Absent on a core without the parking twist: read as zero.
  const orZero = (x: number): number => (Number.isFinite(x) ? x : 0);
  const twist = orZero(read("SteerTwist"));
  const speed = read("Speed");
  return {
    torque: read("SteeringTorqueMean") - twist,
    damping: Number.isFinite(damping) ? damping : steering.columnDamping,
    friction: steering.columnFriction,
    twistFriction: orZero(read("SteerTwistFriction")),
    wheelAngle: wheelAngleDeg === undefined ? undefined : (wheelAngleDeg * Math.PI) / 180,
    samples: TORQUE_SLICES.map((c) => read(c) - twist),
    speed: Number.isFinite(speed) ? Math.abs(speed) : undefined,
  };
}

/** Share of the motor's torque left when the car stands still (ADR-0060). */
export const STANDSTILL_FORCE = 0.2;
/** Speed from which the torque is whole again, m/s (18 km/h). */
export const STANDSTILL_FADE_END = 5;

/**
 * The frame with its motor torque eased down to `share` of itself at a
 * standstill, back to all of it at `STANDSTILL_FADE_END` with no corner at
 * either end (ADR-0060). A stopped car's tires hold whatever force they
 * stopped with, and a strong wheel turns that into a push with nothing in
 * the picture to explain it. Friction and damping stay as they are: they
 * only resist the hand. The same frame comes back when there is nothing to
 * ease: a `share` of 1, no speed, or a car past the fade.
 */
export function softenAtStandstill(frame: FfbFrame, share = STANDSTILL_FORCE): FfbFrame {
  const { speed } = frame;
  if (speed === undefined || !(share < 1) || !(speed < STANDSTILL_FADE_END)) return frame;
  const u = Math.max(0, speed) / STANDSTILL_FADE_END;
  const low = Math.max(0, share);
  const k = low + (1 - low) * u * u * (3 - 2 * u);
  return { ...frame, torque: k * frame.torque, samples: frame.samples?.map((t) => k * t) };
}

/** The core's `SteeringTorqueSlice*` channels, oldest first. */
export const TORQUE_SLICES = Array.from({ length: 8 }, (_, k) => `SteeringTorqueSlice${k}`);

/**
 * Plays a host step's torque slices out between host steps, one step
 * behind, with linear interpolation: the step that just ended is replayed
 * over the next `dt`, starting from the previous step's last slice, so the
 * output is continuous and the wheel never sees the 60 Hz staircase. The
 * pattern of iRacing's 360 Hz mode, which costs one host step of delay.
 */
export class TorquePlayout {
  private points: number[] = [0];
  private start = 0;
  private span = 0;

  /** A new step's slices arrived at `now` (s); they play over the next `dt`. */
  push(samples: readonly number[], dt: number, now: number): void {
    const last = this.points.at(-1) ?? 0;
    this.points = [last, ...samples];
    this.start = now;
    this.span = dt;
  }

  /** The torque at `now`, N·m: held at the last slice past the step's end. */
  at(now: number): number {
    const p = this.points;
    if (p.length < 2 || !(this.span > 0)) return p.at(-1) ?? 0;
    const u = Math.max(0, Math.min(1, (now - this.start) / this.span)) * (p.length - 1);
    const i = Math.min(Math.floor(u), p.length - 2);
    return p[i]! + (u - i) * (p[i + 1]! - p[i]!);
  }

  reset(): void {
    this.points = [0];
    this.span = 0;
  }
}

/**
 * The largest |torque| over a rolling window (default the last 60 s), kept
 * in one-second buckets so it costs a few numbers however fast it is fed.
 * Time is the sum of the `dt`s it is given, so it follows the simulation,
 * not the wall clock.
 */
export class TorquePeak {
  readonly window: number;
  readonly bucket: number;
  private buckets: number[] = [];
  private current = 0;
  private filled = 0;
  private covered = 0;

  constructor(window = 60, bucket = 1) {
    this.window = Math.max(window, bucket);
    this.bucket = bucket;
  }

  add(torque: number, dt: number): void {
    if (!(dt > 0) || !Number.isFinite(torque)) return;
    this.current = Math.max(this.current, Math.abs(torque));
    this.filled += dt;
    this.covered = Math.min(this.window, this.covered + dt);
    while (this.filled >= this.bucket) {
      this.buckets.push(this.current);
      this.current = 0;
      this.filled -= this.bucket;
      const keep = Math.round(this.window / this.bucket);
      if (this.buckets.length > keep) this.buckets.splice(0, this.buckets.length - keep);
    }
  }

  /** Largest |torque| in the window, N·m. */
  get peak(): number {
    return this.buckets.reduce((a, b) => Math.max(a, b), this.current);
  }

  /** Seconds of torque the window holds, up to `window`. */
  get seconds(): number {
    return this.covered;
  }

  reset(): void {
    this.buckets = [];
    this.current = 0;
    this.filled = 0;
    this.covered = 0;
  }
}

/** Least driving the Auto gain needs before it trusts the peak, s. */
export const AUTO_GAIN_MIN_SECONDS = 10;
/** Range the Auto gain is held to. */
export const AUTO_GAIN_MIN = 0.05;
export const AUTO_GAIN_MAX = 2;

/**
 * The gain that puts the car's recent peak torque at `headroom` of the
 * rim's limit (iRacing's "auto" strength): `headroom × rimLimit / carPeak`,
 * held to `AUTO_GAIN_MIN … AUTO_GAIN_MAX`. Undefined until the window has
 * `AUTO_GAIN_MIN_SECONDS` of driving with some torque in it.
 */
export function autoGain(
  carPeak: number,
  seconds: number,
  rimLimit: number,
  headroom = 0.9,
): number | undefined {
  if (!(seconds >= AUTO_GAIN_MIN_SECONDS) || !(carPeak > 0.05) || !(rimLimit > 0)) {
    return undefined;
  }
  const g = (headroom * rimLimit) / carPeak;
  return Math.max(AUTO_GAIN_MIN, Math.min(AUTO_GAIN_MAX, g));
}

/**
 * Torque at the rim from which the runaway guard counts the wheel as pushed,
 * N·m, or 5 % of full output if that is less: 5 % of the 4.4 N·m a G PRO
 * gives at 40 %, so a higher limit does not make the guard less sensitive
 * (ADR-0050).
 */
const RUNAWAY_TORQUE = 0.22;

export interface FfbScalerOptions {
  /**
   * Overall gain on the torque, rim N·m per car N·m (default 0.5); 1 is
   * the car's torque at true scale.
   */
  gain?: number;
  /** Torque that maps to full device output, N·m. */
  maxTorque?: number;
  /** First-order smoothing time constant, s (0 for none). */
  smoothing?: number;
  /** Flip the sign for a device wired the other way round. */
  invert?: boolean;
  /** Largest output magnitude, 0 … 1 (default 1). */
  limit?: number;
  /**
   * Fastest change of the output, full scale per second (default 5: zero to
   * full in 0.2 s), so no frame can snap the wheel. `Infinity` turns it off.
   */
  slewRate?: number;
  /**
   * Runaway guard: hand-wheel speed away from the centre, rad/s, above which
   * a wheel that is also being pushed is taken as running away (default 10,
   * about 570°/s), and how long it must last, s (default 0.1).
   */
  runawayRate?: number;
  runawayTime?: number;
  /**
   * Road detail (ADR-0036): gain on the part of the torque faster than
   * `detailCutoff`, on top of `gain` (default 1, the torque as the model
   * gives it). Above 1 the road texture and kerbs come through stronger
   * without making the steering itself heavier; 0 removes them.
   */
  detail?: number;
  /** Corner of the first-order split between steering and detail, Hz (default 10). */
  detailCutoff?: number;
}

/**
 * Scales physical torque to the device's −1 … 1 output with smoothing, a
 * rate limit and clipping statistics, so a setup panel can show how much of
 * the signal the device cannot reproduce.
 *
 * Safety: a force-feedback wheel is a motor that can spin faster than a
 * hand can follow. Defaults are conservative, and the runaway guard latches
 * the output at zero when the wheel races away from the centre under force,
 * which is what a sign error or a violent spin looks like, until `rearm()`.
 */
export class FfbScaler {
  gain: number;
  maxTorque: number;
  smoothing: number;
  invert: boolean;
  limit: number;
  slewRate: number;
  runawayRate: number;
  runawayTime: number;
  detail: number;
  detailCutoff: number;
  /** Last normalised output. */
  output = 0;
  /** Last requested torque at the rim, gain × car torque, N·m (before clipping). */
  requested = 0;
  /** Whether the last request was past the limit. */
  lastClipped = false;
  /** Largest |requested| since the last `resetStats()`, N·m. */
  peak = 0;
  /** The car's torque (before the gain) over the last minute, for `autoGain`. */
  readonly carPeak = new TorquePeak();
  private clipped = 0;
  private frames = 0;
  private lastAngle: number | undefined;
  private runawayFor = 0;
  private trippedReason: string | undefined;
  /** The torque below `detailCutoff`, N·m. */
  private slow = 0;

  constructor(options: FfbScalerOptions = {}) {
    this.gain = options.gain ?? 0.5;
    this.maxTorque = options.maxTorque ?? 8;
    this.smoothing = options.smoothing ?? 0.01;
    this.invert = options.invert ?? false;
    this.limit = options.limit ?? 1;
    this.slewRate = options.slewRate ?? 5;
    this.runawayRate = options.runawayRate ?? 10;
    this.runawayTime = options.runawayTime ?? 0.1;
    this.detail = options.detail ?? 1;
    this.detailCutoff = options.detailCutoff ?? 10;
  }

  /** Why the runaway guard cut the output, or undefined while it has not. */
  get tripped(): string | undefined {
    return this.trippedReason;
  }

  /** Clear the runaway guard; the output ramps back up at the slew rate. */
  rearm(): void {
    this.trippedReason = undefined;
    this.runawayFor = 0;
    this.lastAngle = undefined;
  }

  /**
   * Normalised output in −1 … 1 for a torque in N·m; `wheelAngle` (rad,
   * positive right) feeds the runaway guard.
   */
  scale(torque: number, dt: number, wheelAngle?: number): number {
    this.watch(dt, wheelAngle);
    return this.shape(torque, dt);
  }

  /**
   * Feed the runaway guard the hand-wheel angle (rad) once per host step,
   * for a sink that shapes the torque on its own faster timer.
   */
  watch(dt: number, wheelAngle?: number): void {
    this.watchRunaway(dt, wheelAngle);
  }

  /**
   * Normalised output for a torque, without touching the runaway guard
   * (see `watch`): gain, clipping, smoothing and the slew limit.
   */
  shape(torque: number, dt: number): number {
    // Road detail: split the torque at `detailCutoff` and scale the fast
    // part. At a detail of 1 the slow part just follows the torque, so
    // turning the detail up never starts with a jump.
    let t = torque;
    if (this.detail !== 1 && dt > 0 && this.detailCutoff > 0) {
      this.slow += (torque - this.slow) * (1 - Math.exp(-2 * Math.PI * this.detailCutoff * dt));
      t = this.slow + Math.max(0, this.detail) * (torque - this.slow);
    } else {
      this.slow = torque;
    }
    this.carPeak.add(t, dt);
    this.requested = this.gain * t;
    this.peak = Math.max(this.peak, Math.abs(this.requested));
    const raw = this.requested / Math.max(this.maxTorque, 1e-6);
    const limit = Math.max(0, Math.min(1, this.limit));
    const target = Math.max(-limit, Math.min(limit, raw)) * (this.invert ? -1 : 1);
    this.frames++;
    this.lastClipped = Math.abs(raw) > limit;
    if (this.lastClipped) this.clipped++;
    if (this.trippedReason !== undefined) {
      this.output = 0;
      return 0;
    }
    let step = target - this.output;
    if (this.smoothing > 0 && dt > 0) step *= Math.min(1, dt / this.smoothing);
    if (dt > 0 && Number.isFinite(this.slewRate)) {
      const max = this.slewRate * dt;
      step = Math.max(-max, Math.min(max, step));
    }
    this.output += step;
    return this.output;
  }

  /**
   * Trip when the wheel moves away from the centre faster than
   * `runawayRate` for `runawayTime` while the output is pushing. The test
   * ignores the output's sign, so it also catches a device whose sign is
   * the other way round.
   */
  private watchRunaway(dt: number, angle: number | undefined): void {
    if (angle === undefined || !Number.isFinite(angle) || dt <= 0) {
      this.lastAngle = undefined;
      return;
    }
    const last = this.lastAngle;
    this.lastAngle = angle;
    if (last === undefined || this.trippedReason !== undefined) return;
    const rate = (angle - last) / dt;
    const outward = rate * angle > 0;
    const pushed = Math.min(0.05, RUNAWAY_TORQUE / Math.max(this.maxTorque, 1e-6));
    if (outward && Math.abs(rate) > this.runawayRate && Math.abs(this.output) > pushed) {
      this.runawayFor += dt;
      if (this.runawayFor >= this.runawayTime) {
        this.trippedReason = `wheel ran away at ${Math.round((Math.abs(rate) * 180) / Math.PI)}°/s under force`;
      }
    } else {
      this.runawayFor = 0;
    }
  }

  /** The rim's torque limit, N·m: `maxTorque × limit`. */
  get rimLimit(): number {
    return Math.max(this.maxTorque, 0) * Math.max(0, Math.min(1, this.limit));
  }

  /**
   * The gain that puts the last minute's peak car torque just under the
   * rim's limit (see `autoGain`), or undefined before there is enough
   * driving to go on. It does not set the gain.
   */
  autoGain(headroom = 0.9): number | undefined {
    return autoGain(this.carPeak.peak, this.carPeak.seconds, this.rimLimit, headroom);
  }

  /**
   * Torque the output asks of the device, N·m in the sign of the request
   * (the output with `invert` undone, times `maxTorque`).
   */
  get sent(): number {
    return this.output * (this.invert ? -1 : 1) * this.maxTorque;
  }

  /** Fraction of frames that hit the device's limit since the last reset. */
  get clipFraction(): number {
    return this.frames > 0 ? this.clipped / this.frames : 0;
  }

  /** Clear the clip fraction and the peak (the sandbox does it each lap). */
  resetStats(): void {
    this.clipped = 0;
    this.frames = 0;
    this.peak = 0;
    this.carPeak.reset();
  }
}

/** The vibration actuator of a gamepad, as the Gamepad API exposes it. */
export interface RumbleActuatorLike {
  playEffect(
    type: "dual-rumble",
    params: {
      duration: number;
      startDelay?: number;
      strongMagnitude: number;
      weakMagnitude: number;
    },
  ): Promise<unknown>;
  reset?(): Promise<unknown>;
}

/** How long one rumble effect plays, s. It ends by itself if updates stop. */
const RUMBLE_DURATION = 0.2;
/** A held level is sent again this long after the last send, s, before it runs out. */
const RUMBLE_RENEW = 0.1;
/** Least time between sends, s, so a changing torque does not flood a Bluetooth pad. */
const RUMBLE_MIN_INTERVAL = 0.03;
/** Change of level worth sending early, and the level below which the motor is off. */
const RUMBLE_STEP = 0.03;

/**
 * Torque to rumble: the fallback for gamepads, torque magnitude on the strong
 * motor. Nothing like a wheel, but the grip limit is felt as the torque
 * drops off. The definition's column friction is left out: it is a constant,
 * which a motor could only turn into a hum that never stops.
 */
export class GamepadRumbleSink implements FfbSink {
  readonly name = "gamepad rumble";
  readonly maxTorque = 6;
  // Rumble cannot move anything, so full gain and no rate limit.
  readonly scaler = new FfbScaler({
    maxTorque: 6,
    smoothing: 0.05,
    gain: 1,
    slewRate: Infinity,
  });
  /** The level last sent; 0 while the motor is off. */
  private last = 0;
  /** Time since the last send, s. */
  private since = Infinity;

  constructor(private readonly actuator: () => RumbleActuatorLike | undefined) {}

  get connected(): boolean {
    return this.actuator() !== undefined;
  }

  async update(frame: FfbFrame, dt: number): Promise<void> {
    const act = this.actuator();
    if (!act) return;
    const wanted = Math.abs(this.scaler.scale(frame.torque, dt));
    const level = wanted < RUMBLE_STEP ? 0 : wanted;
    this.since += dt;
    if (level === 0 && this.last === 0) return;
    if (this.since < RUMBLE_MIN_INTERVAL) return;
    const moved = level === 0 || Math.abs(level - this.last) >= RUMBLE_STEP;
    if (!moved && this.since < RUMBLE_RENEW) return;
    this.last = level;
    this.since = 0;
    try {
      await act.playEffect("dual-rumble", {
        duration: RUMBLE_DURATION * 1000,
        strongMagnitude: level,
        weakMagnitude: 0,
      });
    } catch {
      // A pad unplugged mid-effect, or one that cannot do dual rumble.
    }
  }

  async stop(): Promise<void> {
    const act = this.actuator();
    this.last = 0;
    this.since = Infinity;
    try {
      await act?.reset?.();
    } catch {
      // The pad is gone, and its effect with it.
    }
  }
}
