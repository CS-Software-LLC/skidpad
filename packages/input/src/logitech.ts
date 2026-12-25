/**
 * Logitech wheels over WebHID (Chromium-based browsers only).
 *
 * Two protocols, both reconstructed from the public open-source drivers
 * (the Linux `hid-logitech-hidpp` force-feedback feature and `lg4ff`) rather
 * than from Logitech documentation. Every constant below is marked
 * [VERIFY] until it has been exercised on hardware; the sink keeps a
 * diagnostics log of every report sent and received so a test session can
 * report exactly what happened.
 *
 * - `hidpp`: HID++ 2.0 feature 0x8123 (force feedback), the path of the
 *   G PRO, G923 and G920. A constant-force effect is downloaded once and
 *   then updated every host step.
 * - `classic`: the 7-byte command protocol of the G29 / G27 / G25 and of the
 *   G923 in its compatibility mode, where a constant force is a single
 *   output report.
 *
 * The browser only exposes a device after `requestDevice()` from a user
 * gesture, and only report collections the page is allowed to use; the
 * wheel's gamepad collection stays with the Gamepad API.
 */
import type { FfbFrame, FfbSink } from "./ffb.js";
import {
  ForceGuard,
  GUARD_TIMEOUT,
  type ForceGuardPort,
  type ForceGuardState,
  type GuardReport,
} from "./forceGuard.js";
import { FfbScaler, TorquePlayout, type FfbScalerOptions } from "./ffb.js";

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
  addEventListener(type: "inputreport", listener: (event: HidInputReportEventLike) => void): void;
  removeEventListener(
    type: "inputreport",
    listener: (event: HidInputReportEventLike) => void,
  ): void;
}

export interface HidCollectionLike {
  usagePage?: number;
  usage?: number;
  outputReports?: ReadonlyArray<{ reportId?: number }>;
  children?: ReadonlyArray<HidCollectionLike>;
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

export const LOGITECH_VENDOR_ID = 0x046d;

/** `navigator.hid` when the browser has WebHID, else undefined. */
export function webHid(): HidLike | undefined {
  const nav = globalThis.navigator as (Navigator & { hid?: HidLike }) | undefined;
  return nav?.hid;
}

export type LogitechProtocol = "hidpp" | "classic";

/** A Logitech wheel the sink knows by product id. */
export interface LogitechWheelModel {
  productId: number;
  name: string;
  /** The force-feedback protocol the wheel speaks in this mode. */
  protocol: LogitechProtocol;
  /** Torque at full output, N·m (approximate; belt and gear wheels 2 to 3). */
  peakTorque: number;
  /** Widest rotation the wheel can be set to, degrees lock to lock (default 900). */
  maxRotationDeg?: number;
  /** A direct-drive base: no belt or gear lag, so it can take a fast slew. */
  directDrive?: boolean;
  /**
   * The firmware damper's units, measured on this wheel with
   * `measureDamper()`: the sink's default `damperRate`, rad/s.
   */
  damperRate?: number;
  /**
   * Default strength, a fraction of `peakTorque`, for a wheel that has been
   * driven above the standard 0.4 (`wheelForce`, ADR-0050). The sink itself
   * does not apply it.
   */
  strength?: number;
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

/**
 * The G PRO's measured `damperRate`, rad/s: `measureDamper()` on the
 * Xbox / PC base at the default coefficient 0.4 gave 0.520 N·m·s/rad and
 * 0.13 N·m friction, so 0.4 × 11 N·m / 0.520 ≈ 8.5 (ADR-0032). Only two of
 * the three runs settled, so the fit has no spread to check it by.
 */
export const G_PRO_DAMPER_RATE = 8.5;

/**
 * Wheels known by USB product id, with the protocol the Linux drivers use
 * for each (`hid-ids.h`; `lg4ff` for the classic ones,
 * `hid-logitech-hidpp` for HID++). Ids marked [VERIFY] are not in those
 * drivers. A wheel switched to another mode (a G923 in compatibility mode)
 * enumerates with another id.
 */
export const LOGITECH_WHEELS: readonly LogitechWheelModel[] = [
  { productId: 0xc293, name: "WingMan Formula Force GP", protocol: "classic", peakTorque: 2 },
  { productId: 0xc294, name: "Driving Force / Formula EX", protocol: "classic", peakTorque: 2 },
  { productId: 0xc295, name: "MOMO Force", protocol: "classic", peakTorque: 2 },
  { productId: 0xc298, name: "Driving Force Pro", protocol: "classic", peakTorque: 2 },
  { productId: 0xc299, name: "G25", protocol: "classic", peakTorque: 2.5 },
  { productId: 0xc29a, name: "Driving Force GT", protocol: "classic", peakTorque: 2 },
  { productId: 0xc29b, name: "G27", protocol: "classic", peakTorque: 2.5 },
  { productId: 0xc24f, name: "G29", protocol: "classic", peakTorque: 2.5 },
  { productId: 0xca03, name: "MOMO Racing", protocol: "classic", peakTorque: 2 },
  { productId: 0xc262, name: "G920", protocol: "hidpp", peakTorque: 2.5 },
  { productId: 0xc26e, name: "G923 (Xbox / PC)", protocol: "hidpp", peakTorque: 2.5 },
  {
    productId: 0xc272,
    name: "G PRO (Xbox / PC)",
    protocol: "hidpp",
    peakTorque: 11,
    maxRotationDeg: 1080,
    directDrive: true,
    // Measured with `measureDamper()` on a G PRO, 2026-10-25 (ADR-0032).
    damperRate: G_PRO_DAMPER_RATE,
    // Driven at 6.6 N·m and at the full 11 in Contact Patch (ADR-0050).
    strength: 0.6,
  },
  // [VERIFY] not in the Linux drivers.
  {
    productId: 0xc268,
    name: "G PRO (PlayStation / PC)",
    protocol: "hidpp",
    peakTorque: 11,
    maxRotationDeg: 1080,
    directDrive: true,
    damperRate: G_PRO_DAMPER_RATE,
  },
];

/** The known wheel with this product id, if any. */
export function logitechWheel(productId: number): LogitechWheelModel | undefined {
  return LOGITECH_WHEELS.find((w) => w.productId === productId);
}

/** Most torque a test of the wheel's direction uses, N·m: a quarter of a G PRO's 4.4. */
const PULSE_TORQUE = 1.1;

/** Peak torque assumed for a wheel the table does not know, by protocol. */
function defaultPeakTorque(protocol: LogitechProtocol): number {
  // A direct-drive G PRO peaks at about 11 N·m; belt wheels 2 to 3.
  return protocol === "hidpp" ? 11 : 2.5;
}

export interface LogitechSinkOptions extends FfbScalerOptions {
  /**
   * Which protocol to speak. `auto` (the default) picks it from the
   * device's product id ({@link LOGITECH_WHEELS}) when the device is
   * attached, and falls back to `hidpp` for a wheel it does not know.
   */
  protocol?: LogitechProtocol | "auto";
  /** Rotation to ask the wheel for, degrees lock to lock. */
  rotationDeg?: number;
  /**
   * How a running constant force is changed over HID++: `modify` re-sends
   * the download command with the effect's slot id, `recreate` destroys and
   * downloads a fresh effect every update [VERIFY which the firmware wants].
   */
  updateMode?: "modify" | "recreate";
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
   * Hand-wheel rate at which a damper coefficient of 1 gives the device's
   * full output, rad/s. The firmware's velocity unit is not documented; a
   * larger value gives less damping for the same definition. Defaults to
   * the attached model's measured value (8.5 on the G PRO), else 10
   * [VERIFY on other wheels; measure with `measureDamper()`].
   */
  damperRate?: number;
}

// --- HID++ 2.0 constants -----------------------------------------------------
// Checked against the Linux driver's G920 / G923 path (`hid-logitech-hidpp.c`,
// feature 0x8123); still [VERIFY] on a G PRO, which that driver does not list.
/**
 * Short report: 7 bytes including the id, 3 parameter bytes. Only HID++ 1.0
 * register access uses it; many wheels (the G PRO among them) do not declare
 * it at all and refuse to write it, so HID++ 2.0 commands go out as long or
 * very long reports, as the Linux driver sends them.
 */
const HIDPP_SHORT = 0x10;
/** Long report: 20 bytes including the id, 16 parameter bytes. */
const HIDPP_LONG = 0x11;
/** Very long report: 64 bytes including the id; condition effects need it. */
const HIDPP_VERY_LONG = 0x12;
const HIDPP_LONG_PARAMS = 16;
const HIDPP_VERY_LONG_PARAMS = 60;
/** Feature-index byte of a HID++ 2.0 error reply, and sub id of a 1.0 one. */
const HIDPP20_ERROR = 0xff;
const HIDPP10_ERROR = 0x8f;
/** Device index of a directly attached (wired) device. */
const HIDPP_DEVICE_INDEX = 0xff;
/** Software id in the low nibble of the function byte; any non-zero value. */
const HIDPP_SOFTWARE_ID = 0x0a;
/** The freeze guard's own, so its replies are not taken for the page's. */
const HIDPP_GUARD_SOFTWARE_ID = 0x0b;
/** Root feature: index 0, function 0 = getFeature(featureId). */
const HIDPP_ROOT_INDEX = 0x00;
const HIDPP_FEATURE_FORCE_FEEDBACK = 0x8123;
/** Function indices of feature 0x8123. */
const FF_GET_INFO = 0;
const FF_RESET_ALL = 1;
const FF_DOWNLOAD_EFFECT = 2;
const FF_SET_EFFECT_STATE = 3;
const FF_DESTROY_EFFECT = 4;
const FF_SET_APERTURE = 6;
const FF_SET_GLOBAL_GAINS = 8;
/** Effect types. */
const FF_EFFECT_CONSTANT = 0x00;
const FF_EFFECT_SPRING = 0x06;
const FF_EFFECT_DAMPER = 0x07;
const FF_EFFECT_FRICTION = 0x08;
const FF_EFFECT_AUTOSTART = 0x80;
/** Effect states of `setEffectState` (0 reads the state). */
const FF_STATE_STOP = 0x01;
const FF_STATE_PLAY = 0x02;
/** Parameter bytes of a constant-force and of a condition effect. */
const FF_CONSTANT_PARAMS = 14;
const FF_CONDITION_PARAMS = 18;
/** Friction and damper both at zero, as set-up downloads them. */
const COLUMN_OFF = "off";
/**
 * How long the force takes to come back after the updates stopped and it was
 * zeroed, s: the driver's hands have got used to a dead wheel, and a
 * direct-drive slew alone would give it all back in 20 ms.
 */
const RESUME_TIME = 0.5;

/** A HID++ reply: its parameter bytes, or the error code it carried. */
interface HidppReply {
  ok: boolean;
  params: Uint8Array;
  error?: number;
}

interface HidppWaiter {
  featureIndex: number;
  functionByte: number;
  resolve: (reply: HidppReply) => void;
}

// --- classic protocol constants [VERIFY] -------------------------------------
/** Report id of the 7-byte command reports. */
const CLASSIC_REPORT_ID = 0x00;
/** Command: download and play a force in slot 1. */
const CLASSIC_SLOT1_PLAY = 0x11;
/** Force type: constant. */
const CLASSIC_FORCE_CONSTANT = 0x08;
/** Extended command prefix and the set-range sub-command. */
const CLASSIC_EXTENDED = 0xf8;
const CLASSIC_SET_RANGE = 0x81;
/** Autocentre off. */
const CLASSIC_AUTOCENTER_OFF = 0xf5;
/** Stop slot 1. */
const CLASSIC_SLOT1_STOP = 0x13;

function clamp01(x: number): number {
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

/**
 * Of the interfaces the browser returned for one wheel, the one that
 * declares HID++ long or very long output reports; a wheel exposes its
 * gamepad and its HID++ channel as separate interfaces, and writing HID++
 * to the gamepad one fails.
 */
export function pickHidppDevice(devices: readonly HidDeviceLike[]): HidDeviceLike | undefined {
  return (
    devices.find((d) => {
      const ids = outputReportIds(d);
      return ids?.has(HIDPP_LONG) || ids?.has(HIDPP_VERY_LONG);
    }) ?? devices[0]
  );
}

function hex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

/**
 * A HID++ 2.0 command as an output report: long unless the parameters need
 * very long, or the interface only declares very long reports.
 */
function hidppReport(
  featureIndex: number,
  func: number,
  params: readonly number[],
  reportIds: ReadonlySet<number> | undefined,
  softwareId = HIDPP_SOFTWARE_ID,
): GuardReport {
  const longMissing =
    reportIds !== undefined && !reportIds.has(HIDPP_LONG) && reportIds.has(HIDPP_VERY_LONG);
  const veryLong = params.length > HIDPP_LONG_PARAMS || longMissing;
  const data = new Uint8Array(3 + (veryLong ? HIDPP_VERY_LONG_PARAMS : HIDPP_LONG_PARAMS));
  data[0] = HIDPP_DEVICE_INDEX;
  data[1] = featureIndex;
  data[2] = ((func & 0x0f) << 4) | softwareId;
  params.forEach((p, i) => {
    data[3 + i] = p & 0xff;
  });
  return { reportId: veryLong ? HIDPP_VERY_LONG : HIDPP_LONG, data };
}

/** The classic protocol's constant force, `out` in −1 … 1 of the device's. */
function classicReport(out: number): GuardReport {
  // 0x80 is zero force; the sign convention is [VERIFY].
  const x = Math.round(0x80 - out * 0x7f) & 0xff;
  return {
    reportId: CLASSIC_REPORT_ID,
    data: new Uint8Array([CLASSIC_SLOT1_PLAY, CLASSIC_FORCE_CONSTANT, x, 0x80, 0, 0, 0]),
  };
}

/**
 * Parameters of a constant-force download: slot (0 for a new effect), type,
 * duration in ms and delay (0 and 0: play until stopped), then the signed
 * level. The attack and fade envelope bytes stay zero.
 */
function constantParams(slot: number, level: number, durationMs = 0): number[] {
  const l = Math.round(Math.max(-1, Math.min(1, level)) * 0x7fff) & 0xffff;
  const d = Math.max(0, Math.min(0xffff, Math.round(durationMs)));
  const p = new Array<number>(FF_CONSTANT_PARAMS).fill(0);
  p[0] = slot;
  // With a duration the effect ends by itself, so every download starts it
  // again: after a gap in the reports the next one brings the force back.
  p[1] = d > 0 ? FF_EFFECT_CONSTANT | FF_EFFECT_AUTOSTART : FF_EFFECT_CONSTANT;
  p[2] = d >> 8;
  p[3] = d & 0xff;
  p[6] = l >> 8;
  p[7] = l & 0xff;
  return p;
}

/**
 * Parameters of a condition effect (spring, damper, friction): slot, type,
 * duration, delay, then left saturation, left coefficient, deadband, centre,
 * right coefficient, right saturation. Saturations are 15-bit, the
 * coefficient a signed 16-bit fraction of full output. The saturation caps
 * the effect's force, so it defaults to full output for a non-zero
 * coefficient and zero otherwise.
 */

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

function conditionParams(
  slot: number,
  type: number,
  coefficient: number,
  saturationLevel = coefficient === 0 ? 0 : 1,
): number[] {
  const c = Math.round(Math.max(-1, Math.min(1, coefficient)) * 0x7fff) & 0xffff;
  const saturation = Math.round(clamp01(saturationLevel) * 0x7fff);
  const p = new Array<number>(FF_CONDITION_PARAMS).fill(0);
  p[0] = slot;
  p[1] = type;
  p[6] = saturation >> 8;
  p[7] = saturation & 0xff;
  p[8] = c >> 8;
  p[9] = c & 0xff;
  p[14] = c >> 8;
  p[15] = c & 0xff;
  p[16] = saturation >> 8;
  p[17] = saturation & 0xff;
  return p;
}

/**
 * Force-feedback sink for Logitech wheels over WebHID. Construct, then
 * `connect()` from a click handler.
 */
export class LogitechWebHidSink implements FfbSink {
  readonly scaler: FfbScaler;
  private requested: LogitechProtocol | "auto";
  private resolved: LogitechProtocol | undefined;
  private model: LogitechWheelModel | undefined;
  private readonly torqueOverride: number | undefined;
  private readyValue = false;
  private device: HidDeviceLike | undefined;
  private featureIndex = 0;
  private slot: number | undefined;
  private damperSlot: number | undefined;
  private frictionSlot: number | undefined;
  /** Friction and damper coefficients last sent, as quantised report bytes. */
  private lastColumn: string | undefined;
  private classicColumnNoted = false;
  /** Multiplier on the definition's column friction and damping. */
  columnScale: number;
  /** `damperRate` as set, overriding the model's measured value. */
  private damperRateOverride: number | undefined;
  private pending: HidppWaiter[] = [];
  /** Output report ids the attached interface declares, when known. */
  private reportIds: Set<number> | undefined;
  private lastSent = -Infinity;
  private lastUpdate = -Infinity;
  private lastLevel = 0;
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
  private reportLines = true;
  private measuring = false;
  private readonly makeGuard: (() => ForceGuardPort) | undefined;
  private guard: ForceGuard | undefined;
  private guardFailure: string | undefined;
  /** Times the freeze guard has acted. */
  private stalls = 0;
  /** When the force started to come back after a stall, s. */
  private resumeAt = -Infinity;
  private rotationDeg: number;
  private readonly updateMode: "modify" | "recreate";
  private readonly log: (line: string) => void;
  private readonly lines: string[] = [];
  private readonly onReport = (e: HidInputReportEventLike): void => {
    const data = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    if (this.reportLines) this.record(`<- id ${e.reportId.toString(16)} ${hex(data)}`);
    if (e.reportId === HIDPP_SHORT || e.reportId === HIDPP_LONG || e.reportId === HIDPP_VERY_LONG) {
      this.resolveReply(data);
    }
  };

  /**
   * Hand a reply to the request it answers. A reply echoes the request's
   * feature index and function byte; an error reply puts 0xff (2.0) or 0x8f
   * (1.0) there and moves them one byte along, followed by the error code.
   */
  private resolveReply(data: Uint8Array): void {
    const isError = data[1] === HIDPP20_ERROR || data[1] === HIDPP10_ERROR;
    const featureIndex = isError ? data[2] : data[1];
    const functionByte = isError ? data[3] : data[2];
    const i = this.pending.findIndex(
      (w) => w.featureIndex === featureIndex && w.functionByte === functionByte,
    );
    if (i < 0) return;
    const [waiter] = this.pending.splice(i, 1);
    if (isError) {
      const code = data[4] ?? 0;
      this.record(
        `   error 0x${code.toString(16).padStart(2, "0")} from feature ${featureIndex} function ${(functionByte ?? 0) >> 4}`,
      );
      waiter!.resolve({ ok: false, params: new Uint8Array(0), error: code });
    } else {
      waiter!.resolve({ ok: true, params: data.subarray(3) });
    }
  }

  constructor(options: LogitechSinkOptions = {}) {
    this.requested = options.protocol ?? "auto";
    this.torqueOverride = options.maxTorque;
    this.maxOutputValue = clamp01(options.maxOutput ?? 0.4);
    this.scaler = new FfbScaler({ ...options, maxTorque: this.maxTorque });
    this.watchdogSeconds = options.watchdog ?? 0.25;
    this.forceTimeout = Math.max(0, options.forceTimeout ?? 0);
    this.rotationDeg = options.rotationDeg ?? 900;
    this.updateMode = options.updateMode ?? "modify";
    this.minInterval = options.minInterval ?? 1 / 120;
    this.playoutRate = Math.max(0, options.playoutRate ?? 0);
    this.log = options.log ?? (() => {});
    this.makeGuard = options.guard;
    this.columnScale = options.columnScale ?? 1;
    this.damperRateOverride = options.damperRate;
  }

  /**
   * The protocol in use: the one asked for, or once a device is attached
   * with `auto`, the one its product id calls for. Before attaching with
   * `auto` this reads `hidpp`, the fallback. Set it before `attach()` to
   * force a protocol; `peakTorque` follows.
   */
  get protocol(): LogitechProtocol {
    return this.resolved ?? (this.requested === "auto" ? "hidpp" : this.requested);
  }

  set protocol(value: LogitechProtocol | "auto") {
    this.requested = value;
    this.resolved = undefined;
    this.scaler.maxTorque = this.maxTorque;
  }

  get name(): string {
    return `Logitech ${this.model?.name ?? ""}${this.model ? " " : ""}(${this.protocol})`;
  }

  /** The attached wheel, when its product id is in {@link LOGITECH_WHEELS}. */
  get wheel(): LogitechWheelModel | undefined {
    return this.model;
  }

  /**
   * Torque at the device's full output, N·m, before `maxOutput`: the
   * `maxTorque` option if given, else the attached wheel's from
   * {@link LOGITECH_WHEELS}, else the default of the protocol in use.
   */
  get peakTorque(): number {
    return this.torqueOverride ?? this.model?.peakTorque ?? defaultPeakTorque(this.protocol);
  }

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

  /** Largest fraction of the peak torque the sink sends, 0 … 1. */
  get maxOutput(): number {
    return this.maxOutputValue;
  }

  set maxOutput(value: number) {
    this.maxOutputValue = clamp01(value);
    this.scaler.maxTorque = this.maxTorque;
  }

  /** Torque the device reaches at full scaler output, N·m: peak × `maxOutput`. */
  get maxTorque(): number {
    return this.peakTorque * this.maxOutputValue;
  }

  /** The diagnostics log, newest last (at most 400 lines kept). */
  get diagnostics(): readonly string[] {
    return this.lines;
  }

  private record(line: string): void {
    this.lines.push(line);
    if (this.lines.length > 400) this.lines.shift();
    this.log(line);
  }

  /**
   * Ask the browser for a Logitech device (a permission prompt; must run
   * inside a user gesture), open it and prepare the force effects.
   */
  async connect(hid: HidLike | undefined = webHid()): Promise<void> {
    if (!hid) throw new Error("WebHID is not available in this browser (Chromium only)");
    const chosen = await hid.requestDevice({ filters: [{ vendorId: LOGITECH_VENDOR_ID }] });
    const first = chosen[0];
    if (!first) throw new Error("no device chosen");
    // The chooser grants the whole wheel, but may hand back only some of
    // its interfaces; the others come from getDevices().
    const siblings = (await hid.getDevices()).filter(
      (d) => d.vendorId === first.vendorId && d.productId === first.productId,
    );
    const candidates = [...chosen, ...siblings.filter((d) => !chosen.includes(d))];
    const protocol = this.resolveFor(first.productId);
    const device = protocol === "hidpp" ? pickHidppDevice(candidates) : first;
    await this.attach(device ?? first);
  }

  /** The protocol for a product id under the requested one; also picks the model. */
  private resolveFor(productId: number): LogitechProtocol {
    this.model = logitechWheel(productId);
    this.resolved = this.requested === "auto" ? (this.model?.protocol ?? "hidpp") : this.requested;
    this.scaler.maxTorque = this.maxTorque;
    return this.resolved;
  }

  /**
   * Use an already-permitted device (from `hid.getDevices()`). Rejects,
   * with the device closed again, when the force path cannot be set up
   * (the HID++ feature does not answer, or the classic reports cannot be
   * written); the diagnostics log says why.
   */
  async attach(device: HidDeviceLike): Promise<void> {
    if (this.device) await this.disconnect();
    const protocol = this.resolveFor(device.productId);
    this.device = device;
    this.readyValue = false;
    this.featureIndex = 0;
    this.slot = this.damperSlot = this.frictionSlot = undefined;
    this.lastColumn = undefined;
    this.reportIds = outputReportIds(device);
    if (!device.opened) await device.open();
    device.addEventListener("inputreport", this.onReport);
    this.record(
      `opened ${device.productName} (${device.vendorId.toString(16)}:${device.productId.toString(16)}), ` +
        `protocol ${protocol}${this.requested === "auto" ? (this.model ? ` (${this.model.name})` : " (unknown wheel, default)") : ""}, ` +
        `peak ${this.peakTorque} N·m`,
    );
    if (this.reportIds) {
      const ids = [...this.reportIds].map((id) => id.toString(16)).join(" ");
      this.record(`   output reports: ${ids || "none"}`);
    }
    let failure: string | undefined;
    try {
      failure = protocol === "hidpp" ? await this.setupHidpp() : await this.setupClassic();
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
      throw new Error(`Logitech force feedback unavailable (${protocol}): ${failure}`);
    }
    await this.startGuard(device, protocol);
    // Disconnected while the guard was starting.
    if (this.device !== device) return;
    this.readyValue = true;
    this.armSafety();
  }

  /** The report the guard sends: zero force, as `sendLevel(0)` sends it. */
  private zeroReport(slot = this.slot): GuardReport {
    if (this.protocol === "classic") return classicReport(0);
    return hidppReport(
      this.featureIndex,
      FF_DOWNLOAD_EFFECT,
      constantParams(slot ?? 0, 0),
      this.reportIds,
      HIDPP_GUARD_SOFTWARE_ID,
    );
  }

  /** Start the freeze guard; the wheel still works, unguarded, when it can't. */
  private async startGuard(device: HidDeviceLike, protocol: LogitechProtocol): Promise<void> {
    if (!this.makeGuard) return;
    try {
      const guard = new ForceGuard(this.makeGuard(), (ok, reason) => this.onStalled(ok, reason));
      this.guard = guard;
      this.guardFailure = undefined;
      await guard.arm(device, protocol, this.zeroReport());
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

  private readonly onHidden = (): void => {
    const doc = (globalThis as { document?: { visibilityState?: string } }).document;
    if (doc?.visibilityState === "visible") return;
    void this.zero();
  };

  /** Send zero force now. */
  private async zero(): Promise<void> {
    this.lastLevel = 0;
    try {
      await this.sendLevel(0);
    } catch (e) {
      this.record(`   send failed: ${String(e)}`);
    }
  }

  // --- HID++ ------------------------------------------------------------------

  private async send(reportId: number, data: Uint8Array): Promise<void> {
    if (!this.device) return;
    if (this.reportLines) this.record(`-> id ${reportId.toString(16)} ${hex(data)}`);
    await this.device.sendReport(reportId, data);
  }

  /** Send a HID++ command and wait for the matching reply (or time out). */
  private async hidpp(featureIndex: number, func: number, params: number[]): Promise<HidppReply> {
    const { reportId, data } = hidppReport(featureIndex, func, params, this.reportIds);
    const reply = new Promise<HidppReply>((resolve) => {
      const waiter: HidppWaiter = {
        featureIndex,
        functionByte: data[2]!,
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
      };
      const timer = setTimeout(() => {
        const i = this.pending.indexOf(waiter);
        if (i >= 0) this.pending.splice(i, 1);
        this.record("   (no response within 250 ms)");
        resolve({ ok: false, params: new Uint8Array(0) });
      }, 250);
      this.pending.push(waiter);
    });
    try {
      await this.send(reportId, data);
    } catch (e) {
      this.record(`   send failed: ${String(e)}`);
      const i = this.pending.findIndex(
        (w) => w.functionByte === data[2] && w.featureIndex === featureIndex,
      );
      if (i >= 0) this.pending.splice(i, 1)[0]!.resolve({ ok: false, params: new Uint8Array(0) });
    }
    return reply;
  }

  /**
   * The Linux driver's G920 / G923 start-up: find the feature, reset every
   * effect, then replace the firmware's own centring spring with one of zero
   * strength. The reset alone leaves that spring on, which holds the wheel
   * stiffly to the centre whatever the host sends.
   */
  private async setupHidpp(): Promise<string | undefined> {
    const r = await this.hidpp(HIDPP_ROOT_INDEX, 0, [
      HIDPP_FEATURE_FORCE_FEEDBACK >> 8,
      HIDPP_FEATURE_FORCE_FEEDBACK & 0xff,
    ]);
    // Reply params: [featureIndex, featureType, featureVersion].
    this.featureIndex = r.ok ? (r.params[0] ?? 0) : 0;
    if (this.featureIndex === 0) {
      const ids = this.reportIds;
      const why =
        ids && !ids.has(HIDPP_LONG) && !ids.has(HIDPP_VERY_LONG)
          ? "this interface has no HID++ output reports; reconnect and pick the wheel's other entry in the chooser"
          : "force-feedback feature 0x8123 not reported; the wheel may be in a different mode or need the classic protocol";
      this.record(why);
      return why;
    }
    this.record(`feature 0x8123 at index ${this.featureIndex}`);
    await this.hidpp(this.featureIndex, FF_GET_INFO, []);
    await this.hidpp(this.featureIndex, FF_RESET_ALL, []);
    const centring = await this.hidpp(
      this.featureIndex,
      FF_DOWNLOAD_EFFECT,
      conditionParams(0, FF_EFFECT_SPRING | FF_EFFECT_AUTOSTART, 0),
    );
    this.record(
      centring.ok
        ? `centring spring set to zero (slot ${centring.params[0] ?? "?"})`
        : "could not zero the centring spring; the wheel will stay stiff",
    );
    const aperture = Math.round(Math.max(40, Math.min(this.maxRotationDeg, this.rotationDeg)));
    await this.hidpp(this.featureIndex, FF_SET_APERTURE, [aperture >> 8, aperture & 0xff]);
    // Gain, then boost: full gain, no boost, as the Linux driver sends.
    await this.hidpp(this.featureIndex, FF_SET_GLOBAL_GAINS, [0xff, 0xff, 0, 0]);
    this.slot = await this.download(constantParams(0, 0));
    this.damperSlot = await this.download(conditionParams(0, FF_EFFECT_DAMPER, 0));
    this.frictionSlot = await this.download(conditionParams(0, FF_EFFECT_FRICTION, 0));
    this.lastColumn = COLUMN_OFF;
    return this.slot === undefined ? "the wheel did not accept a constant-force effect" : undefined;
  }

  /** Download an effect into a new slot and start it; the slot, if any. */
  private async download(params: number[]): Promise<number | undefined> {
    const r = await this.hidpp(this.featureIndex, FF_DOWNLOAD_EFFECT, params);
    const slot = r.ok && r.params[0] ? r.params[0] : undefined;
    this.record(`effect type ${(params[1] ?? 0).toString(16)} -> slot ${slot ?? "?"}`);
    if (slot !== undefined) {
      // Before it plays, so the guard never holds an old slot.
      if ((params[1]! & ~FF_EFFECT_AUTOSTART) === FF_EFFECT_CONSTANT) {
        this.guard?.setZero(this.zeroReport(slot));
      }
      await this.hidpp(this.featureIndex, FF_SET_EFFECT_STATE, [slot, FF_STATE_PLAY]);
    }
    return slot;
  }

  // --- classic -----------------------------------------------------------------

  private async setupClassic(): Promise<undefined> {
    await this.send(CLASSIC_REPORT_ID, new Uint8Array([CLASSIC_AUTOCENTER_OFF, 0, 0, 0, 0, 0, 0]));
    const range = Math.max(40, Math.min(this.maxRotationDeg, Math.round(this.rotationDeg)));
    await this.send(
      CLASSIC_REPORT_ID,
      new Uint8Array([CLASSIC_EXTENDED, CLASSIC_SET_RANGE, range & 0xff, range >> 8, 0, 0, 0]),
    );
    return undefined;
  }

  // --- frames -------------------------------------------------------------------

  async update(frame: FfbFrame, dt: number): Promise<void> {
    // The damper measurement owns the force while it runs.
    if (!this.ready || this.measuring) return;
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

  private stopPlayout(): void {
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
   * Returns the rotation set.
   */
  async setRotation(deg: number): Promise<number> {
    const r = Math.round(Math.max(40, Math.min(this.maxRotationDeg, deg)));
    this.rotationDeg = r;
    if (!this.ready) return r;
    if (this.protocol === "classic") {
      await this.send(
        CLASSIC_REPORT_ID,
        new Uint8Array([CLASSIC_EXTENDED, CLASSIC_SET_RANGE, r & 0xff, r >> 8, 0, 0, 0]),
      );
    } else if (this.featureIndex !== 0) {
      await this.hidpp(this.featureIndex, FF_SET_APERTURE, [r >> 8, r & 0xff]);
    }
    this.record(`   rotation set to ${r}°`);
    return r;
  }

  /** Widest rotation the attached wheel takes, degrees (900 when unknown). */
  get maxRotationDeg(): number {
    return this.model?.maxRotationDeg ?? 900;
  }

  /** Whether the attached wheel is a direct-drive base. */
  get directDrive(): boolean {
    return this.model?.directDrive ?? false;
  }

  /**
   * Hand-wheel rate of full damper output per unit coefficient, rad/s: the
   * value set, else the attached model's measured one, else 10 [VERIFY].
   * Setting `undefined` goes back to the model's.
   */
  get damperRate(): number {
    return this.damperRateOverride ?? this.model?.damperRate ?? 10;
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
    if (this.protocol === "classic") {
      const twist = frame.twistFriction ?? 0;
      if (!this.classicColumnNoted && (frame.friction > 0 || frame.damping > 0 || twist > 0)) {
        this.classicColumnNoted = true;
        this.record("   column friction and damping are not sent over the classic protocol yet");
      }
      return;
    }
    if (this.featureIndex === 0) return;
    const c = columnEffects(
      frame.friction,
      frame.damping,
      {
        gain: this.scaler.gain,
        columnScale: this.columnScale,
        damperRate: this.damperRate,
        peakTorque: this.peakTorque,
        maxOutput: this.maxOutputValue,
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
    this.frictionSlot = await this.setCondition(
      this.frictionSlot,
      FF_EFFECT_FRICTION,
      c.friction,
      c.saturation,
    );
    this.damperSlot = await this.setCondition(
      this.damperSlot,
      FF_EFFECT_DAMPER,
      c.damper,
      c.saturation,
    );
  }

  /** Change a condition effect in place, or re-create it; its slot. */
  private async setCondition(
    slot: number | undefined,
    type: number,
    coefficient: number,
    saturation: number,
  ): Promise<number | undefined> {
    if (this.updateMode === "modify" && slot !== undefined) {
      await this.hidpp(
        this.featureIndex,
        FF_DOWNLOAD_EFFECT,
        conditionParams(slot, type, coefficient, saturation),
      );
      return slot;
    }
    if (slot !== undefined) await this.hidpp(this.featureIndex, FF_DESTROY_EFFECT, [slot]);
    return this.download(conditionParams(0, type, coefficient, saturation));
  }

  /**
   * Send a level in −1 … 1 of the allowed output (positive turns right).
   * `lifetime` is how long the firmware plays it without another report, s
   * (HID++ only): the sink's `forceTimeout` unless given, 0 until stopped.
   */
  private async sendLevel(level: number, lifetime = this.forceTimeout): Promise<void> {
    const out = Math.max(-1, Math.min(1, level)) * this.maxOutputValue;
    if (this.protocol === "classic") {
      const { reportId, data } = classicReport(out);
      await this.send(reportId, data);
      this.noteSent();
      return;
    }
    if (this.featureIndex === 0) return;
    // A positive HID++ constant force turns a G PRO left, so the sign is
    // flipped here (found on hardware; the G923 and G920 are [VERIFY]).
    const device = -out;
    const ms = Math.max(0, lifetime) * 1000;
    if (this.updateMode === "modify" && this.slot !== undefined) {
      // Re-downloading into the effect's own slot changes it in place.
      await this.hidpp(
        this.featureIndex,
        FF_DOWNLOAD_EFFECT,
        constantParams(this.slot, device, ms),
      );
    } else {
      if (this.slot !== undefined) {
        await this.hidpp(this.featureIndex, FF_DESTROY_EFFECT, [this.slot]);
      }
      this.slot = await this.download(constantParams(0, device, ms));
    }
    this.noteSent();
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
    if (!this.ready || this.protocol === "classic" || this.featureIndex === 0) {
      return { runs, fit: undefined };
    }
    this.stopPlayout();
    const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    const now = () => performance.now() / 1000;
    this.record(`   measuring the damper at coefficient ${coefficient}`);
    this.measuring = true;
    try {
      this.frictionSlot = await this.setCondition(this.frictionSlot, FF_EFFECT_FRICTION, 0, 0);
      this.damperSlot = await this.setCondition(
        this.damperSlot,
        FF_EFFECT_DAMPER,
        coefficient,
        this.maxOutputValue,
      );
      this.lastColumn = undefined;
      for (const [i, torque] of torques.entries()) {
        const sign = i % 2 === 0 ? 1 : -1;
        const level = (sign * torque) / Math.max(this.peakTorque * this.maxOutputValue, 1e-6);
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
   * 3. On HID++, with the damper on, a pulse sent once with a lifetime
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
    if (!this.ready || this.measuring) return undefined;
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
    const hidpp = this.protocol === "hidpp" && this.featureIndex !== 0;
    const full = Math.max(this.peakTorque * this.maxOutputValue, 1e-6);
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
      if (!hidpp) return;
      this.frictionSlot = await this.setCondition(this.frictionSlot, FF_EFFECT_FRICTION, 0, 0);
      this.damperSlot = await this.setCondition(
        this.damperSlot,
        FF_EFFECT_DAMPER,
        on ? coefficient : 0,
        on ? this.maxOutputValue : 0,
      );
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
        if (samples.length > 1) firsts.push(samples[1]![0]);
        if (fit) {
          delays.push(fit.delay);
          inertias.push(applied / fit.acceleration);
        }
      }
      await damper(true);
      // 3. Does a force with a lifetime end by itself, and does re-sending renew it?
      if (hidpp && firsts.length > 0 && lifetime > 0) {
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
   * scaler's `invert`. `"none"` means the rim did not move.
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
      while (Math.abs(moved) < turn && now() - t0 < seconds) {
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
    const way = Math.abs(moved) < turn ? "none" : moved > 0 ? "right" : "left";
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
    if (!this.ready || this.measuring || this.featureIndex === 0) return "none";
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
      this.frictionSlot = await this.setCondition(this.frictionSlot, FF_EFFECT_FRICTION, 0, 0);
      this.damperSlot = await this.setCondition(
        this.damperSlot,
        FF_EFFECT_DAMPER,
        0.4,
        this.maxOutputValue,
      );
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
    if (this.protocol === "classic") {
      await this.send(CLASSIC_REPORT_ID, new Uint8Array([CLASSIC_SLOT1_STOP, 0, 0, 0, 0, 0, 0]));
    } else if (this.featureIndex !== 0) {
      for (const slot of [this.slot, this.damperSlot, this.frictionSlot]) {
        if (slot !== undefined) {
          await this.hidpp(this.featureIndex, FF_SET_EFFECT_STATE, [slot, FF_STATE_STOP]);
        }
      }
    }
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
