/**
 * The cup roadster (ADR-0049) where its checks need the sandbox: its setup
 * warnings, the released wheel in the loops measured on a G PRO, and the
 * wheel going light at the front limit (Contact Patch ADR-0028). The rest
 * is in `crates/skidpad-core/tests/cup_roadster_tests.rs`. Limits ported
 * from Contact Patch's `TestCarTests.cpp`, written there before the car
 * first ran. All headless.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { checkSetup, init, type Skidpad } from "@skidpad/core";
import { DIRECT_DRIVE_SCALER, FfbScaler, ffbFrameFromTelemetry } from "@skidpad/input";
import {
  FAST_WHEEL_LOOP,
  G_PRO_LOOP,
  halfCyclePeaks,
  releaseVerdict,
  releaseWheel,
} from "../ffbLoop.js";
import { CUP_ROADSTER, selfShifting } from "./index.js";

let sp: Skidpad;
beforeAll(async () => {
  sp = await init();
});

const deg = (d: number) => (d * Math.PI) / 180;

describe("cup roadster", () => {
  it("raises no setup warnings", () => {
    expect(checkSetup(sp.completeDefinition(CUP_ROADSTER))).toEqual([]);
  });

  it("settles its released wheel parked and at 60 to 180 km/h", () => {
    const parked = releaseWheel(sp, CUP_ROADSTER, { speed: 0 });
    expect(releaseVerdict(parked)).toBe("settled");
    expect(Math.max(...halfCyclePeaks(parked.angle))).toBeLessThanOrEqual(deg(90.5));
    // How far the rim still swings over the last second, rad: in the
    // sandbox's default loop around a G PRO, and in its fast wheel loop.
    const tail = (a: number[], n: number) => {
      const t = a.slice(-n);
      return 0.5 * (Math.max(...t) - Math.min(...t));
    };
    for (const kmh of [60, 100, 140, 180]) {
      const o = {
        releaseAngle: deg(30),
        seconds: 5,
        columnScale: 2,
        ...G_PRO_LOOP,
        speed: kmh / 3.6,
        scaler: DIRECT_DRIVE_SCALER,
      };
      const played = releaseWheel(sp, selfShifting(), { ...o, playout: true });
      expect(tail(played.angle, 60), `${kmh} km/h`).toBeLessThan(deg(2));
      const fast = releaseWheel(sp, selfShifting(), { ...o, ...FAST_WHEEL_LOOP });
      expect(tail(fast.angle, 240), `${kmh} km/h fast`).toBeLessThan(deg(2));
    }
  });

  it("goes light at the rim before the front tires let go", () => {
    // Contact Patch ADR-0028: the hand wheel turns in at 20 deg/s on flat
    // ground, the throttle holding the speed, 240 Hz, the rim at the G PRO's
    // default strength (11 N·m × 0.4). By the front tires' force peak (6°
    // of slip) the rim's force has fallen at least 30 % from its most, and
    // it never climbs back above that as they slide further, to 12°.
    // Contact Patch also checks the most is within 10 % of 5.0 N·m; that is
    // its own wheel's default strength, not Skidpad's (4.4 N·m at most), so
    // it is reported here, not checked.
    const def = sp.completeDefinition(selfShifting());
    const lockDeg = def.steering.ratio * def.steering.maxWheelAngleDeg;
    const peakSlip =
      def.axles[0]!.tire.model === "feel" ? (def.axles[0]!.tire.peakSlipAngleDeg ?? 6) : 6;
    for (const kmh of [90, 120, 150]) {
      const world = sp.createWorld(1);
      const car = world.addVehicle(def);
      // Up to speed in a straight line with the path follower.
      world.setAi(
        car,
        [
          [0, 0],
          [10000, 0],
        ],
        { maxSpeed: kmh / 3.6, closed: false },
      );
      for (let k = 0; k < 240 * 60 && world.read(car, "Speed") < kmh / 3.6 - 0.3; k++) {
        world.step(1 / 240);
      }
      world.clearAi(car);
      const scaler = new FfbScaler({ maxTorque: 11 * 0.4, ...DIRECT_DRIVE_SCALER });
      const read = (c: string) => world.read(car, c as "Speed");
      const dt = 1 / 240;
      let most = 0;
      let atPeak = -1;
      let sliding = 0;
      let furthest = 0;
      for (let k = 0; k < 240 * 12; k++) {
        const hand = Math.min(lockDeg, 20 * k * dt);
        const speed = world.read(car, "Speed");
        world.setInput(car, {
          steer: hand / lockDeg,
          throttle: Math.max(0, Math.min(1, 0.3 + 0.5 * (kmh / 3.6 - speed))),
        });
        world.step(dt);
        const frame = ffbFrameFromTelemetry(read, def.steering, hand);
        scaler.scale(frame.torque, dt, frame.wheelAngle);
        const rim = Math.abs(scaler.sent);
        const slip =
          (0.5 * (Math.abs(read("SlipAngle_FL")) + Math.abs(read("SlipAngle_FR"))) * 180) / Math.PI;
        if (atPeak < 0) {
          most = Math.max(most, rim);
          if (slip >= peakSlip) atPeak = rim;
        } else if (slip < 12 && slip >= furthest) {
          sliding = Math.max(sliding, rim);
        }
        furthest = Math.max(furthest, slip);
      }
      world.free();
      console.info(
        `${kmh} km/h: rim ${most.toFixed(2)} N·m at most, ${atPeak.toFixed(2)} at the front tires' peak (${(100 * (1 - atPeak / most)).toFixed(0)} % down), at most ${sliding.toFixed(2)} sliding`,
      );
      expect(atPeak, `${kmh}`).toBeGreaterThan(0);
      expect(atPeak, `${kmh}`).toBeLessThanOrEqual(0.7 * most);
      expect(sliding, `${kmh}`).toBeLessThanOrEqual(atPeak + 0.01);
    }
  });
});
