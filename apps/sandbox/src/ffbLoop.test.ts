/**
 * Hands-off stability of the force-feedback loop (polish item 6): release
 * the rim and check it comes back without a growing oscillation. The
 * cases asserted here are the ones that hold with today's defaults; the
 * full matrix, including the ones that do not yet, is in
 * docs/validation/ffb-hands-off.md (set FFB_REPORT=1 to print it).
 */
import { beforeAll, describe, expect, it } from "vitest";
import RAPIER from "@dimforge/rapier3d-compat";
import { init, type Skidpad, type VehicleDefinition, type World } from "@skidpad/core";
import { createChassisBody, RapierVehicle } from "@skidpad/rapier";
import {
  DIRECT_DRIVE_SCALER,
  STANDSTILL_FORCE,
  logitechWheel,
  pidWheel,
  wheelForce,
} from "@skidpad/input";
import { classFigureLimits, classFigures, fromFigures, preset, presetIds } from "@skidpad/presets";
import {
  FAST_WHEEL_LOOP,
  G_PRO_LOOP,
  halfCyclePeaks,
  releaseVerdict,
  releaseWheel,
  type HarnessHost,
} from "./ffbLoop.js";
import { selfShifting } from "./cars/index.js";

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
  await RAPIER.init();
});

/**
 * Flat Rapier ground with, from the moment the wheel is let go, a block
 * `height` m high and 1 m long under the left wheels `ahead` m in front
 * of the car (ADR-0045). Rapier's frame is y up: core (x, y, z) is
 * (x, z, −y) there.
 */
const kerbHost =
  (height: number, ahead: number) =>
  (world: World, car: number, def: VehicleDefinition): HarnessHost => {
    const dt = 1 / 240;
    const scene = new RAPIER.World({ x: 0, y: -9.80665, z: 0 });
    scene.timestep = dt;
    const fixed = scene.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    scene.createCollider(
      RAPIER.ColliderDesc.cuboid(5000, 0.5, 50).setTranslation(2500, -0.5, 0),
      fixed,
    );
    const body = createChassisBody(RAPIER, scene, def, { up: "y" });
    body.setTranslation({ x: 0, y: def.chassis.cgHeight + 0.02, z: 0 }, true);
    const host = new RapierVehicle(RAPIER, world, car, body, scene, { up: "y" });
    return {
      before: () => host.beforeStep(),
      after: (step) => {
        host.afterStep(step);
        scene.timestep = step;
        scene.step();
      },
      release: () => {
        const x = world.read(car, "PosX") + ahead;
        scene.createCollider(
          RAPIER.ColliderDesc.cuboid(0.5, height / 2, 0.95).setTranslation(
            x + 0.5,
            height / 2,
            -1.05,
          ),
          fixed,
        );
      },
      free: () => {
        host.detach();
        scene.free();
      },
    };
  };

const deg = (d: number) => (d * Math.PI) / 180;

/**
 * The sports car or crossover as it was before the on-centre assist of
 * ADR-0040: the boost curve alone, a quarter (0.4 on the crossover) of the
 * rack torque taken at speed, and the column damping of before PR #91.
 */
const stiffCentre = (id: "sportsRwd" | "crossoverEv") => {
  const now = preset(id);
  return {
    ...now,
    steering: {
      ...now.steering,
      powerAssistOnCentre: 0,
      powerAssistAtSpeed: id === "sportsRwd" ? 0.25 : 0.4,
      columnDampingAtSpeed: 0.2,
      // No compliance steer either, as before ADR-0042: it softens the
      // centre too.
      alignTorqueComplianceDeg: 0,
    },
    ...(now.axles && { axles: now.axles.map((a) => ({ ...a, lateralComplianceSteerDeg: 0 })) }),
  };
};

describe("hands-off force feedback", () => {
  it("lets every preset's wheel settle when parked", () => {
    for (const id of presetIds) {
      const tr = releaseWheel(sp, preset(id), { speed: 0 });
      expect(releaseVerdict(tr), id).toBe("settled");
      // Never further out than where it was let go.
      expect(Math.max(...halfCyclePeaks(tr.angle)), id).toBeLessThanOrEqual(deg(90.5));
    }
  });

  it("settles with the force eased off at a standstill, parked and at a crawl", () => {
    for (const id of presetIds) {
      for (const speed of [0, 1, 3]) {
        const tr = releaseWheel(sp, preset(id), {
          ...G_PRO_LOOP,
          ...FAST_WHEEL_LOOP,
          columnScale: 2,
          speed,
          standstillForce: STANDSTILL_FORCE,
          scaler: DIRECT_DRIVE_SCALER,
        });
        expect(releaseVerdict(tr), `${id} at ${speed} m/s`).not.toBe("growing");
        expect(Math.max(...halfCyclePeaks(tr.angle)), id).toBeLessThanOrEqual(deg(90.5));
      }
    }
  });

  it("returns a parked wheel to centre on the cars with kingpin inclination", () => {
    for (const id of ["hatchbackFwd", "crossoverEv"] as const) {
      const tr = releaseWheel(sp, preset(id), { speed: 0 });
      expect(Math.abs(tr.angle.at(-1)!), id).toBeLessThan(deg(25));
    }
  });

  it("settles from 90° at 30 km/h on the hatchback, crossover and open-wheeler", () => {
    for (const id of ["hatchbackFwd", "crossoverEv", "openWheeler"] as const) {
      const tr = releaseWheel(sp, preset(id), { speed: 30 / 3.6 });
      // At rest near centre, and no swing after the release anywhere near
      // the 90° it started from. (Not the verdict: with the light centre
      // of ADR-0040 the hatchback's second swing, 8°, is a little wider
      // than its first, 5°, before it stops.)
      expect(Math.abs(tr.rate.at(-1)!), id).toBeLessThan(0.05);
      expect(Math.max(...halfCyclePeaks(tr.angle).slice(1)), id).toBeLessThan(deg(35));
      expect(Math.abs(tr.angle.at(-1)!), id).toBeLessThan(deg(5));
    }
  });

  it("settles the road cars at 100 km/h with the speed-sensitive damping and a direct-drive slew", () => {
    // ADR-0033: the presets' damping rises to four times the parking value
    // by 20 m/s. With today's slow slew the delay still wins (see the
    // report), so this pairs it with the direct-drive scaler.
    const scaler = DIRECT_DRIVE_SCALER;
    for (const id of ["hatchbackFwd", "sportsRwd", "openWheeler"] as const) {
      const def = preset(id);
      expect(def.steering?.columnDampingSpeed, id).toBeGreaterThan(0);
      const tr = releaseWheel(sp, def, { speed: 100 / 3.6, releaseAngle: deg(30), scaler });
      expect(releaseVerdict(tr), id).toBe("settled");
      // Without the rise with speed the same release swings wider each time.
      const flat = { ...def, steering: { ...def.steering, columnDampingSpeed: 0 } };
      const without = releaseWheel(sp, flat, { speed: 100 / 3.6, releaseAngle: deg(30), scaler });
      expect(releaseVerdict(without), id).toBe("growing");
    }
  });

  it("brings the released wheel back to centre at 100 km/h, with no steering dead zone", () => {
    // The sandbox's direct-drive defaults (PR #72). With the wheel axis's
    // old 2 % dead zone the hatchback's rim parked 11° off centre with the
    // car going straight: inside the band the core saw no steer and sent
    // no aligning torque, and the column friction held the rim there.
    const o = {
      speed: 100 / 3.6,
      releaseAngle: deg(15),
      seconds: 6,
      playout: true,
      columnScale: 2,
      scaler: DIRECT_DRIVE_SCALER,
    };
    for (const id of ["hatchbackFwd", "sportsRwd", "crossoverEv", "openWheeler"] as const) {
      const tr = releaseWheel(sp, preset(id), o);
      // Within a degree and a half: the lighter the centre (ADR-0040),
      // the further off it the column friction can hold the rim.
      expect(Math.abs(tr.angle.at(-1)!), id).toBeLessThan(deg(1.5));
    }
    const old = releaseWheel(sp, preset("hatchbackFwd"), { ...o, deadzone: 0.02 });
    expect(Math.abs(old.angle.at(-1)!)).toBeGreaterThan(deg(8));
    expect(Math.abs(old.yawRate.at(-1)!)).toBeLessThan(0.01);
  });

  it("settles a released wheel faster in a faster loop, and slower with delay", () => {
    // The fourth half-cycle peak over the second: how fast the swing dies.
    const decay = (o: Parameters<typeof releaseWheel>[2]): number => {
      const p = halfCyclePeaks(releaseWheel(sp, preset("openWheeler"), o).angle);
      return p[3]! / p[1]!;
    };
    const o = { speed: 100 / 3.6, releaseAngle: deg(30), scaler: DIRECT_DRIVE_SCALER };
    const held = decay(o);
    const played = decay({ ...o, playout: true });
    const fast = decay({ ...o, hostDt: 1 / 250 });
    // The playout's extra host step of delay costs damping; a 250 Hz loop
    // (the car stepped and the wheel read every 4 ms) buys it back.
    expect(played).toBeGreaterThan(1.2 * held);
    expect(fast).toBeLessThan(0.7 * held);
    // A stale angle and a late motor do the same as a slow loop.
    const late = decay({ ...o, hostDt: 1 / 250, inputDelay: 0.016, outputDelay: 0.004 });
    expect(late).toBeGreaterThan(1.2 * fast);
    // No delay is the loop as it was.
    expect(decay({ ...o, inputDelay: 0, outputDelay: 0 })).toBe(held);
  });

  it("settles every preset's released wheel at speed in the loop measured on a G PRO", () => {
    // The sandbox's defaults (playout, direct-drive scaler, column feel 2×)
    // around the rim, friction and delays `measureLoop()` found on a G PRO.
    // On the wheel, the sports car let go at 100 km/h swung back and forth
    // without stopping (2026-11-18); so did it here before the presets'
    // damping at speed was raised.
    const o = { releaseAngle: deg(30), seconds: 5, playout: true, columnScale: 2 };
    /** How far the rim still swings over the last second, rad. */
    const swing = (def: Parameters<typeof releaseWheel>[1], kmh: number, rel = deg(30)): number => {
      const tr = releaseWheel(sp, def, {
        ...o,
        ...G_PRO_LOOP,
        releaseAngle: rel,
        speed: kmh / 3.6,
        scaler: DIRECT_DRIVE_SCALER,
      });
      const tail = tr.angle.slice(-60);
      return 0.5 * (Math.max(...tail) - Math.min(...tail));
    };
    for (const id of presetIds) {
      for (const kmh of id === "kart" ? [30, 60, 90] : [60, 100, 140]) {
        expect(
          swing(preset(id), kmh, id === "kart" ? deg(20) : deg(30)),
          `${id} ${kmh}`,
        ).toBeLessThan(deg(2));
      }
    }
    // The sports car as it first shipped: no assist on centre, so 0.70 N·m
    // per degree at the hand wheel where it now has 0.30, and less damping.
    expect(swing(stiffCentre("sportsRwd"), 100)).toBeGreaterThan(deg(10));
    // The stiff centre was the cause (ADR-0040): with today's assist the
    // old damping is enough, at half the column feel too.
    const before = preset("sportsRwd");
    const oldDamping = { ...before, steering: { ...before.steering, columnDampingAtSpeed: 0.2 } };
    for (const columnScale of [1, 2]) {
      const tr = releaseWheel(sp, oldDamping, {
        ...o,
        ...G_PRO_LOOP,
        columnScale,
        speed: 100 / 3.6,
        scaler: DIRECT_DRIVE_SCALER,
      });
      const tail = tr.angle.slice(-60);
      expect(Math.max(...tail) - Math.min(...tail), `×${columnScale}`).toBeLessThan(deg(2));
    }
  });

  it("settles them in the fast wheel loop too, where less of it rests on the damping", () => {
    // 240 Hz host steps, the step's torque sent as it is: about half the
    // delay around the rim of the 60 Hz loop with playout.
    const o = { seconds: 5, columnScale: 2, scaler: DIRECT_DRIVE_SCALER, ...G_PRO_LOOP };
    const swing = (
      def: Parameters<typeof releaseWheel>[1],
      kmh: number,
      rel: number,
      loop: object,
    ): number => {
      const tr = releaseWheel(sp, def, { ...o, releaseAngle: rel, speed: kmh / 3.6, ...loop });
      const tail = tr.angle.slice(-Math.round(tr.angle.length / 5));
      return 0.5 * (Math.max(...tail) - Math.min(...tail));
    };
    for (const id of presetIds) {
      for (const kmh of id === "kart" ? [30, 60, 90] : [60, 100, 140]) {
        const rel = id === "kart" ? deg(20) : deg(30);
        expect(swing(preset(id), kmh, rel, FAST_WHEEL_LOOP), `${id} ${kmh}`).toBeLessThan(deg(2));
      }
    }
    // The sports car and crossover with the damping they had before: where
    // the 60 Hz loop keeps swinging, the fast one comes to rest.
    for (const [id, kmh] of [
      ["sportsRwd", 60],
      ["crossoverEv", 100],
    ] as const) {
      const old = stiffCentre(id);
      expect(swing(old, kmh, deg(30), { playout: true }), id).toBeGreaterThan(deg(10));
      expect(swing(old, kmh, deg(30), FAST_WHEEL_LOOP), id).toBeLessThan(deg(2));
    }
  });

  it("settles every car at a G PRO's default and full strength, as the sandbox drives it", () => {
    // ADR-0050, with the limit of the checks above: under 2° over the last
    // second, in the fast loop the higher strengths need. The kart and the
    // open-wheeler have no power assist, so `wheelForce` holds them at 0.4.
    const cars: Array<[string, Parameters<typeof releaseWheel>[1]]> = [
      ...presetIds.map((id) => [id, preset(id)] as [string, ReturnType<typeof preset>]),
      ["cupRoadster", selfShifting()],
    ];
    const gPro = logitechWheel(0xc272)!;
    for (const [id, def] of cars) {
      const { steering } = sp.completeDefinition(def);
      for (const strength of [undefined, 1]) {
        const f = wheelForce(gPro, { strength, steering, hostDt: FAST_WHEEL_LOOP.hostDt });
        const manual = id === "kart" || id === "openWheeler";
        expect(f.maxOutput, id).toBe(manual ? 0.4 : (strength ?? 0.6));
        const base = {
          columnScale: 2,
          ...G_PRO_LOOP,
          ...FAST_WHEEL_LOOP,
          fullScale: gPro.peakTorque * f.maxOutput,
          scaler: { ...DIRECT_DRIVE_SCALER, gain: f.gain, slewRate: f.slewRate },
        };
        for (const kmh of id === "kart" ? [30, 60, 90] : [60, 100, 140]) {
          const tr = releaseWheel(sp, def, {
            ...base,
            seconds: 5,
            speed: kmh / 3.6,
            releaseAngle: deg(id === "kart" ? 20 : 30),
          });
          const tail = tr.angle.slice(-Math.round(1 / FAST_WHEEL_LOOP.hostDt));
          const swing = 0.5 * (Math.max(...tail) - Math.min(...tail));
          expect(swing, `${id} ${kmh} km/h at ${f.maxOutput}`).toBeLessThan(deg(2));
        }
        const parked = releaseWheel(sp, def, { ...base, speed: 0 });
        expect(releaseVerdict(parked), `${id} parked at ${f.maxOutput}`).toBe("settled");
        expect(Math.max(...halfCyclePeaks(parked.angle)), id).toBeLessThanOrEqual(deg(90.5));
      }
    }
  }, 60_000);

  it("settles every car on a wheel nobody has driven, at the 2.5 N·m it is held to", () => {
    // ADR-0054: a base with no friction of its own, and a rim up to twice
    // a G PRO's inertia. The sink keeps the damping at a gain of 0.5.
    const model = pidWheel(0x346e, 0x0002)!;
    const f = wheelForce(model);
    for (const id of presetIds) {
      for (const inertia of [G_PRO_LOOP.inertia, 0.03]) {
        for (const kmh of id === "kart" ? [30, 60, 90] : [60, 100, 140]) {
          const tr = releaseWheel(sp, preset(id), {
            ...G_PRO_LOOP,
            ...FAST_WHEEL_LOOP,
            baseFriction: 0,
            inertia,
            columnScale: (2 * 0.5) / f.gain,
            fullScale: model.peakTorque * f.maxOutput,
            scaler: { ...DIRECT_DRIVE_SCALER, gain: f.gain, slewRate: f.slewRate },
            seconds: 5,
            speed: kmh / 3.6,
            releaseAngle: deg(id === "kart" ? 20 : 30),
          });
          const tail = tr.angle.slice(-Math.round(1 / FAST_WHEEL_LOOP.hostDt));
          const swing = 0.5 * (Math.max(...tail) - Math.min(...tail));
          expect(swing, `${id} ${kmh} km/h, ${inertia} kg·m²`).toBeLessThan(deg(2));
        }
      }
    }
  }, 60_000);

  describe("cars from figures (ADR-0047)", () => {
    // Each class's figures as a spec sheet prints them, and at the lightest
    // and heaviest the class allows, in the loop measured on a G PRO with
    // the same limit as the presets.
    const round = (v: number, step: number): number => Math.round(v / step) * step;
    const swing = (def: Parameters<typeof releaseWheel>[1], kmh: number, rel: number): number => {
      const tr = releaseWheel(sp, def, {
        releaseAngle: rel,
        seconds: 5,
        playout: true,
        columnScale: 2,
        ...G_PRO_LOOP,
        speed: kmh / 3.6,
        scaler: DIRECT_DRIVE_SCALER,
      });
      const tail = tr.angle.slice(-60);
      return 0.5 * (Math.max(...tail) - Math.min(...tail));
    };
    const published = (id: (typeof presetIds)[number]) => {
      const own = classFigures(sp, id);
      return {
        ...own,
        mass: round(own.mass, 10),
        frontWeightShare: round(own.frontWeightShare, 0.01),
        peakPower: round(own.peakPower, 1000),
        peakPowerRpm: round(own.peakPowerRpm, 100),
      };
    };

    it("settles the released wheel of every class but the kart", () => {
      for (const id of presetIds.filter((p) => p !== "kart")) {
        const f = published(id);
        for (const kmh of [60, 100, 140]) {
          expect(swing(fromFigures(sp, id, f), kmh, deg(30)), `${id} ${kmh}`).toBeLessThan(deg(2));
        }
        for (const mass of classFigureLimits(sp, id).mass) {
          const def = fromFigures(sp, id, { ...f, mass });
          expect(swing(def, 100, deg(30)), `${id} ${mass.toFixed(0)} kg`).toBeLessThan(deg(2));
        }
      }
    });

    it("finds the kart's released wheel keeps swinging at 30 km/h once it is heavier than its preset", () => {
      // KNOWN FAILURE, reported rather than tuned away: the kart preset
      // (165 kg) settles, but from 168 kg on its wheel let go at 30 km/h
      // keeps swinging about 10° in the G PRO loop, with or without the
      // figures (the preset with only its mass raised does the same). At
      // 60 and 90 km/h it settles up to 180 kg. The published figures round
      // its mass to 170 kg. A fix changes the kart's steering feel, so it
      // waits for a drive on the wheel. This test flips when it is fixed.
      const f = published("kart");
      const heavy = { ...preset("kart"), chassis: { ...preset("kart").chassis, mass: 170 } };
      expect(swing(preset("kart"), 30, deg(20))).toBeLessThan(deg(2));
      expect(swing(heavy, 30, deg(20))).toBeGreaterThan(deg(5));
      expect(swing(fromFigures(sp, "kart", f), 30, deg(20))).toBeGreaterThan(deg(5));
      for (const kmh of [60, 90]) {
        expect(swing(fromFigures(sp, "kart", f), kmh, deg(20)), `${kmh}`).toBeLessThan(deg(2));
      }
    });
  });

  it("keeps a released wheel quiet over a one-sided kerb with five road checks", () => {
    // Contact Patch's approved check (ADR-0022), on Rapier ground: in the
    // fast wheel loop of the G PRO, the left wheels hit a 5 cm block one
    // second after the release from straight ahead. The swing over the
    // last second stays under 2°, as on flat ground. No force limit or
    // safety check is changed. Every preset is run with five checks.
    const o = { seconds: 4, columnScale: 2, scaler: DIRECT_DRIVE_SCALER, ...G_PRO_LOOP };
    const rows: string[] = [];
    for (const id of presetIds) {
      for (const kmh of [30, 60, 90]) {
        const run = (five: boolean, strength = 0.4) => {
          const def = { ...preset(id), tireContact: { fivePoints: five } };
          const f = wheelForce(logitechWheel(0xc272), {
            strength,
            steering: sp.completeDefinition(def).steering,
            hostDt: FAST_WHEEL_LOOP.hostDt,
          });
          const tr = releaseWheel(sp, def, {
            ...o,
            ...FAST_WHEEL_LOOP,
            fullScale: 11 * f.maxOutput,
            scaler: { ...DIRECT_DRIVE_SCALER, gain: f.gain, slewRate: f.slewRate },
            releaseAngle: 0,
            speed: kmh / 3.6,
            host: kerbHost(0.05, kmh / 3.6),
          });
          const tail = tr.angle.slice(-Math.round(1 / FAST_WHEEL_LOOP.hostDt));
          return {
            swing: 0.5 * (Math.max(...tail) - Math.min(...tail)),
            peak: Math.max(...tr.angle.map(Math.abs)),
          };
        };
        const five = run(true);
        const one = run(false);
        const d = (r: number) => ((r * 180) / Math.PI).toFixed(2);
        rows.push(
          `${id.padEnd(12)} ${kmh} km/h: swing ${d(five.swing)} deg (one check ${d(one.swing)}); kerb moves the wheel ${d(five.peak)} deg (one check ${d(one.peak)})`,
        );
        expect(five.swing, `${id} ${kmh}`).toBeLessThan(deg(2));
        // And at a G PRO's full strength, where the car is given it (ADR-0050).
        expect(run(true, 1).swing, `${id} ${kmh} full`).toBeLessThan(deg(2));
      }
    }
    if (process.env.FFB_REPORT) console.log(rows.join("\n"));
  }, 120_000);

  it("does not call a swing under half a degree growing", () => {
    const trace = (peaks: number[]) => {
      const angle = peaks.flatMap((p, i) => [0.5 * p, p, 0.5 * p].map((a) => (i % 2 ? -a : a)));
      return { time: angle.map((_, i) => i / 60), angle, rate: angle.map(() => 0), yawRate: [] };
    };
    expect(releaseVerdict(trace([deg(30), deg(0.2), deg(0.3)]))).toBe("settled");
    expect(releaseVerdict(trace([deg(30), deg(2), deg(3)]))).toBe("growing");
  });

  it("catches the oscillation when the column damping and friction are taken away", () => {
    // The harness's own check: without the firmware's damper the parked
    // wheel's swing grows through the 60 Hz loop.
    const tr = releaseWheel(sp, preset("hatchbackFwd"), { speed: 0, columnScale: 0 });
    expect(releaseVerdict(tr)).toBe("growing");
  });
});

describe.runIf(process.env.FFB_REPORT)("hands-off report", () => {
  it("prints the release matrix", () => {
    const scalers = {
      today: { scaler: {} },
      "slew 50, smoothing 3 ms": { scaler: { slewRate: 50, smoothing: 0.003 } },
    };
    for (const [label, variant] of Object.entries(scalers)) {
      for (const columnScale of [1, 2]) {
        const rows = presetIds.map((id) => {
          const cells = [0, 30, 100].map((kmh) =>
            releaseVerdict(
              releaseWheel(sp, preset(id), {
                speed: kmh / 3.6,
                releaseAngle: deg(kmh === 100 ? 30 : 90),
                columnScale,
                ...variant,
              }),
            ),
          );
          return `| ${id} | ${cells.join(" | ")} |`;
        });
        console.log(`\n${label}, column ×${columnScale}\n${rows.join("\n")}`);
      }
    }
  }, 300_000);
});
