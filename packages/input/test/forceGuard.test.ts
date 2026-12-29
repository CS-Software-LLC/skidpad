import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LogitechWebHidSink,
  serveForceGuard,
  type ForceGuardPort,
  type HidDeviceLike,
  type HidInputReportEventLike,
  type HidLike,
} from "../src/index.js";

/**
 * A G PRO two handles can open: every report reaches it in order, and every
 * open handle hears every reply, as the operating system delivers them.
 */
function sharedWheel(productId = 0xc272) {
  const sent: Array<{ from: string; id: number; data: number[] }> = [];
  const listeners = new Set<(e: HidInputReportEventLike) => void>();
  const wheel = { sent, slots: 0, dead: false };
  const handle = (from: string): HidDeviceLike & { opened: boolean } => ({
    opened: false,
    vendorId: 0x046d,
    productId,
    productName: "PRO Racing Wheel",
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendReport(id, data) {
      if (wheel.dead && from === "guard") throw new Error("gone");
      const d = Array.from(data);
      sent.push({ from, id, data: d });
      const reply = new Uint8Array(19);
      reply.set([0xff, d[1]!, d[2]!]);
      if (d[1] === 0) reply[3] = 3;
      else if (d[2]! >> 4 === 2) reply[3] = d[3] || ++wheel.slots;
      queueMicrotask(() => {
        for (const l of [...listeners]) l({ reportId: 0x11, data: new DataView(reply.buffer) });
      });
    },
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
  });
  return Object.assign(wheel, { page: handle("page"), guard: handle("guard") });
}

/** A `Worker` in this thread: `hung` drops what the page would not have sent. */
function fakeWorker(hid: HidLike | undefined) {
  const link = { hung: false, terminated: false };
  const toPage: Array<(e: { data: unknown }) => void> = [];
  const toWorker: Array<(e: { data: unknown }) => void> = [];
  const post = (to: typeof toPage) => (data: unknown) =>
    queueMicrotask(() => {
      if (!link.terminated) for (const l of to) l({ data: structuredClone(data) });
    });
  const port: ForceGuardPort = {
    postMessage: (m) => {
      if (!link.hung) post(toWorker)(m);
    },
    addEventListener: (type: string, l: never) => void (type === "message" && toPage.push(l)),
    terminate: () => void (link.terminated = true),
  };
  serveForceGuard(
    {
      postMessage: post(toPage),
      addEventListener: (type: string, l: never) => void (type === "message" && toWorker.push(l)),
    },
    hid,
  );
  return { link, port };
}

const hidWith = (...devices: HidDeviceLike[]): HidLike => ({
  requestDevice: async () => devices,
  getDevices: async () => devices,
});

const isConstant = (d: number[]) => d[1] === 3 && d[2]! >> 4 === 2 && (d[4]! & 0x7f) === 0;
const level = (d: number[]) => ((((d[9]! << 8) | d[10]!) << 16) >> 16) / 0x7fff;
const push = { torque: 4, damping: 0, friction: 0 };

describe("freeze guard", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance"],
    });
    vi.advanceTimersByTime(1000);
  });
  afterEach(() => vi.useRealTimers());

  async function connected(options: { updateMode?: "modify" | "recreate" } = {}) {
    const wheel = sharedWheel();
    const { link, port } = fakeWorker(hidWith(wheel.guard));
    const sink = new LogitechWebHidSink({
      guard: () => port,
      gain: 1,
      smoothing: 0,
      slewRate: Infinity,
      minInterval: 0,
      ...options,
    });
    await sink.attach(wheel.page);
    const last = () => wheel.sent.filter((s) => isConstant(s.data)).at(-1)!;
    /** Drive for `ms`, a force every 4 ms. */
    const drive = async (ms: number) => {
      for (let t = 0; t < ms; t += 4) {
        void sink.update(push, 0.004);
        await vi.advanceTimersByTimeAsync(4);
      }
    };
    return { wheel, link, sink, last, drive };
  }

  it("proves on connect that the second handle reaches the wheel, with zero force", async () => {
    const { wheel, sink } = await connected();
    expect(sink.guardState.state).toBe("on");
    const own = wheel.sent.filter((s) => s.from === "guard");
    expect(own).toHaveLength(1);
    expect(isConstant(own[0]!.data)).toBe(true);
    expect(level(own[0]!.data)).toBeCloseTo(0, 6);
    await sink.disconnect();
  });

  it("zeroes the force within 0.2 s of the page hanging, and not before", async () => {
    for (const updateMode of ["modify", "recreate"] as const) {
      const { wheel, link, sink, last, drive } = await connected({ updateMode });
      await drive(1000);
      expect(Math.abs(level(last().data))).toBeGreaterThan(0.3);
      expect(wheel.sent.filter((s) => s.from === "guard")).toHaveLength(1);
      const slot = last().data[3] || wheel.slots;
      link.hung = true;
      await vi.advanceTimersByTimeAsync(200);
      expect(last().from).toBe("guard");
      expect(level(last().data)).toBeCloseTo(0, 6);
      // Into the slot that is playing, not a new effect.
      expect(last().data[3]).toBe(slot);
      // Repeated for a force that was on its way, then quiet.
      await vi.advanceTimersByTimeAsync(5000);
      const n = wheel.sent.filter((s) => s.from === "guard").length - 1;
      expect(n).toBeGreaterThan(1);
      expect(n).toBeLessThanOrEqual(5);
      expect(sink.diagnostics.some((l) => l.includes("force zeroed"))).toBe(true);
      await sink.disconnect();
    }
  });

  it("leaves the wheel to other tabs while its own page is hidden", async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const show = (state: string) => {
      doc.visibilityState = state;
      doc.dispatchEvent(new Event("visibilitychange"));
    };
    vi.stubGlobal("document", doc);
    try {
      const { wheel, link, sink, last, drive } = await connected();
      const zeros = () => wheel.sent.filter((s) => s.from === "guard").length - 1;
      await drive(400);
      show("hidden");
      await vi.advanceTimersByTimeAsync(5);
      // The sink itself let go.
      expect(level(last().data)).toBeCloseTo(0, 6);
      // A browser lets a hidden page's timers run about once a second.
      for (let s = 0; s < 5; s++) {
        link.hung = true;
        await vi.advanceTimersByTimeAsync(960);
        link.hung = false;
        await vi.advanceTimersByTimeAsync(40);
      }
      expect(zeros()).toBe(0);
      show("visible");
      await drive(1000);
      expect(zeros()).toBe(0);
      expect(Math.abs(level(last().data))).toBeGreaterThan(0.3);
      link.hung = true;
      await vi.advanceTimersByTimeAsync(200);
      expect(last().from).toBe("guard");
      await sink.disconnect();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("brings the force back over half a second once the page runs again", async () => {
    const { link, sink, last, drive } = await connected();
    await drive(400);
    const full = Math.abs(level(last().data));
    link.hung = true;
    await vi.advanceTimersByTimeAsync(400);
    link.hung = false;
    await drive(100);
    expect(Math.abs(level(last().data))).toBeLessThan(0.4 * full);
    await drive(500);
    expect(Math.abs(level(last().data))).toBeCloseTo(full, 3);
    // It is ready for the next one.
    link.hung = true;
    await vi.advanceTimersByTimeAsync(200);
    expect(level(last().data)).toBeCloseTo(0, 6);
    await sink.disconnect();
  });

  it("still connects, and says so, when the worker can't reach the wheel", async () => {
    const wheel = sharedWheel();
    const silent = { ...wheel.guard, sendReport: async () => {} };
    for (const [hid, why] of [
      [hidWith(), /not given the wheel/],
      [hidWith(silent), /did not answer/],
    ] as const) {
      const sink = new LogitechWebHidSink({ guard: () => fakeWorker(hid).port });
      const done = sink.attach(wheel.page);
      await vi.advanceTimersByTimeAsync(3000);
      await done;
      expect(sink.ready).toBe(true);
      expect(sink.guardState.state).toBe("failed");
      expect(sink.guardState.reason).toMatch(why);
      await sink.disconnect();
    }
    const sink = new LogitechWebHidSink({
      guard: () => {
        throw new Error("no workers here");
      },
    });
    await sink.attach(wheel.page);
    expect(sink.ready).toBe(true);
    expect(sink.guardState).toEqual({ state: "failed", reason: "Error: no workers here" });
    await sink.disconnect();
  });

  it("says it is off after it failed to zero the wheel", async () => {
    const { wheel, link, sink, drive } = await connected();
    await drive(200);
    wheel.dead = true;
    link.hung = true;
    await vi.advanceTimersByTimeAsync(1000);
    link.hung = false;
    expect(sink.guardState.state).toBe("failed");
    await sink.disconnect();
  });

  it("lets go of the wheel on disconnect", async () => {
    const { link, sink } = await connected();
    await sink.disconnect();
    expect(link.terminated).toBe(true);
    expect(sink.guardState.state).toBe("off");
  });

  it("zeroes a wheel on the classic protocol too", async () => {
    const wheel = sharedWheel(0xc24f);
    const { link, port } = fakeWorker(hidWith(wheel.guard));
    const sink = new LogitechWebHidSink({ guard: () => port });
    await sink.attach(wheel.page);
    expect(sink.guardState.state).toBe("on");
    wheel.sent.length = 0;
    link.hung = true;
    await vi.advanceTimersByTimeAsync(200);
    expect(wheel.sent.at(-1)).toEqual({
      from: "guard",
      id: 0,
      data: [0x11, 0x08, 0x80, 0x80, 0, 0, 0],
    });
    await sink.disconnect();
  });
});
