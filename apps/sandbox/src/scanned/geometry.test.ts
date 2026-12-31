/**
 * The scanned track's checks, ported from Contact Patch's track tests
 * with its limits (docs/validation/scanned-track.md, written there before
 * the mesh existed): checks 4 to 6, and that the meshes are whole, face up
 * and labelled. Checks 1 to 3 are on the scan itself and run with the
 * Python tools.
 */
import { beforeAll, describe, expect, it } from "vitest";
import RAPIER from "@dimforge/rapier3d-compat";
import { init, type Skidpad } from "@skidpad/core";
import { preset, surfaceId } from "@skidpad/presets";
import { createChassisBody, RapierVehicle } from "@skidpad/rapier";
import { Projector, yawPitchQuat, type SurfaceMesh } from "../circuit/geometry.js";
import data from "./track-data.json" with { type: "json" };
import {
  buildMeshes,
  buildScannedCircuit,
  roadPoint,
  Section,
  START_HEIGHT,
  type ScannedMeshes,
  type TrackData,
} from "./geometry.js";

const D = data as TrackData;
type Kind = "asphalt" | "kerb" | "grass";

interface Hit {
  any: boolean;
  /** three.js frame. */
  point: [number, number, number];
  /** Up component of the face normal. */
  normalUp: number;
  kind: Kind;
  /** Triangles met. */
  count: number;
}

/** Vertical rays onto triangles, bucketed on a 2 m grid in plan (three.js x, z). */
class Caster {
  private readonly tris: Array<{ p: number[]; kind: Kind }> = [];
  private readonly cells = new Map<number, number[]>();
  private static readonly CELL = 2;
  constructor(meshes: Array<{ positions: Float32Array; indices: Uint32Array; kind: Kind }>) {
    for (const m of meshes) {
      for (let i = 0; i < m.indices.length; i += 3) {
        const p: number[] = [];
        for (let k = 0; k < 3; k++) {
          const v = m.indices[i + k]! * 3;
          p.push(m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!);
        }
        const t = this.tris.length;
        this.tris.push({ p, kind: m.kind });
        const xs = [p[0]!, p[3]!, p[6]!];
        const zs = [p[2]!, p[5]!, p[8]!];
        for (
          let cx = Math.floor(Math.min(...xs) / Caster.CELL);
          cx <= Math.floor(Math.max(...xs) / Caster.CELL);
          cx++
        )
          for (
            let cz = Math.floor(Math.min(...zs) / Caster.CELL);
            cz <= Math.floor(Math.max(...zs) / Caster.CELL);
            cz++
          ) {
            const key = cx * 100003 + cz;
            const list = this.cells.get(key);
            if (list) list.push(t);
            else this.cells.set(key, [t]);
          }
      }
    }
  }
  /** Straight down through (x, z) in three.js plan, from `top` for `length` (default: all the way). */
  down(x: number, z: number, top = 1e9, length = 2e9): Hit {
    const hit: Hit = { any: false, point: [x, -1e30, z], normalUp: 0, kind: "grass", count: 0 };
    const key = Math.floor(x / Caster.CELL) * 100003 + Math.floor(z / Caster.CELL);
    for (const t of this.cells.get(key) ?? []) {
      const { p, kind } = this.tris[t]!;
      // Barycentric in plan.
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (det === 0) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      const l3 = 1 - l1 - l2;
      const eps = -1e-9;
      if (l1 < eps || l2 < eps || l3 < eps) continue;
      const y = l1 * ay + l2 * by + l3 * cy;
      if (y > top || y < top - length) continue;
      hit.count++;
      if (y > hit.point[1]) {
        // Face normal's up part: cross of two edges, three's y up.
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        hit.any = true;
        hit.point = [x, y, z];
        hit.normalUp = ny / Math.hypot(nx, ny, nz);
        hit.kind = kind;
      }
    }
    return hit;
  }
}

/** Core-frame point to three.js plan. */
const plan = (p: readonly number[]): [number, number] => [p[0]!, -p[1]!];

/** The place in plan `side` m left of the centreline, off the road too (core frame). */
function beside(along: number, side: number): [number, number] {
  const s = new Section(D, along);
  return plan(s.at(side, 0));
}

let meshes: ScannedMeshes;
let everything: Caster;
const parts = (m: ScannedMeshes, which: Array<keyof ScannedMeshes>) =>
  which.map((k) =>
    k === "terrain"
      ? { positions: m.terrain.positions, indices: m.terrain.indices, kind: "grass" as Kind }
      : { ...(m[k] as SurfaceMesh), kind: (m[k] as SurfaceMesh).kind as Kind },
  );

beforeAll(() => {
  meshes = buildMeshes(D);
  everything = new Caster(parts(meshes, ["asphalt", "pavedTerrain", "kerb", "grass", "terrain"]));
});

describe("the scanned track", () => {
  // The land ducks under the strip, and the strip's rim used to end in a
  // face up to 0.9 m high there: a car that came back on over it was thrown
  // up. The limits, 12 cm in 25 cm more than the ground around has, at 1 % of
  // places, are those of Skidpad Sim's test of the same, set before the fix.
  it("has no step outside its verges", () => {
    const steps: string[] = [];
    let rims = 0;
    for (let at = 0.5; at < D.length; at += 2.97) {
      const s = new Section(D, at);
      for (const hand of [0, 1] as const) {
        const out = hand === 0 ? 1 : -1;
        const h = Array.from({ length: 32 }, (_, i) => {
          const p = beside(at, s.rim(hand) + out * (0.25 * i - 0.5));
          return everything.down(...p).point[1];
        });
        // A hillside is too steep to say.
        if (Math.abs(h[31]! - h[2]!) > 1.8) continue;
        const slope = Math.max(...[0, 1, 29, 30].map((i) => Math.abs(h[i + 1]! - h[i]!)));
        const rise = Math.max(...h.slice(1).map((v, i) => Math.abs(v - h[i]!)));
        rims++;
        if (rise > slope + 0.12) steps.push(`${at.toFixed(0)} ${"LR"[hand]}`);
      }
    }
    expect(rims).toBeGreaterThan(1000);
    expect(steps.length, steps.join(", ")).toBeLessThanOrEqual(0.01 * rims);
  });

  it("starts on the road, facing along it", () => {
    const h = everything.down(0, 0);
    expect(h.any && h.kind).toBe("asphalt");
    expect(Math.abs(h.point[1] + START_HEIGHT)).toBeLessThan(0.005);
    const ahead = roadPoint(D, D.start + 10, 0);
    expect(Math.abs(ahead[0] - 10)).toBeLessThan(0.05);
    expect(Math.abs(ahead[1])).toBeLessThan(0.2);
  });

  // Check 4.
  it("keeps the mesh within 2 mm of the fitted road", () => {
    let worst = 0;
    let notAsphalt = 0;
    for (let s = 0; s < D.length; s += 0.37) {
      const sec = new Section(D, s);
      for (let f = 0.01; f < 1; f += 0.049) {
        const p = roadPoint(D, s, -sec.rightEdge + f * (sec.leftEdge + sec.rightEdge));
        const [x, z] = plan(p);
        const h = everything.down(x, z);
        if (!(h.any && h.kind === "asphalt")) notAsphalt++;
        worst = Math.max(worst, Math.abs(h.point[1] - p[2]));
      }
    }
    console.log(`worst gap between mesh and fitted road ${(1000 * worst).toFixed(2)} mm`);
    expect(notAsphalt).toBe(0);
    expect(worst).toBeLessThanOrEqual(0.002);
  });

  // Check 5, and that the strip has no holes, folds or steep faces.
  it("has a whole strip and keeps the terrain under it", () => {
    const strip = new Caster(parts(meshes, ["asphalt", "kerb", "grass"]));
    const land = new Caster(parts(meshes, ["terrain"]));
    let least = Infinity;
    let holes = 0;
    let folds = 0;
    let steep = 0;
    for (let s = 0; s < D.length; s += 0.9) {
      const sec = new Section(D, s);
      for (let out = -8; out <= 14.9; out += 0.31) {
        for (const side of [sec.leftEdge + out, -sec.rightEdge - out]) {
          if (side > sec.leftEdge + 14.95 || side < -sec.rightEdge - 14.95) continue;
          const [x, z] = beside(s, side);
          const h = strip.down(x, z);
          holes += h.any ? 0 : 1;
          folds += h.count > 2 ? 1 : 0; // two where a ray meets a shared edge
          steep += h.any && h.normalUp < 0.5 ? 1 : 0;
          if (out <= 8) {
            const t = land.down(x, z);
            if (t.any) least = Math.min(least, h.point[1] - t.point[1]);
          }
        }
      }
    }
    console.log(`strip above terrain by at least ${least.toFixed(2)} m within 8 m of the road`);
    expect(holes).toBe(0);
    expect(folds).toBe(0);
    expect(steep).toBe(0);
    expect(least).toBeGreaterThan(0);
  });

  // For tracks whose parts run close to each other; this one has the room.
  it("squeezes a verge that may not go so far, and only its outer part", () => {
    const wide = new Section(D, 900);
    const reach = Array.from({ length: D.knots * 2 }, (_, i) => (i % 2 ? 15000 : 8000));
    const tight = new Section({ ...D, vergeReach: reach }, 900);
    const last = D.vergeOut.length - 1;
    D.vergeOut.forEach((out, c) => {
      expect(wide.vergeOut(0, c)).toBe(out);
      expect(tight.vergeOut(1, c)).toBeCloseTo(out, 9);
      if (c <= 4) expect(tight.vergeOut(0, c)).toBe(out);
      else expect(tight.vergeOut(0, c)).toBeGreaterThan(tight.vergeOut(0, c - 1));
    });
    expect(tight.vergeOut(0, last)).toBeCloseTo(8, 9);
    expect(tight.verge(0, last)[2]).toBe(wide.verge(0, last)[2]);
  });

  it("has meshes that are manifold and face up", () => {
    for (const m of [meshes.asphalt, meshes.kerb, meshes.grass, meshes.paint]) {
      const edges = new Map<number, number>();
      let crowded = 0;
      let down = 0;
      const P = m.positions;
      for (let i = 0; i + 2 < m.indices.length; i += 3) {
        const t = [m.indices[i]!, m.indices[i + 1]!, m.indices[i + 2]!];
        for (let k = 0; k < 3; k++) {
          const a = Math.min(t[k]!, t[(k + 1) % 3]!);
          const b = Math.max(t[k]!, t[(k + 1) % 3]!);
          const key = a * 4194304 + b;
          const n = (edges.get(key) ?? 0) + 1;
          edges.set(key, n);
          if (n > 2) crowded++;
        }
        // Up component of (b − a) × (c − a), three's y up.
        const [a, b, c] = t.map((v) => v * 3) as [number, number, number];
        const ny =
          (P[b + 2]! - P[a + 2]!) * (P[c]! - P[a]!) - (P[b]! - P[a]!) * (P[c + 2]! - P[a + 2]!);
        if (ny <= 0) down++;
      }
      expect(crowded, m.kind).toBe(0);
      expect(down, m.kind).toBe(0);
    }
  });

  // A tire in the middle of the road that reads kerb or grass has been
  // given the wrong collision.
  it("has only asphalt within reach of the road", () => {
    const rest = new Caster(parts(meshes, ["kerb", "grass", "terrain"]));
    let close = 0;
    for (let s = 0; s < D.length; s += 0.5) {
      const sec = new Section(D, s);
      for (let f = 0.03; f < 0.98; f += 0.04) {
        const p = roadPoint(D, s, -sec.rightEdge + f * (sec.leftEdge + sec.rightEdge));
        const [x, z] = plan(p);
        close += rest.down(x, z, p[2] + 1, 2).any ? 1 : 0;
      }
    }
    expect(close).toBe(0);
  });

  it("labels its kerbs and grass", () => {
    let kerb = 0;
    for (let s = 0; s < D.length; s += 1) {
      const sec = new Section(D, s);
      for (const side of [sec.leftEdge + 0.8, -sec.rightEdge - 0.8]) {
        const [x, z] = beside(s, side);
        kerb += everything.down(x, z).kind === "kerb" ? 1 : 0;
      }
    }
    console.log(`kerb ${kerb} m`);
    // The first long corner's inside kerb, and the grass outside the back straight.
    const first = new Section(D, 420);
    expect(everything.down(...beside(420, -first.rightEdge - 0.8)).kind).toBe("kerb");
    const back = new Section(D, 1500);
    expect(everything.down(...beside(1500, back.leftEdge + 3)).kind).toBe("grass");
    expect(kerb).toBeGreaterThan(500);
    expect(kerb).toBeLessThan(1500);
  });
});

let sp: Skidpad;
describe("a lap of the scanned track (check 6)", () => {
  beforeAll(async () => {
    sp = await init();
    await RAPIER.init();
  });

  // The sports car, five road checks and all, steered along the centreline
  // at up to 0.6 g sideways, at 240 Hz under the Rapier host.
  it("is driven by the sports car without a reset, never off the asphalt or the ground", () => {
    const g = buildScannedCircuit(D);
    const dt = 1 / 240;
    const scene = new RAPIER.World({ x: 0, y: -9.80665, z: 0 });
    scene.timestep = dt;
    const fixed = scene.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const kinds = new Map<number, string>();
    for (const m of g.surfaces) {
      const c = scene.createCollider(
        RAPIER.ColliderDesc.trimesh(m.positions, m.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES),
        fixed,
      );
      kinds.set(c.handle, m.kind);
    }
    const t = scene.createCollider(
      RAPIER.ColliderDesc.trimesh(
        g.terrain.positions,
        g.terrain.indices,
        RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
      ),
      fixed,
    );
    kinds.set(t.handle, "grass");
    scene.step();

    const world = sp.createWorld(1);
    const def = preset("sportsRwd");
    const car = world.addVehicle(def);
    const p = g.grid;
    world.resetVehicle(car, p.x, -p.z, p.yaw);
    const body = createChassisBody(RAPIER, scene, def, { up: "y" });
    const q = yawPitchQuat(p.yaw, p.pitch);
    body.setTranslation({ x: p.x, y: p.y + def.chassis.cgHeight + 0.1, z: p.z }, true);
    body.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }, true);
    const ASPHALT = surfaceId("asphaltDry");
    const host = new RapierVehicle(RAPIER, world, car, body, scene, {
      up: "y",
      surfaceId: (c) => {
        const k = kinds.get(c.handle);
        return k === "asphalt" ? ASPHALT : k === "kerb" ? surfaceId("kerb") : surfaceId("grass");
      },
    });

    // Target speed round the lap: 0.6 g in the corners, 0.3 g to slow for them.
    const G = 9.80665;
    const n = Math.floor(D.length);
    const target = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = roadPoint(D, i - 8, 0);
      const b = roadPoint(D, i, 0);
      const c = roadPoint(D, i + 8, 0);
      const turn = Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) / 64;
      target[i] = Math.min(45, Math.sqrt((0.6 * G) / Math.max(turn / 8, 1e-4)));
    }
    for (let k = 2 * n - 1; k >= 0; k--) {
      const next = target[(k + 1) % n]!;
      target[k % n] = Math.min(target[k % n]!, Math.sqrt(next * next + 2 * 0.3 * G));
    }

    const proj = new Projector(g.samples, g.length);
    const maxWheel = ((def.steering?.maxWheelAngleDeg ?? 35) * Math.PI) / 180;
    const wheelbase = def.chassis.wheelbase;
    let airborne = 0;
    let offAsphalt = 0;
    let worstOutside = -Infinity;
    let worstLat = 0;
    let travelled = 0;
    let lastS = proj.project(p.x, p.z).s;
    let lapTime: number | null = null;
    for (let k = 0; k * dt < 200 && lapTime === null; k++) {
      const time = k * dt;
      const x = world.read(car, "PosX");
      const y = world.read(car, "PosY");
      const yaw = world.read(car, "Yaw");
      const v = world.read(car, "Speed");
      const here = proj.project(x, -y);
      // The along of the centreline, from the start line.
      const look = 6 + 0.35 * v;
      const aim = roadPoint(D, here.s + look, 0);
      const dx = aim[0] - x;
      const dy = aim[1] - y;
      const ax = Math.cos(yaw) * dx + Math.sin(yaw) * dy;
      const ay = -Math.sin(yaw) * dx + Math.cos(yaw) * dy;
      const wheelAngle = Math.atan2(2 * wheelbase * ay, ax * ax + ay * ay);
      const err = target[Math.floor(((here.s % n) + n) % n)]! - v;
      world.setInput(car, {
        steer: Math.min(1, Math.max(-1, -wheelAngle / maxWheel)),
        throttle: Math.min(0.6, Math.max(0, 0.25 * err)),
        brake: Math.min(0.6, Math.max(0, -0.12 * err)),
      });
      host.step(dt);
      scene.step();

      let step = here.s - lastS;
      step -= D.length * Math.round(step / D.length);
      lastS = here.s;
      travelled += step;
      if (time > 1) {
        for (const w of ["FL", "FR", "RL", "RR"] as const) {
          airborne += world.read(car, `WheelContact_${w}`) > 0.5 ? 0 : 1;
          offAsphalt += world.read(car, `SurfaceId_${w}`) === ASPHALT ? 0 : 1;
        }
        const smp = g.samples[here.index]!;
        worstOutside = Math.max(worstOutside, Math.abs(here.lateral) - smp.width / 2);
        worstLat = Math.max(worstLat, Math.abs(world.read(car, "YawRate") * v) / G);
      }
      // A lap: from 40 m before the line, once round and over it again.
      if (travelled >= D.length - D.start + D.length) lapTime = time;
    }
    const health = world.health(car);
    console.log(
      `lap from a standing start ${lapTime?.toFixed(2)} s, up to ${worstLat.toFixed(2)} g; resets ${health.recoveries}, wheel steps off the ground ${airborne}, off asphalt ${offAsphalt}, middle of the car never closer than ${(-worstOutside).toFixed(1)} m to an edge`,
    );
    host.detach();
    world.free();
    scene.free();
    expect(lapTime).not.toBeNull();
    expect(health.recoveries).toBe(0);
    expect(airborne).toBe(0);
    expect(offAsphalt).toBe(0);
    // Contact Patch's lap timer marks a lap with the car's middle 1 m outside the road.
    expect(worstOutside).toBeLessThan(1);
  }, 300_000);
});
