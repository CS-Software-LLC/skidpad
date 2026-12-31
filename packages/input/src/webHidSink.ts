/**
 * What every force-feedback wheel over WebHID shares, whatever its
 * protocol: the scaler, the playout, the watchdog and freeze guard, the
 * column effects, and the hands-off measurements. A protocol fills in the
 * abstract members: `logitech.ts` for Logitech's own, `pidWheel.ts` for the
 * USB standard.
 */
import type { FfbFrame, FfbSink } from "./ffb.js";
import {
  ForceGuard,
  GUARD_TIMEOUT,
  type ForceGuardPort,
  type ForceGuardState,
  type GuardProtocol,
  type GuardReport,
} from "./forceGuard.js";
import {
  FfbScaler,
  STANDSTILL_FORCE,
  TorquePlayout,
  softenAtStandstill,
  type FfbScalerOptions,
} from "./ffb.js";

/** The parts of WebHID this module uses; typed locally to avoid a lib dependency. */
export interface HidDeviceLike {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  /**
   * The report layout the browser read from the device (WebHID's
   * `collections`); used to find the interface that carries HID++.
   */
  readonly collections?: ReadonlyArray<HidCollectionLike>;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array): Promise<void>;
  sendFeatureReport?(reportId: number, data: Uint8Array): Promise<void>;
  /** The report, with its id as the first byte when it has one. */
  receiveFeatureReport?(reportId: number): Promise<DataView>;
  addEventListener(type: "inputreport", listener: (event: HidInputReportEventLike) => void): void;
  removeEventListener(
    type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void;
}

export interface HidCollectionLike {
  usagePage?: number;
  usage?: number;
  outputReports?: ReadonlyArray<HidReportLike>;
  featureReports?: ReadonlyArray<HidReportLike>;
  children?: ReadonlyArray<HidCollectionLike>;
}

/** One report of a collection, its fields in order (WebHID's `HIDReportInfo`). */
export interface HidReportLike {
  reportId?: number;
  items?: ReadonlyArray<HidReportItemLike>;
}

/** The parts of WebHID's `HIDReportItem` that place a field in its report. */
export interface HidReportItemLike {
  isConstant?: boolean;
  isArray?: boolean;
  isRange?: boolean;
  /** Usage page in the high 16 bits, usage in the low. */
  usages?: readonly number[];
  usageMinimum?: number;
  usageMaximum?: number;
  /** Bits per field. */
  reportSize?: number;
  /** Fields. */
  reportCount?: number;
  logicalMinimum?: number;
  logicalMaximum?: number;
}

export interface HidInputReportEventLike {
  reportId: number;
  data: DataView;
}

export interface HidLike {
  requestDevice(options: {
    filters: Array<{ vendorId?: number; productId?: number; usagePage?: number; usage?: number }>;
  }): Promise<HidDeviceLike[]>;
  getDevices(): Promise<HidDeviceLike[]>;
}

/** `navigator.hid` when the browser has WebHID, else undefined. */
export function webHid(): HidLike | undefined {
  const nav = globalThis.navigator as (Navigator & { hid?: HidLike }) | undefined;
  return nav?.hid;
}

/**
 * Scaler settings for a direct-drive base (polish item 2): zero to full
 * output in 20 ms and 3 ms smoothing, against 0.2 s and 10 ms for gear and
 * belt wheels. Simucube leaves its slew limit off by default; the runaway
 * guard and `maxOutput` stay as the safety layer. Driven on a G PRO with
 * 500 Hz playout and the rotation matched to the car (2026-10-25), and the
 * sandbox's default since.
 */
export const DIRECT_DRIVE_SCALER = { slewRate: 50, smoothing: 0.003 } as const;

/** Most torque a test of the wheel's direction uses, N·m: a quarter of a G PRO's 4.4. */
export const PULSE_TORQUE = 1.1;

/**
 * How long the force takes to come back after the updates stopped and it was
 * zeroed, s: the driver's hands have got used to a dead wheel, and a
 * direct-drive slew alone would give it all back in 20 ms.
 */
const RESUME_TIME = 0.5;

/** Friction and damper both at zero, as set-up downloads them. */
export const COLUMN_OFF = "off";
export function clamp01(x: number): number {
  return Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;
}

/**
 * Output report ids a device declares, or undefined when the browser did
 * not say (a fake device, or a WebHID without `collections`).
 */
export function outputReportIds(device: HidDeviceLike): Set<number> | undefined {
  if (!device.collections) return undefined;
  const ids = new Set<number>();
  const walk = (cs: ReadonlyArray<HidCollectionLike>): void => {
    for (const c of cs) {
      for (const r of c.outputReports ?? []) if (r.reportId !== undefined) ids.add(r.reportId);
      if (c.children) walk(c.children);
    }
  };
  walk(device.collections);
  return ids;
}

export function hex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

/**
 * Coefficients of the wheel's friction and damper effects, as fractions of
 * the device's peak torque, and the saturation that caps both.
 */
export interface ColumnEffects {
  friction: number;
  damper: number;
  saturation: number;
}

/**
 * The column's friction (N·m) and damping (N·m per rad/s) at the hand wheel
 * as condition-effect coefficients: each scaled by `gain × columnScale`,
 * over the device's peak torque, the damping through `damperRate` (the
 * hand-wheel rate of full damper output per unit coefficient). The
 * friction is clamped to `0 … maxOutput` and the saturation is
 * `maxOutput`, so the firmware never pushes harder than the sink's own
 * limit; the damper's coefficient is a slope and goes to 1, so a heavy
 * damping is not flattened at `maxOutput / damperRate` (0.52 N·m·s/rad on
 * a G PRO at 40 %) before its force reaches that limit. Negative inputs
 * give zero: a negative damper would push the wheel along, not resist it.
 * The parking twist's friction (ADR-0039), a physical torque, adds to the
 * friction scaled by `gain` alone.
 */
export function columnEffects(
  friction: number,
  damping: number,
  o: {
    gain: number;
    columnScale: number;
    damperRate: number;
    peakTorque: number;
    maxOutput: number;
  },
  twistFriction = 0,
): ColumnEffects {
  const limit = clamp01(o.maxOutput);
  const kTorque = Math.max(0, o.gain) / Math.max(o.peakTorque, 1e-6);
  const k = kTorque * Math.max(0, o.columnScale);
  const fit = (x: number): number => (Number.isFinite(x) ? Math.max(0, Math.min(limit, x)) : 0);
  const slope = (x: number): number => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
  const twist = Number.isFinite(twistFriction) ? Math.max(0, twistFriction) : 0;
  return {
    friction: fit(k * friction + kTorque * twist),
    // A slope, not a force: only the saturation caps what it can push, so
    // it may go to 1 (the full output at `damperRate`).
    damper: slope(k * damping * Math.max(0, o.damperRate)),
    saturation: limit,
  };
}
/** One constant-force run of the damper measurement. */
export interface DamperRun {
  /** Constant torque applied, N·m. */
  torque: number;
  /** Terminal hand-wheel speed it reached, rad/s. */
  speed: number;
}

export interface DamperFit {
  /** Damping the firmware applied, N·m per rad/s. */
  damping: number;
  /** Torque lost to friction (the rim's own and the firmware's), N·m. */
  friction: number;
  /**
   * The wheel speed at which a damper coefficient of 1 gives the device's
   * peak torque, rad/s: the sink's `damperRate`.
   */
  damperRate: number;
  /**
   * How well the runs agree with one damping line through the friction,
   * |residual| over torque, worst run (0 is exact).
   */
  spread: number;
}

/**
 * Fit the firmware's damper from constant-force runs at a known damper
 * coefficient (polish item 4): at terminal speed `T = c·ω + f`, so two or
 * more runs give the damping `c` and the friction `f` by least squares, and
 * the coefficient's scale follows as `damperRate = coefficient · peak / c`.
 * Undefined when the speeds do not grow with the torque.
 */
export function fitDamper(
  runs: readonly DamperRun[],
  coefficient: number,
  peakTorque: number,
): DamperFit | undefined {
  const pts = runs.filter((r) => Number.isFinite(r.speed) && Math.abs(r.speed) > 1e-3);
  if (pts.length < 2) return undefined;
  const n = pts.length;
  const xs = pts.map((r) => Math.abs(r.speed));
  const ys = pts.map((r) => Math.abs(r.torque));
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  if (!(sxx > 0)) return undefined;
  const damping = sxy / sxx;
  if (!(damping > 0)) return undefined;
  const friction = Math.max(0, my - damping * mx);
  let spread = 0;
  for (let i = 0; i < n; i++) {
    spread = Math.max(spread, Math.abs(ys[i]! - (damping * xs[i]! + friction)) / ys[i]!);
  }
  return { damping, friction, damperRate: (coefficient * peakTorque) / damping, spread };
}

/** What `measureLoop()` found about the wheel's loop. */
export interface LoopMeasurement {
  /** Constant-force reports per second the device answers, back to back, Hz. */
  reportRate: number;
  /** Mean time from sending a report to its reply, ms. */
  roundTripMs: number;
  /**
   * How often the hand-wheel angle the page reads changes while the rim
   * turns, Hz (the median gap between changes), or undefined when it was
   * not seen moving.
   */
  angleRate: number | undefined;
  /**
   * Time from asking for a torque to the page seeing its effect, ms (the
   * median over the pulses): the report out, the motor, and the angle's
   * way back through the browser, with the rim's inertia fitted out (see
   * `fitPulse`). Undefined when no pulse gave a fit.
   */
  latencyMs: number | undefined;
  /** Time from asking for a torque to the first change of the angle, ms. */
  firstSeenMs: number | undefined;
  /**
   * The rim's inertia, kg·m², from the pulses' acceleration under the
   * torque asked for. The firmware's own friction is not taken off, so it
   * reads somewhat high.
   */
  inertia: number | undefined;
  /** Pulses that gave a fit. */
  pulses: number;
  /**
   * Whether a force sent with a lifetime ended by itself (the rim slowed
   * to a stop without a zero being sent), and whether re-sending it kept
   * it going past that lifetime: both true means `forceTimeout` works on
   * this wheel. Undefined when not checked (classic protocol) or when the
   * rim did not move.
   */
  timeoutExpires: boolean | undefined;
  timeoutRenews: boolean | undefined;
}

/**
 * Fit the start of a free rim under a constant torque: the angle turned
 * grows as `½·α·(t − t_d)²`, so `√angle` is a line in time whose zero is
 * the delay `t_d`, s, and whose slope gives the acceleration `α`, rad/s².
 * `samples` are seconds after the torque was asked for and degrees turned
 * since. Undefined with fewer than three moving samples or no growth.
 */
export function fitPulse(
  samples: ReadonlyArray<readonly [number, number]>,
): { delay: number; acceleration: number } | undefined {
  const pts = samples.filter(([, a]) => a > 0);
  if (pts.length < 3) return undefined;
  const xs = pts.map(([t]) => t);
  const ys = pts.map(([, a]) => Math.sqrt((a * Math.PI) / 180));
  const n = pts.length;
  const mx = xs.reduce((p, q) => p + q, 0) / n;
  const my = ys.reduce((p, q) => p + q, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  if (!(sxx > 0)) return undefined;
  const slope = sxy / sxx;
  if (!(slope > 0)) return undefined;
  return { delay: mx - my / slope, acceleration: 2 * slope * slope };
}

/** Keep the page busy, so that none of its timers or handlers run. */
function hangPage(seconds: number): void {
  const end = performance.now() + 1000 * seconds;
  while (performance.now() < end);
}

/** Yield to the browser's task queue without a timer's 1 to 4 ms floor. */
function yieldTask(): Promise<void> {
  if (typeof MessageChannel === "undefined") return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      resolve();
    };
    c.port2.postMessage(0);
  });
}

function median(xs: readonly number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
}

export interface WebHidSinkOptions extends FfbScalerOptions {
  /** Rotation to ask the wheel for, degrees lock to lock. */
  rotationDeg?: number;
  /** Called with each diagnostics line. */
  log?: (line: string) => void;
  /** Lowest interval between output reports, s (the device's rate). */
  minInterval?: number;
  /**
   * Play each host step's torque slices (`FfbFrame.samples`) out at this
   * rate, Hz, one host step behind with linear interpolation, instead of
   * one level per host step (ADR-0032). 0 (the default) is off. A report
   * still in flight when the next is due is skipped, so the real rate is
   * what the device answers at [VERIFY on the G PRO; try 250 to 500].
   * Overrides `minInterval` while it runs.
   */
  playoutRate?: number;
  /**
   * Largest fraction of the device's peak torque ever sent, 0 … 1 (default
   * 0.4: about 4.4 N·m on a G PRO). Every level is multiplied by it before
   * it leaves the sink, whatever the gain.
   */
  maxOutput?: number;
  /**
   * Zero the force when no update has arrived for this long, s (default
   * 0.25), so a paused host or a hidden tab cannot leave a force playing.
   */
  watchdog?: number;
  /**
   * Stop on stall: give every constant force this lifetime, s, so each
   * report renews it and the firmware ends the force by itself when the
   * reports stop (a page paused in the debugger, hung or crashed, where the
   * sink's own watchdog cannot run either). 0 (the default) plays until
   * stopped, as before [VERIFY that the firmware ends an effect at its
   * duration and that a re-download restarts it; `measureLoop()` checks
   * both]. HID++ only. Keep it a few times the interval between reports.
   */
  forceTimeout?: number;
  /**
   * Freeze guard (ADR-0052): makes the worker that zeroes the force when
   * this page hangs, `() => new Worker(...)` on a module whose body is
   * `import "@skidpad/input/force-guard"`. Called on every connect. Without
   * it, a page that hangs leaves the last force on a wheel that ignores
   * `forceTimeout`, as the G PRO does.
   */
  guard?: () => ForceGuardPort;
  /**
   * Multiplier on the definition's column friction and damping before they
   * go to the wheel's friction and damper effects (default 1). They are
   * scaled by `gain` too, so the column keeps its share of the torque.
   */
  columnScale?: number;
  /**
   * Share of the motor's torque left when the car stands still, 0 … 1
   * (default `STANDSTILL_FORCE`, 0.2; 1 turns the easing off). It is whole
   * again from 5 m/s (ADR-0060). Needs `FfbFrame.speed`, which
   * `ffbFrameFromTelemetry` fills in.
   */
  standstillForce?: number;
  /**
   * Hand-wheel rate at which a damper coefficient of 1 gives the device's
   * full output, rad/s. The firmware's velocity unit is not documented; a
   * larger value gives less damping for the same definition. Defaults to
   * the attached model's measured value (8.5 on the G PRO), else 10
   * [VERIFY on other wheels; measure with `measureDamper()`].
   */
  damperRate?: number;
}

/** A wheel a sink knows by its USB ids. */
export interface WheelModel {
  productId: number;
  name: string;
  /** Torque at full output, N·m. */
  peakTorque: number;
  /** A direct-drive base: no belt or gear lag, so it can take a fast slew. */
  directDrive?: boolean;
  /** Default strength for a wheel driven above the standard one (`wheelForce`). */
  strength?: number;
  /**
   * Most torque this wheel is ever sent, N·m, for one that nobody working
   * on this project has driven (ADR-0054).
   */
  torqueCap?: number;
}

/** The two effects the wheel's own firmware runs. */
export type ConditionKind = "friction" | "damper";

/**
 * Force-feedback sink for a wheel over WebHID. Construct, then `connect()`
 * from a click handler.
 */
export abstract class WebHidSink implements FfbSink {
  readonly scaler: FfbScaler;
  protected readonly torqueOverride: number | undefined;
  private readyValue = false;
  protected device: HidDeviceLike | undefined;
  /** Friction and damper coefficients last sent, as quantised report bytes. */
  protected lastColumn: string | undefined;
  private columnNoted = false;
  /** Multiplier on the definition's column friction and damping. */
  columnScale: number;
  /** Share of the motor's torque left at a standstill; see the option. */
  standstillForce: number;
  /** `damperRate` as set, overriding the model's measured value. */
  private damperRateOverride: number | undefined;
  /** Output report ids the attached interface declares, when known. */
  protected reportIds: Set<number> | undefined;
  private lastSent = -Infinity;
  protected lastUpdate = -Infinity;
  protected lastLevel = 0;
  private maxOutputValue: number;
  private watchdogTimer: ReturnType<typeof setInterval> | undefined;
  private readonly watchdogSeconds: number;
  /** Lifetime of each constant force, s (0 plays until stopped); see the option. */
  forceTimeout: number;
  /** When the last second's constant-force reports were answered, s. */
  private sentAt: number[] = [];
  private readonly minInterval: number;
  /** Playout rate, Hz (0 off); see the option. */
  playoutRate: number;
  /** The newest level that arrived while a report was in flight. */
  private queued: { level: number; frame: FfbFrame } | undefined;
  private readonly playout = new TorquePlayout();
  private playoutTimer: ReturnType<typeof setInterval> | undefined;
  private playoutHz = 0;
  private lastTick = 0;
  private sending = false;
  /** Per-report lines in the log; off while the playout runs, which would flood it. */
  protected reportLines = true;
  protected measuring = false;
  private readonly makeGuard: (() => ForceGuardPort) | undefined;
  protected guard: ForceGuard | undefined;
  private guardFailure: string | undefined;
  /** Times the freeze guard has acted. */
  private stalls = 0;
  /** When the force started to come back after a stall, s. */
  private resumeAt = -Infinity;
  protected rotationDeg: number;
  private readonly log: (line: string) => void;
  private readonly lines: string[] = [];

  protected constructor(options: WebHidSinkOptions) {
    this.torqueOverride = options.maxTorque;
    this.maxOutputValue = clamp01(options.maxOutput ?? 0.4);
    // The peak torque is the protocol's to say; it calls `torqueChanged()`.
    this.scaler = new FfbScaler({ ...options, maxTorque: 1 });
    this.watchdogSeconds = options.watchdog ?? 0.25;
    this.forceTimeout = Math.max(0, options.forceTimeout ?? 0);
    this.rotationDeg = options.rotationDeg ?? 900;
    this.minInterval = options.minInterval ?? 1 / 120;
    this.playoutRate = Math.max(0, options.playoutRate ?? 0);
    this.log = options.log ?? (() => {});
    this.makeGuard = options.guard;
    this.columnScale = options.columnScale ?? 1;
    this.standstillForce = options.standstillForce ?? STANDSTILL_FORCE;
    this.damperRateOverride = options.damperRate;
  }

  // --- what a protocol fills in -------------------------------------------------

  abstract get name(): string;
  /** The attached wheel, when the sink knows it. */
  abstract get wheel(): WheelModel | undefined;
  /** Torque at the device's full output, N·m, before `maxOutput`. */
  abstract get peakTorque(): number;
  /** Ask the browser for a wheel (a permission prompt; needs a user gesture) and attach it. */
  abstract connect(hid?: HidLike): Promise<void>;
  /** The maker or standard, for messages: "Logitech". */
  protected abstract readonly family: string;
  protected abstract get guardProtocol(): GuardProtocol;
  /** Look the device up and forget the last one's effects. */
  protected abstract identify(device: HidDeviceLike): void;
  /** What was recognised, for the log. */
  protected abstract describe(): string;
  /** Prepare the effects on the open device; why not, when it fails. */
  protected abstract setUp(): Promise<string | undefined>;
  protected onInput(_reportId: number, _data: Uint8Array): void {}
  /** The report the guard sends: zero force, as `sendLevel(0)` sends it. */
  protected abstract zeroReport(): GuardReport;
  /**
   * Send a force in −1 … 1 of the device's own full output, positive to the
   * right, for `lifetimeMs` where the protocol can (0 until stopped).
   * Whether a report went out.
   */
  protected abstract sendForce(out: number, lifetimeMs: number): Promise<boolean>;
  /** Whether the wheel runs a friction and a damper itself. */
  protected abstract get hasConditions(): boolean;
  /** Set one of them: coefficient and largest force, fractions of full output. */
  protected abstract setCondition(
    kind: ConditionKind,
    coefficient: number,
    saturation: number,
  ): Promise<void>;
  protected abstract stopEffects(): Promise<void>;
  /** Whether the page can set the wheel's rotation. */
  abstract get canSetRotation(): boolean;
  protected abstract writeRotation(deg: number): Promise<void>;
  /** Widest rotation the attached wheel takes, degrees (900 when unknown). */
  get maxRotationDeg(): number {
    return 900;
  }
  /** Whether `forceTimeout` reaches the wheel. */
  protected get hasLifetime(): boolean {
    return false;
  }
  /** The model's measured `damperRate`, if any. */
  protected get modelDamperRate(): number | undefined {
    return undefined;
  }
  /** Gain on the column's friction and damping, before `columnScale`. */
  protected get columnGain(): number {
    return this.scaler.gain;
  }

  /** Whether the attached wheel is a direct-drive base. */
  get directDrive(): boolean {
    return this.wheel?.directDrive ?? false;
  }

  /**
   * Whether the wheel is held at no force until `checkDirection()` has seen
   * it turn. Always false on a wheel whose direction is known.
   */
  get awaitingDirection(): boolean {
    return false;
  }

  /** Follow a change of the peak torque or of the limit. */
  protected torqueChanged(): void {
    this.scaler.maxTorque = this.maxTorque;
  }

  // --- the shared part ------------------------------------------------------------

  /** The device is open (it may still be unable to play forces; see {@link ready}). */
  get connected(): boolean {
    return this.device?.opened ?? false;
  }

  /**
   * The device is open and the force path was set up: the HID++ feature
   * answered and the constant-force effect has a slot, or the classic
   * set-up reports went out. `update()` sends nothing while this is false.
   */
  get ready(): boolean {
    return this.connected && this.readyValue;
  }

  /**
   * Largest fraction of the peak torque the sink sends, 0 … 1: as set, and
   * never past the wheel's `torqueCap`.
   */
  get maxOutput(): number {
    const cap = this.wheel?.torqueCap;
    return cap === undefined
      ? this.maxOutputValue
      : Math.min(this.maxOutputValue, cap / Math.max(this.peakTorque, 1e-6));
  }

  set maxOutput(value: number) {
    this.maxOutputValue = clamp01(value);
    this.torqueChanged();
  }

  /** Torque the device reaches at full scaler output, N·m: peak × `maxOutput`. */
  get maxTorque(): number {
    return this.peakTorque * this.maxOutput;
  }

  /** The diagnostics log, newest last (at most 400 lines kept). */
  get diagnostics(): readonly string[] {
    return this.lines;
  }

  protected record(line: string): void {
    this.lines.push(line);
    if (this.lines.length > 400) this.lines.shift();
    this.log(line);
  }

  /**
   * Use an already-permitted device (from `hid.getDevices()`). Rejects,
   * with the device closed again, when the force path cannot be set up
   * (the HID++ feature does not answer, or the classic reports cannot be
   * written); the diagnostics log says why.
   */
  async attach(device: HidDeviceLike): Promise<void> {
    if (this.device) await this.disconnect();
    this.device = device;
    this.readyValue = false;
    this.identify(device);
    this.torqueChanged();
    this.lastColumn = undefined;
    this.reportIds = outputReportIds(device);
    if (!device.opened) await device.open();
    device.addEventListener("inputreport", this.onReport);
    this.record(
      `opened ${device.productName} (${device.vendorId.toString(16)}:${device.productId.toString(16)}), ` +
        `protocol ${this.describe()}, peak ${this.peakTorque} N·m`,
    );
    if (this.reportIds) {
      const ids = [...this.reportIds].map((id) => id.toString(16)).join(" ");
      this.record(`   output reports: ${ids || "none"}`);
    }
    let failure: string | undefined;
    try {
      failure = await this.setUp();
    } catch (e) {
      failure = `set-up failed: ${String(e)}`;
    }
    if (failure !== undefined) {
      this.record(`   no force path: ${failure}`);
      try {
        await this.disconnect();
      } catch (e) {
        this.record(`   close failed: ${String(e)}`);
      }
      throw new Error(
        `${this.family} force feedback unavailable (${this.guardProtocol}): ${failure}`,
      );
    }
    await this.startGuard(device);
    // Disconnected while the guard was starting.
    if (this.device !== device) return;
    this.readyValue = true;
    this.armSafety();
  }

  /** Start the freeze guard; the wheel still works, unguarded, when it can't. */
  private async startGuard(device: HidDeviceLike): Promise<void> {
    if (!this.makeGuard) return;
    try {
      const guard = new ForceGuard(this.makeGuard(), (ok, reason) => this.onStalled(ok, reason));
      this.guard = guard;
      this.guardFailure = undefined;
      await guard.arm(device, this.guardProtocol, this.zeroReport());
      this.record(guard.state === "on" ? "freeze guard on" : `no freeze guard: ${guard.reason}`);
    } catch (e) {
      this.guard = undefined;
      this.guardFailure = String(e);
      this.record(`no freeze guard: ${this.guardFailure}`);
    }
  }

  /** The page hung and the guard acted; this runs once the page is back. */
  private onStalled(ok: boolean, reason?: string): void {
    this.stalls++;
    this.resumeAt = performance.now() / 1000;
    this.record(
      ok
        ? "   freeze guard: the page stopped, force zeroed"
        : `   freeze guard: the page stopped and the force could not be zeroed: ${reason}`,
    );
  }

  /** Whether a worker zeroes the force if this page hangs, and why not. */
  get guardState(): { state: ForceGuardState; reason?: string | undefined } {
    if (this.guardFailure !== undefined) return { state: "failed", reason: this.guardFailure };
    return { state: this.guard?.state ?? "off", reason: this.guard?.reason };
  }

  /**
   * Note that an update arrived, and after a gap long enough for the force
   * to have been zeroed, start it again from nothing.
   */
  private touch(now: number): void {
    const limit =
      this.guard?.state === "on"
        ? Math.min(0.8 * GUARD_TIMEOUT, this.watchdogSeconds)
        : this.watchdogSeconds;
    if (Number.isFinite(this.lastUpdate) && now - this.lastUpdate > limit) this.resumeAt = now;
    this.lastUpdate = now;
  }

  /** The share of the force given back since the last stall, 0 … 1. */
  private resumed(now: number): number {
    return Math.max(0, Math.min(1, (now - this.resumeAt) / RESUME_TIME));
  }

  /**
   * Zero the force when the page is hidden or closed (a hidden tab stops
   * stepping, which would leave the last force playing) and when updates
   * stop arriving.
   */
  private armSafety(): void {
    const doc = (globalThis as { document?: EventTarget }).document;
    doc?.addEventListener("visibilitychange", this.onHidden);
    globalThis.addEventListener?.("pagehide", this.onHidden);
    this.watchdogTimer = setInterval(() => {
      const idle = performance.now() / 1000 - this.lastUpdate;
      if (this.lastLevel !== 0 && idle > this.watchdogSeconds) {
        this.record(`   watchdog: no update for ${idle.toFixed(2)} s, force zeroed`);
        void this.zero();
      }
    }, 100);
  }

  private disarmSafety(): void {
    const doc = (globalThis as { document?: EventTarget }).document;
    doc?.removeEventListener("visibilitychange", this.onHidden);
    globalThis.removeEventListener?.("pagehide", this.onHidden);
    if (this.watchdogTimer !== undefined) clearInterval(this.watchdogTimer);
    this.watchdogTimer = undefined;
  }

  private readonly onReport = (e: HidInputReportEventLike): void => {
    this.onInput(e.reportId, new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
  };

  private readonly onHidden = (): void => {
    const doc = (globalThis as { document?: { visibilityState?: string } }).document;
    if (doc?.visibilityState === "visible") return;
    void this.zero();
  };

  /** Send zero force now. */
  protected async zero(): Promise<void> {
    this.lastLevel = 0;
    try {
      await this.sendLevel(0);
    } catch (e) {
      this.record(`   send failed: ${String(e)}`);
    }
  }

  protected async send(reportId: number, data: Uint8Array): Promise<void> {
    if (!this.device) return;
    if (this.reportLines) this.record(`-> id ${reportId.toString(16)} ${hex(data)}`);
    await this.device.sendReport(reportId, data);
  }

  async update(frame: FfbFrame, dt: number): Promise<void> {
    // The damper measurement owns the force while it runs.
    if (!this.ready || this.measuring) return;
    if (this.awaitingDirection) frame = { torque: 0, damping: 0, friction: 0 };
    frame = softenAtStandstill(frame, this.standstillForce);
    if (this.playoutRate > 0 && frame.samples && frame.samples.length > 0) {
      await this.updatePlayout(frame, dt);
      return;
    }
    this.stopPlayout();
    const wasTripped = this.scaler.tripped;
    const shaped = this.scaler.scale(frame.torque, dt, frame.wheelAngle);
    if (!wasTripped && this.scaler.tripped) {
      this.record(`   runaway guard: ${this.scaler.tripped}; force off until re-armed`);
    }
    const now = performance.now() / 1000;
    this.touch(now);
    const level = shaped * this.resumed(now);
    // One report at a time, the newest level next: each report waits for
    // the wheel's reply (5 ms on a G PRO), and a host that steps faster
    // than that must not stack reports up behind one another.
    if (this.sending) {
      this.queued = { level, frame };
      return;
    }
    if (now - this.lastSent < this.minInterval) return;
    this.sending = true;
    try {
      for (
        let q: typeof this.queued = { level, frame };
        q && this.ready && !this.measuring;
        q = this.queued
      ) {
        this.queued = undefined;
        this.lastSent = performance.now() / 1000;
        this.lastLevel = q.level;
        // The host calls this without awaiting it, so a failed report would
        // otherwise vanish; log it instead.
        try {
          await this.sendLevel(q.level);
        } catch (e) {
          this.record(`   send failed: ${String(e)}`);
        }
        await this.sendColumn(q.frame);
      }
    } finally {
      this.queued = undefined;
      this.sending = false;
    }
  }

  /**
   * Playout mode: the host step only feeds the runaway guard and queues
   * the slices; a timer shapes and sends the interpolated torque.
   */
  private async updatePlayout(frame: FfbFrame, dt: number): Promise<void> {
    const wasTripped = this.scaler.tripped;
    this.scaler.watch(dt, frame.wheelAngle);
    if (!wasTripped && this.scaler.tripped) {
      this.record(`   runaway guard: ${this.scaler.tripped}; force off until re-armed`);
    }
    const now = performance.now() / 1000;
    this.touch(now);
    this.playout.push(frame.samples!, dt, now);
    if (this.playoutHz !== this.playoutRate) this.startPlayout();
    await this.sendColumn(frame);
  }

  private startPlayout(): void {
    this.stopPlayout();
    this.playoutHz = this.playoutRate;
    this.lastTick = performance.now() / 1000;
    this.reportLines = false;
    this.record(`   playout at ${this.playoutHz} Hz; per-report log lines paused`);
    this.playoutTimer = setInterval(() => this.tick(), 1000 / this.playoutHz);
  }

  protected stopPlayout(): void {
    if (this.playoutTimer === undefined) return;
    clearInterval(this.playoutTimer);
    this.playoutTimer = undefined;
    this.playoutHz = 0;
    this.playout.reset();
    this.reportLines = true;
  }

  /** One playout report: skipped while the last is in flight or updates stopped. */
  private tick(): void {
    const now = performance.now() / 1000;
    const dt = now - this.lastTick;
    this.lastTick = now;
    if (this.sending || now - this.lastUpdate > this.watchdogSeconds) return;
    const level = this.scaler.shape(this.playout.at(now), dt) * this.resumed(now);
    this.lastSent = now;
    this.lastLevel = level;
    this.sending = true;
    this.sendLevel(level)
      .catch((e: unknown) => this.record(`   send failed: ${String(e)}`))
      .finally(() => {
        this.sending = false;
      });
  }

  /**
   * Set the wheel's rotation, degrees lock to lock, clamped to what the
   * device allows (polish item 3: match the car's lock, so the wheel's
   * bump stop is the rack's). The wheel's axis then spans the new range
   * [VERIFY on hardware], so the input's rotation must follow it.
   * Returns the rotation in effect: unchanged where the page cannot set it
   * (`canSetRotation`).
   */
  async setRotation(deg: number): Promise<number> {
    if (!this.canSetRotation) return this.rotationDeg;
    const r = Math.round(Math.max(40, Math.min(this.maxRotationDeg, deg)));
    this.rotationDeg = r;
    if (!this.ready) return r;
    await this.writeRotation(r);
    this.record(`   rotation set to ${r}°`);
    return r;
  }

  /**
   * Hand-wheel rate of full damper output per unit coefficient, rad/s: the
   * value set, else the attached model's measured one, else 10 [VERIFY].
   * Setting `undefined` goes back to the model's.
   */
  get damperRate(): number {
    return this.damperRateOverride ?? this.modelDamperRate ?? 10;
  }

  set damperRate(v: number | undefined) {
    this.damperRateOverride = v;
  }

  /**
   * The column's friction and damping, on the wheel's own friction and
   * damper effects: the firmware applies them at its own rate, far above
   * the host's, which a damper needs to stay stable. They resist motion
   * and never drive it, so they stay on when the runaway guard or the
   * watchdog cuts the constant force. Sent only when a coefficient
   * changes (the gain, `maxOutput`, `columnScale` or the car).
   */
  private async sendColumn(frame: FfbFrame): Promise<void> {
    if (!this.hasConditions) {
      const twist = frame.twistFriction ?? 0;
      if (!this.columnNoted && (frame.friction > 0 || frame.damping > 0 || twist > 0)) {
        this.columnNoted = true;
        this.record(
          `   column friction and damping are not sent over the ${this.guardProtocol} protocol yet`,
        );
      }
      return;
    }
    const c = columnEffects(
      frame.friction,
      frame.damping,
      {
        gain: this.columnGain,
        columnScale: this.columnScale,
        damperRate: this.damperRate,
        peakTorque: this.peakTorque,
        maxOutput: this.maxOutput,
      },
      frame.twistFriction ?? 0,
    );
    const q = (x: number): number => Math.round(x * 0x7fff);
    // The damper in steps of about 5 %: with speed-sensitive damping
    // (ADR-0033) it moves every frame, and each change costs reports.
    const qd = q(c.damper) === 0 ? 0 : Math.round(Math.log(c.damper) / Math.log(1.05));
    // The friction likewise: the parking twist's (ADR-0039) fades with
    // rolling speed over a second or so.
    const qf = q(c.friction) === 0 ? 0 : Math.round(Math.log(c.friction) / Math.log(1.05));
    // Both off is one state whatever the saturation, as set-up leaves them.
    const key =
      q(c.friction) === 0 && q(c.damper) === 0 ? COLUMN_OFF : `${qf} ${qd} ${q(c.saturation)}`;
    if (key === this.lastColumn) return;
    this.lastColumn = key;
    this.record(
      `   column: friction ${(c.friction * this.peakTorque).toFixed(2)} N·m, ` +
        `damper ${c.damper.toFixed(3)} of full output at ${this.damperRate.toFixed(1)} rad/s`,
    );
    await this.setCondition("friction", c.friction, c.saturation);
    await this.setCondition("damper", c.damper, c.saturation);
  }

  /**
   * Send a level in −1 … 1 of the allowed output (positive turns right).
   * `lifetime` is how long the firmware plays it without another report, s
   * (HID++ only): the sink's `forceTimeout` unless given, 0 until stopped.
   */
  protected async sendLevel(level: number, lifetime = this.forceTimeout): Promise<void> {
    const out = Math.max(-1, Math.min(1, level)) * this.maxOutput;
    if (await this.sendForce(out, Math.max(0, lifetime) * 1000)) this.noteSent();
  }

  private noteSent(): void {
    const now = performance.now() / 1000;
    this.sentAt.push(now);
    while (this.sentAt.length > 0 && now - this.sentAt[0]! > 1) this.sentAt.shift();
  }

  /**
   * Constant-force reports the device took in the last second, Hz: what
   * the wheel really gets, whatever `playoutRate` asks for (a browser
   * holds a repeating timer to 4 ms, and each report waits for the last
   * one's reply).
   */
  get reportRate(): number {
    const now = performance.now() / 1000;
    let n = 0;
    for (const t of this.sentAt) if (now - t <= 1) n++;
    return n;
  }

  /**
   * Measure the firmware damper's units (polish item 4). With the hands
   * off, the damper at `coefficient` and friction off, a constant torque
   * spins the rim to its terminal speed, read from `readAngleDeg` (the
   * hand-wheel angle, degrees, positive right); this repeats at each of
   * `torques` (N·m, alternating direction), then `fitDamper` gives the
   * damping and `damperRate`. Each run stops early near the end stop or if
   * the rim runs faster than `maxSpeed`. The force is zeroed after; the
   * next `update()` restores the column effects. With two torques the
   * second run also shows whether changing a playing constant force works
   * in this `updateMode` [VERIFY]: if it does not, the speeds do not grow
   * and the fit fails.
   */
  async measureDamper(
    readAngleDeg: () => number,
    o: {
      torques?: readonly number[];
      coefficient?: number;
      settle?: number;
      window?: number;
      maxAngleDeg?: number;
      maxSpeed?: number;
    } = {},
  ): Promise<{ runs: DamperRun[]; fit: DamperFit | undefined }> {
    const torques = o.torques ?? [0.3, 0.5, 0.7];
    const coefficient = o.coefficient ?? 0.4;
    const settle = o.settle ?? 0.6;
    const window = o.window ?? 0.4;
    const maxAngle = o.maxAngleDeg ?? 0.5 * this.rotationDeg - 60;
    const maxSpeed = o.maxSpeed ?? 15;
    const runs: DamperRun[] = [];
    if (!this.ready || !this.hasConditions || this.awaitingDirection) {
      return { runs, fit: undefined };
    }
    this.stopPlayout();
    const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    const now = () => performance.now() / 1000;
    this.record(`   measuring the damper at coefficient ${coefficient}`);
    this.measuring = true;
    try {
      await this.setCondition("friction", 0, 0);
      await this.setCondition("damper", coefficient, this.maxOutput);
      this.lastColumn = undefined;
      for (const [i, torque] of torques.entries()) {
        const sign = i % 2 === 0 ? 1 : -1;
        const level = (sign * torque) / Math.max(this.peakTorque * this.maxOutput, 1e-6);
        this.lastUpdate = now();
        this.lastLevel = level;
        await this.sendLevel(Math.max(-1, Math.min(1, level)), 0);
        const t0 = now();
        const samples: Array<[number, number]> = [];
        let stopped = false;
        while (now() - t0 < settle + window) {
          await sleep(0.01);
          this.lastUpdate = now();
          const a = readAngleDeg();
          const t = now();
          const last = samples.at(-1);
          const rate = last ? ((a - last[1]) * Math.PI) / 180 / Math.max(t - last[0], 1e-3) : 0;
          if (Math.abs(a) > maxAngle || Math.abs(rate) > maxSpeed) {
            stopped = true;
            break;
          }
          if (t - t0 >= settle) samples.push([t, a]);
        }
        await this.sendLevel(0);
        this.lastLevel = 0;
        // The window's mean speed, and its two halves to check it settled.
        const speedOf = (p: Array<[number, number]>): number =>
          p.length < 2
            ? NaN
            : ((p.at(-1)![1] - p[0]![1]) * Math.PI) / 180 / Math.max(p.at(-1)![0] - p[0]![0], 1e-3);
        const half = Math.floor(samples.length / 2);
        const speed = speedOf(samples);
        const early = speedOf(samples.slice(0, half + 1));
        const late = speedOf(samples.slice(half));
        const steady = Math.abs(late - early) <= 0.05 * Math.abs(speed);
        if (!stopped && samples.length >= 4 && steady) {
          runs.push({ torque: sign * torque, speed });
          this.record(
            `   run ${i + 1}: ${torque.toFixed(2)} N·m -> ${((Math.abs(speed) * 180) / Math.PI).toFixed(0)}°/s`,
          );
        } else {
          const why = stopped ? "stopped at the angle or speed limit" : "speed still changing";
          this.record(`   run ${i + 1}: ${torque.toFixed(2)} N·m, ${why}; not used`);
        }
        // Back toward centre before the next run, which goes the other way.
        await sleep(0.3);
      }
    } finally {
      this.measuring = false;
      await this.zero();
    }
    const fit = fitDamper(runs, coefficient, this.peakTorque);
    this.record(
      fit
        ? `   damper: ${fit.damping.toFixed(3)} N·m·s/rad, friction ${fit.friction.toFixed(2)} N·m, damperRate ${fit.damperRate.toFixed(1)} rad/s (spread ${(100 * fit.spread).toFixed(0)} %)`
        : "   damper: no fit; the speed did not grow with the torque (try the other update mode)",
    );
    return { runs, fit };
  }

  /**
   * Measure the loop around the wheel, hands off (review 2026-11-10):
   *
   * 1. `burst` zero-force reports back to back give the rate the device
   *    answers at and the round trip of one report.
   * 2. Short constant-torque pulses with the damper and friction off,
   *    each toward the centre, read through `readAngleDeg` (degrees,
   *    positive right; it must read the device afresh on every call). A
   *    free rim under a constant torque turns as `½·α·(t − t_d)²`, so a
   *    line through `√angle` against time gives the delay `t_d` from
   *    asking for the torque to the page seeing its effect, whatever the
   *    rim's inertia, and the inertia from `α`. The gaps between changes
   *    of the angle give how often the page's reading is refreshed.
   * 3. Where a force can have a lifetime (HID++), with the damper on, a pulse sent once with a lifetime
   *    shows whether the firmware ends a force by itself, and the same
   *    pulse re-sent every 100 ms whether a re-download renews it: what
   *    `forceTimeout` needs.
   *
   * Every pulse stops early near the end stop. The force is zeroed
   * after; the next `update()` restores the column effects. Undefined
   * when the sink is not ready.
   */
  async measureLoop(
    readAngleDeg: () => number,
    o: {
      torque?: number;
      pulse?: number;
      pulses?: number;
      burst?: number;
      coefficient?: number;
      lifetime?: number;
      maxAngleDeg?: number;
      /** Wait between angle reads; a task-queue yield by default. */
      wait?: () => Promise<void>;
    } = {},
  ): Promise<LoopMeasurement | undefined> {
    if (!this.ready || this.measuring || this.awaitingDirection) return undefined;
    const torque = o.torque ?? 0.6;
    const pulse = o.pulse ?? 0.15;
    const pulses = o.pulses ?? 4;
    const burst = o.burst ?? 200;
    const coefficient = o.coefficient ?? 0.4;
    const lifetime = o.lifetime ?? 0.25;
    const maxAngle = o.maxAngleDeg ?? 0.5 * this.rotationDeg - 60;
    const wait = o.wait ?? yieldTask;
    const now = () => performance.now() / 1000;
    const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    const full = Math.max(this.peakTorque * this.maxOutput, 1e-6);
    const level = Math.max(-1, Math.min(1, torque / full));
    const applied = level * full;
    const wired = this.scaler.invert ? -1 : 1;
    this.stopPlayout();
    this.measuring = true;
    const wasLogging = this.reportLines;
    this.reportLines = false;
    this.record("   measuring the loop: hands off the wheel");
    const delays: number[] = [];
    const firsts: number[] = [];
    const inertias: number[] = [];
    const gaps: number[] = [];
    let reportRate = 0;
    let roundTripMs = 0;
    let timeoutExpires: boolean | undefined;
    let timeoutRenews: boolean | undefined;
    /** The damper (to stop the rim and bound its speed) on or off; friction off. */
    const damper = async (on: boolean): Promise<void> => {
      if (!this.hasConditions) return;
      await this.setCondition("friction", 0, 0);
      await this.setCondition("damper", on ? coefficient : 0, on ? this.maxOutput : 0);
      this.lastColumn = undefined;
    };
    /**
     * Hold a torque toward the centre for `seconds`, reading the angle as
     * fast as `wait` allows; `resend` re-sends it at that interval. The
     * samples are seconds after the request and degrees turned since.
     */
    const run = async (
      seconds: number,
      life: number,
      resend?: number,
    ): Promise<Array<[number, number]>> => {
      const a0 = readAngleDeg();
      const signed = (a0 > 0 ? -1 : 1) * wired * level;
      const t0 = now();
      this.lastUpdate = t0;
      this.lastLevel = signed;
      await this.sendLevel(signed, life);
      let sentLast = now();
      let last = a0;
      let lastChange: number | undefined;
      const samples: Array<[number, number]> = [[0, 0]];
      while (now() - t0 < seconds) {
        await wait();
        const t = now();
        this.lastUpdate = t;
        const a = readAngleDeg();
        if (a !== last) {
          if (lastChange !== undefined) gaps.push(t - lastChange);
          lastChange = t;
          last = a;
          samples.push([t - t0, Math.abs(a - a0)]);
          if (Math.abs(a) > maxAngle) break;
        }
        if (resend !== undefined && t - sentLast >= resend) {
          sentLast = t;
          await this.sendLevel(signed, life);
        }
      }
      await this.sendLevel(0, 0);
      this.lastLevel = 0;
      return samples;
    };
    /** Mean speed, degrees/s, between two times of a run's samples. */
    const speed = (samples: ReadonlyArray<[number, number]>, from: number, to: number): number => {
      const at = (time: number): number => {
        let a = 0;
        for (const [t, x] of samples) {
          if (t > time) break;
          a = x;
        }
        return a;
      };
      return Math.abs(at(to) - at(from)) / Math.max(to - from, 1e-3);
    };
    /** Wait for the rim to stand still (the same angle for 0.15 s, 1.5 s at most). */
    const settle = async (): Promise<void> => {
      const t0 = now();
      let last = readAngleDeg();
      let since = t0;
      while (now() - t0 < 1.5 && now() - since < 0.15) {
        await sleep(0.02);
        this.lastUpdate = now();
        const a = readAngleDeg();
        if (a !== last) {
          last = a;
          since = now();
        }
      }
    };
    try {
      // 1. The report rate, with nothing playing.
      const b0 = now();
      for (let i = 0; i < burst; i++) await this.sendLevel(0, 0);
      const elapsed = Math.max(now() - b0, 1e-6);
      reportRate = burst / elapsed;
      roundTripMs = (1000 * elapsed) / Math.max(burst, 1);
      // 2. Pulses on the free rim.
      for (let i = 0; i < pulses; i++) {
        await damper(true);
        await settle();
        await damper(false);
        const samples = await run(pulse, 0);
        const fit = fitPulse(samples);
        // A rim at rest near the edge of a sensor step can still creep over it.
        // What is seen before the force can have acted is not its doing.
        const seen = samples.find(([t, a]) => a > 0 && t > (fit?.delay ?? 0));
        if (seen) firsts.push(seen[0]);
        if (fit) {
          delays.push(fit.delay);
          inertias.push(applied / fit.acceleration);
        }
      }
      await damper(true);
      // 3. Does a force with a lifetime end by itself, and does re-sending renew it?
      if (this.hasLifetime && firsts.length > 0 && lifetime > 0) {
        const early = [0.5 * lifetime, lifetime] as const;
        const late = [lifetime + 0.35, lifetime + 0.6] as const;
        await settle();
        const once = await run(late[1], lifetime);
        const e1 = speed(once, ...early);
        if (e1 > 1) timeoutExpires = speed(once, ...late) < 0.2 * e1;
        await settle();
        const kept = await run(late[1], lifetime, 0.1);
        const e2 = speed(kept, ...early);
        if (e2 > 1) timeoutRenews = speed(kept, ...late) > 0.5 * e2;
      }
    } finally {
      this.measuring = false;
      this.reportLines = wasLogging;
      await this.zero();
    }
    const gap = median(gaps);
    const delay = median(delays);
    const first = median(firsts);
    const result: LoopMeasurement = {
      reportRate,
      roundTripMs,
      angleRate: gap !== undefined && gap > 0 ? 1 / gap : undefined,
      latencyMs: delay === undefined ? undefined : 1000 * delay,
      firstSeenMs: first === undefined ? undefined : 1000 * first,
      inertia: median(inertias),
      pulses: delays.length,
      timeoutExpires,
      timeoutRenews,
    };
    const yn = (x: boolean | undefined): string =>
      x === undefined ? "not checked" : x ? "yes" : "no";
    this.record(
      `   loop: ${reportRate.toFixed(0)} reports/s (${roundTripMs.toFixed(1)} ms each), ` +
        `angle updates ${result.angleRate?.toFixed(0) ?? "?"} Hz, ` +
        `torque to seen movement ${result.latencyMs?.toFixed(0) ?? "?"} ms ` +
        `(first change at ${result.firstSeenMs?.toFixed(0) ?? "?"} ms, ${delays.length}/${pulses} pulses), ` +
        `rim inertia about ${result.inertia?.toFixed(3) ?? "?"} kg·m²; ` +
        `force ends by itself: ${yn(timeoutExpires)}, renewed by re-sending: ${yn(timeoutRenews)}`,
    );
    return result;
  }

  /**
   * Which way a force to the right turns the wheel, hands off: a torque that
   * rises from nothing to `torque` (N·m, never past the sink's limit) over
   * `seconds`, and stops as soon as the rim has turned `turnDeg`.
   * `readAngleDeg` must read the device afresh on every call, through the
   * same calibration the car is steered with, so a reversed axis shows up
   * here as well as a reversed motor. `"right"` is safe to drive; on
   * `"left"` the force would push the wheel away from the centre: flip the
   * scaler's `invert`. `"none"` means the rim did not move. Return `NaN` from
   * `readAngleDeg` while the angle is not known: the push does not start, or
   * ends there, as a rim that cannot be seen turning would be pushed on.
   */
  async checkDirection(
    readAngleDeg: () => number,
    o: { torque?: number; seconds?: number; turnDeg?: number } = {},
  ): Promise<"right" | "left" | "none"> {
    if (!this.ready || this.measuring) return "none";
    const torque = Math.min(o.torque ?? PULSE_TORQUE, this.maxTorque);
    const seconds = Math.max(o.seconds ?? 1, 0.05);
    const turn = o.turnDeg ?? 3;
    const sign = this.scaler.invert ? -1 : 1;
    const now = () => performance.now() / 1000;
    this.stopPlayout();
    this.measuring = true;
    let moved = 0;
    try {
      const a0 = readAngleDeg();
      const t0 = now();
      while (Number.isFinite(a0) && Math.abs(moved) < turn && now() - t0 < seconds) {
        const level = (torque * (now() - t0)) / seconds / Math.max(this.maxTorque, 1e-6);
        this.lastUpdate = now();
        this.lastLevel = sign * level;
        await this.sendLevel(sign * level, 0);
        await new Promise((r) => setTimeout(r, 4));
        moved = readAngleDeg() - a0;
      }
    } finally {
      this.measuring = false;
      await this.zero();
    }
    // A NaN ends the loop above and is no turn either.
    const way = moved >= turn ? "right" : moved <= -turn ? "left" : "none";
    this.record(`   direction: a force to the right turned the wheel ${way}`);
    return way;
  }

  /**
   * Hang the page on purpose, hands off, and see whether the wheel stops: a
   * light torque toward the centre against the damper, and once the rim is
   * turning, `block` seconds in which nothing on the page runs. `"stopped"`
   * means the freeze guard zeroed the force, `"kept"` that the wheel was
   * still being pushed, `"none"` that it was not seen to turn. With the
   * damper on the rim turns about 1 rad/s, so even a guard that fails lets
   * it move no more than about 60°.
   */
  async testGuard(
    readAngleDeg: () => number,
    o: { torque?: number; block?: number; hang?: (seconds: number) => void } = {},
  ): Promise<"stopped" | "kept" | "none"> {
    if (!this.ready || this.measuring || !this.hasConditions || this.awaitingDirection)
      return "none";
    const torque = Math.min(o.torque ?? 0.5, this.maxTorque);
    const hang = o.hang ?? hangPage;
    const now = () => performance.now() / 1000;
    const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    this.stopPlayout();
    this.measuring = true;
    const stalls = this.stalls;
    let moving = false;
    let before = 0;
    let after = 0;
    try {
      await this.setCondition("friction", 0, 0);
      await this.setCondition("damper", 0.4, this.maxOutput);
      this.lastColumn = undefined;
      const a0 = readAngleDeg();
      const sign = (a0 > 0 ? -1 : 1) * (this.scaler.invert ? -1 : 1);
      const t0 = now();
      this.lastUpdate = t0;
      this.lastLevel = (sign * torque) / Math.max(this.maxTorque, 1e-6);
      await this.sendLevel(this.lastLevel, 0);
      while (now() - t0 < 1 && !moving) {
        await sleep(0.02);
        this.lastUpdate = now();
        const a = readAngleDeg();
        before = Math.abs(a - a0) / Math.max(now() - t0, 1e-3);
        moving = Math.abs(a - a0) >= 5;
      }
      if (moving) {
        hang(o.block ?? 0.7);
        // Nothing has been sent since, so a turning rim is still pushed.
        const a1 = readAngleDeg();
        const t1 = now();
        this.lastUpdate = t1;
        await sleep(0.1);
        after = Math.abs(readAngleDeg() - a1) / Math.max(now() - t1, 1e-3);
      }
    } finally {
      this.measuring = false;
      await this.zero();
    }
    const stopped = this.stalls > stalls && after < 0.25 * before;
    const result = !moving ? "none" : stopped ? "stopped" : "kept";
    this.record(
      `   freeze test: ${result} (${before.toFixed(0)}°/s before, ${after.toFixed(0)}°/s after)`,
    );
    return result;
  }

  /**
   * Send a short, gentle pulse for the setup panel's "test" button. A
   * positive level should turn the wheel right; if it turns left, set the
   * scaler's `invert`. The default is a quarter of the sink's limit, and at
   * most 1.1 N·m however high that limit is.
   */
  async pulse(
    level = Math.min(0.25, PULSE_TORQUE / Math.max(this.maxTorque, 1e-6)),
    ms = 250,
  ): Promise<void> {
    if (!this.ready) return;
    const sign = this.scaler.invert ? -1 : 1;
    this.lastUpdate = performance.now() / 1000;
    this.lastLevel = level;
    await this.sendLevel(sign * level, 0);
    await new Promise((r) => setTimeout(r, ms));
    this.lastSent = -Infinity;
    await this.zero();
  }

  async stop(): Promise<void> {
    this.stopPlayout();
    this.queued = undefined;
    if (!this.device?.opened) return;
    this.lastSent = -Infinity;
    this.lastLevel = 0;
    await this.stopEffects();
  }

  async disconnect(): Promise<void> {
    this.disarmSafety();
    await this.stop();
    this.guard?.stop();
    this.guard = undefined;
    this.lastUpdate = this.resumeAt = -Infinity;
    if (this.device) {
      this.device.removeEventListener("inputreport", this.onReport);
      if (this.device.opened) await this.device.close();
    }
    this.device = undefined;
    this.readyValue = false;
  }
}
