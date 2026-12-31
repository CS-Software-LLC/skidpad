/**
 * The USB standard's force feedback (ADR-0054) against a simulated wheel.
 * Its firmware reads each report at byte offsets written out by hand below,
 * so a mistake in the sink's reading of the descriptor shows up as a wrong
 * effect, not as the same mistake twice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PID_WHEELS,
  PidWebHidSink,
  UNTESTED_TORQUE_CAP,
  serveForceGuard,
  wheelForce,
  type ForceGuardPort,
  type HidCollectionLike,
  type HidDeviceLike,
  type HidLike,
  type HidReportItemLike,
  type HidReportLike,
  type WebHidSinkOptions,
} from "../src/index.js";

const pid = (u: number) => 0x000f0000 | u;
const TYPES = [0x26, 0x27, 0x30, 0x31, 0x32, 0x33, 0x34, 0x40, 0x41, 0x42, 0x43, 0x28].map(pid);
const TYPE = { constant: 1, damper: 9, friction: 11 };

const value = (usage: number, reportSize: number, min: number, max: number): HidReportItemLike => ({
  usages: [usage],
  reportSize,
  reportCount: 1,
  logicalMinimum: min,
  logicalMaximum: max,
});
const choice = (usages: number[]): HidReportItemLike => ({
  usages,
  isArray: true,
  reportSize: 8,
  reportCount: 1,
  logicalMinimum: 1,
  logicalMaximum: usages.length,
});
const pad = (reportSize: number): HidReportItemLike => ({
  isConstant: true,
  reportSize,
  reportCount: 1,
});
const block = value(pid(0x22), 8, 1, 40);

const OUTPUTS: HidReportLike[] = [
  {
    reportId: 1, // Set Effect
    items: [
      block,
      choice(TYPES),
      value(pid(0x50), 16, 0, 0x7fff),
      value(pid(0x54), 16, 0, 0x7fff),
      value(pid(0x51), 16, 0, 0x7fff),
      value(pid(0x52), 8, 0, 255),
      value(pid(0x53), 8, 1, 8),
      { ...value(0x00010030, 1, 0, 1), usages: [0x00010030, 0x00010031], reportCount: 2 },
      value(pid(0x56), 1, 0, 1),
      pad(5),
      { ...value(0x000a0001, 16, 0, 36000), usages: [0x000a0001, 0x000a0002], reportCount: 2 },
      { ...value(0x000a0001, 16, 0, 0x7ffd), usages: [0x000a0001, 0x000a0002], reportCount: 2 },
    ],
  },
  {
    reportId: 3, // Set Condition
    items: [
      block,
      value(pid(0x23), 4, 0, 1),
      pad(4),
      value(pid(0x60), 16, -10000, 10000),
      value(pid(0x61), 16, -10000, 10000),
      value(pid(0x62), 16, -10000, 10000),
      value(pid(0x63), 16, 0, 10000),
      value(pid(0x64), 16, 0, 10000),
      value(pid(0x65), 16, 0, 10000),
    ],
  },
  {
    reportId: 4, // Set Periodic, which has a magnitude too
    items: [block, value(pid(0x70), 16, -10000, 10000), value(pid(0x72), 16, 0, 0x7fff)],
  },
  { reportId: 5, items: [block, value(pid(0x70), 16, -10000, 10000)] }, // Set Constant Force
  {
    reportId: 10,
    items: [block, choice([0x79, 0x7a, 0x7b].map(pid)), value(pid(0x7c), 8, 0, 255)],
  },
  { reportId: 12, items: [choice([0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c].map(pid))] },
  { reportId: 13, items: [value(pid(0x7e), 8, 0, 255)] },
];
/** Device Control as separate bits, as some wheels have it. */
const CONTROL_BITS: HidReportLike = {
  reportId: 12,
  items: [
    {
      ...value(0, 1, 0, 1),
      usages: [0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c].map(pid),
      reportCount: 6,
    },
    pad(2),
  ],
};
const FEATURES: HidReportLike[] = [
  { reportId: 0x11, items: [choice(TYPES), value(0x0001003b, 10, 0, 511), pad(6)] },
  {
    reportId: 0x12,
    items: [block, choice([0x8c, 0x8d, 0x8e].map(pid)), value(pid(0xac), 16, 0, 0xffff)],
  },
];

type Browser = "mac" | "windows" | "shuffled";

/**
 * The descriptor as a browser gives it. On Windows, Chromium rebuilds it:
 * no nested collections, an array's usages in reverse, one-bit flags
 * without their range, every field an item of its own, and padding up to
 * the longest report.
 */
function describeAs(browser: Browser, reports: HidReportLike[]): HidReportLike[] {
  if (browser === "mac") return reports;
  const items = (r: HidReportLike) =>
    r.items!.flatMap((i): HidReportItemLike[] => {
      if (i.isConstant) return [i];
      if (i.isArray) {
        const back = [...i.usages!].reverse();
        // Any order at all but the two sensible ones.
        return [
          { ...i, usages: browser === "windows" ? back : [...back.slice(3), ...back.slice(0, 3)] },
        ];
      }
      return i.usages!.map((u) => ({
        ...i,
        usages: [u],
        reportCount: 1,
        ...(i.reportSize === 1 && { logicalMinimum: 0, logicalMaximum: 0 }),
      }));
    });
  const bits = (r: HidReportLike) =>
    r.items!.reduce((n, i) => n + i.reportSize! * i.reportCount!, 0);
  const longest = Math.max(...reports.map(bits));
  return reports.map((r) => ({
    reportId: r.reportId!,
    items: [...items(r), ...(bits(r) < longest ? [pad(longest - bits(r))] : [])],
  }));
}

interface WheelOptions {
  browser?: Browser;
  productId?: number;
  vendorId?: number;
  controlBits?: boolean;
  /** The motor's direction: 1 turns right on a positive magnitude. */
  wired?: 1 | -1;
  /** 1 resists; -1 is a damper that pushes the rim along. */
  damperSign?: 1 | -1;
  peak?: number;
  outputs?: (r: HidReportLike[]) => HidReportLike[];
}

/** A rim, its motor and the firmware, stepped at 1 kHz up to the clock. */
function simulatedWheel(o: WheelOptions = {}) {
  const browser = o.browser ?? "mac";
  const peak = o.peak ?? 9;
  const effects = new Map<
    number,
    { type: number; playing: boolean; level: number; coef: number; sat: number }
  >();
  const w = {
    angle: 0,
    rate: 0,
    held: false,
    worst: 0,
    effects,
    sent: [] as Array<{ from: string; id: number; data: number[] }>,
    setEffects: [] as number[][],
    controls: [] as number[],
    blocks: 0,
    status: 1,
    torque: 0,
    kind(type: number) {
      return [...effects.values()].find((e) => e.type === type);
    },
    /** What the motor is asked for by the constant force, N·m to the right. */
    motor() {
      const e = w.kind(TYPE.constant);
      return e?.playing ? e.level * peak * (o.wired ?? 1) : 0;
    },
    step() {
      const now = performance.now() / 1000;
      for (; clock < now; clock += 0.001) {
        let t = w.motor();
        w.worst = Math.max(w.worst, Math.abs(t));
        const d = w.kind(TYPE.damper);
        if (d?.playing) {
          const c = Math.min(d.sat, Math.abs((d.coef * w.rate) / 10)) * peak;
          t -= (o.damperSign ?? 1) * Math.sign(w.rate) * c;
        }
        w.rate = w.held ? 0 : w.rate + (0.001 * t) / 0.016;
        const stick = (0.001 * 0.1) / 0.016;
        w.rate = Math.abs(w.rate) <= stick ? 0 : w.rate - Math.sign(w.rate) * stick;
        w.angle += 0.001 * w.rate;
      }
    },
    read: () => {
      w.step();
      return (w.angle * 180) / Math.PI;
    },
  };
  let clock = performance.now() / 1000;
  const u16 = (d: number[], i: number) => d[i]! | (d[i + 1]! << 8);
  const s16 = (d: number[], i: number) => (u16(d, i) << 16) >> 16;
  const receive = (from: string, id: number, bytes: Uint8Array) => {
    w.step();
    const d = Array.from(bytes);
    w.sent.push({ from, id, data: d });
    const e = effects.get(d[0]!);
    if (id === 1) {
      w.setEffects.push(d);
      effects.set(d[0]!, { type: d[1]!, playing: false, level: 0, coef: 0, sat: 0 });
    } else if (id === 3 && e) {
      expect(s16(d, 6)).toBe(s16(d, 4));
      expect(u16(d, 10)).toBe(u16(d, 8));
      e.coef = s16(d, 4) / 10000;
      e.sat = u16(d, 8) / 10000;
    } else if (id === 5 && e) e.level = s16(d, 1) / 10000;
    else if (id === 10 && e) e.playing = d[1] === 1;
    else if (id === 12) {
      w.controls.push(d[0]!);
      if (d[0] === (o.controlBits ? 8 : 4)) effects.clear();
    }
  };
  const outputs = OUTPUTS.map((r) => (r.reportId === 12 && o.controlBits ? CONTROL_BITS : r));
  const collection: HidCollectionLike = {
    usagePage: 1,
    usage: 4,
    outputReports: describeAs(browser, (o.outputs ?? ((r) => r))(outputs)),
    featureReports: describeAs(browser, FEATURES),
    ...(browser === "mac" ? { children: [{ usagePage: 0x0f, usage: 0x21 }] } : { children: [] }),
  };
  const handle = (from: string): HidDeviceLike & { opened: boolean } => ({
    opened: false,
    vendorId: o.vendorId ?? 0x346e,
    productId: o.productId ?? 0x0002,
    productName: "Some Wheel Base",
    collections: [collection],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendReport(id, data) {
      receive(from, id, data);
    },
    async sendFeatureReport(id, data) {
      w.sent.push({ from, id, data: Array.from(data) });
      w.blocks++;
    },
    async receiveFeatureReport(id) {
      return new DataView(new Uint8Array([id, w.blocks, w.status, 0xff, 0]).buffer);
    },
    addEventListener() {},
    removeEventListener() {},
  });
  return Object.assign(w, { page: handle("page"), guard: handle("guard") });
}

const settle = async <T>(p: Promise<T>): Promise<T> => {
  let done = false;
  void p.then(
    () => (done = true),
    () => (done = true),
  );
  for (let i = 0; i < 20000 && !done; i++) await vi.advanceTimersByTimeAsync(1);
  return p;
};

async function connected(o: WheelOptions = {}, options: WebHidSinkOptions = {}) {
  const wheel = simulatedWheel(o);
  const sink = new PidWebHidSink({ smoothing: 0, slewRate: Infinity, gain: 1, ...options });
  await settle(sink.attach(wheel.page));
  const drive = async (torque: number, ms: number, damping = 0, speed?: number) => {
    for (let t = 0; t < ms; t += 4) {
      void sink.update({ torque, damping, friction: 0, speed }, 0.004);
      await vi.advanceTimersByTimeAsync(4);
    }
  };
  return { wheel, sink, drive };
}

describe("force feedback by the USB standard", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
    });
    vi.advanceTimersByTime(1000);
  });
  afterEach(() => vi.useRealTimers());

  for (const browser of ["mac", "windows", "shuffled"] as const) {
    it(`sets up the right effects from the descriptor (${browser})`, async () => {
      const { wheel, sink } = await connected({ browser });
      expect(sink.ready).toBe(true);
      expect([...wheel.effects.values()].map((e) => [e.type, e.playing])).toEqual([
        [TYPE.damper, true],
        [TYPE.friction, true],
        [TYPE.constant, true],
      ]);
      // Reset, then actuators on.
      expect(wheel.controls).toEqual([4, 1]);
      const d = wheel.setEffects.at(-1)!;
      // Plays until stopped, full gain, no trigger button, one direction at 90°.
      expect(d.slice(0, 13)).toEqual([3, 1, 0xff, 0xff, 0, 0, 0, 0, 255, 0xff, 0b101, 0x28, 0x23]);
      expect(d.slice(13).every((x) => x === 0)).toBe(true);
      expect(wheel.motor()).toBe(0);
      await settle(sink.disconnect());
      expect([...wheel.effects.values()].some((e) => e.playing)).toBe(false);
    });
  }

  it("drives a wheel whose device control is separate bits", async () => {
    for (const browser of ["mac", "windows"] as const) {
      const { wheel } = await connected({ browser, controlBits: true });
      expect(wheel.controls).toEqual([1 << 3, 1]);
    }
  });

  it("sends no force until the wheel has been seen to turn", async () => {
    const { wheel, sink, drive } = await connected();
    wheel.held = true;
    await drive(20, 500, 1);
    expect(sink.awaitingDirection).toBe(true);
    expect(wheel.worst).toBe(0);
    expect(wheel.kind(TYPE.damper)!.coef).toBe(0);
    expect(await sink.measureLoop(wheel.read)).toBeUndefined();
    expect(await sink.testGuard(wheel.read)).toBe("none");
    expect((await sink.measureDamper(wheel.read)).runs).toEqual([]);
    // Held still, it was not seen to turn either.
    expect(await settle(sink.checkDirection(wheel.read))).toBe("none");
    expect(sink.awaitingDirection).toBe(true);
    wheel.held = false;
    expect(await settle(sink.checkDirection(wheel.read))).toBe("right");
    expect(sink.awaitingDirection).toBe(false);
    expect(wheel.worst).toBeLessThanOrEqual(1.1 + 1e-3);
    wheel.held = true;
    // The force fades in over half a second after the check.
    await drive(20, 700, 1);
    expect(wheel.motor()).toBeCloseTo(UNTESTED_TORQUE_CAP, 2);
    expect(wheel.kind(TYPE.damper)!.coef).toBeGreaterThan(0.5);
  });

  it("does not push a wheel whose angle cannot be read", async () => {
    const { wheel, sink } = await connected();
    expect(await settle(sink.checkDirection(() => NaN))).toBe("none");
    expect(wheel.worst).toBe(0);
    // Lost on the way: the push ends there.
    let reads = 0;
    expect(await settle(sink.checkDirection(() => (reads++ < 5 ? 0 : NaN)))).toBe("none");
    expect(wheel.worst).toBeLessThan(0.1);
    expect(wheel.motor()).toBeCloseTo(0, 9);
    expect(sink.awaitingDirection).toBe(true);
  });

  it("stays without force on a reversed wheel until invert is switched", async () => {
    const { wheel, sink, drive } = await connected({ wired: -1 });
    expect(await settle(sink.checkDirection(wheel.read))).toBe("left");
    wheel.held = true;
    await drive(20, 700);
    expect(wheel.motor()).toBeCloseTo(0, 9);
    sink.scaler.invert = true;
    await drive(20, 100);
    // To the right, on a motor wired to the left.
    expect(wheel.motor()).toBeCloseTo(UNTESTED_TORQUE_CAP, 2);
  });

  it("refuses a wheel whose damper pushes the rim along", async () => {
    const { wheel, sink, drive } = await connected({ damperSign: -1 });
    await settle(sink.checkDirection(wheel.read));
    expect(sink.refusal).toMatch(/damper/);
    expect(wheel.kind(TYPE.damper)!.coef).toBe(0);
    wheel.held = true;
    const before = wheel.worst;
    await drive(20, 200, 1);
    expect(wheel.motor()).toBe(0);
    expect(wheel.worst).toBe(before);
  });

  it("never passes 2.5 N·m, whatever the settings and the wheel", async () => {
    const wheels = [...PID_WHEELS, { vendorId: 0x1234, productId: 1, peakTorque: 32 }];
    for (const { vendorId, productId, peakTorque } of wheels) {
      const { wheel, sink, drive } = await connected(
        { vendorId, productId, peak: peakTorque },
        // Someone understating the peak must not get more out of it.
        { maxOutput: 1, gain: 2, ...(vendorId !== 0x1234 && { maxTorque: 1 }) },
      );
      sink.maxOutput = 1;
      await settle(sink.checkDirection(wheel.read));
      expect(sink.awaitingDirection, sink.name).toBe(false);
      wheel.held = true;
      await drive(100, 700);
      const cap = Math.min(UNTESTED_TORQUE_CAP, peakTorque);
      expect(Math.abs(wheel.motor()), sink.name).toBeLessThanOrEqual(cap + 0.01);
      expect(Math.abs(wheel.motor()), sink.name).toBeGreaterThan(cap - 0.01);
      await settle(sink.disconnect());
    }
  });

  it("plays the force and the damper again after a stop", async () => {
    const { wheel, sink, drive } = await connected();
    await settle(sink.checkDirection(wheel.read));
    wheel.held = true;
    await drive(20, 700, 1);
    // A pause menu: stop while a report may still be on its way.
    void sink.update({ torque: 20, damping: 1, friction: 0 }, 0.004);
    await settle(sink.stop());
    expect(wheel.motor()).toBe(0);
    expect([...wheel.effects.values()].some((e) => e.playing)).toBe(false);
    // Nothing starts again by itself.
    await vi.advanceTimersByTimeAsync(1000);
    expect([...wheel.effects.values()].some((e) => e.playing)).toBe(false);
    await drive(20, 700, 1);
    expect(wheel.motor()).toBeCloseTo(UNTESTED_TORQUE_CAP, 2);
    expect(wheel.kind(TYPE.damper)!.playing).toBe(true);
    // Driving on while the stop's reports go out must not leave it dead either.
    const stopping = sink.stop();
    await drive(20, 700, 1);
    await stopping;
    expect(wheel.motor()).toBeCloseTo(UNTESTED_TORQUE_CAP, 2);
    await settle(sink.stop());
    expect(await settle(sink.checkDirection(() => 0))).toBe("none");
    expect(wheel.kind(TYPE.constant)!.playing).toBe(true);
    expect(wheel.motor()).toBe(0);
  });

  it("pushes a fifth as hard once the car has stopped, unless told not to", async () => {
    for (const [standstillForce, left] of [
      [undefined, 0.2],
      [1, 1],
    ] as const) {
      const { sink, wheel, drive } = await connected(
        {},
        standstillForce ? { standstillForce } : {},
      );
      await settle(sink.checkDirection(wheel.read));
      wheel.held = true;
      const push = async (speed: number) => {
        await drive(2, 700, 0, speed);
        return wheel.motor();
      };
      const moving = await push(20);
      expect(moving).toBeGreaterThan(1.5);
      expect((await push(0)) / moving).toBeCloseTo(left, 2);
      await settle(sink.disconnect());
    }
  });

  it("asks again after a reconnect", async () => {
    const { wheel, sink } = await connected();
    await settle(sink.checkDirection(wheel.read));
    expect(sink.awaitingDirection).toBe(false);
    await settle(sink.attach(wheel.page));
    expect(sink.awaitingDirection).toBe(true);
  });

  it("says what is missing on a device without the standard", async () => {
    const wheel = simulatedWheel({ outputs: (r) => r.filter((x) => x.reportId !== 3) });
    const sink = new PidWebHidSink();
    await expect(settle(sink.attach(wheel.page))).rejects.toThrow(/missing: condition/);
    expect(wheel.page.opened).toBe(false);
    expect(wheel.sent).toEqual([]);
  });

  it("gives up when the wheel makes no effect", async () => {
    const wheel = simulatedWheel();
    wheel.status = 2; // Pool full.
    const sink = new PidWebHidSink();
    await expect(settle(sink.attach(wheel.page))).rejects.toThrow(/did not accept a damper/);
  });

  it("offers joysticks in the chooser and picks the interface with the standard", async () => {
    const wheel = simulatedWheel();
    const other = { ...simulatedWheel().page, collections: [{ usagePage: 1, usage: 4 }] };
    const filters: unknown[] = [];
    const hid: HidLike = {
      requestDevice: async (o) => {
        filters.push(...o.filters);
        return [other];
      },
      getDevices: async () => [other, wheel.page],
    };
    const sink = new PidWebHidSink();
    await settle(sink.connect(hid));
    expect(filters).toContainEqual({ usagePage: 1, usage: 4 });
    expect(wheel.page.opened).toBe(true);
    expect(sink.name).toBe("MOZA R9 (USB standard, untested)");
  });

  it("has the freeze guard zero the force when the page hangs", async () => {
    const wheel = simulatedWheel();
    const toPage: Array<(e: { data: unknown }) => void> = [];
    const toWorker: Array<(e: { data: unknown }) => void> = [];
    let hung = false;
    const post = (to: typeof toPage) => (data: unknown) =>
      queueMicrotask(() => to.forEach((l) => l({ data: structuredClone(data) })));
    const listen = (to: typeof toPage) => (type: string, l: never) =>
      void (type === "message" && to.push(l));
    const port: ForceGuardPort = {
      postMessage: (m) => {
        if (!hung) post(toWorker)(m);
      },
      addEventListener: listen(toPage),
    };
    serveForceGuard(
      { postMessage: post(toPage), addEventListener: listen(toWorker) },
      { requestDevice: async () => [], getDevices: async () => [wheel.guard] },
    );
    const sink = new PidWebHidSink({ guard: () => port, gain: 1, smoothing: 0 });
    await settle(sink.attach(wheel.page));
    expect(sink.guardState.state).toBe("on");
    await settle(sink.checkDirection(wheel.read));
    wheel.held = true;
    for (let t = 0; t < 1500; t += 4) {
      void sink.update({ torque: 20, damping: 0, friction: 0 }, 0.004);
      await vi.advanceTimersByTimeAsync(4);
    }
    expect(wheel.motor()).toBeGreaterThan(2);
    hung = true;
    await vi.advanceTimersByTimeAsync(200);
    expect(wheel.motor()).toBe(0);
    expect(wheel.sent.at(-1)!.from).toBe("guard");
  });

  it("does not pretend to set the rotation", async () => {
    const { wheel, sink } = await connected({}, { rotationDeg: 900 });
    const n = wheel.sent.length;
    expect(sink.canSetRotation).toBe(false);
    expect(await sink.setRotation(540)).toBe(900);
    expect(wheel.sent.length).toBe(n);
  });

  it("lowers the gain with the limit, so nothing clips sooner than on a G PRO", () => {
    for (const w of PID_WHEELS) {
      const f = wheelForce(w, { strength: 1 });
      const limit = f.maxOutput * w.peakTorque;
      expect(limit, w.name).toBeLessThanOrEqual(UNTESTED_TORQUE_CAP + 1e-9);
      // A G PRO at the standard strength clips at 8.8 N·m of car torque.
      expect(limit / f.gain, w.name).toBeCloseTo(8.8, 6);
    }
  });
});
