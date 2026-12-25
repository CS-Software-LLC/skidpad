/**
 * The guided wheel setup (ADR-0051): the driver shows each control once and
 * the result is a {@link WheelProfile}. No list of wheel models is needed.
 * It is a state machine fed with gamepad snapshots, so it runs without a
 * browser; the host shows the step, keeps the wheel's force at zero until it
 * ends, and saves the result. Ported from Contact Patch's `WheelSetup`. The
 * thresholds are this project's own choices; none is from a published source.
 */
import {
  builtinProfiles,
  CENTRED_DEADZONE,
  type AxisBinding,
  type ButtonBinding,
  type DeviceRole,
  type GearSlot,
  type WheelProfile,
} from "./calibration.js";
import { matches, type GamepadLike } from "./wheel.js";

export type WheelSetupStep =
  /** Rim straight, feet off the pedals: confirm. */
  | "straight"
  /** Rim a quarter turn to the right, held there: confirm. */
  | "turn"
  /** Press fully and let go (confirm skips); the same for the next two. */
  | "throttle"
  | "brake"
  | "clutch"
  /** Press the button or paddle (confirm skips). */
  | "shiftUp"
  | "shiftDown"
  /**
   * Put the H-shifter in the gear `WheelSetup.gear` and leave it there; asked
   * for each gear in turn, then reverse. Confirm skips: at first gear the
   * whole shifter, later the forward gears that are left.
   */
  | "gear"
  /** Try it; confirm saves, adjust changes the rotation. */
  | "review"
  | "saved"
  | "cancelled";

export type WheelSetupProblem =
  /** No wheel is answering. */
  | "wheel-missing"
  /** No axis moved far enough to be a quarter turn. */
  | "turn-too-small"
  /** A wheel whose right is known was turned left. */
  | "turned-left";

export interface WheelSetupKeys {
  confirm?: boolean;
  cancel?: boolean;
  /** Rotation up (1) or down (−1) by 10°, in review. */
  adjust?: number;
}

export interface WheelSetupOptions {
  /**
   * The rotation the wheel is known to be set to, degrees lock to lock (a
   * force-feedback sink set it). Then the quarter turn only finds the axis.
   */
  rotationDeg?: number | undefined;
  /**
   * The rotation to store in the profile, degrees, when `rotationDeg` is
   * one a sink set for the car: what the wheel is given without a car.
   */
  profileRotationDeg?: number | undefined;
}

const TURN_DEG = 90;
const MIN_ROTATION = 90;
const MAX_ROTATION = 3600;
/** Rotations wheels are usually set to; a hand-held quarter turn is not exact. */
const USUAL_ROTATIONS = [
  180, 240, 270, 360, 450, 540, 720, 900, 1080, 1440, 1800, 2160, 2520,
] as const;
/** How near a usual rotation the measured one must be to be taken for it. */
const USUAL_BAND = 0.06;

// Finding a pedal, in raw units (the whole range is 2).
/** A movement worth counting. */
const LEG = 0.25;
/** The least a pedal must move. */
const MIN_TRAVEL = 0.3;
const STILL_BAND = 0.02;
/** How long a pedal must rest before it counts as let go, s. */
const STILL_TIME = 0.25;
/** Back where it was: fraction of the travel seen. */
const RETURN_BAND = 0.1;
/** A control the browser has not had a report from yet reads zero. */
const UNREAD_BAND = 0.02;
/** Change in one sample that no hand makes: the first report of such a control. */
const JUMP = 0.5;
/** Fraction of a pedal's travel, at the pressed end, that reads as fully pressed. */
const END_SLACK = 0.03;
/** How long a lever must stay in a slot, s; a paddle or a knock does not. */
const SLOT_TIME = 0.3;
/** The most forward gears an H-shifter has. */
const MAX_SLOTS = 7;
/** Fraction of its travel at rest that reads as released. */
const PEDAL_DEADZONE = 0.03;

/** One axis's movement since a step began, as legs between turning points. */
class Track {
  private readonly start: number;
  min: number;
  max: number;
  private extreme: number;
  private anchor: number;
  private still = 0;
  private direction = 0;
  private legs = 0;

  constructor(v: number) {
    this.start = this.min = this.max = this.extreme = this.anchor = v;
  }

  move(v: number, dt: number): void {
    this.min = Math.min(this.min, v);
    this.max = Math.max(this.max, v);
    if (Math.abs(v - this.anchor) > STILL_BAND) {
      this.anchor = v;
      this.still = 0;
    } else {
      this.still += dt;
    }
    if (this.direction === 0) {
      if (Math.abs(v - this.start) >= LEG) {
        this.direction = v > this.start ? 1 : -1;
        this.legs = 1;
        this.extreme = v;
      }
    } else if ((v - this.extreme) * this.direction > 0) {
      this.extreme = v;
    } else if (Math.abs(v - this.extreme) >= LEG) {
      this.direction = -this.direction;
      this.legs++;
      this.extreme = v;
    }
  }

  pressedAndReleased(v: number): boolean {
    const travel = this.max - this.min;
    if (this.still < STILL_TIME || travel < MIN_TRAVEL) return false;
    // There and back again.
    if (this.legs >= 2 && Math.abs(v - this.start) <= RETURN_BAND * travel) return true;
    // It read zero until it was first touched, then jumped to its real
    // rest: so to rest, pressed, and to rest again.
    return (
      Math.abs(this.start) <= UNREAD_BAND &&
      this.legs >= 3 &&
      this.min < -0.5 &&
      this.max > 0.5 &&
      Math.min(v - this.min, this.max - v) <= RETURN_BAND * travel
    );
  }
}

interface Found {
  steerAxis: number;
  reversed: boolean;
  rotationDeg: number;
  throttle?: AxisBinding;
  brake?: AxisBinding;
  clutch?: AxisBinding;
  shiftUp?: ButtonBinding;
  shiftDown?: ButtonBinding;
  slots: GearSlot[];
}

const NEXT: Partial<Record<WheelSetupStep, WheelSetupStep>> = {
  throttle: "brake",
  brake: "clutch",
  clutch: "shiftUp",
  shiftUp: "shiftDown",
  shiftDown: "gear",
};

export class WheelSetup {
  private now: WheelSetupStep = "straight";
  private trouble: WheelSetupProblem | undefined;
  private found: Found = { steerAxis: 0, reversed: false, rotationDeg: 900, slots: [] };
  private gearValue = 1;
  /** Buttons pressed since the step began and still down, and for how long, s. */
  private readonly staying = new Map<string, number>();
  /** The ids and gamepad slots of the wheel, the pedals and a shifter, once found. */
  private wheel: { id: string; index: number } | undefined;
  private pedals: { id: string; index: number } | undefined;
  private shifter: { id: string; index: number } | undefined;
  private readonly tracks = new Map<string, Track>();
  /** Each axis where the rim was straight, and at the last sample. */
  private readonly straight = new Map<string, number>();
  private readonly last = new Map<string, number>();
  /** Axes that are really a hat switch, which reads outside −1 … 1 at rest. */
  private readonly hats = new Set<string>();
  private readonly held = new Map<string, boolean>();
  private fresh = true;

  constructor(private readonly options: WheelSetupOptions = {}) {}

  get step(): WheelSetupStep {
    return this.now;
  }

  /** The gear asked for in the `gear` step: 1 … 7, or −1 for reverse. */
  get gear(): number {
    return this.gearValue;
  }

  get running(): boolean {
    return this.now !== "saved" && this.now !== "cancelled";
  }

  get problem(): WheelSetupProblem | undefined {
    return this.trouble;
  }

  /** The profile so far; undefined until the steering has been found. */
  get profile(): WheelProfile | undefined {
    const { wheel, pedals, shifter, found: f } = this;
    if (!wheel || this.now === "turn" || this.now === "straight") return undefined;
    const known = knownProfile(wheel.id);
    const taken = (b: ButtonBinding): boolean =>
      [f.shiftUp, f.shiftDown, ...f.slots].some(
        (s) => s?.device === b.device && s.button === b.button,
      );
    // The setup does not ask for these, so a known wheel keeps its own.
    const keep = (b: ButtonBinding | undefined): boolean => b !== undefined && !taken(b);
    return {
      id: `setup:${wheel.id}`,
      name: wheel.id.replace(/\s*\(.*$/, "") || wheel.id,
      match: {
        wheel: exactly(wheel.id),
        ...(pedals && { pedals: exactly(pedals.id) }),
        ...(shifter && { shifter: exactly(shifter.id) }),
      },
      configured: true,
      rotationDeg: this.options.profileRotationDeg ?? f.rotationDeg,
      steer: {
        device: "wheel",
        axis: f.steerAxis,
        calibration: {
          min: -1,
          max: 1,
          center: 0,
          deadzone: CENTRED_DEADZONE,
          invert: f.reversed,
          exponent: 1,
        },
      },
      ...(f.throttle && { throttle: f.throttle }),
      ...(f.brake && { brake: f.brake }),
      ...(f.clutch && { clutch: f.clutch }),
      ...(f.shiftUp && { shiftUp: f.shiftUp }),
      ...(f.shiftDown && { shiftDown: f.shiftDown }),
      ...(f.slots.length > 0 && { hShifter: f.slots.map((s) => ({ ...s })) }),
      ...(keep(known?.handbrake) && { handbrake: known!.handbrake! }),
      ...(keep(known?.reverse) && { reverse: known!.reverse! }),
    };
  }

  /** Feed it `navigator.getGamepads()` and the keys, `dt` seconds after the last call. */
  update(
    pads: ArrayLike<GamepadLike | null | undefined>,
    dt: number,
    keys: WheelSetupKeys = {},
  ): void {
    if (!this.running) return;
    if (keys.cancel) {
      this.now = "cancelled";
      return;
    }
    const list: GamepadLike[] = [];
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected && p.mapping !== "standard") list.push(p);
    }
    const missing = this.wheel
      ? !list.some((p) => p.index === this.wheel!.index && p.id === this.wheel!.id)
      : list.length === 0;
    if (missing) {
      this.trouble = "wheel-missing";
      return;
    }
    for (const p of list) {
      for (let a = 0; a < p.axes.length; a++) {
        if (Math.abs(p.axes[a]!) > 1.01) this.hats.add(key(p, a));
      }
    }
    if (this.fresh || this.trouble === "wheel-missing") {
      this.fresh = false;
      this.enter(this.now, list); // back: start this step again
    }
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
    const confirm = keys.confirm === true;
    switch (this.now) {
      case "straight":
        if (confirm) {
          this.straight.clear();
          this.eachAxis(list, (k, v) => this.straight.set(k, v));
          this.enter("turn", list);
        }
        break;
      case "turn":
        // A control's first report can jump from the zero it read before.
        this.eachAxis(list, (k, v) => {
          if (Math.abs(v - (this.last.get(k) ?? v)) > JUMP) this.straight.set(k, v);
          this.last.set(k, v);
        });
        if (confirm) this.findSteering(list);
        break;
      case "throttle":
      case "brake":
      case "clutch": {
        const pedal = this.findPedal(list, step);
        if (pedal) this.found[this.now] = pedal;
        if (pedal || confirm) this.enter(NEXT[this.now]!, list);
        break;
      }
      case "shiftUp":
      case "shiftDown": {
        const button = this.findButton(list);
        if (button) this.found[this.now] = button;
        if (button || confirm) this.enter(NEXT[this.now]!, list);
        break;
      }
      case "gear": {
        const slot = this.findSlot(list, step);
        if (slot) this.found.slots.push({ gear: this.gearValue, ...slot });
        if (!slot && !confirm) break;
        const last = this.gearValue < 0 || this.found.slots.length === 0;
        if (last) {
          this.enter("review", list);
        } else {
          this.gearValue = slot && this.gearValue < MAX_SLOTS ? this.gearValue + 1 : -1;
          this.enter("gear", list);
        }
        break;
      }
      case "review": {
        const by = Math.sign(keys.adjust ?? 0);
        if (by !== 0 && this.options.profileRotationDeg === undefined) {
          this.found.rotationDeg = clampRotation(this.found.rotationDeg + 10 * by);
        }
        if (confirm) this.now = "saved";
        break;
      }
    }
  }

  private enter(step: WheelSetupStep, list: readonly GamepadLike[]): void {
    this.now = step;
    this.trouble = undefined;
    this.tracks.clear();
    this.last.clear();
    this.eachAxis(list, (k, v) => {
      this.tracks.set(k, new Track(v));
      this.last.set(k, v);
    });
    this.staying.clear();
    this.held.clear();
    for (const p of list) {
      for (let b = 0; b < p.buttons.length; b++) this.held.set(key(p, b), p.buttons[b]!.pressed);
    }
  }

  private eachAxis(
    list: readonly GamepadLike[],
    f: (key: string, v: number, pad: GamepadLike, axis: number) => void,
  ): void {
    for (const p of list) {
      for (let a = 0; a < p.axes.length; a++) {
        const k = key(p, a);
        const v = p.axes[a]!;
        if (Number.isFinite(v) && !this.hats.has(k)) f(k, Math.max(-1, Math.min(1, v)), p, a);
      }
    }
  }

  private findSteering(list: readonly GamepadLike[]): void {
    let most = 0;
    let pad: GamepadLike | undefined;
    let axis = 0;
    this.eachAxis(list, (k, v, p, a) => {
      const moved = v - (this.straight.get(k) ?? v);
      if (Math.abs(moved) > Math.abs(most)) {
        most = moved;
        pad = p;
        axis = a;
      }
    });
    // A quarter turn of the widest rotation allowed.
    if (!pad || Math.abs(most) < (2 * TURN_DEG) / MAX_ROTATION) {
      this.trouble = "turn-too-small";
      return;
    }
    // Known to read right as positive on axis 0: a mirrored axis would send
    // the force the wrong way.
    if (isGPro(pad.id) && axis === 0 && most < 0) {
      this.trouble = "turned-left";
      return;
    }
    this.wheel = { id: pad.id, index: pad.index };
    this.found = {
      slots: [],
      steerAxis: axis,
      reversed: most < 0,
      rotationDeg: this.options.rotationDeg ?? nearestRotation((2 * TURN_DEG) / Math.abs(most)),
    };
    this.enter("throttle", list);
  }

  /**
   * The device's role: `other` for one not used yet, or undefined when the
   * profile already holds another device in that role.
   */
  private role(p: GamepadLike, other: "pedals" | "shifter"): DeviceRole | undefined {
    if (p.index === this.wheel!.index) return "wheel";
    if (p.index === this.pedals?.index) return "pedals";
    if (p.index === this.shifter?.index) return "shifter";
    return this[other] ? undefined : other;
  }

  private bindDevice(p: GamepadLike, role: DeviceRole): void {
    if (role !== "wheel") this[role] ??= { id: p.id, index: p.index };
  }

  private findPedal(list: readonly GamepadLike[], dt: number): AxisBinding | undefined {
    let best: { travel: number; pad: GamepadLike; binding: AxisBinding } | undefined;
    this.eachAxis(list, (k, v, pad, axis) => {
      const device = this.role(pad, "pedals");
      if (!device) return;
      let t = this.tracks.get(k);
      if (!t) this.tracks.set(k, (t = new Track(v)));
      t.move(v, dt);
      if (!t.pressedAndReleased(v)) return;
      const end = t.max - v > v - t.min ? t.max : t.min;
      const binding: AxisBinding = {
        device,
        axis,
        calibration: {
          min: v,
          max: end - END_SLACK * (end - v),
          deadzone: PEDAL_DEADZONE,
          invert: false,
          exponent: 1,
        },
      };
      if (this.taken(binding)) {
        this.tracks.set(k, new Track(v)); // the wrong pedal; keep waiting for this one
      } else if (!best || t.max - t.min > best.travel) {
        best = { travel: t.max - t.min, pad, binding };
      }
    });
    if (best) this.bindDevice(best.pad, best.binding.device);
    return best?.binding;
  }

  private taken(b: AxisBinding): boolean {
    if (b.device === "wheel" && b.axis === this.found.steerAxis) return true;
    const way = (x: AxisBinding): number => Math.sign(x.calibration.max - x.calibration.min);
    // Two pedals can share an axis when they push it opposite ways.
    return [this.found.throttle, this.found.brake, this.found.clutch].some(
      (p) => p && p.device === b.device && p.axis === b.axis && way(p) === way(b),
    );
  }

  private findButton(list: readonly GamepadLike[]): ButtonBinding | undefined {
    let found: ButtonBinding | undefined;
    for (const p of list) {
      const device = this.role(p, "shifter");
      if (!device) continue;
      for (let button = 0; button < p.buttons.length; button++) {
        const k = key(p, button);
        const down = p.buttons[button]!.pressed;
        const pressed = down && !(this.held.get(k) ?? false);
        this.held.set(k, down);
        const up = this.found.shiftUp;
        const same = this.now === "shiftDown" && up?.device === device && up.button === button;
        if (pressed && !same && !found) {
          found = { device, button };
          this.bindDevice(p, device);
        }
      }
    }
    return found;
  }

  /** The slot the lever was put in and left in; not one already used. */
  private findSlot(list: readonly GamepadLike[], dt: number): ButtonBinding | undefined {
    const { shiftUp, shiftDown, slots } = this.found;
    for (const p of list) {
      const device = this.role(p, "shifter");
      if (!device) continue;
      for (let button = 0; button < p.buttons.length; button++) {
        const k = key(p, button);
        const down = p.buttons[button]!.pressed;
        const pressed = down && !(this.held.get(k) ?? false);
        this.held.set(k, down);
        if (!down) this.staying.delete(k);
        else if (pressed) this.staying.set(k, 0);
        const since = this.staying.get(k);
        if (since === undefined) continue;
        this.staying.set(k, since + dt);
        const used = [shiftUp, shiftDown, ...slots].some(
          (s) => s?.device === device && s.button === button,
        );
        if (used || since + dt < SLOT_TIME) continue;
        this.bindDevice(p, device);
        return { device, button };
      }
    }
    return undefined;
  }
}

/**
 * Whether to hold the force after connecting until `checkDirection()` has
 * seen which way it turns the wheel: for a profile from the guided setup,
 * on every wheel but a G PRO whose steering reads as it was driven.
 */
export function needsDirectionCheck(profile: WheelProfile | undefined, wheelId: string): boolean {
  if (!profile?.configured) return false;
  return !(isGPro(wheelId) && profile.steer.axis === 0 && !profile.steer.calibration.invert);
}

/**
 * The profiles to match against: the saved ones first, then the built-in
 * ones they do not replace, so another wheel still works.
 */
export function withBuiltinProfiles(saved: readonly WheelProfile[]): WheelProfile[] {
  return [...saved, ...builtinProfiles().filter((b) => !saved.some((p) => p.id === b.id))];
}

const key = (p: GamepadLike, i: number): string => `${p.index}:${i}`;

const knownProfile = (id: string): WheelProfile | undefined =>
  builtinProfiles().find((p) => matches(p.match.wheel, id));

const isGPro = (id: string): boolean => knownProfile(id)?.id === "logitech-g-pro";

const exactly = (id: string): string => `^${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;

const clampRotation = (deg: number): number => Math.max(MIN_ROTATION, Math.min(MAX_ROTATION, deg));

function nearestRotation(deg: number): number {
  let best = Math.round(deg / 10) * 10;
  let error = USUAL_BAND;
  for (const u of USUAL_ROTATIONS) {
    const e = Math.abs(u - deg) / deg;
    if (e < error) {
      error = e;
      best = u;
    }
  }
  return clampRotation(best);
}
