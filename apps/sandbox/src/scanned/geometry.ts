/**
 * Dunning Hill Park: a real circuit measured from a public laser scan, under a
 * made-up name (ADR-0048). Ported from Contact Patch's track geometry
 * (ADR-0025 there), Colin's own C++ port of this engine: the data file is
 * its generated splines number for number, and this file evaluates them the
 * same way.
 *
 * Contains data from the State of Connecticut's 2023 statewide lidar
 * survey, distributed by NOAA Digital Coast (dataset 10296), smoothed and
 * resampled for this project. Not endorsed by the State or by NOAA.
 *
 * Two frames. The splines are in the core's (ISO axes, m): the origin is
 * where the car waits, 40 m before the start line and 0.6 m above the road,
 * x along the road there, y left, z up. What this file returns is in
 * three.js world coordinates, as the rest of the sandbox uses: core
 * (x, y, z) is three (x, z, −y), a rotation, so triangles keep their
 * winding. "Along" is the distance round the lap from the start line, in
 * driving direction (clockwise from above); "side" is the distance left of
 * the centreline.
 */
import type {
  CircuitDescription,
  CircuitGeometry,
  Gate,
  Sample,
  SurfaceKind,
  SurfaceMesh,
  Terrain,
} from "../circuit/geometry.js";
import { poseAt, SAMPLE_SPACING } from "../circuit/geometry.js";

/** The generated data file (tools/scanned-track/build_track.py). */
export interface TrackData {
  /** Credit line the data asks for. */
  source: string;
  /** Lap length along the centreline, m. */
  length: number;
  /** Periodic cubic B-spline knots along the lap. */
  knots: number;
  /** Where the car waits, m along the lap. */
  start: number;
  /** Outer edge of each verge column beyond the road edge, m. */
  vergeOut: number[];
  /** The surrounding terrain grid in the core frame: corner, spacing (m), node counts. */
  grid: { spacing: number; x: number; y: number; nx: number; ny: number };
  /** Per knot: centreline x, y and the distances to the left and right edges, mm. */
  line: number[];
  /** Per knot: road height as Legendre polynomials 0 to 4 across the width, 0.1 mm. */
  road: number[];
  /** Per knot: verge heights above the road edge, left then right, outwards, mm. */
  verge: number[];
  /** Per knot and verge column: 0 grass, 1 asphalt, 2 kerb. */
  vergeKind: number[];
  /**
   * Per knot: how far the left and right verge go beyond the road edge, mm, on a track whose parts
   * run close to each other. The columns past {@link FIXED_COLUMN} are squeezed to fit. Without it
   * every verge is as wide as `vergeOut` says.
   */
  vergeReach?: number[];
  /** Mesh strips across the road, where a wide road needs more than {@link ROAD_STRIPS} to follow the scan. */
  roadStrips?: number;
  /** Terrain height per grid node, cm, rows along x. */
  terrain: number[];
  /** 1 where the terrain node is paved. */
  terrainPaved: number[];
}

export const TRACK_NAME = "Dunning Hill Park";

/** Road strips across the asphalt, unless the data says otherwise. */
export const ROAD_STRIPS = 32;
/**
 * From its outer rim the strip goes on to the land around it, at most this far, m. The land ducks
 * under the strip, so for up to the diagonal of a 5 m cell outside the rim it is
 * lower than the real ground: without this ramp the rim is a hidden step, up to
 * 0.9 m high, that throws a car which comes back over it.
 */
const RAMP = 7;
/** Narrowest it is, m, unless another part of the lap is closer. */
const RAMP_LEAST = 2;
/** Most its room beside another part of the lap changes from one row to the next, m. */
const RAMP_TAPER = 2;
/** It ends this far below what it leads to, which then covers its end, m. */
const RAMP_SINK = 0.05;
const GRASS_STRIPE = 8;
const KERB_BLOCK = 2;
const PAINT_HEIGHT = 0.01;
const LINE_WIDTH = 0.12;
/** m either side of the start line, as painted on the real track. */
const START_BAND = 3.0;
/** Where the car's origin sits above the road at the start, m. */
export const START_HEIGHT = 0.6;

/** Verge columns up to this one never move: kerbs and the first metres beside the road. */
const FIXED_COLUMN = 4;
type V3 = [number, number, number];

/** The four periodic cubic B-spline knots over a place, with weights for the value and the slope per metre. */
class Basis {
  readonly knot = [0, 0, 0, 0];
  readonly value = [0, 0, 0, 0];
  readonly slope = [0, 0, 0, 0];
  constructor(d: TrackData, along: number) {
    const s = ((along % d.length) + d.length) % d.length;
    const x = (s / d.length) * d.knots;
    const i = Math.min(Math.floor(x), d.knots - 1);
    const t = x - i;
    const r = 1 - t;
    for (let k = 0; k < 4; k++) this.knot[k] = (i + k - 1 + d.knots) % d.knots;
    this.value[0] = (r * r * r) / 6;
    this.value[1] = (3 * t * t * t - 6 * t * t + 4) / 6;
    this.value[2] = (3 * r * r * r - 6 * r * r + 4) / 6;
    this.value[3] = (t * t * t) / 6;
    const scale = d.knots / d.length;
    this.slope[0] = -0.5 * r * r * scale;
    this.slope[1] = (1.5 * t * t - 2 * t) * scale;
    this.slope[2] = (2 * r - 1.5 * r * r) * scale;
    this.slope[3] = 0.5 * t * t * scale;
  }
  sum(
    weights: readonly number[],
    table: readonly number[],
    columns: number,
    column: number,
  ): number {
    let v = 0;
    for (let k = 0; k < 4; k++) v += weights[k]! * table[this.knot[k]! * columns + column]!;
    return v;
  }
}

/** One place round the lap, in the core frame, ready to give points across it. */
export class Section {
  readonly x: number;
  readonly y: number;
  /** Unit vector to the left. */
  readonly leftX: number;
  readonly leftY: number;
  /** Distances to the road's edges, both positive, m. */
  readonly leftEdge: number;
  readonly rightEdge: number;
  private readonly shape: number[] = [];
  private readonly b: Basis;
  constructor(
    private readonly d: TrackData,
    along: number,
  ) {
    const b = (this.b = new Basis(d, along));
    this.x = 0.001 * b.sum(b.value, d.line, 4, 0);
    this.y = 0.001 * b.sum(b.value, d.line, 4, 1);
    const dx = b.sum(b.slope, d.line, 4, 0);
    const dy = b.sum(b.slope, d.line, 4, 1);
    const n = Math.sqrt(dx * dx + dy * dy);
    this.leftX = -dy / n;
    this.leftY = dx / n;
    this.leftEdge = 0.001 * b.sum(b.value, d.line, 4, 2);
    this.rightEdge = 0.001 * b.sum(b.value, d.line, 4, 3);
    for (let k = 0; k < 5; k++) this.shape.push(0.0001 * b.sum(b.value, d.road, 5, k));
  }

  at(side: number, z: number): V3 {
    return [this.x + this.leftX * side, this.y + this.leftY * side, z];
  }

  /** Height of the fitted road surface at `side`, held at the edges. */
  roadHeight(side: number): number {
    const u = Math.min(
      1,
      Math.max(
        -1,
        (2 * side - (this.leftEdge - this.rightEdge)) / (this.leftEdge + this.rightEdge),
      ),
    );
    const u2 = u * u;
    const s = this.shape;
    return (
      s[0]! +
      s[1]! * u +
      s[2]! * 0.5 * (3 * u2 - 1) +
      s[3]! * 0.5 * u * (5 * u2 - 3) +
      s[4]! * 0.125 * ((35 * u2 - 30) * u2 + 3)
    );
  }

  /** How far beyond the road's edge a verge column ends, m: hand 0 left, 1 right. */
  vergeOut(hand: 0 | 1, column: number): number {
    const { vergeOut, vergeReach } = this.d;
    const out = vergeOut[column]!;
    if (!vergeReach || column <= FIXED_COLUMN) return out;
    const fixed = vergeOut[FIXED_COLUMN]!;
    const reach = 0.001 * this.b.sum(this.b.value, vergeReach, 2, hand);
    return fixed + ((out - fixed) * (reach - fixed)) / (vergeOut[vergeOut.length - 1]! - fixed);
  }

  /** The outer edge of a verge column: hand 0 left, 1 right. */
  verge(hand: 0 | 1, column: number): V3 {
    const cols = this.d.vergeOut.length;
    const edge = hand === 0 ? this.leftEdge : -this.rightEdge;
    const sign = hand === 0 ? 1 : -1;
    const rise = 0.001 * this.b.sum(this.b.value, this.d.verge, 2 * cols, hand * cols + column);
    return this.at(edge + sign * this.vergeOut(hand, column), this.roadHeight(edge) + rise);
  }

  /** The strip's outer rim, how far left of the centreline, m. */
  rim(hand: 0 | 1): number {
    const reach = this.vergeOut(hand, this.d.vergeOut.length - 1);
    return hand === 0 ? this.leftEdge + reach : -this.rightEdge - reach;
  }
}

/** A point of the fitted road surface, core frame; `side` is clamped to the road. */
export function roadPoint(d: TrackData, along: number, side: number): V3 {
  const s = new Section(d, along);
  const on = Math.min(s.leftEdge, Math.max(-s.rightEdge, side));
  return s.at(on, s.roadHeight(on));
}

/** Height of the land's own mesh at a place, core frame. */
function landHeight(d: TrackData, x: number, y: number): number {
  const g = d.grid;
  const u = Math.min(g.nx - 1, Math.max(0, (x - g.x) / g.spacing));
  const v = Math.min(g.ny - 1, Math.max(0, (y - g.y) / g.spacing));
  const i = Math.min(g.nx - 2, Math.floor(u));
  const j = Math.min(g.ny - 2, Math.floor(v));
  const node = (di: number, dj: number) => 0.01 * d.terrain[(j + dj) * g.nx + i + di]!;
  const [fx, fy] = [u - i, v - j];
  // The two triangles of a cell share the diagonal from this corner.
  const corner = node(0, 0);
  const far = node(1, 1);
  if (fx >= fy) return corner + (node(1, 0) - corner) * fx + (far - node(1, 0)) * fy;
  return corner + (far - node(0, 1)) * fx + (node(0, 1) - corner) * fy;
}

/** Rows of the strip round the lap, 1 m apart. */
const stripRows = (d: TrackData): Section[] => {
  const rows = Math.round(d.length);
  return Array.from({ length: rows }, (_, r) => new Section(d, (r * d.length) / rows));
};

/** Where a ramp ends: how far left of the centreline, and its height, m. */
export interface RampFoot {
  side: number;
  z: number;
}

/**
 * A ramp leads to the land, where it rises most or falls least from the rim, so
 * that no crest stands out of it. Where another part of the lap is closer, it
 * leads to the rim of that.
 */
function feetOf(d: TrackData, sections: readonly Section[], hand: 0 | 1): RampFoot[] {
  const EVERY = 2;
  const SAME_PART = 12;
  const STEP = 0.25;
  const last = d.vergeOut.length - 1;
  const others = sections
    .map((s, i) => ({ s, i, right: s.rim(1), left: s.rim(0) }))
    .filter(({ i }) => i % EVERY === 0);
  const widest = Math.max(...others.map((o) => Math.max(-o.right, o.left))) + EVERY + RAMP;
  const out = hand === 0 ? 1 : -1;
  const n = sections.length;
  /** How wide the ramp of each row can be. */
  const room = new Array<number>(n).fill(RAMP);
  const ramps = sections.map((s, i) => {
    const rim = s.rim(hand);
    const from = s.verge(hand, last);
    // The rows before and after are not another part of the lap, even where their rims stand further out.
    const near = others.filter(
      ({ s: o, i: j }) =>
        Math.min((j - i + n) % n, (i - j + n) % n) > SAME_PART &&
        (from[0] - o.x) * (from[0] - o.x) + (from[1] - o.y) * (from[1] - o.y) < widest * widest,
    );
    let width = RAMP;
    let slope = -Infinity;
    for (let w = STEP; w <= RAMP; w += STEP) {
      const [x, y] = s.at(rim + out * w, 0);
      for (const { s: o, right, left } of near) {
        const [dx, dy] = [x - o.x, y - o.y];
        const side = dx * o.leftX + dy * o.leftY;
        const ahead = dx * o.leftY - dy * o.leftX;
        if (ahead < 0.75 * EVERY && ahead > -0.75 * EVERY && side > right && side < left) {
          room[i] = w;
          return {
            width: w,
            slope: (o.verge(2 * side > left + right ? 0 : 1, last)[2] - from[2]) / w,
          };
        }
      }
      if (w < RAMP_LEAST) continue;
      const to = (landHeight(d, x, y) - from[2]) / w;
      if (to > slope) [slope, width] = [to, w];
    }
    return { width, slope };
  });
  // Next to a row with little room the ramps are narrower too. Twice round each way, so that this goes over the start of the lap.
  const taper = (i: number, from: number) =>
    (room[i % n] = Math.min(room[i % n]!, room[from % n]! + RAMP_TAPER));
  for (let i = 1; i < 2 * n; i++) taper(i, i - 1);
  for (let i = 2 * n - 2; i >= 0; i--) taper(i, i + 1);
  return ramps.map((r, i) => {
    const s = sections[i]!;
    const width = Math.min(r.width, room[i]!);
    return {
      side: s.rim(hand) + out * width,
      z: s.verge(hand, last)[2] + r.slope * width - RAMP_SINK,
    };
  });
}

/** Core frame to three.js: (x, y, z) → (x, z, −y). */
function toThree(p: V3): V3 {
  return [p[0], p[2], -p[1]];
}

/** Triangles taken from a shared grid of nodes, each mesh keeping only the nodes it uses. */
class Picker {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  readonly indices: number[] = [];
  private readonly map = new Map<number, number>();
  constructor(private readonly nodes: readonly V3[]) {}
  private vertex(v: number, color: readonly number[]): number {
    // A node gets a vertex per shade it is drawn in, so shades do not bleed.
    const shade = color === COLORS.alt || color === COLORS.kerbWhite ? 1 : 0;
    const key = v * 2 + shade;
    let slot = this.map.get(key);
    if (slot === undefined) {
      slot = this.positions.length / 3;
      const p = toThree(this.nodes[v]!);
      this.positions.push(p[0], p[1], p[2]);
      this.colors.push(color[0]!, color[1]!, color[2]!);
      this.map.set(key, slot);
    }
    return slot;
  }
  triangle(a: number, b: number, c: number, color: readonly number[]): void {
    this.indices.push(this.vertex(a, color), this.vertex(b, color), this.vertex(c, color));
  }
  /** Corners counter-clockwise from above. */
  quad(a: number, b: number, c: number, d: number, color: readonly number[]): void {
    this.triangle(a, b, c, color);
    this.triangle(a, c, d, color);
  }
  mesh(kind: SurfaceKind): SurfaceMesh {
    return {
      kind,
      positions: new Float32Array(this.positions),
      indices: new Uint32Array(this.indices),
      colors: new Float32Array(this.colors),
    };
  }
}

const COLORS = {
  asphalt: [0.2, 0.215, 0.24],
  paint: [0.86, 0.87, 0.85],
  kerbRed: [0.78, 0.16, 0.13],
  kerbWhite: [0.9, 0.9, 0.88],
  grass: [0.24, 0.38, 0.2],
  /** Marks the second shade of a two-shade surface. */
  alt: [0.2, 0.33, 0.17],
} as const;

/** The scanned track's meshes, three.js frame. */
export interface ScannedMeshes {
  /** The road itself. */
  asphalt: SurfaceMesh;
  /** Paved patches of the land around: paddock and access roads. */
  pavedTerrain: SurfaceMesh;
  kerb: SurfaceMesh;
  grass: SurfaceMesh;
  /** Edge lines and the start line, 1 cm above the road: looks only, no collision. */
  paint: SurfaceMesh;
  terrain: Terrain;
}

/**
 * The strip (the road, its kerbs and 15 m of verge each side, at 1 m steps
 * and 32 across the road) and the land around it (a 5 m grid that ducks
 * under the strip), as Contact Patch builds them, joined by a ramp.
 */
export function buildMeshes(d: TrackData): ScannedMeshes {
  const cols = d.vergeOut.length;
  const strips = d.roadStrips ?? ROAD_STRIPS;
  const sideNodes = cols + 1;
  const nodesPerRow = 2 * sideNodes + strips + 1;
  const sections = stripRows(d);
  const rows = sections.length;
  const [left, right] = [feetOf(d, sections, 0), feetOf(d, sections, 1)];
  const nodes: V3[] = [];
  for (let r = 0; r < rows; r++) {
    // Across the track, right to left.
    const s = sections[r]!;
    nodes.push(s.at(right[r]!.side, right[r]!.z));
    for (let k = cols - 1; k >= 0; k--) nodes.push(s.verge(1, k));
    for (let k = 0; k <= strips; k++) {
      const side = -s.rightEdge + ((s.leftEdge + s.rightEdge) * k) / strips;
      nodes.push(s.at(side, s.roadHeight(side)));
    }
    for (let k = 0; k < cols; k++) nodes.push(s.verge(0, k));
    nodes.push(s.at(left[r]!.side, left[r]!.z));
  }
  const asphalt = new Picker(nodes);
  const kerb = new Picker(nodes);
  const grass = new Picker(nodes);
  for (let r = 0; r < rows; r++) {
    const here = r * nodesPerRow;
    const next = ((r + 1) % rows) * nodesPerRow;
    const cell = Math.min(Math.floor(((r + 0.5) / rows) * d.knots), d.knots - 1);
    for (let k = 0; k + 1 < nodesPerRow; k++) {
      // Which verge column this strip belongs to; the road and the rims have none.
      let column = -1;
      if (k >= 1 && k < sideNodes) column = cols + cols - k;
      else if (k >= sideNodes + strips && k + 2 < nodesPerRow) column = k - sideNodes - strips;
      const road = k >= sideNodes && k < sideNodes + strips;
      const kind = road ? 1 : column < 0 ? 0 : d.vergeKind[cell * 2 * cols + column]!;
      // Forward is the next row, left is the next node.
      const [a, b, c, e] = [here + k, next + k, next + k + 1, here + k + 1];
      if (kind === 1) asphalt.quad(a, b, c, e, COLORS.asphalt);
      else if (kind === 2)
        kerb.quad(
          a,
          b,
          c,
          e,
          Math.floor(r / KERB_BLOCK) % 2 === 0 ? COLORS.kerbRed : COLORS.kerbWhite,
        );
      else
        grass.quad(a, b, c, e, Math.floor(r / GRASS_STRIPE) % 2 === 0 ? COLORS.grass : COLORS.alt);
    }
  }

  // The land around: grass cells to the terrain, paved ones to the asphalt.
  const g = d.grid;
  const land: V3[] = [];
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++)
      land.push([g.x + i * g.spacing, g.y + j * g.spacing, 0.01 * d.terrain[j * g.nx + i]!]);
  const paved = new Picker(land);
  const terrainIndices: number[] = [];
  for (let j = 0; j + 1 < g.ny; j++) {
    for (let i = 0; i + 1 < g.nx; i++) {
      const a = j * g.nx + i;
      const n =
        d.terrainPaved[a]! +
        d.terrainPaved[a + 1]! +
        d.terrainPaved[a + g.nx]! +
        d.terrainPaved[a + g.nx + 1]!;
      if (n >= 3) paved.quad(a, a + 1, a + g.nx + 1, a + g.nx, COLORS.asphalt);
      else terrainIndices.push(a, a + 1, a + g.nx + 1, a, a + g.nx + 1, a + g.nx);
    }
  }
  const terrainPositions = new Float32Array(land.length * 3);
  land.forEach((p, i) => terrainPositions.set(toThree(p), i * 3));

  return {
    asphalt: asphalt.mesh("asphalt"),
    pavedTerrain: paved.mesh("asphalt"),
    kerb: kerb.mesh("kerb"),
    grass: grass.mesh("grass"),
    paint: paint(d),
    terrain: {
      positions: terrainPositions,
      indices: new Uint32Array(terrainIndices),
      // three's z is the core's −y: the grid's corner in three is at its largest core y.
      minX: g.x,
      minZ: -(g.y + (g.ny - 1) * g.spacing),
      spacing: g.spacing,
      nx: g.nx,
      nz: g.ny,
    },
  };
}

/** Two meshes as one, the second's indices moved past the first's vertices. */
function merge(a: SurfaceMesh, b: SurfaceMesh): SurfaceMesh {
  const base = a.positions.length / 3;
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices);
  for (let i = 0; i < b.indices.length; i++) indices[a.indices.length + i] = b.indices[i]! + base;
  return {
    kind: a.kind,
    positions: concat(a.positions, b.positions),
    colors: concat(a.colors, b.colors),
    indices,
  };
}

function concat(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Edge lines and the start line, 1 cm above the road. */
function paint(d: TrackData): SurfaceMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const band = (
    from: number,
    to: number,
    right: (s: Section) => number,
    left: (s: Section) => number,
  ) => {
    const rows = Math.max(1, Math.round(to - from));
    const across = 4;
    const first = positions.length / 3;
    for (let r = 0; r <= rows; r++) {
      const s = new Section(d, from + ((to - from) * r) / rows);
      const a = right(s);
      const b = left(s);
      for (let k = 0; k <= across; k++) {
        const side = a + ((b - a) * k) / across;
        positions.push(...toThree(s.at(side, s.roadHeight(side) + PAINT_HEIGHT)));
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < across; k++) {
        const a = first + r * (across + 1) + k;
        const b = a + across + 1;
        indices.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
  };
  band(
    0,
    d.length,
    (s) => s.leftEdge - LINE_WIDTH,
    (s) => s.leftEdge,
  );
  band(
    0,
    d.length,
    (s) => -s.rightEdge,
    (s) => -s.rightEdge + LINE_WIDTH,
  );
  band(
    -START_BAND,
    START_BAND,
    (s) => -s.rightEdge,
    (s) => s.leftEdge,
  );
  const colors = new Float32Array(positions.length);
  for (let i = 0; i < colors.length; i += 3) colors.set(COLORS.paint, i);
  return {
    kind: "asphalt",
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    colors,
  };
}

/** Cross-sections every ~2.5 m from the start line, at the middle of the asphalt, three.js frame. */
export function buildSamples(d: TrackData): Sample[] {
  const n = Math.round(d.length / SAMPLE_SPACING);
  const out: Sample[] = [];
  const centre = (along: number): V3 => {
    const s = new Section(d, along);
    const mid = 0.5 * (s.leftEdge - s.rightEdge);
    return toThree(s.at(mid, s.roadHeight(mid)));
  };
  for (let i = 0; i < n; i++) {
    const along = (i * d.length) / n;
    const s = new Section(d, along);
    const p = centre(along);
    const a = centre(along - 0.5);
    const b = centre(along + 0.5);
    const t: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const tl = Math.hypot(t[0], t[1], t[2]);
    const width = s.leftEdge + s.rightEdge;
    const bank = Math.atan2(s.roadHeight(s.leftEdge) - s.roadHeight(-s.rightEdge), width);
    out.push({
      x: p[0],
      y: p[1],
      z: p[2],
      s: along,
      u: (i / n) * d.knots,
      tx: t[0] / tl,
      ty: t[1] / tl,
      tz: t[2] / tl,
      // Core left (lx, ly) is three (lx, −ly) in plan.
      lx: s.leftX,
      lz: -s.leftY,
      width,
      bank,
      kerbL: 0,
      kerbR: 0,
      runoffL: "grass",
      runoffR: "grass",
      runoffWidthL: 15,
      runoffWidthR: 15,
    });
  }
  return out;
}

function gateAt(samples: readonly Sample[], i: number): Gate {
  const smp = samples[i]!;
  const half = smp.width / 2 + 3;
  const fl = Math.hypot(smp.tx, smp.tz);
  return {
    index: i,
    s: smp.s,
    a: [smp.x + smp.lx * half, smp.z + smp.lz * half],
    b: [smp.x - smp.lx * half, smp.z - smp.lz * half],
    forward: [smp.tx / fl, smp.tz / fl],
  };
}

/** The scanned track as the sandbox's circuit geometry: no barriers, three timing lines. */
export function buildScannedCircuit(d: TrackData): CircuitGeometry & { paint: SurfaceMesh } {
  const samples = buildSamples(d);
  const m = buildMeshes(d);
  const n = samples.length;
  // The start line at along 0, the sector lines a third and two thirds round.
  const gates = [0, Math.round(n / 3), Math.round((2 * n) / 3)].map((i) => gateAt(samples, i));
  const description: CircuitDescription = {
    name: TRACK_NAME,
    points: [],
    width: 0,
    runoffWidth: 15,
    kerbs: [],
    gravel: [],
    barriers: [],
    gates: [0, 0, 0],
    gridBehind: d.length - d.start,
  };
  return {
    description,
    samples,
    length: d.length,
    surfaces: [merge(m.asphalt, m.pavedTerrain), m.kerb, m.grass],
    terrain: m.terrain,
    barriers: [],
    gates,
    grid: poseAt(samples, Math.round(d.start / (d.length / n))),
    paint: m.paint,
  };
}
