/**
 * Steering wheels and pedal sets over the Gamepad API, mapped through a
 * calibrated profile. Steering is scaled by the vehicle's own lock, so a
 * 900° wheel turns the road wheels exactly as the definition's steering
 * ratio says and the force-feedback torque means what the core computed.
 */
import {
  AxisCalibrator,
  CENTRED_DEADZONE,
  builtinProfiles,
  calibrateCentred,
  calibratePedal,
  type AxisBinding,
  type ButtonBinding,
  type DeviceRole,
  type WheelProfile,
} from "./calibration.js";
import { clamp } from "./filters.js";
import { GearSelector } from "./gears.js";
import { emptyFrame, type InputFrame } from "./index.js";

/** The subset of `Gamepad` the mapping reads; plain objects work in tests. */
export interface GamepadLike {
  id: string;
  index: number;
  connected: boolean;
  /** The browser's mapping, `"standard"` for a gamepad it knows. */
  mapping?: string;
  axes: ArrayLike<number>;
  buttons: ArrayLike<{ value: number; pressed: boolean }>;
}

export interface WheelInputOptions {
  /** Profiles to match devices against, most specific first. */
  profiles?: WheelProfile[];
  /**
   * Hand-wheel angle, degrees, that maps to full steer input: the vehicle's
   * `steering.ratio × steering.maxWheelAngleDeg`. Defaults to the profile's
   * rotation (so full lock on the wheel is full lock on the car).
   */
  steeringLockDeg?: number;
  /** The gear state to shift; share one between devices. */
  gears?: GearSelector;
  /**
   * Also match pads with the browser's `"standard"` gamepad mapping
   * (default false). Wheels report a non-standard mapping in Chromium;
   * leaving gamepads out keeps a pattern such as the generic profile's
   * `046d` (Logitech's vendor id) from taking a Logitech gamepad for a
   * wheel.
   */
  matchStandardPads?: boolean;
}

/** What the wheel input found on the last poll. */
export interface WheelStatus {
  profile: WheelProfile | undefined;
  wheel: GamepadLike | undefined;
  pedals: GamepadLike | undefined;
  /** A shifter with its own USB lead, from the guided setup. */
  shifter: GamepadLike | undefined;
  /** Hand-wheel angle, degrees, positive right. */
  wheelAngleDeg: number;
}

export type PedalName = "throttle" | "brake" | "clutch";

/** Fraction of a measured pedal's travel that is near enough released, or pressed. */
const PEDAL_BAND = 0.15;

/** What is known of a measured pedal since its profile was set or its data stopped. */
interface PedalState {
  /** Seen released, so it counts. */
  armed: boolean;
  /** Released once with this profile, so its direction is right. */
  proven: boolean;
  /** First seen fully pressed: a foot is on it, or it works backwards. */
  blocked: boolean;
  /** Raw value that reads zero. */
  rest: number;
}

export class WheelInput {
  private readonly pedalState = new Map<PedalName, PedalState>();
  private stateFor: WheelProfile | undefined;
  private settleButtons = false;
  /** The slot the H-shifter was in at the last poll (0 between slots). */
  private slot: number | undefined;
  private readonly profiles: WheelProfile[];
  steeringLockDeg: number | undefined;
  /**
   * The wheel's rotation as set on the device, degrees lock to lock, when a
   * force-feedback sink changed it (`LogitechWebHidSink.setRotation`); the
   * axis then spans this range instead of the profile's `rotationDeg`.
   */
  rotationDeg: number | undefined;
  /** The gear state this wheel shifts. */
  readonly gears: GearSelector;
  private readonly matchStandardPads: boolean;
  private readonly wasPressed = new Map<string, boolean>();
  readonly status: WheelStatus = {
    profile: undefined,
    wheel: undefined,
    pedals: undefined,
    shifter: undefined,
    wheelAngleDeg: 0,
  };

  constructor(options: WheelInputOptions = {}) {
    this.profiles = options.profiles ?? builtinProfiles();
    this.steeringLockDeg = options.steeringLockDeg;
    this.gears = options.gears ?? new GearSelector();
    this.matchStandardPads = options.matchStandardPads ?? false;
  }

  /** Requested gear; −1 reverse, 0 neutral or drive, 1 … n. */
  get gear(): number {
    return this.gears.gear;
  }

  set gear(g: number) {
    this.gears.gear = g;
  }

  /** Replace the active profile set (after calibration). */
  setProfiles(profiles: WheelProfile[]): void {
    this.profiles.splice(0, this.profiles.length, ...profiles);
    this.pedalState.clear();
    // A paddle still held from the setup is not a shift.
    this.settleButtons = true;
  }

  /** Whether the matched profile has an H-shifter and its device is there. */
  get hShifter(): boolean {
    const slot = this.status.profile?.hShifter?.[0];
    return slot !== undefined && this.device(slot.device) !== undefined;
  }

  /**
   * Whether a pedal of a profile from the guided setup is held at zero
   * because it was fully pressed when first seen. Either a foot is on it, or
   * it now works backwards and would press itself when let go; the two look
   * the same, so it stays off until {@link recheckPedals}.
   */
  blocked(pedal: PedalName): boolean {
    return this.pedalState.get(pedal)?.blocked ?? false;
  }

  /** Look at blocked pedals again, with the feet off them. */
  recheckPedals(): void {
    for (const p of this.pedalState.values()) p.blocked = false;
  }

  /** A pedal of a profile from the guided setup: zero until seen released. */
  private measuredPedal(name: PedalName, b: AxisBinding): number {
    let p = this.pedalState.get(name);
    if (!p)
      this.pedalState.set(name, (p = { armed: false, proven: false, blocked: false, rest: 0 }));
    const raw = this.axis(b);
    if (raw === undefined || !Number.isFinite(raw)) {
      p.armed = false;
      return 0;
    }
    const c = b.calibration;
    const [rest, full] = c.invert ? [c.max, c.min] : [c.min, c.max];
    if (!p.armed) {
      const pressed = (raw - rest) / (full - rest);
      p.blocked ||= !p.proven && pressed >= 1 - PEDAL_BAND;
      p.armed = !p.blocked && Math.abs(pressed) <= PEDAL_BAND;
      if (!p.armed) return 0;
      p.proven = true;
      // Zero where it sits, even a little off its measured rest.
      p.rest = raw;
    }
    // It armed a little pressed and has now come further back.
    if ((raw - p.rest) * (full - rest) < 0) {
      p.rest = full > rest ? Math.max(raw, rest) : Math.min(raw, rest);
    }
    return calibratePedal(raw, { ...c, min: p.rest, max: full, invert: false });
  }

  /** Pick the profile and devices for a set of connected gamepads. */
  match(pads: ArrayLike<GamepadLike | null | undefined>): WheelStatus {
    const list: GamepadLike[] = [];
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected && (this.matchStandardPads || p.mapping !== "standard")) list.push(p);
    }
    for (const profile of this.profiles) {
      const wheel = list.find((p) => matches(profile.match.wheel, p.id));
      if (!wheel) continue;
      const pedals = profile.match.pedals
        ? list.find((p) => p !== wheel && matches(profile.match.pedals!, p.id))
        : undefined;
      const shifter = profile.match.shifter
        ? list.find((p) => p !== wheel && p !== pedals && matches(profile.match.shifter!, p.id))
        : undefined;
      this.status.profile = profile;
      this.status.wheel = wheel;
      this.status.pedals = pedals;
      this.status.shifter = shifter;
      return this.status;
    }
    this.status.profile = undefined;
    this.status.wheel = undefined;
    this.status.pedals = undefined;
    this.status.shifter = undefined;
    return this.status;
  }

  private device(role: DeviceRole): GamepadLike | undefined {
    if (role === "shifter") return this.status.shifter;
    // Set up on its own device: never read another one's axis in its place.
    if (role === "pedals" && this.status.profile?.configured) return this.status.pedals;
    // A profile without separate pedals reads them from the wheel base.
    return role === "pedals" ? (this.status.pedals ?? this.status.wheel) : this.status.wheel;
  }

  private axis(b: AxisBinding | undefined): number | undefined {
    if (!b) return undefined;
    const d = this.device(b.device);
    if (!d) return undefined;
    const raw = d.axes[b.axis];
    return raw === undefined ? undefined : raw;
  }

  private pressed(b: ButtonBinding | undefined): boolean {
    if (!b) return false;
    const d = this.device(b.device);
    return d?.buttons[b.button]?.pressed ?? false;
  }

  /** Rising edge of a button since the last poll. */
  private risingEdge(key: string, b: ButtonBinding | undefined): boolean {
    const now = this.pressed(b);
    const before = this.wasPressed.get(key) ?? false;
    this.wasPressed.set(key, now);
    return now && !before;
  }

  /** Map the matched devices to a frame; undefined when no wheel is matched. */
  map(): InputFrame | undefined {
    const profile = this.status.profile;
    if (!profile || !this.status.wheel) return undefined;
    if (profile !== this.stateFor) {
      this.stateFor = profile;
      this.pedalState.clear();
    }
    const frame = emptyFrame();
    const steerRaw = this.axis(profile.steer);
    const steerNorm =
      steerRaw === undefined ? 0 : calibrateCentred(steerRaw, profile.steer.calibration);
    const rotation = this.rotationDeg ?? profile.rotationDeg;
    const angle = steerNorm * 0.5 * rotation;
    this.status.wheelAngleDeg = angle;
    // With the rotation matched to the car, a car whose lock is wider than
    // the wheel turns still reaches it: the wheel's end stop is full steer.
    const carLock = this.steeringLockDeg ?? 0.5 * rotation;
    const lock = this.rotationDeg === undefined ? carLock : Math.min(carLock, 0.5 * rotation);
    frame.steer = clamp(angle / lock, -1, 1);
    const pedal = (name: PedalName): number => {
      const b = profile[name];
      if (b && profile.configured) return this.measuredPedal(name, b);
      const raw = this.axis(b);
      return raw === undefined || !b ? 0 : calibratePedal(raw, b.calibration);
    };
    frame.throttle = pedal("throttle");
    frame.brake = pedal("brake");
    frame.clutch = pedal("clutch");
    frame.handbrake = this.pressed(profile.handbrake) ? 1 : 0;
    const up = this.risingEdge("up", profile.shiftUp);
    const down = this.risingEdge("down", profile.shiftDown);
    const reverse = this.risingEdge("reverse", profile.reverse);
    if (!this.settleButtons) {
      if (up) this.gears.up();
      if (down) this.gears.down();
      if (reverse) this.gears.toggleReverse();
    }
    this.settleButtons = false;
    this.readLever(profile);
    frame.gear = this.gears.gear;
    return frame;
  }

  /**
   * The H-shifter: in a slot it holds that gear whatever the paddles ask,
   * and leaving one selects neutral once, so with the lever in neutral the
   * paddles still work.
   */
  private readLever(profile: WheelProfile): void {
    if (!this.hShifter) {
      // Unplugged in gear: neutral, as if the lever had been pulled out.
      if (this.slot) this.gears.gear = 0;
      this.slot = undefined;
      return;
    }
    const slot = profile.hShifter!.find((s) => this.pressed(s))?.gear ?? 0;
    if (slot !== 0 || slot !== this.slot) this.gears.gear = slot;
    this.slot = slot;
  }

  /**
   * The hand-wheel angle read from the browser now, degrees, positive
   * right, for a measurement that samples faster than `poll()` is called.
   * It touches no button state. The last polled angle when the matched
   * wheel cannot be read.
   */
  readAngleDeg(): number {
    const nav = globalThis.navigator as Navigator | undefined;
    const profile = this.status.profile;
    const wheel = this.status.wheel;
    if (!nav || typeof nav.getGamepads !== "function" || !profile || !wheel) {
      return this.status.wheelAngleDeg;
    }
    const pad = (nav.getGamepads() as ArrayLike<GamepadLike | null>)[wheel.index];
    const raw = pad?.axes[profile.steer.axis];
    if (raw === undefined) return this.status.wheelAngleDeg;
    const rotation = this.rotationDeg ?? profile.rotationDeg;
    return calibrateCentred(raw, profile.steer.calibration) * 0.5 * rotation;
  }

  /** Match and map the browser's gamepads; undefined without a wheel. */
  poll(): InputFrame | undefined {
    const nav = globalThis.navigator as Navigator | undefined;
    if (!nav || typeof nav.getGamepads !== "function") return undefined;
    this.match(nav.getGamepads() as ArrayLike<GamepadLike | null>);
    return this.map();
  }
}

/** Whether a profile's `match` pattern takes a `Gamepad.id`. */
export function matches(pattern: string, id: string): boolean {
  try {
    // A leading `(?i)` asks for case-insensitive matching.
    const insensitive = pattern.startsWith("(?i)");
    const re = new RegExp(insensitive ? pattern.slice(4) : pattern, insensitive ? "i" : "");
    return re.test(id);
  } catch {
    return false;
  }
}

/** An axis {@link AxisFinder} found moving, with the raw range it saw. */
export interface AxisFound {
  device: DeviceRole;
  axis: number;
  /** Raw travel seen. */
  travel: number;
  /** Lowest and highest raw value seen. */
  min: number;
  max: number;
}

/**
 * Finds which axis the user is moving: feed it gamepad snapshots while they
 * press one pedal or turn the wheel, and it reports the axis with the most
 * travel once that travel is clear. Used by the setup flow to assign
 * controls without knowing the device's axis order.
 */
export class AxisFinder {
  private readonly lo = new Map<string, number>();
  private readonly hi = new Map<string, number>();

  sample(role: DeviceRole, pad: GamepadLike): void {
    for (let i = 0; i < pad.axes.length; i++) {
      const key = `${role}:${i}`;
      const v = pad.axes[i] ?? 0;
      this.lo.set(key, Math.min(this.lo.get(key) ?? v, v));
      this.hi.set(key, Math.max(this.hi.get(key) ?? v, v));
    }
  }

  /**
   * The moving axis once its travel exceeds `threshold`, else undefined,
   * leaving out the axes in `exclude` (ones already assigned, so brushing
   * the throttle while finding the brake does not pick the throttle
   * again). The result carries the range seen, and {@link binding} turns
   * it into a calibrated binding.
   */
  result(
    threshold = 0.5,
    exclude: ReadonlyArray<{ device: DeviceRole; axis: number }> = [],
  ): AxisFound | undefined {
    let best: AxisFound | undefined;
    for (const [key, lo] of this.lo) {
      const hi = this.hi.get(key) ?? lo;
      const travel = hi - lo;
      if (travel > threshold && (!best || travel > best.travel)) {
        const [device, axis] = key.split(":");
        const found: AxisFound = {
          device: device as DeviceRole,
          axis: Number(axis),
          travel,
          min: lo,
          max: hi,
        };
        if (exclude.some((e) => e.device === found.device && e.axis === found.axis)) continue;
        best = found;
      }
    }
    return best;
  }

  /**
   * A binding for a found axis, calibrated over the range seen. `rest` is
   * the axis's raw value at rest (released pedal, centred wheel): it sets a
   * centred axis's centre, and a pedal that reads high at rest is inverted.
   */
  binding(found: AxisFound, centred: boolean, rest?: number): AxisBinding {
    const cal = new AxisCalibrator(centred);
    cal.sample(found.min);
    cal.sample(found.max);
    if (rest !== undefined) cal.rest(rest);
    const calibration = cal.result() ?? {
      min: found.min,
      max: found.max,
      deadzone: centred ? CENTRED_DEADZONE : 0.03,
      invert: false,
      exponent: 1,
    };
    return { device: found.device, axis: found.axis, calibration };
  }

  reset(): void {
    this.lo.clear();
    this.hi.clear();
  }
}
