import { describe, expect, it } from "vitest";
import { applyDeadzone, responseCurve, Ramp, KeyboardInput, GamepadInput } from "../src/index.js";

describe("filters", () => {
  it("deadzone rescales to full range", () => {
    expect(applyDeadzone(0.05, 0.1)).toBe(0);
    expect(applyDeadzone(1, 0.1)).toBe(1);
    expect(applyDeadzone(-1, 0.1)).toBe(-1);
    expect(applyDeadzone(0.55, 0.1)).toBeCloseTo(0.5);
  });

  it("response curve keeps sign and endpoints", () => {
    expect(responseCurve(0.5, 2)).toBeCloseTo(0.25);
    expect(responseCurve(-0.5, 2)).toBeCloseTo(-0.25);
    expect(responseCurve(1, 3)).toBe(1);
  });

  it("ramp rises, falls, and crosses zero at the fall rate", () => {
    const r = new Ramp({ riseRate: 2, fallRate: 4 });
    expect(r.update(1, 0.25)).toBeCloseTo(0.5);
    expect(r.update(1, 1)).toBe(1);
    expect(r.update(0, 0.125)).toBeCloseTo(0.5);
    expect(r.update(-1, 0.125)).toBeCloseTo(0);
    expect(r.update(-1, 0.25)).toBeCloseTo(-0.5);
  });
});

describe("KeyboardInput", () => {
  it("produces analog-like frames from held keys", () => {
    const k = new KeyboardInput();
    k.keyDown("ArrowUp");
    k.keyDown("KeyD");
    const f1 = k.update(0.1);
    expect(f1.throttle).toBeGreaterThan(0);
    expect(f1.throttle).toBeLessThan(1);
    expect(f1.steer).toBeGreaterThan(0);
    k.keyUp("ArrowUp");
    k.keyDown("Space");
    const f2 = k.update(1);
    expect(f2.throttle).toBe(0);
    expect(f2.steer).toBe(1);
    expect(f2.handbrake).toBe(1);
    expect(f2.clutch).toBe(0);
    expect(f2.gear).toBe(0);
    expect(k.attach(undefined)).toBeTypeOf("function");
  });

  it("shifts one gear per press and holds the clutch while pressed", () => {
    const k = new KeyboardInput();
    k.keyDown("KeyE");
    k.keyDown("KeyE"); // key repeat: still one shift
    expect(k.update(0.1).gear).toBe(1);
    k.keyUp("KeyE");
    k.keyDown("KeyE");
    expect(k.update(0.1).gear).toBe(2);
    k.keyUp("KeyE");
    for (let i = 0; i < 4; i++) {
      k.keyDown("KeyQ");
      k.keyUp("KeyQ");
    }
    expect(k.update(0.1).gear).toBe(-1);
    k.keyDown("KeyQ");
    k.keyUp("KeyQ");
    expect(k.update(0.1).gear).toBe(-1);
    k.keyDown("KeyC");
    expect(k.update(0.1).clutch).toBe(1);
    k.keyUp("KeyC");
    expect(k.update(0.1).clutch).toBe(0);
  });
});

describe("GamepadInput", () => {
  it("maps the standard layout", () => {
    const g = new GamepadInput({
      deadzone: 0.1,
      steerExponent: 1,
      steerSensitivity: 1,
      steerRate: Infinity,
    });
    const buttons = Array.from({ length: 8 }, () => ({ value: 0, pressed: false }));
    buttons[7] = { value: 0.8, pressed: true };
    buttons[0] = { value: 1, pressed: true };
    const f = g.map([0.55, 0, 0, 0], buttons);
    expect(f.steer).toBeCloseTo(0.5);
    expect(f.throttle).toBeCloseTo(0.8);
    expect(f.brake).toBe(0);
    expect(f.handbrake).toBe(1);
  });

  it("turns the wheel over time: winds on in 0.75 s, returns at 5 lock/s", () => {
    const g = new GamepadInput({ deadzone: 0, steerRate: 2 });
    // Full stick asks for full lock and the wheel gets there in 0.5 s.
    expect(g.map([1], [], 0.1).steer).toBeCloseTo(0.2);
    expect(g.map([1], [], 0.1).steer).toBeCloseTo(0.4);
    expect(g.map([1], [], 0.3).steer).toBeCloseTo(1);
    expect(g.map([1], [], 0.1).steer).toBeCloseTo(1);
    // Letting go unwinds faster than it wound on.
    expect(g.map([0], [], 0.1).steer).toBeCloseTo(0.5);
    // Half stick on the square curve asks for a quarter lock.
    expect(g.map([0.5], [], 1).steer).toBeCloseTo(0.25);
    // Across centre: 0.05 s back to centre, then 0.05 s winding on at 2.
    expect(g.map([-1], [], 0.1).steer).toBeCloseTo(-0.1);
    g.steerRate = 4;
    expect(g.map([-1], [], 0.1).steer).toBeCloseTo(-0.5);
    g.steerSensitivity = 0.5;
    expect(g.map([-1], [], 1).steer).toBeCloseTo(-0.5);
    expect(g.map([-1], [], 0).steer).toBeCloseTo(-0.5);
    expect(new GamepadInput({ deadzone: 0 }).map([1], [], 0.375).steer).toBeCloseTo(0.5);
  });

  it("asks for less lock as speed rises", () => {
    const g = new GamepadInput({ deadzone: 0, steerRate: Infinity });
    expect(g.map([1], []).steer).toBeCloseTo(1);
    // Half lock at the half speed (20 m/s), a fifth at twice it.
    g.speed = 20;
    expect(g.map([1], []).steer).toBeCloseTo(0.5);
    g.speed = -40;
    expect(g.map([1], []).steer).toBeCloseTo(0.2);
    g.steerSpeedHalf = Infinity;
    expect(g.map([1], []).steer).toBeCloseTo(1);
  });

  it("supports pedal axes in the −1…1 convention", () => {
    const g = new GamepadInput({ throttleAxis: 2, brakeAxis: 3 });
    const f = g.map([0, 0, 1, -1], []);
    expect(f.throttle).toBe(1);
    expect(f.brake).toBe(0);
    expect(g.poll()).toBeUndefined();
  });
});

describe("calibration", () => {
  it("maps a centred axis through its dead zone and inversion", async () => {
    const { calibrateCentred, defaultCentredCalibration } = await import("../src/index.js");
    const c = { ...defaultCentredCalibration(), min: -0.9, max: 0.8, center: -0.05, deadzone: 0.1 };
    expect(calibrateCentred(-0.05, c)).toBe(0);
    expect(calibrateCentred(0.8, c)).toBeCloseTo(1);
    expect(calibrateCentred(-0.9, c)).toBeCloseTo(-1);
    expect(calibrateCentred(0.0, c)).toBe(0); // inside the dead zone
    expect(calibrateCentred(0.8, { ...c, invert: true })).toBeCloseTo(-1);
  });

  it("maps a pedal from rest to full travel and learns an inverted one", async () => {
    const { calibratePedal, AxisCalibrator } = await import("../src/index.js");
    const cal = new AxisCalibrator(false);
    cal.rest(0.95);
    for (const v of [0.95, 0.5, -0.9, -0.95]) cal.sample(v);
    const c = cal.result()!;
    expect(c.invert).toBe(true);
    expect(calibratePedal(0.95, c)).toBe(0);
    expect(calibratePedal(-0.95, c)).toBeCloseTo(1);
    expect(new AxisCalibrator(true).result()).toBeUndefined();
  });

  it("round-trips profiles through storage", async () => {
    const { builtinProfiles, loadProfiles, saveProfiles } = await import("../src/index.js");
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    expect(loadProfiles(storage)).toEqual([]);
    saveProfiles(storage, builtinProfiles());
    expect(loadProfiles(storage).map((p) => p.id)).toEqual(builtinProfiles().map((p) => p.id));
    // A G PRO profile saved with the old, swapped paddles loads corrected.
    const gPro = builtinProfiles()[0]!;
    expect(gPro.shiftUp?.button).toBe(4);
    saveProfiles(storage, [
      {
        ...gPro,
        shiftUp: { device: "wheel", button: 5 },
        shiftDown: { device: "wheel", button: 4 },
      },
    ]);
    const [loaded] = loadProfiles(storage);
    expect(loaded!.shiftUp?.button).toBe(4);
    expect(loaded!.shiftDown?.button).toBe(5);
    // A profile saved with the old 2 % steering dead zone loads without
    // one; a dead zone set to anything else stays.
    const withDeadzone = (deadzone: number) => ({
      ...gPro,
      steer: { ...gPro.steer, calibration: { ...gPro.steer.calibration, deadzone } },
    });
    saveProfiles(storage, [withDeadzone(0.02), withDeadzone(0.05)]);
    const [cleared, kept] = loadProfiles(storage);
    expect(cleared!.steer.calibration.deadzone).toBe(0);
    expect(kept!.steer.calibration.deadzone).toBe(0.05);
  });
});

describe("WheelInput", () => {
  const pads = (steer: number, throttle: number, brake: number, paddle = false) => [
    {
      id: "Logitech G PRO Racing Wheel (Vendor: 046d Product: 2111)",
      index: 0,
      connected: true,
      axes: [steer, 0, 0, 0],
      buttons: Array.from({ length: 8 }, (_, i) => ({ value: 0, pressed: paddle && i === 4 })),
    },
    {
      id: "Logitech PRO Racing Pedals (Vendor: 046d Product: 2112)",
      index: 1,
      connected: true,
      axes: [throttle, brake, -1],
      buttons: [],
    },
  ];

  it("matches the G PRO profile across the two devices and scales steering by the car's lock", async () => {
    const { WheelInput } = await import("../src/index.js");
    const w = new WheelInput({ steeringLockDeg: 14 * 35 });
    w.match(pads(0.5, 1, -1));
    expect(w.status.profile?.id).toBe("logitech-g-pro");
    expect(w.status.pedals?.index).toBe(1);
    const f = w.map()!;
    // Half of a 900° wheel over a 490° lock.
    expect(w.status.wheelAngleDeg).toBeCloseTo(225);
    expect(f.steer).toBeCloseTo(225 / 490);
    expect(f.throttle).toBeCloseTo(1);
    expect(f.brake).toBe(0);
    expect(f.gear).toBe(0);
  });

  it("steers from the first degree off centre, with no dead zone", async () => {
    const { WheelInput } = await import("../src/index.js");
    // The hatchback: 558° of lock each way, the wheel matched to it.
    const w = new WheelInput({ steeringLockDeg: 558 });
    w.rotationDeg = 1116;
    w.match(pads(1 / 558, -1, -1));
    expect(w.map()!.steer).toBeCloseTo(1 / 558, 6);
    expect(w.status.wheelAngleDeg).toBeCloseTo(1);
  });

  it("follows a rotation set on the device, and reaches a wider lock at the end stop", async () => {
    const { WheelInput } = await import("../src/index.js");
    // The kart: 62.5° of lock each way on a wheel set to 125°.
    const w = new WheelInput({ steeringLockDeg: 62.5 });
    w.rotationDeg = 125;
    w.match(pads(1, -1, -1));
    let f = w.map()!;
    expect(w.status.wheelAngleDeg).toBeCloseTo(62.5);
    expect(f.steer).toBeCloseTo(1);
    // The crossover's 493° on a 900° wheel: full steer at the wheel's 450°.
    w.steeringLockDeg = 493;
    w.rotationDeg = 900;
    w.match(pads(1, -1, -1));
    f = w.map()!;
    expect(f.steer).toBeCloseTo(1);
    w.match(pads(0.5, -1, -1));
    expect(w.map()!.steer).toBeCloseTo(w.status.wheelAngleDeg / 450);
  });

  it("shifts on the paddle's rising edge only", async () => {
    const { WheelInput } = await import("../src/index.js");
    const w = new WheelInput();
    w.match(pads(0, -1, -1, true));
    expect(w.map()!.gear).toBe(1);
    expect(w.map()!.gear).toBe(1);
    w.match(pads(0, -1, -1, false));
    w.map();
    w.match(pads(0, -1, -1, true));
    expect(w.map()!.gear).toBe(2);
  });

  it("finds the axis the user is moving", async () => {
    const { AxisFinder } = await import("../src/index.js");
    const f = new AxisFinder();
    const pad = { id: "x", index: 0, connected: true, axes: [0, -1, 0], buttons: [] };
    f.sample("pedals", pad);
    f.sample("pedals", { ...pad, axes: [0.05, 0.9, 0] });
    expect(f.result()).toEqual({ device: "pedals", axis: 1, travel: 1.9, min: -1, max: 0.9 });
  });

  it("leaves out assigned axes and calibrates the one it finds", async () => {
    const { AxisFinder, calibratePedal } = await import("../src/index.js");
    const f = new AxisFinder();
    const pad = { id: "x", index: 0, connected: true, axes: [-1, 1, 0], buttons: [] };
    f.sample("pedals", pad);
    // The brake (axis 1, reads high at rest) goes all the way; the throttle
    // (axis 0, already assigned) is brushed even further by accident.
    f.sample("pedals", { ...pad, axes: [1, -0.9, 0] });
    expect(f.result()?.axis).toBe(0);
    const found = f.result(0.5, [{ device: "pedals", axis: 0 }])!;
    expect(found.axis).toBe(1);
    const brake = f.binding(found, false, 1);
    expect(brake.calibration.invert).toBe(true);
    expect(calibratePedal(1, brake.calibration)).toBe(0);
    expect(calibratePedal(-0.9, brake.calibration)).toBe(1);
  });

  it("leaves standard-mapping gamepads to GamepadInput", async () => {
    const { WheelInput } = await import("../src/index.js");
    const w = new WheelInput();
    const f310 = {
      id: "Logitech Gamepad F310 (STANDARD GAMEPAD Vendor: 046d Product: c21d)",
      index: 0,
      connected: true,
      mapping: "standard",
      axes: [0, 0, 0, 0],
      buttons: [],
    };
    expect(w.match([f310]).profile).toBeUndefined();
    expect(new WheelInput({ matchStandardPads: true }).match([f310]).profile?.id).toBe(
      "generic-wheel",
    );
  });

  it("does not take every Logitech device for a G PRO", async () => {
    const { WheelInput } = await import("../src/index.js");
    const pad = (id: string) => ({ id, index: 0, connected: true, axes: [0], buttons: [] });
    const profileOf = (id: string) => new WheelInput().match([pad(id)]).profile?.id;
    expect(profileOf("G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)")).toBe(
      "logitech-g29-g923",
    );
    expect(profileOf("PRO Racing Wheel for Xbox/PC (Vendor: 046d Product: c272)")).toBe(
      "logitech-g-pro",
    );
    expect(profileOf("Logitech Racing Wheel (Vendor: 046d Product: c272)")).toBe("logitech-g-pro");
  });
});

describe("gears", () => {
  it("keeps an automatic between reverse and drive", async () => {
    const { GearSelector, KeyboardInput } = await import("../src/index.js");
    const gears = new GearSelector({ mode: "automatic" });
    const k = new KeyboardInput({ gears });
    for (let i = 0; i < 5; i++) {
      k.keyDown("KeyE");
      k.keyUp("KeyE");
    }
    expect(k.update(1 / 60).gear).toBe(0);
    // One press of Q selects reverse, one of E drive again.
    k.keyDown("KeyQ");
    k.keyUp("KeyQ");
    expect(k.update(1 / 60).gear).toBe(-1);
    k.keyDown("KeyE");
    expect(gears.gear).toBe(0);
    // A manual counts gears up to its top gear.
    gears.mode = "manual";
    gears.maxGear = 3;
    for (let i = 0; i < 5; i++) gears.up();
    expect(gears.gear).toBe(3);
    gears.mode = "automatic";
    expect(gears.gear).toBe(0);
    gears.toggleReverse();
    expect(gears.gear).toBe(-1);
    gears.toggleReverse();
    expect(gears.gear).toBe(0);
  });

  it("shifts a gamepad with the bumpers and toggles reverse", async () => {
    const { GamepadInput, GearSelector } = await import("../src/index.js");
    const gears = new GearSelector({ mode: "automatic" });
    const g = new GamepadInput({ gears });
    const buttons = (...down: number[]) =>
      Array.from({ length: 16 }, (_, i) => ({ value: 0, pressed: down.includes(i) }));
    expect(g.map([0, 0], buttons(3)).gear).toBe(-1);
    expect(g.map([0, 0], buttons(3)).gear).toBe(-1); // held: one toggle
    expect(g.map([0, 0], buttons()).gear).toBe(-1);
    expect(g.map([0, 0], buttons(5)).gear).toBe(0);
    const manual = new GamepadInput();
    manual.map([0, 0], buttons(5));
    manual.map([0, 0], buttons());
    expect(manual.map([0, 0], buttons(5)).gear).toBe(2);
  });

  it("polls a standard gamepad, not the wheel, and says which", async () => {
    const { GamepadInput } = await import("../src/index.js");
    const pad = (id: string, mapping: string, steer: number) => ({
      id,
      index: 0,
      connected: true,
      mapping,
      axes: [steer, 0],
      buttons: [],
    });
    const wheel = pad("G29 Driving Force Racing Wheel", "", 0.9);
    const gamepad = pad("Xbox controller", "standard", -0.6);
    const nav = globalThis.navigator as unknown as Record<string, unknown> | undefined;
    const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      value: { ...nav, getGamepads: () => [wheel, gamepad] },
      configurable: true,
    });
    try {
      const g = new GamepadInput({
        deadzone: 0,
        steerExponent: 1,
        steerSensitivity: 1,
        steerRate: Infinity,
      });
      expect(g.poll()?.steer).toBeCloseTo(-0.6);
      expect(g.lastPad).toBe(gamepad);
    } finally {
      if (saved) Object.defineProperty(globalThis, "navigator", saved);
    }
  });
});

describe("InputMixer", () => {
  it("follows the device the player touched last, with one gear", async () => {
    const { InputMixer, GearSelector, KeyboardInput, TouchInput } = await import("../src/index.js");
    const gears = new GearSelector({ mode: "automatic" });
    const keyboard = new KeyboardInput({ gears });
    const touch = new TouchInput();
    const mixer = new InputMixer(
      [
        { name: "keyboard", read: (dt) => keyboard.update(dt) },
        { name: "touch", read: (dt) => touch.update(dt) },
      ],
      { gears },
    );
    mixer.update(1 / 60);
    expect(mixer.active).toBe("keyboard");
    // Touch the throttle: touch takes over once its pedal moves.
    touch.pointerDown(1, 0.8, 0.2);
    for (let i = 0; i < 10; i++) mixer.update(1 / 60);
    expect(mixer.active).toBe("touch");
    expect(mixer.update(1 / 60).throttle).toBeGreaterThan(0.5);
    // Holding it still does not lose it; the keyboard takes over when used.
    touch.pointerUp(1);
    keyboard.keyDown("ArrowLeft");
    for (let i = 0; i < 30; i++) mixer.update(1 / 60);
    expect(mixer.active).toBe("keyboard");
    expect(mixer.update(1 / 60).steer).toBeLessThan(-0.5);
    // A shift from any device is the car's gear.
    keyboard.keyDown("KeyQ");
    expect(mixer.update(1 / 60).gear).toBe(-1);
  });
});

describe("TouchInput", () => {
  it("steers from the strip and reads pedals from the column", async () => {
    const { TouchInput } = await import("../src/index.js");
    const t = new TouchInput();
    t.pointerDown(1, 0.25, 0.5);
    t.pointerMove(1, 0.35, 0.5); // 0.1 of a 0.2 travel
    t.pointerDown(2, 0.8, 0.2); // upper pedal column: throttle
    let f = t.update(1 / 60);
    expect(f.steer).toBeCloseTo(0.5);
    expect(f.throttle).toBeGreaterThan(0.5);
    expect(f.brake).toBe(0);
    t.pointerMove(2, 0.8, 0.9);
    f = t.update(1 / 60);
    expect(f.throttle).toBe(0);
    expect(f.brake).toBeGreaterThan(0.7);
    t.pointerUp(1);
    t.pointerUp(2);
    f = t.update(1 / 60);
    expect(Math.abs(f.steer)).toBeLessThan(0.5);
    for (let i = 0; i < 60; i++) f = t.update(1 / 60);
    expect(f.steer).toBe(0);
    expect(f.throttle).toBe(0);
  });
});

describe("force feedback", () => {
  it("scales torque to the device range with smoothing and clip statistics", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const s = new FfbScaler({ maxTorque: 10, smoothing: 0, gain: 1, slewRate: Infinity });
    expect(s.scale(5, 1 / 60)).toBeCloseTo(0.5);
    expect(s.scale(-20, 1 / 60)).toBe(-1);
    expect(s.clipFraction).toBeCloseTo(0.5);
    s.invert = true;
    expect(s.scale(5, 1 / 60)).toBeCloseTo(-0.5);
    const smooth = new FfbScaler({ maxTorque: 10, smoothing: 0.1, gain: 1, slewRate: Infinity });
    expect(smooth.scale(10, 0.01)).toBeCloseTo(0.1);
  });

  it("scales the fast part of the torque by the road detail and leaves steady torque alone", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const opts = { maxTorque: 100, smoothing: 0, gain: 1, slewRate: Infinity } as const;
    const plain = new FfbScaler(opts);
    const boosted = new FfbScaler({ ...opts, detail: 3 });
    const dt = 0.002;
    // A steady 2 N·m plus a 50 Hz ripple of 0.1 N·m, for two seconds.
    let peakA = 0;
    let peakB = 0;
    let steady = 0;
    for (let k = 0; k < 1000; k++) {
      const torque = 2 + 0.1 * Math.sin(2 * Math.PI * 50 * k * dt);
      const a = plain.scale(torque, dt) * 100;
      const b = boosted.scale(torque, dt) * 100;
      if (k >= 500) {
        peakA = Math.max(peakA, Math.abs(a - 2));
        peakB = Math.max(peakB, Math.abs(b - 2));
        steady += (b - a) / 500;
      }
    }
    // The ripple about triples, the steady torque is untouched.
    const ripple = peakB / peakA;
    expect(ripple).toBeGreaterThan(2.5);
    expect(ripple).toBeLessThan(3.2);
    expect(Math.abs(steady)).toBeLessThan(0.01);
    // A detail of 1 is the torque as given.
    const one = new FfbScaler({ ...opts, detail: 1 });
    expect(one.scale(1.234, dt)).toBe(plain.scale(1.234, dt));
  });

  it("reports the requested and sent torque, the clip flag and the peak", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const s = new FfbScaler({
      maxTorque: 4,
      smoothing: 0,
      gain: 0.5,
      slewRate: Infinity,
      invert: true,
    });
    s.scale(6, 1 / 60);
    expect(s.requested).toBe(3);
    expect(s.sent).toBeCloseTo(3);
    expect(s.lastClipped).toBe(false);
    s.scale(-12, 1 / 60);
    expect(s.requested).toBe(-6);
    // Clipped at the device's full scale, in the sign of the request.
    expect(s.sent).toBeCloseTo(-4);
    expect(s.lastClipped).toBe(true);
    expect(s.peak).toBe(6);
    s.resetStats();
    expect(s.peak).toBe(0);
    expect(s.clipFraction).toBe(0);
  });

  it("keeps the peak car torque of the last minute", async () => {
    const { TorquePeak } = await import("../src/index.js");
    const p = new TorquePeak();
    for (let k = 0; k < 600; k++) p.add(k === 30 ? -9 : 2, 0.1); // 60 s, a 9 N·m spike at 3 s
    expect(p.peak).toBe(9);
    expect(p.seconds).toBeCloseTo(60);
    for (let k = 0; k < 40; k++) p.add(2, 0.1); // 4 s more: the spike has left the window
    expect(p.peak).toBe(2);
    p.add(Number.NaN, 0.1);
    p.add(50, 0);
    expect(p.peak).toBe(2);
  });

  it("sets the Auto gain so the recent peak sits just under the rim's limit", async () => {
    const { FfbScaler, autoGain, AUTO_GAIN_MAX } = await import("../src/index.js");
    // 11 N·m wheel at 40 %: a 4.4 N·m rim limit.
    const s = new FfbScaler({ maxTorque: 4.4, smoothing: 0, slewRate: Infinity });
    for (let k = 0; k < 300; k++) s.scale(k % 60 === 0 ? 8 : 1, 1 / 60); // 5 s
    expect(s.autoGain()).toBeUndefined(); // not enough driving yet
    for (let k = 0; k < 600; k++) s.scale(k % 60 === 0 ? 8 : 1, 1 / 60);
    const g = s.autoGain()!;
    expect(g).toBeCloseTo((0.9 * 4.4) / 8, 6);
    // At that gain the car's peak reaches the rim at 90 % of the limit.
    s.gain = g;
    s.scale(8, 1 / 60);
    expect(s.requested).toBeCloseTo(0.9 * 4.4, 6);
    expect(s.lastClipped).toBe(false);
    // A car with almost no torque is held to the cap; a lower limit lowers it.
    expect(autoGain(0.5, 60, 4.4)).toBe(AUTO_GAIN_MAX);
    s.limit = 0.5;
    expect(s.autoGain()).toBeCloseTo((0.9 * 2.2) / 8, 6);
    s.resetStats();
    expect(s.autoGain()).toBeUndefined();
  });

  it("drives the wheel from the step's mean torque, not the last substep's", async () => {
    const { ffbFrameFromTelemetry } = await import("../src/index.js");
    const channels: Record<string, number> = { SteeringTorque: 3, SteeringTorqueMean: 1.5 };
    const f = ffbFrameFromTelemetry((c) => channels[c] ?? NaN, {
      columnFriction: 0.2,
      columnDamping: 0.05,
    });
    expect(f.torque).toBe(1.5);
    expect(f.samples).toHaveLength(8);
    // The column damping comes from the core when it reports it (ADR-0033).
    expect(f.damping).toBe(0.05);
    channels.ColumnDamping = 0.12;
    const g = ffbFrameFromTelemetry((c) => channels[c] ?? NaN, {
      columnFriction: 0.2,
      columnDamping: 0.05,
    });
    expect(g.damping).toBe(0.12);
    // Without the parking twist's channels nothing changes.
    expect(g.twistFriction).toBe(0);
    // With them, its share leaves the torque and every slice and becomes
    // wheel friction (ADR-0039).
    channels.SteerTwist = -4;
    channels.SteerTwistFriction = 4.5;
    channels.SteeringTorqueSlice3 = -3;
    const h = ffbFrameFromTelemetry((c) => channels[c] ?? NaN, {
      columnFriction: 0.2,
      columnDamping: 0.05,
    });
    expect(h.torque).toBe(5.5);
    expect(h.samples![3]).toBe(1);
    expect(h.friction).toBe(0.2);
    expect(h.twistFriction).toBe(4.5);
  });

  it("eases the torque off as the car stops, and leaves the rest alone", async () => {
    const { STANDSTILL_FADE_END, ffbFrameFromTelemetry, softenAtStandstill } =
      await import("../src/index.js");
    const at = (speed: number) => ({
      torque: 5,
      damping: 0.3,
      friction: 0.2,
      twistFriction: 4,
      samples: [5, -10],
      speed,
    });
    const still = softenAtStandstill(at(0));
    expect(still.torque).toBeCloseTo(1);
    expect(still.samples![1]).toBeCloseTo(-2);
    // Friction and damping only resist the hand, so they stay.
    expect(still).toMatchObject({ damping: 0.3, friction: 0.2, twistFriction: 4 });
    // Grows steadily with speed, with no step at either end.
    let last = still.torque;
    for (let v = 0; v <= STANDSTILL_FADE_END + 0.5; v += 0.05) {
      const t = softenAtStandstill(at(v)).torque;
      expect(t).toBeGreaterThanOrEqual(last - 1e-9);
      expect(t - last).toBeLessThan(0.1);
      last = t;
    }
    // Untouched at speed, when turned off, and when nobody says how fast the car is.
    const fast = at(STANDSTILL_FADE_END);
    expect(softenAtStandstill(fast)).toBe(fast);
    const off = at(0);
    expect(softenAtStandstill(off, 1)).toBe(off);
    const unknown = { torque: 5, damping: 0, friction: 0 };
    expect(softenAtStandstill(unknown)).toBe(unknown);
    // The speed comes from the car's telemetry, and only when it is there.
    const read = (speed: number) =>
      ffbFrameFromTelemetry((c) => (c === "Speed" ? speed : 1), {
        columnFriction: 0,
        columnDamping: 0,
      });
    expect(read(3).speed).toBe(3);
    expect(read(NaN).speed).toBeUndefined();
  });

  it("plays a step's slices out one step behind, continuously", async () => {
    const { TorquePlayout } = await import("../src/index.js");
    const p = new TorquePlayout();
    p.push([1, 2, 3, 4], 0.04, 0);
    // From the previous step's last value (0) to this step's last.
    expect(p.at(0)).toBe(0);
    expect(p.at(0.01)).toBeCloseTo(1);
    expect(p.at(0.015)).toBeCloseTo(1.5);
    expect(p.at(0.04)).toBeCloseTo(4);
    expect(p.at(1)).toBe(4);
    p.push([4, 2, 2, 0], 0.04, 0.04);
    expect(p.at(0.04)).toBe(4);
    expect(p.at(0.06)).toBeCloseTo(2);
  });

  it("keeps the runaway guard on the host step when the sink shapes on its own timer", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const s = new FfbScaler({ maxTorque: 10, smoothing: 0, slewRate: Infinity });
    let angle = 0.2;
    for (let i = 0; i < 20 && !s.tripped; i++) {
      // Four shaped samples per host step, the guard once.
      for (let k = 0; k < 4; k++) s.shape(10, 1 / 240);
      angle += 20 / 60;
      s.watch(1 / 60, angle);
    }
    expect(s.tripped).toBeDefined();
    expect(s.shape(10, 1 / 240)).toBe(0);
  });

  it("defaults to half gain, limits the output and its rate of change", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const s = new FfbScaler({ maxTorque: 10, smoothing: 0 });
    expect(s.gain).toBe(0.5);
    // Full-scale demand is reached no faster than 5 full scales per second.
    expect(s.scale(100, 0.1)).toBeCloseTo(0.5);
    expect(s.scale(100, 0.1)).toBeCloseTo(1);
    const capped = new FfbScaler({ maxTorque: 10, smoothing: 0, slewRate: Infinity, limit: 0.3 });
    expect(capped.scale(100, 1 / 60)).toBeCloseTo(0.3);
    expect(capped.clipFraction).toBe(1);
  });

  it("latches the output at zero when the wheel runs away under force", async () => {
    const { FfbScaler } = await import("../src/index.js");
    const dt = 1 / 120;
    const s = new FfbScaler({ maxTorque: 10, smoothing: 0, slewRate: Infinity });
    // The wheel spins away from the centre at 20 rad/s while being pushed.
    let angle = 0.2;
    let out = 0;
    for (let i = 0; i < 30; i++) {
      out = s.scale(5, dt, angle);
      angle += 20 * dt;
    }
    expect(s.tripped).toMatch(/ran away/);
    expect(out).toBe(0);
    s.rearm();
    expect(s.tripped).toBeUndefined();
    expect(s.scale(5, dt, 0)).toBeCloseTo(0.25);
    // A fast return to the centre (hands off, self-centring) does not trip.
    const r = new FfbScaler({ maxTorque: 10, smoothing: 0, slewRate: Infinity });
    angle = 3;
    for (let i = 0; i < 30; i++) {
      r.scale(-5, dt, angle);
      angle -= 20 * dt;
    }
    expect(r.tripped).toBeUndefined();
    // Nor does a fast outward move with no force on the wheel.
    const z = new FfbScaler({ maxTorque: 10, smoothing: 0, slewRate: Infinity });
    angle = 0.2;
    for (let i = 0; i < 30; i++) {
      z.scale(0, dt, angle);
      angle += 20 * dt;
    }
    expect(z.tripped).toBeUndefined();
  });

  it("drives a Logitech device over a fake WebHID and logs the exchange", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const sent: Array<{ id: number; data: number[] }> = [];
    let listener: ((e: { reportId: number; data: DataView }) => void) | undefined;
    const device = {
      opened: false,
      vendorId: 0x046d,
      productId: 0x2111,
      productName: "PRO Racing Wheel",
      async open() {
        this.opened = true;
      },
      async close() {
        this.opened = false;
      },
      async sendReport(id: number, data: Uint8Array) {
        const bytes = Array.from(data);
        sent.push({ id, data: bytes });
        // Answer HID++ requests: feature index 3 for the root query, slot
        // ids 1, 2, 3, 4 for downloads, echo otherwise.
        const reply = new Uint8Array(19);
        reply[0] = 0xff;
        reply[1] = bytes[1]!;
        reply[2] = bytes[2]!;
        if (bytes[1] === 0 && bytes[2]! >> 4 === 0) reply[3] = 3;
        else if (bytes[1] === 3 && bytes[2]! >> 4 === 2)
          reply[3] = sent.filter((s) => s.data[1] === 3 && s.data[2]! >> 4 === 2).length;
        queueMicrotask(() => listener?.({ reportId: 0x11, data: new DataView(reply.buffer) }));
      },
      addEventListener(_t: "inputreport", l: typeof listener) {
        listener = l;
      },
      removeEventListener() {
        listener = undefined;
      },
    };
    const lines: string[] = [];
    const defaults = new LogitechWebHidSink();
    expect(defaults.maxOutput).toBe(0.4);
    expect(defaults.maxTorque).toBeCloseTo(4.4); // 40 % of a G PRO's 11 N·m
    const sink = new LogitechWebHidSink({
      log: (l) => lines.push(l),
      minInterval: 0,
      gain: 1,
      maxOutput: 1,
      watchdog: 0.05,
    });
    await sink.attach(device);
    expect(sink.connected).toBe(true);
    expect(lines.some((l) => l.includes("feature 0x8123 at index 3"))).toBe(true);
    const ff = (func: number) => sent.filter((s) => s.data[1] === 3 && s.data[2]! >> 4 === func);
    // Root query, get info, reset, zero centring spring, aperture, gains,
    // then three effects, each downloaded and started.
    expect(sent.length).toBe(12);
    // The first download replaces the firmware's centring spring with a
    // zero-strength one, autostarted, in a very long report (18 params).
    const spring = ff(2)[0]!;
    expect(spring.id).toBe(0x12);
    expect(spring.data[3]).toBe(0); // new slot
    expect(spring.data[4]).toBe(0x86); // spring | autostart
    expect(spring.data.slice(9, 21).every((b) => b === 0)).toBe(true); // zero coefficients
    expect(lines.some((l) => l.includes("centring spring set to zero"))).toBe(true);
    // Full gain, no boost.
    expect(ff(8)[0]!.data.slice(3, 7)).toEqual([0xff, 0xff, 0, 0]);
    // Each new effect is started with the play state, 0x02.
    expect(ff(3).map((s) => s.data.slice(3, 5))).toEqual([
      [2, 2],
      [3, 2],
      [4, 2],
    ]);
    await sink.update({ torque: 5.5, damping: 0, friction: 0 }, 1);
    const last = sent[sent.length - 1]!;
    expect(last.id).toBe(0x11);
    expect(last.data[1]).toBe(3); // feature index
    expect(last.data[2] >> 4).toBe(2); // download effect
    expect(last.data[3]).toBe(2); // slot of the constant effect
    expect(last.data[4]).toBe(0); // constant force
    // Half of full output to the right is a negative HID++ level on a G PRO.
    const level = (((last.data[9]! << 8) | last.data[10]!) << 16) >> 16;
    expect(level).toBeCloseTo(-0x7fff / 2, -2);
    // The car's column friction and damping go to the friction (slot 4) and
    // damper (slot 3) effects, over the 11 N·m peak, capped by maxOutput.
    const before = sent.length;
    await sink.update({ torque: 5.5, damping: 0.05, friction: 0.3 }, 1);
    const column = sent.slice(before).filter((s) => s.id === 0x12);
    expect(column.map((s) => [s.data[3], s.data[4]])).toEqual([
      [4, 0x08],
      [3, 0x07],
    ]);
    const word = (d: number[], i: number) => (d[i]! << 8) | d[i + 1]!;
    expect(word(column[0]!.data, 11)).toBe(Math.round((0.3 / 11) * 0x7fff)); // left coefficient
    expect(word(column[0]!.data, 17)).toBe(Math.round((0.3 / 11) * 0x7fff)); // right coefficient
    expect(word(column[0]!.data, 9)).toBe(0x7fff); // saturation = maxOutput
    expect(word(column[1]!.data, 11)).toBe(Math.round(((0.05 * 10) / 11) * 0x7fff));
    // Unchanged values are not sent again, nor a damping 2 % off.
    const again = sent.length;
    await sink.update({ torque: 5.5, damping: 0.05, friction: 0.3 }, 1);
    await sink.update({ torque: 5.5, damping: 0.051, friction: 0.3 }, 1);
    expect(sent.slice(again).some((s) => s.id === 0x12)).toBe(false);
    // A damping 20 % up is.
    await sink.update({ torque: 5.5, damping: 0.06, friction: 0.3 }, 1);
    expect(sent.slice(again).some((s) => s.id === 0x12)).toBe(true);
    // With no further updates the watchdog zeroes the force.
    await new Promise((r) => setTimeout(r, 300));
    expect(lines.some((l) => l.includes("watchdog"))).toBe(true);
    const zeroed = sent[sent.length - 1]!;
    expect(zeroed.data[9]).toBe(0);
    expect(zeroed.data[10]).toBe(0);
    // A HID++ 2.0 error reply resolves the request it names and is logged.
    listener?.({
      reportId: 0x11,
      data: new DataView(
        new Uint8Array([0xff, 0xff, 3, 0x2a, 0x02, ...new Array(14).fill(0)]).buffer,
      ),
    });
    await sink.stop();
    expect(
      ff(3)
        .slice(-3)
        .map((s) => s.data.slice(3, 5)),
    ).toEqual([
      [2, 1],
      [3, 1],
      [4, 1],
    ]);
    await sink.disconnect();
    expect(device.opened).toBe(false);
    // HID++ 2.0 commands never use the short report, which a G PRO refuses.
    expect(sent.some((s) => s.id === 0x10)).toBe(false);
  });

  /** A fake HID++ wheel that answers like the one above. */
  const fakeWheel = (productId: number) => {
    const sent: Array<{ id: number; data: number[] }> = [];
    let listener: ((e: { reportId: number; data: DataView }) => void) | undefined;
    const device = {
      opened: false,
      vendorId: 0x046d,
      productId,
      productName: "Racing Wheel",
      async open() {
        this.opened = true;
      },
      async close() {
        this.opened = false;
      },
      async sendReport(id: number, data: Uint8Array) {
        const bytes = Array.from(data);
        sent.push({ id, data: bytes });
        const reply = new Uint8Array(19);
        reply[0] = 0xff;
        reply[1] = bytes[1]!;
        reply[2] = bytes[2]!;
        if (bytes[1] === 0 && bytes[2]! >> 4 === 0) reply[3] = 3;
        else if (bytes[1] === 3 && bytes[2]! >> 4 === 2)
          reply[3] = sent.filter((s) => s.data[1] === 3 && s.data[2]! >> 4 === 2).length;
        queueMicrotask(() => listener?.({ reportId: 0x11, data: new DataView(reply.buffer) }));
      },
      addEventListener(_t: "inputreport", l: typeof listener) {
        listener = l;
      },
      removeEventListener() {
        listener = undefined;
      },
    };
    return { device, sent };
  };
  const constantLevel = (d: number[]) => -((((d[9]! << 8) | d[10]!) << 16) >> 16) / 0x7fff;

  /**
   * A rim behind a fake HID++ wheel: inertia, the firmware damper when it
   * is on, the motor `delay` seconds behind its reports, and the constant
   * force ending at its duration when `expires`.
   */
  const fakeRim = (o: { delay: number; inertia: number; expires: boolean }) => {
    const { device, sent } = fakeWheel(0xc272);
    const forces: Array<{ at: number; torque: number; until: number }> = [];
    let damping = 0;
    const send = device.sendReport.bind(device);
    device.sendReport = async (id: number, data: Uint8Array) => {
      const d = Array.from(data);
      if (d[1] === 3 && d[2]! >> 4 === 2) {
        const type = d[4]! & 0x7f;
        const at = performance.now() / 1000 + o.delay;
        if (type === 0) {
          const ms = (d[5]! << 8) | d[6]!;
          forces.push({
            at,
            torque: constantLevel(d) * 11,
            until: o.expires && ms > 0 ? at + ms / 1000 : Infinity,
          });
        } else if (type === 7) {
          damping = ((((d[11]! << 8) | d[12]!) << 16) >> 16) / 0x7fff > 0 ? 0.52 : 0;
        }
      }
      await send(id, data);
    };
    let t = performance.now() / 1000;
    let angle = 0;
    let rate = 0;
    const read = (): number => {
      const now = performance.now() / 1000;
      while (t < now) {
        const h = Math.min(0.0005, now - t);
        let torque = 0;
        for (const f of forces) if (f.at <= t) torque = t < f.until ? f.torque : 0;
        rate += (h * (torque - damping * rate)) / o.inertia;
        angle += h * rate;
        t += h;
      }
      // The axis in 16-bit steps over 1080°.
      const step = 1080 / 65536;
      return Math.round((angle * 180) / Math.PI / step) * step;
    };
    return { device, sent, read };
  };

  it("measures the loop: report rate, delay, rim inertia and the force's lifetime", async () => {
    const { LogitechWebHidSink, fitPulse } = await import("../src/index.js");
    // The fit alone: 30 ms of delay and 20 rad/s² come back from the samples.
    const exact = Array.from({ length: 8 }, (_, k) => {
      const time = 0.04 + 0.012 * k;
      return [time, (0.5 * 20 * (time - 0.03) ** 2 * 180) / Math.PI] as const;
    });
    const fit = fitPulse([[0, 0], ...exact])!;
    expect(fit.delay).toBeCloseTo(0.03, 4);
    expect(fit.acceleration).toBeCloseTo(20, 3);
    expect(fitPulse([[0, 0]])).toBeUndefined();

    const measure = async (expires: boolean) => {
      const rim = fakeRim({ delay: 0.02, inertia: 0.03, expires });
      const sink = new LogitechWebHidSink({ rotationDeg: 900 });
      await sink.attach(rim.device);
      const result = await sink.measureLoop(rim.read, { pulses: 2, burst: 50 });
      await sink.disconnect();
      return { result: result!, sent: rim.sent, lines: sink.diagnostics };
    };
    const [good, held] = await Promise.all([measure(true), measure(false)]);
    const r = good.result;
    expect(r.reportRate).toBeGreaterThan(100);
    expect(r.pulses).toBe(2);
    // 20 ms of motor delay, found through the rim's inertia.
    expect(r.latencyMs!).toBeGreaterThan(14);
    expect(r.latencyMs!).toBeLessThan(30);
    expect(r.firstSeenMs!).toBeGreaterThan(r.latencyMs!);
    expect(r.inertia!).toBeGreaterThan(0.024);
    expect(r.inertia!).toBeLessThan(0.036);
    expect(r.angleRate!).toBeGreaterThan(100);
    expect(r.timeoutExpires).toBe(true);
    expect(r.timeoutRenews).toBe(true);
    expect(good.lines.some((l) => l.includes("force ends by itself: yes"))).toBe(true);
    // A firmware that ignores the duration keeps pushing: reported as such.
    expect(held.result.timeoutExpires).toBe(false);
    // The force is left at zero.
    const last = good.sent
      .filter((x) => x.data[1] === 3 && x.data[2]! >> 4 === 2 && (x.data[4]! & 0x7f) === 0)
      .at(-1)!;
    expect(constantLevel(last.data)).toBeCloseTo(0);
  }, 20000);

  it("does not take a rim creeping over a sensor step for the force's first effect", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const rim = fakeRim({ delay: 0.02, inertia: 0.03, expires: false });
    // The reading ticks over by one step 5 ms into every push.
    const pushes: number[] = [];
    const send = rim.device.sendReport.bind(rim.device);
    rim.device.sendReport = async (id: number, data: Uint8Array) => {
      const d = Array.from(data);
      if (d[1] === 3 && d[2]! >> 4 === 2 && (d[4]! & 0x7f) === 0 && constantLevel(d) !== 0) {
        pushes.push(performance.now() + 5);
      }
      await send(id, data);
    };
    const read = () => {
      const now = performance.now();
      return rim.read() + (1080 / 65536) * pushes.filter((at) => at <= now).length;
    };
    const sink = new LogitechWebHidSink({ rotationDeg: 900 });
    await sink.attach(rim.device);
    const r = (await sink.measureLoop(read, { pulses: 2, burst: 10, lifetime: 0 }))!;
    await sink.disconnect();
    expect(r.pulses).toBe(2);
    // The motor acts 20 ms after its report, so nothing it does shows sooner.
    expect(r.firstSeenMs!).toBeGreaterThan(20);
  }, 20000);

  it("finds which way a force turns the wheel, gently and never past 1.1 N·m", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const torques = (sent: Array<{ id: number; data: number[] }>) =>
      sent
        .filter((s) => s.data[1] === 3 && s.data[2]! >> 4 === 2 && s.data[4] === 0)
        .map((s) => constantLevel(s.data) * 11);
    for (const [mirrored, want] of [
      [1, "right"],
      [-1, "left"],
      [0, "none"],
    ] as const) {
      const { device, sent, read } = fakeRim({ delay: 0.01, inertia: 0.016, expires: false });
      const sink = new LogitechWebHidSink({ maxOutput: 1 });
      await sink.attach(device);
      sent.length = 0;
      expect(await sink.checkDirection(() => mirrored * read(), { seconds: 0.3 })).toBe(want);
      const t = torques(sent);
      expect(Math.max(...t.map(Math.abs))).toBeLessThanOrEqual(1.1 + 1e-3);
      expect(t.at(-1)).toBeCloseTo(0);
      sent.length = 0;
      await sink.pulse(undefined, 5);
      expect(Math.max(...torques(sent).map(Math.abs))).toBeCloseTo(1.1, 2);
      await sink.disconnect();
    }
  });

  it("gives the constant force a lifetime when asked, renewed by every report", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const { device, sent } = fakeWheel(0xc272);
    const sink = new LogitechWebHidSink({ minInterval: 0, gain: 1, maxOutput: 1 });
    await sink.attach(device);
    const constant = () =>
      sent
        .filter((x) => x.data[1] === 3 && x.data[2]! >> 4 === 2 && (x.data[4]! & 0x7f) === 0)
        .at(-1)!;
    await sink.update({ torque: 2, damping: 0, friction: 0 }, 1);
    // Off by default: plays until stopped, the plain constant type.
    expect(constant().data.slice(4, 7)).toEqual([0x00, 0, 0]);
    sink.forceTimeout = 0.25;
    await sink.update({ torque: 2, damping: 0, friction: 0 }, 1);
    // 250 ms, autostarted so a report after a gap brings the force back.
    expect(constant().data.slice(4, 7)).toEqual([0x80, 0, 250]);
    expect(sink.reportRate).toBeGreaterThanOrEqual(2);
    // The test pulse is sent once and held, so it has no lifetime.
    const p = sink.pulse(0.1, 10);
    await new Promise((r) => setTimeout(r, 2));
    expect(constant().data.slice(4, 7)).toEqual([0x00, 0, 0]);
    await p;
    await sink.disconnect();
  });

  it("sends one report at a time and the newest level next when the host outruns the wheel", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const { device, sent } = fakeWheel(0xc272);
    const sink = new LogitechWebHidSink({
      minInterval: 0,
      gain: 1,
      maxOutput: 1,
      smoothing: 0,
      slewRate: Infinity,
    });
    await sink.attach(device);
    // A wheel that takes 5 ms over each report, as a G PRO does.
    const send = device.sendReport.bind(device);
    let inFlight = 0;
    let most = 0;
    device.sendReport = async (id: number, data: Uint8Array) => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      await send(id, data);
    };
    const before = sent.length;
    // A host stepping every millisecond with a rising torque, not awaited.
    const updates: Array<Promise<void>> = [];
    for (let k = 1; k <= 20; k++) {
      updates.push(sink.update({ torque: k * 0.5, damping: 0, friction: 0 }, 0.001));
      await new Promise((r) => setTimeout(r, 1));
    }
    await Promise.all(updates);
    const levels = sent
      .slice(before)
      .filter((s) => s.id === 0x11 && s.data[2]! >> 4 === 2 && s.data[4] === 0)
      .map((s) => constantLevel(s.data));
    expect(most).toBe(1);
    // Far fewer reports than steps, in order, and the last step's level last.
    expect(levels.length).toBeGreaterThanOrEqual(3);
    expect(levels.length).toBeLessThan(12);
    for (let i = 1; i < levels.length; i++) expect(levels[i]!).toBeGreaterThan(levels[i - 1]!);
    expect(levels.at(-1)!).toBeCloseTo(10 / 11, 3);
    await sink.disconnect();
  });

  it("plays the force, the damper and the friction again after a stop", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const { device, sent } = fakeWheel(0xc272);
    const sink = new LogitechWebHidSink({ minInterval: 0, gain: 1, maxOutput: 1 });
    await sink.attach(device);
    // What the wheel runs, by slot: the last state each effect was set to.
    const running = () => {
      const state = new Map<number, boolean>();
      for (const { data: d } of sent)
        if (d[1] === 3 && d[2]! >> 4 === 3) state.set(d[3]!, d[4] === 2);
      return [2, 3, 4].map((slot) => state.get(slot));
    };
    const frame = { torque: 5.5, damping: 0.05, friction: 0.3 };
    await sink.update(frame, 1);
    expect(running()).toEqual([true, true, true]);
    // A pause menu: stop while a report is still on its way.
    const last = sink.update(frame, 1);
    await sink.stop();
    await last;
    expect(running()).toEqual([false, false, false]);
    // No force asked for, nothing to start.
    sink.scaler.output = 0;
    await sink.update({ torque: 0, damping: 0.05, friction: 0.3 }, 1);
    expect(running()).toEqual([false, false, false]);
    // The new level is written before the effect plays.
    const before = sent.length;
    await sink.update(frame, 1);
    expect(running()).toEqual([true, true, true]);
    expect(sent[before]!.data[2]! >> 4).toBe(2);
    expect(constantLevel(sent[before]!.data)).toBeGreaterThan(0.1);
    // Once is enough.
    const after = sent.length;
    await sink.update(frame, 1);
    expect(sent.slice(after).some((s) => s.data[2]! >> 4 === 3)).toBe(false);
    // Driving on while the stop's reports go out must not leave it dead.
    const stopping = sink.stop();
    await sink.update(frame, 1);
    await stopping;
    expect(running()).toEqual([true, true, true]);
    await sink.disconnect();
    expect(running()).toEqual([false, false, false]);
  });

  it("plays the torque slices out on its own timer and matches the rotation", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const { device, sent } = fakeWheel(0xc272);
    const lines: string[] = [];
    const sink = new LogitechWebHidSink({
      log: (l) => lines.push(l),
      gain: 1,
      maxOutput: 1,
      smoothing: 0,
      slewRate: Infinity,
      playoutRate: 500,
      rotationDeg: 1500,
    });
    await sink.attach(device);
    expect(sink.directDrive).toBe(true);
    expect(sink.maxRotationDeg).toBe(1080);
    // The set-up aperture is clamped to what the G PRO turns.
    const aperture = sent.find((s) => s.data[1] === 3 && s.data[2]! >> 4 === 6)!;
    expect((aperture.data[3]! << 8) | aperture.data[4]!).toBe(1080);
    const before = sent.length;
    // Steps of a rising torque, 11 N·m full scale.
    for (let k = 0; k < 6; k++) {
      const samples = Array.from({ length: 8 }, (_, i) => (k * 8 + i) * 0.05);
      await sink.update({ torque: samples[7]!, damping: 0, friction: 0, samples }, 1 / 60);
      await new Promise((r) => setTimeout(r, 1000 / 60));
    }
    await sink.stop();
    const levels = sent
      .slice(before)
      .filter((s) => s.id === 0x11 && s.data[2]! >> 4 === 2 && s.data[4] === 0)
      .map((s) => constantLevel(s.data));
    // Many more reports than host steps, rising, never past the last slice.
    expect(levels.length).toBeGreaterThan(12);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]!).toBeGreaterThanOrEqual(levels[i - 1]! - 1e-3);
    }
    expect(levels.at(-1)!).toBeLessThanOrEqual((47 * 0.05) / 11 + 1e-3);
    expect(lines.some((l) => l.includes("playout at 500 Hz"))).toBe(true);
    // Matching the car: the kart's 125°, then a lock wider than the wheel.
    expect(await sink.setRotation(125)).toBe(125);
    const set = sent.at(-1)!;
    expect(set.data[2]! >> 4).toBe(6);
    expect((set.data[3]! << 8) | set.data[4]!).toBe(125);
    expect(await sink.setRotation(2000)).toBe(1080);
    await sink.disconnect();
  });

  it("fits the firmware damper from constant-force runs", async () => {
    const { fitDamper } = await import("../src/index.js");
    // c = 0.2 N·m·s/rad and 0.1 N·m of friction: T = 0.2·ω + 0.1.
    const runs = [0.4, 0.8, 1.2].map((t, i) => ({
      torque: i % 2 ? -t : t,
      speed: (i % 2 ? -1 : 1) * ((t - 0.1) / 0.2),
    }));
    const fit = fitDamper(runs, 0.2, 11)!;
    expect(fit.damping).toBeCloseTo(0.2);
    expect(fit.friction).toBeCloseTo(0.1);
    expect(fit.damperRate).toBeCloseTo((0.2 * 11) / 0.2);
    expect(fit.spread).toBeLessThan(1e-9);
    // Speeds that do not grow with the torque (a force that never changed).
    expect(
      fitDamper(
        [
          { torque: 0.4, speed: 2 },
          { torque: 0.8, speed: 2 },
        ],
        0.2,
        11,
      ),
    ).toBe(undefined);
  });

  it("measures the damper on a simulated rim", async () => {
    const { LogitechWebHidSink } = await import("../src/index.js");
    const { device, sent } = fakeWheel(0xc272);
    const sink = new LogitechWebHidSink({ maxOutput: 0.4 });
    await sink.attach(device);
    // The rim: inertia 0.03 kg·m², 0.05 N·m of friction, and a firmware
    // whose coefficient of 1 gives the 11 N·m peak at 25 rad/s.
    const word = (d: number[], i: number) => (((d[i]! << 8) | d[i + 1]!) << 16) >> 16;
    let angle = 0;
    let rate = 0;
    let t = performance.now() / 1000;
    const read = () => {
      const now = performance.now() / 1000;
      const constant = [...sent].reverse().find((r) => r.data[2]! >> 4 === 2 && r.data[4] === 0);
      const damper = [...sent].reverse().find((r) => r.data[2]! >> 4 === 2 && r.data[4] === 0x07);
      const torque = constant ? (-word(constant.data, 9) / 0x7fff) * 11 : 0;
      const c = damper ? ((word(damper.data, 11) / 0x7fff) * 11) / 25 : 0;
      for (; t < now; t += 1e-4) {
        let v = rate + (1e-4 * (torque - c * rate)) / 0.03;
        const stick = (1e-4 * 0.05) / 0.03;
        v = Math.abs(v) <= stick ? 0 : v - Math.sign(v) * stick;
        rate = v;
        angle += 1e-4 * rate;
      }
      return (angle * 180) / Math.PI;
    };
    const { runs, fit } = await sink.measureDamper(read);
    expect(runs).toHaveLength(3);
    expect(fit).toBeDefined();
    expect(fit!.damperRate).toBeGreaterThan(25 * 0.9);
    expect(fit!.damperRate).toBeLessThan(25 * 1.1);
    expect(fit!.friction).toBeLessThan(0.15);
    await sink.disconnect();
  }, 15_000);

  it("maps column friction and damping to effect coefficients within maxOutput", async () => {
    const { columnEffects } = await import("../src/index.js");
    const o = { gain: 0.5, columnScale: 2, damperRate: 10, peakTorque: 11, maxOutput: 0.4 };
    const c = columnEffects(0.3, 0.05, o);
    expect(c.friction).toBeCloseTo(0.3 / 11);
    expect(c.damper).toBeCloseTo((0.05 * 10) / 11);
    expect(c.saturation).toBe(0.4);
    // Never above maxOutput, never negative (a negative damper drives the wheel).
    // The friction is a force and stops at the limit; the damper is a slope
    // and goes to 1, its force capped by the saturation.
    expect(columnEffects(100, 100, o)).toEqual({ friction: 0.4, damper: 1, saturation: 0.4 });
    expect(columnEffects(-1, -1, o)).toEqual({ friction: 0, damper: 0, saturation: 0.4 });
    expect(columnEffects(0.3, 0.05, { ...o, gain: 0 }).friction).toBe(0);
    // The parking twist's friction is physical: the gain scales it, the
    // column scale does not (ADR-0039).
    const t = columnEffects(0, 0, { ...o, columnScale: 3 }, 1.1);
    expect(t.friction).toBeCloseTo(columnEffects(0, 0, o, 1.1).friction, 12);
    expect(t.friction).toBeCloseTo((o.gain * 1.1) / o.peakTorque, 12);
  });

  it("uses the model's measured damperRate unless one is set", async () => {
    const { LogitechWebHidSink, G_PRO_DAMPER_RATE } = await import("../src/index.js");
    const sink = new LogitechWebHidSink({});
    expect(sink.damperRate).toBe(10);
    await sink.attach(fakeWheel(0xc272).device);
    expect(sink.damperRate).toBe(G_PRO_DAMPER_RATE);
    sink.damperRate = 12;
    expect(sink.damperRate).toBe(12);
    sink.damperRate = undefined;
    expect(sink.damperRate).toBe(8.5);
    await sink.disconnect();
    expect(new LogitechWebHidSink({ damperRate: 9 }).damperRate).toBe(9);
  });

  it("picks the wheel interface that declares HID++ reports", async () => {
    const { LogitechWebHidSink, pickHidppDevice } = await import("../src/index.js");
    const iface = (reports: number[], usagePage: number) => {
      const sent: number[] = [];
      return {
        sent,
        opened: false,
        vendorId: 0x046d,
        productId: 0xc272,
        productName: "PRO Racing Wheel for Xbox/PC",
        collections: [{ usagePage, outputReports: reports.map((reportId) => ({ reportId })) }],
        async open() {
          this.opened = true;
        },
        async close() {
          this.opened = false;
        },
        async sendReport(id: number) {
          sent.push(id);
          if (!reports.includes(id)) throw new Error("NotAllowedError");
        },
        addEventListener() {},
        removeEventListener() {},
      };
    };
    const gamepad = iface([], 0x01);
    const hidpp = iface([0x12], 0xff43);
    expect(pickHidppDevice([gamepad, hidpp])).toBe(hidpp);
    const lines: string[] = [];
    const sink = new LogitechWebHidSink({ log: (l) => lines.push(l) });
    // The fake never answers, so the force path cannot be set up and the
    // sink says so rather than reporting a connected wheel that does nothing.
    await expect(
      sink.connect({
        requestDevice: async () => [gamepad],
        getDevices: async () => [gamepad, hidpp],
      }),
    ).rejects.toThrow(/feature 0x8123 not reported/);
    expect(sink.connected).toBe(false);
    expect(sink.ready).toBe(false);
    expect(gamepad.sent).toEqual([]);
    // Only very long declared: everything goes out as 0x12.
    expect(hidpp.sent).toEqual([0x12]);
    expect(lines.some((l) => l.includes("output reports: 12"))).toBe(true);
    expect(lines.some((l) => l.includes("no force path"))).toBe(true);
  });

  it("picks the protocol and peak torque from the product id", async () => {
    const { LogitechWebHidSink, logitechWheel } = await import("../src/index.js");
    const fake = (productId: number) => {
      const sent: { id: number; data: number[] }[] = [];
      return {
        sent,
        opened: false,
        vendorId: 0x046d,
        productId,
        productName: "wheel",
        async open() {
          this.opened = true;
        },
        async close() {
          this.opened = false;
        },
        async sendReport(id: number, data: Uint8Array) {
          sent.push({ id, data: Array.from(data) });
        },
        addEventListener() {},
        removeEventListener() {},
      };
    };
    expect(logitechWheel(0xc24f)?.protocol).toBe("classic");
    expect(logitechWheel(0xc272)?.protocol).toBe("hidpp");

    // A G29 speaks the classic protocol and peaks at 2.5 N·m, not 11.
    const g29 = fake(0xc24f);
    const sink = new LogitechWebHidSink({ minInterval: 0, gain: 1, maxOutput: 1 });
    expect(sink.protocol).toBe("hidpp"); // the fallback, before a device is known
    await sink.attach(g29);
    expect(sink.protocol).toBe("classic");
    expect(sink.wheel?.name).toBe("G29");
    expect(sink.peakTorque).toBe(2.5);
    expect(sink.maxTorque).toBe(2.5);
    expect(sink.scaler.maxTorque).toBe(2.5);
    expect(sink.ready).toBe(true);
    expect(g29.sent.every((s) => s.id === 0)).toBe(true);
    // Half the peak is half the classic range, whatever the HID++ peak is.
    await sink.update({ torque: 1.25, damping: 0, friction: 0 }, 1);
    const last = g29.sent[g29.sent.length - 1]!;
    expect(last.data.slice(0, 2)).toEqual([0x11, 0x08]);
    expect(Math.abs(last.data[2]! - 0x80)).toBeCloseTo(0x7f / 2, -0.5);
    await sink.disconnect();
    expect(sink.ready).toBe(false);

    // Forcing a protocol is still possible, and the torque follows it.
    const forced = new LogitechWebHidSink({ protocol: "classic" });
    expect(forced.peakTorque).toBe(2.5);
    forced.protocol = "hidpp";
    expect(forced.peakTorque).toBe(11);
    expect(forced.scaler.maxTorque).toBeCloseTo(4.4);
  });
});

describe("gamepad rumble", () => {
  const DT = 1 / 60;
  const frame = (torque: number) => ({ torque, damping: 0, friction: 0.3 });

  async function rig() {
    const { GamepadRumbleSink } = await import("../src/index.js");
    const sent: Array<{ at: number; ms: number; strong: number; weak: number }> = [];
    let now = 0;
    let resets = 0;
    const sink = new GamepadRumbleSink(() => ({
      playEffect: (_type, p) => {
        sent.push({ at: now, ms: p.duration, strong: p.strongMagnitude, weak: p.weakMagnitude });
        return Promise.resolve("complete");
      },
      reset: () => Promise.resolve(void resets++),
    }));
    const run = (torque: (t: number) => number, seconds: number) => {
      for (let i = 0; i < Math.round(seconds / DT); i++) {
        now += DT;
        void sink.update(frame(torque(now)), DT);
      }
    };
    return { sink, sent, run, resets: () => resets };
  }

  it("keeps a held torque rumbling without a gap", async () => {
    const { sent, run } = await rig();
    run(() => 3, 5);
    expect(sent.at(-1)!.strong).toBeCloseTo(0.5, 2);
    for (let i = 1; i < sent.length; i++) {
      expect(sent[i]!.at).toBeLessThan(sent[i - 1]!.at + sent[i - 1]!.ms / 1000);
    }
    expect(5).toBeLessThan(sent.at(-1)!.at + sent.at(-1)!.ms / 1000);
  });

  it("is silent without torque and turns the motor off when it goes", async () => {
    const { sent, run } = await rig();
    run(() => 0, 1);
    expect(sent).toHaveLength(0);
    run(() => 3, 1);
    run(() => 0, 1);
    expect(sent.at(-1)!.strong).toBe(0);
    const n = sent.length;
    run(() => 0, 1);
    expect(sent).toHaveLength(n);
  });

  it("does not flood the pad when the torque changes every step", async () => {
    const { sent, run } = await rig();
    run((t) => 3 + 3 * Math.sin(40 * t), 1);
    expect(sent.length).toBeGreaterThan(10);
    expect(sent.length).toBeLessThanOrEqual(34);
  });

  it("survives a pad that refuses the effect or is gone", async () => {
    const { GamepadRumbleSink } = await import("../src/index.js");
    const refusing = new GamepadRumbleSink(() => ({
      playEffect: () => Promise.reject(new Error("no")),
      reset: () => Promise.reject(new Error("no")),
    }));
    await expect(refusing.update(frame(3), DT)).resolves.toBeUndefined();
    await expect(refusing.stop()).resolves.toBeUndefined();
    const gone = new GamepadRumbleSink(() => undefined);
    expect(gone.connected).toBe(false);
    await expect(gone.update(frame(3), DT)).resolves.toBeUndefined();
  });
});
