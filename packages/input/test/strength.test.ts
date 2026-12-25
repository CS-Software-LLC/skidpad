/** Force-feedback strength by wheel and car (ADR-0050). */
import { describe, expect, it } from "vitest";
import { FfbScaler, LogitechWebHidSink, logitechWheel, wheelForce } from "../src/index.js";

const G_PRO = logitechWheel(0xc272);
const assisted = { powerAssist: 0.4, powerAssistAtSpeed: 0.65, powerAssistFadeEnd: 28 };
const manual = { powerAssist: 0, powerAssistAtSpeed: 0, powerAssistFadeEnd: 0 };
const fast = { steering: assisted, hostDt: 1 / 240 };

describe("wheel strength", () => {
  it("gives a G PRO the approved limit and gain", () => {
    const f = wheelForce(G_PRO, fast);
    expect(f.maxOutput).toBe(0.6);
    expect(f.gain).toBeCloseTo(0.75);
    expect(f.capped).toBeUndefined();
  });

  it("never pushes past the limit or faster than 220 N·m/s at any strength", () => {
    for (const strength of [0.1, 0.4, 0.6, 0.8, 1]) {
      const f = wheelForce(G_PRO, { ...fast, strength });
      const s = new FfbScaler({
        maxTorque: 11 * f.maxOutput,
        gain: f.gain,
        slewRate: f.slewRate,
        smoothing: 0.003,
      });
      let last = 0;
      for (let i = 0; i < 1000; i++) {
        s.scale(i < 500 ? 1e6 : -1e6, 0.001);
        expect(Math.abs(s.sent)).toBeLessThanOrEqual(11 * strength + 1e-9);
        expect(Math.abs(s.sent - last)).toBeLessThanOrEqual(0.22 + 1e-9);
        last = s.sent;
      }
      expect(last).toBeCloseTo(-11 * strength);
      // Gain and limit rise together: the car clips at the same 8.8 N·m.
      expect((11 * f.maxOutput) / f.gain).toBeCloseTo(8.8);
    }
  });

  it("leaves every other wheel, and the bare sink, at the standard strength", () => {
    for (const id of [0xc268, 0xc24f, 0xc26e, 0x1234]) {
      const model = logitechWheel(id);
      expect(wheelForce(model, { ...fast, strength: 1 }), String(id)).toEqual({
        maxOutput: 0.4,
        gain: 0.5,
        slewRate: model?.directDrive ? 50 : 5,
        capped: undefined,
      });
    }
    const sink = new LogitechWebHidSink();
    expect([sink.maxOutput, sink.scaler.gain]).toEqual([0.4, 0.5]);
  });

  it("holds the standard strength without power assist or a fast loop", () => {
    const std = { maxOutput: 0.4, gain: 0.5, slewRate: 50 };
    const at = (o: object) => wheelForce(G_PRO, { strength: 1, ...o });
    expect(at({ ...fast, steering: manual })).toEqual({ ...std, capped: "light-assist" });
    expect(at({ ...fast, hostDt: 1 / 60 })).toEqual({ ...std, capped: "slow-loop" });
    expect(at({})).toMatchObject({ ...std, capped: "light-assist" });
    // Assist that fades away with speed does not count, and one that never
    // fades counts as it is.
    expect(at({ ...fast, steering: { ...assisted, powerAssistAtSpeed: 0.3 } }).maxOutput).toBe(0.4);
    const constant = { powerAssist: 0.65, powerAssistAtSpeed: 0, powerAssistFadeEnd: 0 };
    expect(at({ ...fast, steering: constant }).maxOutput).toBe(1);
    // Less than the standard needs neither.
    expect(wheelForce(G_PRO, { strength: 0.2 })).toMatchObject({ maxOutput: 0.2, slewRate: 50 });
    expect(wheelForce(G_PRO, { ...fast, strength: 0.01 }).maxOutput).toBe(0.1);
    expect(wheelForce(G_PRO, { ...fast, strength: 5 }).maxOutput).toBe(1);
    expect(wheelForce(G_PRO, { ...fast, strength: NaN }).maxOutput).toBe(0.6);
  });

  it("keeps the runaway guard as sensitive at any strength: from 0.22 N·m", () => {
    for (const strength of [0.4, 0.6, 1]) {
      for (const torque of [0.25, 0.2]) {
        const f = wheelForce(G_PRO, { ...fast, strength });
        const s = new FfbScaler({
          maxTorque: 11 * f.maxOutput,
          gain: f.gain,
          slewRate: f.slewRate,
        });
        let angle = 0.1;
        for (let i = 0; i < 400; i++) s.shape(torque / f.gain, 0.001);
        for (let i = 0; i < 200; i++) s.watch(0.001, (angle += 0.012));
        expect(s.tripped !== undefined, `${strength} ${torque}`).toBe(torque > 0.22);
      }
    }
  });
});
