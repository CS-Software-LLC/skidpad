/**
 * The guided wheel setup (ADR-0051), ported from Contact Patch's
 * `WheelSetupTests.cpp`. The limit the owner approved there: swapped,
 * reversed or missing pedals never press the throttle or brake by
 * themselves.
 */
import { describe, expect, it } from "vitest";
import {
  WheelInput,
  WheelSetup,
  builtinProfiles,
  loadProfiles,
  needsDirectionCheck,
  saveProfiles,
  withBuiltinProfiles,
  type AxisBinding,
  type WheelProfile,
  type WheelSetupKeys,
  type WheelSetupOptions,
} from "../src/index.js";

interface Pad {
  id: string;
  index: number;
  connected: boolean;
  mapping?: string;
  axes: number[];
  buttons: Array<{ value: number; pressed: boolean }>;
}

const pad = (index: number, id: string, axes = 8): Pad => ({
  id,
  index,
  connected: true,
  mapping: "",
  axes: new Array<number>(axes).fill(0),
  buttons: Array.from({ length: 16 }, () => ({ value: 0, pressed: false })),
});

const OTHER = "Some Wheel (Vendor: 1234 Product: 5678)";
const G_PRO = "PRO Racing Wheel for Xbox/PC (Vendor: 046d Product: c272)";
const PEDALS = "Some (USB) Pedals [v1.0] (Vendor: abcd Product: 0001)";

class Rig {
  readonly wheel: Pad;
  readonly pedals: Pad;
  pads: Pad[];
  setup: WheelSetup;

  constructor(id = OTHER, options: WheelSetupOptions = {}) {
    this.wheel = pad(0, id);
    this.pedals = pad(1, PEDALS);
    this.pads = [this.wheel];
    this.setup = new WheelSetup(options);
  }

  frames(n: number, keys: WheelSetupKeys = {}): void {
    for (let i = 0; i < n; i++) this.setup.update(this.pads, 1 / 60, keys);
  }
  confirm(): void {
    this.frames(1, { confirm: true });
  }
  slide(p: Pad, axis: number, to: number, frames = 15): void {
    const from = p.axes[axis]!;
    for (let i = 1; i <= frames; i++) {
      p.axes[axis] = from + ((to - from) * i) / frames;
      this.frames(1);
    }
  }
  press(p: Pad, axis: number, rest: number, full: number): void {
    this.slide(p, axis, full);
    this.frames(30); // held: must not count as released
    this.slide(p, axis, rest);
    this.frames(30);
  }
  tap(p: Pad, button: number): void {
    p.buttons[button] = { value: 1, pressed: true };
    this.frames(3);
    p.buttons[button] = { value: 0, pressed: false };
    this.frames(3);
  }
  /** Straight, then a quarter turn right of a wheel with this rotation. */
  steer(rotation: number, axis = 0, sign = 1): void {
    this.frames(5);
    this.confirm();
    this.slide(this.wheel, axis, (sign * 180) / rotation);
    this.confirm();
    this.slide(this.wheel, axis, 0);
    this.frames(10);
  }
  reader(): WheelInput {
    return new WheelInput({ profiles: [this.setup.profile!] });
  }
}

const read = (w: WheelInput, pads: Pad[]) => {
  w.match(pads);
  return w.map()!;
};

describe("guided wheel setup", () => {
  it("finds everything on a wheel unlike the G PRO", () => {
    const r = new Rig();
    r.pads = [r.wheel, r.pedals]; // pedals on their own plug
    r.wheel.axes[1] = 1; // the throttle rests high
    r.pedals.axes[5] = -1;
    r.pedals.axes[2] = -0.9;
    r.steer(900, 0, -1); // reversed
    expect(r.setup.step).toBe("throttle");
    r.press(r.wheel, 1, 1, -1);
    expect(r.setup.step).toBe("brake");
    r.press(r.pedals, 5, -1, 0.2); // a load cell that never reaches its end
    expect(r.setup.step).toBe("clutch");
    r.press(r.pedals, 2, -0.9, 0.95);
    expect(r.setup.step).toBe("shiftUp");
    r.tap(r.wheel, 12);
    expect(r.setup.step).toBe("shiftDown");
    r.tap(r.wheel, 12); // the same button does not count twice
    expect(r.setup.step).toBe("shiftDown");
    r.tap(r.pedals, 3);
    expect(r.setup.step).toBe("review");
    r.confirm();
    expect(r.setup.step).toBe("saved");

    const p = r.setup.profile!;
    expect(p).toMatchObject({
      name: "Some Wheel",
      configured: true,
      rotationDeg: 900,
      shiftUp: { device: "wheel", button: 12 },
      shiftDown: { device: "pedals", button: 3 },
    });
    expect(p.steer.calibration.invert).toBe(true);

    const w = r.reader();
    expect(read(w, r.pads)).toMatchObject({ throttle: 0, brake: 0, clutch: 0 });
    r.wheel.axes[0] = -0.2; // 90° right on this wheel
    r.wheel.axes[1] = -1;
    r.pedals.axes[5] = 0.2;
    r.pedals.axes[2] = 0.025; // halfway
    const at = read(w, r.pads);
    expect(w.status.wheelAngleDeg).toBeCloseTo(90, 9);
    expect(at.throttle).toBe(1);
    expect(at.brake).toBe(1);
    expect(at.clutch).toBeCloseTo(0.5, 1);
  });

  it("lets a combined axis serve both pedals", () => {
    const r = new Rig();
    r.steer(540);
    r.press(r.wheel, 1, 0, 1);
    expect(r.setup.step).toBe("brake");
    r.press(r.wheel, 1, 0, 1); // the throttle again: not the brake
    expect(r.setup.step).toBe("brake");
    r.press(r.wheel, 1, 0, -1);
    expect(r.setup.step).toBe("clutch");
    const w = r.reader();
    expect(read(w, r.pads).brake).toBe(0);
    r.wheel.axes[1] = -1;
    expect(read(w, r.pads)).toMatchObject({ brake: 1, throttle: 0 });
  });

  it("copes with controls that read zero until first touched, as browsers report them", () => {
    const r = new Rig();
    r.frames(5);
    r.confirm();
    r.slide(r.wheel, 0, 0.1);
    r.wheel.axes[3] = -1; // the pedals' first report comes while the rim turns
    r.slide(r.wheel, 0, 0.2);
    r.confirm();
    expect(r.setup.profile!.steer.axis).toBe(0);
    expect(r.setup.profile!.rotationDeg).toBe(900);

    const s = new Rig();
    s.steer(1080);
    s.wheel.axes[3] = -0.98;
    s.frames(1);
    s.slide(s.wheel, 3, 1);
    s.frames(60);
    expect(s.setup.step).toBe("throttle"); // still held down
    s.slide(s.wheel, 3, -1);
    s.frames(30);
    expect(s.setup.step).toBe("brake");
    expect(s.setup.profile!.throttle!.calibration.min).toBeCloseTo(-1);
  });

  it("ignores pumping, steering and the hat switch while finding a pedal", () => {
    const r = new Rig();
    r.wheel.axes[3] = -1;
    r.wheel.axes[7] = 3.2857; // a hat at rest, as Chromium reports it
    r.steer(900);
    r.slide(r.wheel, 0, 0.8);
    r.slide(r.wheel, 0, 0);
    r.frames(30);
    for (const v of [-1, 3.2857]) {
      r.wheel.axes[7] = v;
      r.frames(30);
    }
    expect(r.setup.step).toBe("throttle");
    for (const v of [0.9, 0.2, 1]) r.slide(r.wheel, 3, v);
    r.frames(60); // pumped, then held
    expect(r.setup.step).toBe("throttle");
    r.slide(r.wheel, 3, -1);
    r.frames(30);
    expect(r.setup.step).toBe("brake");
    expect(r.setup.profile!.throttle).toMatchObject({ axis: 3 });
  });

  it("takes a hand-held quarter turn for the wheel's usual rotation", () => {
    for (const rotation of [270, 540, 900, 1080, 2520]) {
      for (const error of [0.96, 1, 1.04]) {
        const r = new Rig();
        r.steer(rotation / error);
        expect(r.setup.profile!.rotationDeg, `${rotation} ×${error}`).toBe(rotation);
      }
    }
  });

  it("keeps the rotation a force-feedback sink has set for the car", () => {
    // The kart's 125°: a quarter turn is more than the axis has, and the
    // profile gets the wheel's own rotation, not the car's.
    const r = new Rig(OTHER, { rotationDeg: 125, profileRotationDeg: 1080 });
    r.frames(1);
    r.confirm();
    r.slide(r.wheel, 0, 1);
    r.confirm();
    expect(r.setup.step).toBe("throttle");
    expect(r.setup.profile!.rotationDeg).toBe(1080);
  });

  it("asks again, cancels, and survives unplugging", () => {
    const r = new Rig();
    r.pads = [];
    r.frames(1);
    expect(r.setup.problem).toBe("wheel-missing");
    r.pads = [{ ...pad(0, "Xbox (STANDARD GAMEPAD)"), mapping: "standard" }];
    r.confirm();
    expect(r.setup.step).toBe("straight"); // a gamepad is not a wheel
    r.pads = [r.wheel];
    r.confirm();
    r.confirm(); // not turned
    expect([r.setup.step, r.setup.problem]).toEqual(["turn", "turn-too-small"]);
    r.slide(r.wheel, 0, 0.2);
    r.confirm();
    r.wheel.connected = false;
    r.confirm();
    expect([r.setup.step, r.setup.problem]).toEqual(["throttle", "wheel-missing"]);
    r.wheel.connected = true;
    r.frames(1);
    expect(r.setup.problem).toBeUndefined();
    r.frames(1, { cancel: true });
    expect([r.setup.step, r.setup.running]).toEqual(["cancelled", false]);
  });

  it("does not take a left turn for a mirrored axis on a G PRO", () => {
    const r = new Rig(G_PRO);
    r.frames(1);
    r.confirm();
    r.slide(r.wheel, 0, -0.2);
    r.confirm();
    expect([r.setup.step, r.setup.problem]).toEqual(["turn", "turned-left"]);
    r.slide(r.wheel, 0, 0.2);
    r.confirm();
    expect(r.setup.step).toBe("throttle");
    // It keeps the buttons the setup does not ask about, unless reused.
    expect(r.setup.profile!.handbrake?.button).toBe(3);
    for (let i = 0; i < 3; i++) r.confirm();
    r.tap(r.wheel, 3);
    expect(r.setup.profile!.handbrake).toBeUndefined();
    expect(r.setup.profile!.reverse?.button).toBe(2);
  });

  it("asks for a direction check on every wheel but a G PRO as driven", () => {
    const g = new Rig(G_PRO);
    g.steer(900);
    const p = g.setup.profile!;
    expect(needsDirectionCheck(p, G_PRO)).toBe(false);
    expect(needsDirectionCheck({ ...p, steer: { ...p.steer, axis: 2 } }, G_PRO)).toBe(true);
    const o = new Rig();
    o.steer(900);
    expect(needsDirectionCheck(o.setup.profile, OTHER)).toBe(true);
    expect(needsDirectionCheck(builtinProfiles()[1], OTHER)).toBe(false);
    expect(needsDirectionCheck(undefined, OTHER)).toBe(false);
  });

  it("leaves skipped controls off", () => {
    const r = new Rig();
    r.steer(900);
    for (let i = 0; i < 6; i++) r.confirm(); // three pedals, two buttons, save
    expect(r.setup.step).toBe("saved");
    r.wheel.axes.fill(1);
    r.wheel.buttons = r.wheel.buttons.map(() => ({ value: 1, pressed: true }));
    const w = r.reader();
    for (let i = 0; i < 3; i++) {
      expect(read(w, r.pads)).toMatchObject({ throttle: 0, brake: 0, clutch: 0, gear: 0 });
    }
  });

  it("saves and matches only its own devices, ahead of the built-in profiles", () => {
    const r = new Rig(G_PRO);
    r.pads = [r.wheel, r.pedals];
    r.steer(900);
    r.press(r.pedals, 0, 0, 1);
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    saveProfiles(storage, [r.setup.profile!]);
    const saved = loadProfiles(storage);
    expect(saved).toEqual([r.setup.profile]);
    const w = new WheelInput({ profiles: withBuiltinProfiles(saved) });
    expect(w.match(r.pads).profile?.configured).toBe(true);
    expect(w.status.pedals?.index).toBe(1);
    expect(w.match([pad(0, G_PRO.replace("c272", "c268"))]).profile?.id).toBe("logitech-g-pro");
    expect(w.match([pad(0, `x${G_PRO}`)]).profile?.id).toBe("logitech-g-pro");
  });

  it("does not shift for a paddle still held when a profile is set", () => {
    const r = new Rig(G_PRO);
    r.steer(900);
    for (let i = 0; i < 3; i++) r.confirm();
    r.tap(r.wheel, 4);
    const w = new WheelInput();
    w.setProfiles([r.setup.profile!]);
    r.wheel.buttons[4] = { value: 1, pressed: true };
    expect(read(w, r.pads).gear).toBe(0);
    r.wheel.buttons[4] = { value: 0, pressed: false };
    read(w, r.pads);
    r.wheel.buttons[4] = { value: 1, pressed: true };
    expect(read(w, r.pads).gear).toBe(1);
  });
});

describe("pedals from the guided setup", () => {
  const pedal = (device: "wheel" | "pedals", axis: number, rest: number, full: number) =>
    ({
      device,
      axis,
      calibration: { min: rest, max: full, deadzone: 0.03, invert: false, exponent: 1 },
    }) satisfies AxisBinding;
  const profile = (throttle?: AxisBinding, brake?: AxisBinding): WheelProfile => {
    const { throttle: _t, brake: _b, clutch: _c, ...rest } = builtinProfiles()[2]!;
    return {
      ...rest,
      configured: true,
      match: { wheel: "Some Wheel", pedals: "Pedals" },
      ...(throttle && { throttle }),
      ...(brake && { brake }),
    };
  };
  const input = (p: WheelProfile) => new WheelInput({ profiles: [p] });

  it("never press themselves, whatever the axes rest at", () => {
    // Every pair of resting positions, with pedals as wired, swapped,
    // reversed, and on a device that is not plugged in.
    const maps = [
      profile(pedal("wheel", 3, -1, 1), pedal("wheel", 4, -1, 1)),
      profile(pedal("wheel", 4, -1, 1), pedal("wheel", 3, -1, 1)),
      profile(pedal("wheel", 3, 1, -1), pedal("wheel", 4, 1, -1)),
      profile(pedal("pedals", 3, -1, 1), pedal("pedals", 4, 0, 1)),
    ];
    const rests = [-1, -0.9, -0.5, 0, 0.5, 0.9, 1];
    let pressed = 0;
    for (const m of maps) {
      for (const a of rests) {
        for (const b of rests) {
          const p = pad(0, OTHER);
          p.axes[3] = a;
          p.axes[4] = b;
          const w = input(m);
          for (let i = 0; i < 5; i++) {
            const f = read(w, [p]);
            if (f.throttle > 0 || f.brake > 0) pressed++;
          }
        }
      }
    }
    expect(pressed).toBe(0);
  });

  it("keep a reversed pedal off when it is pressed and let go", () => {
    for (const start of [-1, 0]) {
      const w = input(profile(pedal("wheel", 3, 1, -1), pedal("wheel", 4, 1, -1))); // really rest at −1
      const p = pad(0, OTHER);
      let most = 0;
      const at = (v: number) => {
        p.axes[3] = p.axes[4] = v;
        const f = read(w, [p]);
        most = Math.max(most, f.throttle, f.brake);
      };
      at(start);
      for (let round = 0; round < 3; round++) {
        for (let i = 0; i <= 20; i++) at(-0.98 + (1.98 * i) / 20);
        for (let i = 20; i >= 0; i--) at(-1 + (2 * i) / 20);
        w.recheckPedals(); // feet off, still backwards
        at(-1);
      }
      expect(most).toBe(0);
      expect([w.blocked("throttle"), w.blocked("brake"), w.blocked("clutch")]).toEqual([
        true,
        true,
        false,
      ]);
    }
  });

  it("work again after a recheck when a foot was on one at the start", () => {
    const w = input(profile(undefined, pedal("wheel", 4, -1, 1)));
    const p = pad(0, OTHER);
    p.axes[4] = 1;
    expect(read(w, [p]).brake).toBe(0);
    p.axes[4] = -1;
    expect(read(w, [p]).brake).toBe(0);
    expect(w.blocked("brake")).toBe(true);
    w.recheckPedals();
    expect(read(w, [p]).brake).toBe(0);
    expect(w.blocked("brake")).toBe(false);
    p.axes[4] = 1;
    expect(read(w, [p]).brake).toBe(1);
  });

  it("let go when their device disappears, and wait for a release after", () => {
    const w = input(profile(pedal("pedals", 1, -1, 1)));
    const p = pad(0, OTHER);
    const q = pad(1, PEDALS);
    const at = (v: number, here = true) => {
      q.axes[1] = v;
      return read(w, here ? [p, q] : [p]).throttle;
    };
    at(-1);
    expect(at(1)).toBe(1);
    expect(at(1, false)).toBe(0);
    expect(at(1)).toBe(0); // back, and still pressed
    expect(at(NaN)).toBe(0);
    at(-1);
    expect(at(1)).toBe(1);
  });
});
