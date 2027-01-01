/**
 * The simulation loop, independent of React and of the renderer. Fixed
 * 60 Hz host steps with an accumulator; the core substeps at 1 kHz inside.
 * With a force-feedback wheel connected the steps are 240 Hz from a timer
 * (the fast wheel loop).
 *
 * Two hosts: the built-in minimal host (flat ground, the core integrates the
 * pose) and a Rapier scene with obstacles, driven through
 * `@skidpad/rapier` (ADR-0002). Two maps: the proving ground (either host)
 * and the circuit (Rapier only: it has real elevation), with lap timing and
 * a ghost of the best lap.
 */
import {
  init,
  validateDefinition,
  type Skidpad,
  type World,
  type VehicleDefinition,
} from "@skidpad/core";
import {
  KeyboardInput,
  GamepadInput,
  GamepadRumbleSink,
  WheelInput,
  TouchInput,
  ffbFrameFromTelemetry,
  loadProfiles,
  needsDirectionCheck,
  withBuiltinProfiles,
  type WheelProfile,
  type FfbSink,
  type InputFrame,
  type RumbleActuatorLike,
} from "@skidpad/input";
import { TelemetryRecorder } from "@skidpad/telemetry";
import { preset, presetIds, surfaceId, surfaceTable, type PresetId } from "@skidpad/presets";
import { TEST_CARS, TEST_CAR_IDS, type TestCarId } from "./cars/index.js";

/** A car the sandbox can drive: a class preset or a test car (ADR-0049). */
export type CarId = PresetId | TestCarId;
export const carIds: readonly CarId[] = [...presetIds, ...TEST_CAR_IDS];
export const isTestCar = (id: CarId): id is TestCarId =>
  (TEST_CAR_IDS as readonly string[]).includes(id);
/** The class model a car is drawn with: a test car borrows the closest preset's. */
const MODEL_OF: Record<TestCarId, PresetId> = { cupRoadster: "sportsRwd" };
import { createChassisBody, RapierVehicle } from "@skidpad/rapier";
import type RAPIER from "@dimforge/rapier3d-compat";
import { GhostPlayer, GhostRecorder, ghostQuaternion, type GhostPose } from "@skidpad/replay";
import { OBSTACLES, obstacleQuaternion } from "./track.js";
import { SandboxAudio } from "./audio.js";
import {
  buildCircuit,
  poseAt,
  Projector,
  SHOULDER,
  yawPitchQuat,
  type CircuitGeometry,
  type SurfaceMesh,
  type SpawnPose,
  type SurfaceKind,
} from "./circuit/geometry.js";
import { CIRCUIT } from "./circuit/layout.js";
import type { TrackData } from "./scanned/geometry.js";
import { LapTimer, type TimerState } from "./circuit/timing.js";
import { FfbTrace } from "./ffbTrace.js";
import { clearBest, loadBest, saveBest } from "./circuit/store.js";

export const HOST_DT = 1 / 60;
/**
 * Host steps per 60 Hz step while the fast wheel loop runs: 240 Hz, a
 * little above the 200 reports a second a G PRO takes, so every report
 * carries a torque computed from a rim angle read within the last 5 ms.
 */
export const FAST_LOOP_DIVISOR = 4;
/** What the fast loop's timer asks for, ms: the shortest a browser gives a repeating timer. */
const FAST_LOOP_TICK_MS = 4;

export type HostKind = "builtin" | "rapier";
export const hostKinds: HostKind[] = ["builtin", "rapier"];

export type MapKind = "provingGround" | "circuit" | "scanned";
export const mapKinds: MapKind[] = ["provingGround", "circuit", "scanned"];

/** Maps with a lap: the made-up circuit and the scanned one (ADR-0048). */
export function isCircuitMap(kind: MapKind): kind is "circuit" | "scanned" {
  return kind !== "provingGround";
}

/** Forward speed above which an H-shifter's reverse is refused, m/s. */
const REVERSE_LOCKOUT_SPEED = 2;

/** What the renderer needs: body pose in three.js terms plus per-wheel state. */
export interface SimSnapshot {
  /** Core-frame position (x forward, y left, z up). */
  x: number;
  y: number;
  z: number;
  /** Orientation as a three.js quaternion (y up). */
  quat: [number, number, number, number];
  yaw: number;
  steer: number;
  /** Steering wheel angle, rad, positive to the left (the core's `SteeringWheelAngle`). */
  wheelAngle: number;
  speed: number;
  /** Per wheel, FL FR RL RR: road-wheel steer, suspension travel, spin angle, contact flag. */
  wheelSteer: [number, number, number, number];
  wheelTravel: [number, number, number, number];
  wheelSpin: [number, number, number, number];
  wheelContact: [number, number, number, number];
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export function emptySnapshot(): SimSnapshot {
  return {
    x: 0,
    y: 0,
    z: 0,
    quat: [0, 0, 0, 1],
    yaw: 0,
    steer: 0,
    wheelAngle: 0,
    speed: 0,
    wheelSteer: [0, 0, 0, 0],
    wheelTravel: [0, 0, 0, 0],
    wheelSpin: [0, 0, 0, 0],
    wheelContact: [1, 1, 1, 1],
  };
}

// Core (z up) → three.js (y up): q_three = Rx(−90°) · q_core · Rx(+90°).
const H = Math.SQRT1_2;
function mulQ(
  a: readonly number[],
  b: readonly number[],
  out: [number, number, number, number],
): [number, number, number, number] {
  const [ax, ay, az, aw] = a as [number, number, number, number];
  const [bx, by, bz, bw] = b as [number, number, number, number];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}
const RX_NEG = [-H, 0, 0, H] as const;
const RX_POS = [H, 0, 0, H] as const;
const tmpQ: [number, number, number, number] = [0, 0, 0, 1];
export function coreQuatToThree(
  q: readonly number[],
  out: [number, number, number, number],
): [number, number, number, number] {
  mulQ(RX_NEG, q, tmpQ);
  return mulQ(tmpQ, RX_POS, out);
}

const WHEELS = ["FL", "FR", "RL", "RR"] as const;
const KERB_SURFACE = surfaceId("kerb");
const GRASS_SURFACE = surfaceId("grass");
const GRAVEL_SURFACE = surfaceId("gravel");

/** A circuit map's geometry, with render-only paint where it has its own. */
export type MapGeometry = CircuitGeometry & { paint?: SurfaceMesh };

/** Each circuit map's geometry, built once on first use. */
const circuitGeometries = new Map<"circuit" | "scanned", MapGeometry>();

/**
 * A circuit map's geometry. The scanned track's data (300 KB) is loaded on
 * first use, so call {@link loadMapGeometry} before this for it.
 */
export function circuitGeometryOnce(kind: "circuit" | "scanned" = "circuit"): MapGeometry {
  let g = circuitGeometries.get(kind);
  if (!g) {
    if (kind === "scanned")
      throw new Error("the scanned track is not loaded: await loadMapGeometry first");
    g = buildCircuit(CIRCUIT);
    circuitGeometries.set(kind, g);
  }
  return g;
}

/** Load and build a circuit map's geometry. */
export async function loadMapGeometry(kind: "circuit" | "scanned"): Promise<MapGeometry> {
  if (kind === "scanned" && !circuitGeometries.has(kind)) {
    const [{ buildScannedCircuit }, data] = await Promise.all([
      import("./scanned/geometry.js"),
      import("./scanned/track-data.json"),
    ]);
    circuitGeometries.set(kind, buildScannedCircuit(data.default as TrackData));
  }
  return circuitGeometryOnce(kind);
}

export class Sim {
  sp!: Skidpad;
  world!: World;
  vehicle = 0;
  recorder!: TelemetryRecorder;
  // Slower throttle ramp than the package default: a keyboard tap should not
  // floor a 250 kW car.
  readonly keyboard = new KeyboardInput({ throttle: { riseRate: 1.5, fallRate: 6 } });
  readonly gamepad = new GamepadInput();
  /** Steering wheels and pedals through calibrated profiles (saved ones first). */
  readonly wheel = new WheelInput({
    profiles: withBuiltinProfiles(loadProfiles(globalThis.localStorage)),
  });
  /** The guided wheel setup is on: no force, and the car does not listen to the wheel. */
  wheelGuide = false;
  /**
   * Give a car with several gears a manual gearbox while an H-shifter is
   * connected (ADR-0053), as an automatic takes only drive and reverse from
   * it. Off leaves every car as it ships.
   */
  hShifterDrives = true;
  /** Whether the lever drives the gearbox now. */
  private leverOn = false;
  /** Called when the definition changed without a panel asking for it. */
  onDefinitionChange: (() => void) | undefined;
  /** The profile `awaitingDirection` was worked out for. */
  private directionFor: WheelProfile | undefined;
  private awaitingDirection = false;
  /** On-screen controls for touch devices. */
  readonly touch = new TouchInput();
  /** Force-feedback output, when the user connected a device. */
  ffbSink: FfbSink | undefined;
  /** Rumble the gamepad being driven with, when no wheel has the force feedback. */
  rumble = true;
  private readonly rumbleSink = new GamepadRumbleSink(
    () =>
      (this.gamepad.lastPad as { vibrationActuator?: RumbleActuatorLike | null } | undefined)
        ?.vibrationActuator ?? undefined,
  );
  /**
   * Whether the gamepad was the last device to do anything. Unlike
   * `inputSource` it holds while the pad is at rest, so coasting keeps its
   * rumble, and a pad left on the desk stays still while the keyboard drives.
   */
  private padDriving = false;
  private rumbling = false;
  /** The last ten seconds of force feedback, for the setup panel's graph. */
  readonly ffbTrace = new FfbTrace();
  /** Peak requested rim torque over the last completed lap, N·m. */
  ffbLapPeak: number | undefined;
  /** Which device produced the last frame, for the HUD. */
  inputSource: "touch" | "wheel" | "gamepad" | "keyboard" = "keyboard";
  /** Synthesised engine and tire-slip sound; off until the user enables it. */
  readonly audio = new SandboxAudio();
  /** The car being driven. */
  carId: CarId = "hatchbackFwd";
  /** The class model the car is drawn with (the preset itself, or a test car's stand-in). */
  presetId: PresetId = "hatchbackFwd";
  hostKind: HostKind = "builtin";
  /** Surface id (index into the preset surface table) of the ground the car drives on. */
  surfaceId = 0;
  /** Whether the surfaces carry their road texture, roughness and kerb ridges (ADR-0036). */
  roadTexture = true;
  /**
   * Speed-sensitive steering for keyboards, as the core's steering assist
   * (ADR-0013): the road-wheel angle is capped so that the lateral
   * acceleration a steady turn would need stays near the tire limit. Set on
   * the definition, so it is deterministic and recorded in replays. Off by
   * default; the assists panel turns it on.
   */
  speedSensitiveSteering = false;
  /** Lateral acceleration the steering limit aims for, m/s². */
  steeringLimitAccel = 9.0;
  definition!: VehicleDefinition;
  /**
   * Fast wheel loop: while a force-feedback wheel is connected, step the
   * simulation from a 4 ms timer in 1/240 s host steps instead of once per
   * animation frame in 1/60 s steps, reading the wheel and sending its
   * torque every step. The delay around the rim then falls from about 40 ms
   * to about 20 ms, which is what lets a released wheel settle
   * (docs/validation/ffb-hands-off.md). Lap timing, the ghost and the
   * telemetry recorder stay at 60 Hz.
   */
  fastLoop = true;
  /** The host step in use, s: `HOST_DT`, or a quarter of it in the fast loop. */
  hostDt = HOST_DT;
  /**
   * How many times in the last second the loop stepped and sent the wheel
   * its torque, for the wheel panel: 60 per second from animation frames,
   * about 240 in the fast loop when the page keeps up with its timer.
   */
  loopRate = 0;
  private loopCount = 0;
  private loopCountSince = 0;
  private fastTimer: ReturnType<typeof setInterval> | undefined;
  /** Host steps since the last 60 Hz one (lap timing and recording run on those). */
  private sub = 0;
  /** The car's plan position at the last 60 Hz step, for the lap timer's line crossings. */
  private timedX = 0;
  private timedY = 0;
  private lastFrame = 0;
  private accumulator = 0;
  private last = 0;
  // Poses at the last two sim steps; the renderer interpolates between them
  // by the accumulator fraction so motion is smooth at any display rate.
  private readonly prevPose = emptySnapshot();
  private readonly currPose = emptySnapshot();
  private alpha = 0;
  private detach: (() => void) | undefined;
  stepsThisFrame = 0;
  /** Running mean of wall time per host step, ms (core plus host). */
  stepCostMs = 0;
  // Rapier host.
  private rapier: typeof RAPIER | undefined;
  private scene: RAPIER.World | undefined;
  private body: RAPIER.RigidBody | undefined;
  private host: RapierVehicle | undefined;
  /** Collider handles of the Rapier scene: the ground takes the selected surface, the kerb its own. */
  private groundHandle = -1;
  private readonly kerbHandles = new Set<number>();
  private readonly channel = new Map<string, number>();
  // Circuit.
  mapKind: MapKind = "provingGround";

  /** The current circuit map's geometry; only on a circuit map. */
  get geometry(): MapGeometry {
    if (!isCircuitMap(this.mapKind)) throw new Error("not on a circuit map");
    return circuitGeometryOnce(this.mapKind);
  }
  /** What each circuit collider is, by handle. */
  private readonly circuitKinds = new Map<number, SurfaceKind>();
  private projector: Projector | undefined;
  private wheelProjector: Projector | undefined;
  timer: LapTimer | undefined;
  private ghostRecorder: GhostRecorder | undefined;
  private ghostPlayer: GhostPlayer | null = null;
  /** Called when the best lap or its ghost changes (a new best, a load, a clear). */
  onBestChanged: (() => void) | undefined;
  /** Show the ghost of the best lap. */
  showGhost = true;
  /** The last tuning field edited, for the divergence notice. */
  lastTuningChange = "";
  /**
   * The core's divergence guard reset the car (its state went NaN or ran
   * away, usually from a tuning value the integrator cannot hold): what to
   * tell the user, and when (`performance.now()`), for the HUD.
   */
  divergence: { text: string; atMs: number } | undefined;
  private divergedSeen = 0;

  async load(): Promise<void> {
    this.sp = await init();
    this.recorder = new TelemetryRecorder({ channels: this.sp.telemetryLayout, capacity: 60 * 60 });
    this.world = this.sp.createWorld(1);
    this.world.setSurfaces(surfaceTable({ texture: this.roadTexture }));
    this.setPreset(this.carId);
    this.detach = this.keyboard.attach(globalThis.window);
  }

  /**
   * Whether the current definition has an engine or motor of its own (the
   * `direct` power unit has none). Tolerates a definition built before the
   * drivetrain existed, which has no `drivetrain` block at all.
   */
  get hasEngine(): boolean {
    return powerUnitKind(this.definition) !== "direct";
  }

  private read(name: string): number {
    let i = this.channel.get(name);
    if (i === undefined) {
      i = this.sp.channel(name);
      this.channel.set(name, i);
    }
    return this.world.telemetryView(this.vehicle)[i] ?? 0;
  }

  /**
   * A preset or test car as the sandbox runs it. Presets leave `assists` at the core
   * defaults; the block is filled in so the panels can toggle each one, and
   * the steering limit is set.
   */
  presetDefinition(id: CarId): VehicleDefinition {
    const def = this.sp.completeDefinition(isTestCar(id) ? TEST_CARS[id] : preset(id));
    const defaults = this.sp.defaultDefinition().assists;
    const given = (def as { assists?: Partial<typeof defaults> }).assists ?? {};
    def.assists = {
      abs: { ...defaults.abs, ...given.abs },
      tractionControl: { ...defaults.tractionControl, ...given.tractionControl },
      stabilityControl: { ...defaults.stabilityControl, ...given.stabilityControl },
      steeringAssist: {
        ...defaults.steeringAssist,
        enabled: this.speedSensitiveSteering,
        latAccelLimit: this.steeringLimitAccel,
      },
    };
    const gearbox = def.drivetrain.transmission;
    if (this.leverOn && gearbox.gears.length > 1) gearbox.mode = "manual";
    return def;
  }

  /** Hand the gearbox to the H-shifter, or back, when one comes or goes. */
  private syncGearbox(): void {
    const on = this.hShifterDrives && this.wheel.hShifter;
    if (on === this.leverOn) return;
    this.leverOn = on;
    const { mode } = this.presetDefinition(this.carId).drivetrain.transmission;
    if (mode === this.definition.drivetrain.transmission.mode) return;
    const def = structuredClone(this.definition);
    def.drivetrain.transmission.mode = mode;
    this.applyDefinition(def);
    this.onDefinitionChange?.();
  }

  setPreset(id: CarId): void {
    this.carId = id;
    this.presetId = isTestCar(id) ? MODEL_OF[id] : id;
    this.definition = this.presetDefinition(id);
    this.syncSteeringLock();
    if (this.world.vehicleCount === 0) {
      this.vehicle = this.world.addVehicle(this.definition);
    } else {
      this.world.setDefinition(this.vehicle, this.definition);
      this.world.resetVehicle(this.vehicle, 0, 0, 0);
    }
    this.syncSurface();
    if (this.hostKind === "rapier") this.rebuildRapierBody();
    this.audio.setDefinition(this.definition);
    this.recorder.clear();
    this.syncPoses();
    if (isCircuitMap(this.mapKind)) this.enterCircuit();
  }

  /**
   * Live tuning: swap the running car's definition, keeping its state. The
   * definition is validated first and an invalid one is rejected with the
   * validator's messages, leaving the car as it was.
   */
  applyDefinition(def: VehicleDefinition): void {
    const v = validateDefinition(def);
    if (!v.ok) throw new Error(v.errors.join("\n"));
    this.definition = def;
    this.speedSensitiveSteering = def.assists.steeringAssist.enabled;
    this.steeringLimitAccel = def.assists.steeringAssist.latAccelLimit;
    this.syncSteeringLock();
    this.world.setDefinition(this.vehicle, def);
    this.syncSurface();
    if (this.hostKind === "rapier") this.host?.refreshGeometry();
    this.audio.setDefinition(def);
  }

  /** Choose the ground surface by its id in the preset surface table. */
  setSurface(id: number): void {
    this.surfaceId = id;
    this.syncSurface();
  }

  /** Turn the surfaces' road texture on or off; the table is swapped in place. */
  setRoadTexture(on: boolean): void {
    this.roadTexture = on;
    this.world.setSurfaces(surfaceTable({ texture: on }));
  }

  /**
   * Tell the built-in host which surface its flat ground is. The core
   * forgets it when the vehicle model is rebuilt, so this runs after every
   * definition swap too. Under Rapier the wheel rays tag each contact.
   */
  private syncSurface(): void {
    if (this.hostKind === "builtin") this.world.setSurface(this.vehicle, this.surfaceId);
  }

  private syncSteeringLock(): void {
    this.wheel.steeringLockDeg =
      this.definition.steering.ratio * this.definition.steering.maxWheelAngleDeg;
  }

  /**
   * Switch hosts. The Rapier module loads on first use. The circuit needs
   * Rapier, so the built-in host takes the car back to the proving ground.
   */
  async setHost(kind: HostKind): Promise<void> {
    if (kind === this.hostKind) return;
    if (kind === "rapier") {
      if (!this.rapier) {
        const mod = await import("@dimforge/rapier3d-compat");
        await mod.default.init();
        this.rapier = mod.default;
      }
      this.hostKind = kind;
      this.buildScene();
      this.rebuildRapierBody();
    } else {
      if (isCircuitMap(this.mapKind)) this.leaveCircuit();
      this.host?.detach();
      this.host = undefined;
      this.body = undefined;
      this.scene?.free();
      this.scene = undefined;
      this.hostKind = kind;
      this.world.resetVehicle(this.vehicle, 0, 0, 0);
      this.syncSurface();
    }
    this.recorder.clear();
    this.syncPoses();
  }

  /** Switch maps. The circuit loads Rapier if it is not the host already. */
  async setMap(kind: MapKind): Promise<void> {
    if (kind === this.mapKind) return;
    if (isCircuitMap(kind)) {
      await loadMapGeometry(kind);
      if (isCircuitMap(this.mapKind)) this.leaveCircuit();
      this.mapKind = kind;
      if (this.hostKind !== "rapier") await this.setHost("rapier");
      else this.rebuildRapierScene();
      this.enterCircuit();
    } else {
      this.leaveCircuit();
      this.rebuildRapierScene();
      this.reset();
    }
  }

  /** A new Rapier scene for the current map, with a new chassis body in it. */
  private rebuildRapierScene(): void {
    // The old body and host belong to the scene about to be freed.
    this.host?.detach();
    this.host = undefined;
    this.body = undefined;
    this.buildScene();
    this.rebuildRapierBody();
  }

  private enterCircuit(): void {
    const g = this.geometry;
    this.projector = new Projector(g.samples, g.length);
    this.wheelProjector = new Projector(g.samples, g.length);
    this.timer = new LapTimer(g.gates, g.length, HOST_DT);
    // Half rate keeps a stored ghost small; the player interpolates.
    this.ghostRecorder = new GhostRecorder(this.world, this.vehicle, this.sp, { every: 2 });
    this.ghostPlayer = null;
    this.toGrid();
    void this.loadBest();
  }

  private leaveCircuit(): void {
    this.mapKind = "provingGround";
    this.projector = undefined;
    this.wheelProjector = undefined;
    this.timer = undefined;
    this.ghostRecorder = undefined;
    this.ghostPlayer = null;
    this.onBestChanged?.();
  }

  /** The key a preset's best lap is stored under. */
  private get bestKey(): string {
    return `${this.geometry.description.name}.${this.carId}`;
  }

  private async loadBest(): Promise<void> {
    const key = this.bestKey;
    const stored = await loadBest(key);
    // The preset or map may have changed while the ghost decoded.
    if (key !== this.bestKey || !this.timer) return;
    this.timer.setBest(stored?.lap ?? null);
    this.ghostPlayer = stored?.ghost ? new GhostPlayer(stored.ghost) : null;
    this.onBestChanged?.();
  }

  /** Forget the current preset's best lap and ghost. */
  clearBest(): void {
    clearBest(this.bestKey);
    this.timer?.setBest(null);
    this.ghostPlayer = null;
    this.onBestChanged?.();
  }

  /** Lap timing on the circuit, or undefined elsewhere. */
  get timing(): TimerState | undefined {
    return this.timer?.state;
  }

  /**
   * The ghost's pose at the current lap time, in the core frame, or null
   * when there is none to show. Not for anything deterministic.
   */
  ghostPose(out: GhostPose): GhostPose | null {
    const t = this.timer;
    if (!this.showGhost || !t || !this.ghostPlayer || !t.isRunning) return null;
    // The lap clock between steps: the renderer interpolates the car the same way.
    const lapTime = t.state.lapTime + (this.sub + this.alpha) * this.hostDt;
    return this.ghostPlayer.poseAt(lapTime, out);
  }

  /** The ghost pose's orientation as a three.js quaternion. */
  ghostQuat(
    pose: GhostPose,
    out: [number, number, number, number],
  ): [number, number, number, number] {
    return coreQuatToThree(ghostQuaternion(pose), out);
  }

  /** Back to the grid behind the start/finish line; the clock stops until the line. */
  toGrid(): void {
    if (!isCircuitMap(this.mapKind)) return;
    this.placeAt(this.geometry.grid);
    this.timer?.stop();
    this.projector?.reset();
    this.wheelProjector?.reset();
  }

  /** Put the car on the ground at a pose, at rest. */
  private placeAt(p: SpawnPose): void {
    this.world.resetVehicle(this.vehicle, p.x, -p.z, p.yaw);
    if (this.body) {
      const q = yawPitchQuat(p.yaw, p.pitch);
      // A little above the ground so the wheels settle onto it.
      const lift = this.definition.chassis.cgHeight + 0.1;
      this.body.setTranslation({ x: p.x, y: p.y + lift, z: p.z }, true);
      this.body.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      this.body.resetForces(true);
      this.body.resetTorques(true);
    }
    this.audio.setDefinition(this.definition);
    this.recorder.clear();
    this.syncPoses();
  }

  /** Whether every wheel in contact is outside the track's limits (asphalt and kerbs). */
  private allWheelsOff(): boolean {
    const proj = this.wheelProjector!;
    const samples = this.geometry.samples;
    const w = this.world.wheelPositionsView(this.vehicle);
    const stride = this.sp.hostOutWheelStride;
    let contact = false;
    for (let i = 0; i < 4; i++) {
      if (this.currPose.wheelContact[i]! < 0.5) continue;
      contact = true;
      // Contact point, core frame → three plan (x, −y).
      const p = proj.project(w[i * stride + 3]!, -w[i * stride + 4]!);
      if (Math.abs(p.lateral) <= samples[p.index]!.width / 2 + SHOULDER) return false;
    }
    return contact;
  }

  /** After each host step on the circuit: the lap clock and the ghost. */
  private stepCircuit(): void {
    const timer = this.timer!;
    const c = this.currPose;
    const s = this.projector!.project(c.x, -c.y).s;
    const r = timer.step(this.timedX, -this.timedY, c.x, -c.y, s, this.allWheelsOff());
    const rec = this.ghostRecorder!;
    if (timer.isRunning || r.completed) rec.sample(HOST_DT);
    const scaler = this.output?.scaler;
    if (r.completed && scaler) {
      this.ffbLapPeak = scaler.peak;
      scaler.peak = 0;
    }
    if (r.completed?.valid && timer.state.best === r.completed) {
      const ghost = rec.finish();
      ghost.meta = { preset: this.carId, time: r.completed.time };
      this.ghostPlayer = new GhostPlayer(ghost);
      void saveBest(this.bestKey, r.completed, ghost);
      this.onBestChanged?.();
    }
    if (r.started) rec.restart();
  }

  private buildScene(): void {
    const R = this.rapier!;
    this.scene?.free();
    const scene = new R.World({ x: 0, y: -9.80665, z: 0 });
    scene.timestep = this.hostDt;
    const ground = scene.createRigidBody(R.RigidBodyDesc.fixed());
    this.kerbHandles.clear();
    this.circuitKinds.clear();
    if (isCircuitMap(this.mapKind)) {
      this.groundHandle = -1;
      const g = this.geometry;
      const flags = R.TriMeshFlags.FIX_INTERNAL_EDGES;
      for (const m of g.surfaces) {
        const c = scene.createCollider(
          R.ColliderDesc.trimesh(m.positions, m.indices, flags),
          ground,
        );
        this.circuitKinds.set(c.handle, m.kind);
      }
      const t = scene.createCollider(
        R.ColliderDesc.trimesh(g.terrain.positions, g.terrain.indices, flags),
        ground,
      );
      this.circuitKinds.set(t.handle, "grass");
      for (const b of g.barriers) {
        scene.createCollider(
          R.ColliderDesc.cuboid(b.halfExtents[0], b.halfExtents[1], b.halfExtents[2])
            .setTranslation(b.center[0], b.center[1], b.center[2])
            .setRotation({ x: b.quat[0], y: b.quat[1], z: b.quat[2], w: b.quat[3] }),
          ground,
        );
      }
      scene.step();
      this.scene = scene;
      return;
    }
    this.groundHandle = scene.createCollider(
      R.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0),
      ground,
    ).handle;
    for (const o of OBSTACLES) {
      const q = obstacleQuaternion(o);
      const collider = scene.createCollider(
        R.ColliderDesc.cuboid(o.size[0] / 2, o.size[1] / 2, o.size[2] / 2)
          .setTranslation(o.position[0], o.position[1], o.position[2])
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
        ground,
      );
      if (o.label === "kerb") this.kerbHandles.add(collider.handle);
    }
    // Populate the query pipeline so the first wheel rays can hit.
    scene.step();
    this.scene = scene;
  }

  private rebuildRapierBody(): void {
    const R = this.rapier;
    const scene = this.scene;
    if (!R || !scene) return;
    this.host?.detach();
    if (this.body) scene.removeRigidBody(this.body);
    this.body = createChassisBody(R, scene, this.definition, { up: "y" });
    this.host = new RapierVehicle(R, this.world, this.vehicle, this.body, scene, {
      up: "y",
      // On the circuit the wheels touch the ground only: a ray landing on top
      // of a barrier block would lift the wheel 0.8 m in one step. The
      // chassis collider meets the barriers instead.
      filterPredicate: (collider) =>
        !isCircuitMap(this.mapKind) || this.circuitKinds.has(collider.handle),
      // Proving ground: the ground plane is whatever surface the sandbox
      // selected; the kerb obstacle is painted concrete; bumps and the ramp
      // are the reference. Circuit: the asphalt takes the selected surface,
      // the runoff its own; barriers are the reference.
      surfaceId: (collider) => {
        const kind = this.circuitKinds.get(collider.handle);
        if (kind !== undefined) {
          return kind === "asphalt"
            ? this.surfaceId
            : kind === "kerb"
              ? KERB_SURFACE
              : kind === "gravel"
                ? GRAVEL_SURFACE
                : GRASS_SURFACE;
        }
        return collider.handle === this.groundHandle
          ? this.surfaceId
          : this.kerbHandles.has(collider.handle)
            ? KERB_SURFACE
            : 0;
      },
    });
  }

  /**
   * Reset the car. On the circuit it goes back onto the centreline at the
   * nearest point, facing along the lap, and the lap no longer counts.
   */
  reset(): void {
    if (isCircuitMap(this.mapKind) && this.projector) {
      const proj = this.projector.project(this.currPose.x, -this.currPose.y);
      this.placeAt(poseAt(this.geometry.samples, proj.index));
      this.timer?.invalidate();
      this.projector.reset();
      this.wheelProjector?.reset();
      return;
    }
    this.world.resetVehicle(this.vehicle, 0, 0, 0);
    if (this.body) {
      this.body.setTranslation({ x: 0, y: this.definition.chassis.cgHeight, z: 0 }, true);
      this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      this.body.resetForces(true);
      this.body.resetTorques(true);
    }
    this.audio.setDefinition(this.definition);
    this.recorder.clear();
    this.syncPoses();
  }

  private readPose(out: SimSnapshot): void {
    out.x = this.read("PosX");
    out.y = this.read("PosY");
    out.z = this.read("PosZ");
    coreQuatToThree(
      [this.read("QuatX"), this.read("QuatY"), this.read("QuatZ"), this.read("QuatW")],
      out.quat,
    );
    out.yaw = this.read("Yaw");
    out.steer = this.read("SteerAngle");
    out.wheelAngle = this.read("SteeringWheelAngle");
    out.speed = this.read("Speed");
    WHEELS.forEach((w, i) => {
      out.wheelSteer[i] = this.read(`WheelSteer_${w}`);
      out.wheelTravel[i] = this.read(`SuspTravel_${w}`);
      out.wheelSpin[i] = this.read(`SpinAngle_${w}`);
      out.wheelContact[i] = this.read(`WheelContact_${w}`);
    });
  }

  private syncPoses(): void {
    this.readPose(this.currPose);
    copySnapshot(this.prevPose, this.currPose);
    this.timedX = this.currPose.x;
    this.timedY = this.currPose.y;
    this.sub = 0;
    this.alpha = 0;
  }

  /** Call once per animation frame. */
  frame(nowMs: number): void {
    this.syncLoop();
    // The fast loop's timer runs on the page clock, so its frames do too.
    const now = this.fastTimer !== undefined ? performance.now() : nowMs;
    this.advance(now);
    if (this.lastFrame === 0) this.lastFrame = now;
    const dt = Math.max(0, Math.min((now - this.lastFrame) / 1000, 0.25));
    this.lastFrame = now;
    this.alpha = Math.min(1, Math.max(0, this.accumulator / this.hostDt));
    this.audio.update(dt, this.readChannel, this.definition);
  }

  /** Start or stop the fast loop's timer to match `fastLoop` and the wheel. */
  private syncLoop(): void {
    const want = this.fastLoop && this.ffbSink?.connected === true;
    if (want === (this.fastTimer !== undefined)) return;
    if (want) {
      this.fastTimer = setInterval(() => {
        // A hidden tab's timers run about once a second: stop there, as the
        // animation frames do, and let the sink's watchdog zero the force.
        if (globalThis.document?.hidden) this.last = 0;
        else this.advance(performance.now());
      }, FAST_LOOP_TICK_MS);
    } else {
      clearInterval(this.fastTimer);
      this.fastTimer = undefined;
    }
    this.hostDt = want ? HOST_DT / FAST_LOOP_DIVISOR : HOST_DT;
    if (this.scene) this.scene.timestep = this.hostDt;
    // The two clocks differ, and a 60 Hz step may be part done.
    this.last = 0;
    this.lastFrame = 0;
    this.accumulator = 0;
    this.loopCountSince = 0;
    this.sub = 0;
    this.timedX = this.currPose.x;
    this.timedY = this.currPose.y;
  }

  /**
   * A manual that refuses a gear (ADR-0065) stays in the one it has. Forget the
   * request then, so the next press counts from the gear the car is in. An
   * H-shifter's lever asks again by itself for as long as it sits in the slot.
   */
  private followGear(asked: number): void {
    if (this.definition.drivetrain.transmission.mode !== "manual") return;
    const gear = this.read("Gear");
    if (gear === asked) return;
    for (const device of [this.keyboard, this.gamepad.gears, this.wheel]) device.gear = gear;
  }

  /** Take the host steps due at `nowMs`, and send the wheel its torque. */
  private advance(nowMs: number): void {
    if (this.last === 0) this.last = nowMs;
    // Clamp: never step backwards, and never try to catch up more than a
    // quarter second after a stall (tab switch, GC pause).
    const dt = Math.max(0, Math.min((nowMs - this.last) / 1000, 0.25));
    this.last = nowMs;
    this.accumulator += dt;
    this.stepsThisFrame = 0;
    this.syncGearbox();
    const hostDt = this.hostDt;
    const every = Math.round(HOST_DT / hostDt);
    let timed = false;
    while (this.accumulator >= hostDt) {
      const frame = this.pollInputs();
      this.world.setInput(this.vehicle, frame);
      copySnapshot(this.prevPose, this.currPose);
      const t0 = performance.now();
      if (this.host && this.scene) {
        this.host.beforeStep();
        this.world.step(hostDt);
        this.host.afterStep(hostDt);
        this.scene.step();
      } else {
        this.world.step(hostDt);
      }
      const cost = performance.now() - t0;
      this.followGear(frame.gear);
      if (this.read("Diverged") > this.divergedSeen) this.onDiverged();
      this.readPose(this.currPose);
      this.stepCostMs = this.stepCostMs === 0 ? cost : this.stepCostMs * 0.98 + cost * 0.02;
      // Lap timing, the ghost and the recorder keep their 60 Hz.
      if (++this.sub >= every) {
        this.sub = 0;
        timed = true;
        if (this.timer) this.stepCircuit();
        this.timedX = this.currPose.x;
        this.timedY = this.currPose.y;
        this.recorder.record(this.world.telemetryView(this.vehicle));
      }
      this.accumulator -= hostDt;
      this.stepsThisFrame++;
    }
    if (this.stepsThisFrame > 0) this.loopCount++;
    if (nowMs - this.loopCountSince >= 1000) {
      this.loopRate = Math.round((this.loopCount * 1000) / (nowMs - this.loopCountSince));
      this.loopCount = 0;
      this.loopCountSince = nowMs;
    }
    const sink = this.output;
    if (this.rumbling && sink !== this.rumbleSink) void this.rumbleSink.stop();
    this.rumbling = sink === this.rumbleSink;
    if (this.stepsThisFrame > 0 && sink?.connected) {
      const held = sink === this.ffbSink && this.forceHeld;
      const frame = held
        ? { torque: 0, damping: 0, friction: 0 }
        : ffbFrameFromTelemetry(
            this.readChannel,
            this.definition.steering,
            // The runaway guard watches the hand wheel; only a wheel has one.
            this.wheel.status.wheel ? this.wheel.status.wheelAngleDeg : undefined,
          );
      // A 4 ms step's mean torque is already finer than the wheel's report
      // rate, so the fast loop sends it as it is, not played out a step late.
      if (this.fastTimer !== undefined && "samples" in frame) delete frame.samples;
      void sink.update(frame, this.stepsThisFrame * hostDt);
      // The scaler runs before the sink's first await, so it is current.
      if (timed && sink.scaler) this.ffbTrace.push(sink.scaler, this.readChannel);
    }
  }

  /**
   * Whether the wheel gets no force: during its guided setup, and after it
   * on a wheel whose force direction is not known until
   * `directionChecked()` (ADR-0051).
   */
  get forceHeld(): boolean {
    const { profile, wheel } = this.wheel.status;
    if (profile !== this.directionFor) {
      this.directionFor = profile;
      this.awaitingDirection = needsDirectionCheck(profile, wheel?.id ?? "");
    }
    return this.wheelGuide || this.awaitingDirection;
  }

  /** The force has been seen to turn this wheel the way the car reads it. */
  directionChecked(): void {
    void this.forceHeld;
    this.awaitingDirection = false;
  }

  /** Where the force feedback goes: the wheel's sink, else the driving gamepad's rumble. */
  get output(): FfbSink | undefined {
    if (this.ffbSink?.connected) return this.ffbSink;
    if (this.rumble && this.padDriving && this.rumbleSink.connected) return this.rumbleSink;
    return this.ffbSink;
  }

  private readonly readChannel = (name: string): number => this.read(name);

  /**
   * The core has put the car back at rest at its last healthy pose. Say so,
   * with what went wrong and the last tuning edit (the usual cause); a
   * Rapier body still carries the bad motion, so reset it too.
   */
  private onDiverged(): void {
    const h = this.world.health(this.vehicle);
    this.divergedSeen = h.recoveries;
    const what = h.cause === "runaway" ? "ran away" : "went non-finite";
    const where = h.channel ? ` (${h.channel} ${what})` : ` (state ${what})`;
    const change = this.lastTuningChange ? ` · last tuning change: ${this.lastTuningChange}` : "";
    this.divergence = {
      text: `Simulation diverged and the car was reset${where}${change}`,
      atMs: performance.now(),
    };
    if (this.body) this.reset();
  }

  /**
   * One frame from the highest-priority active device: touch while a finger
   * is down, a known wheel when one is connected, a gamepad when it is
   * doing something, else the keyboard.
   */
  private pollInputs(): InputFrame {
    const keys = this.keyboard.update(this.hostDt);
    if (this.touch.active) {
      this.inputSource = "touch";
      this.padDriving = false;
      return this.touch.update(this.hostDt);
    }
    this.touch.update(this.hostDt);
    const wheel = this.wheelGuide ? undefined : this.wheel.poll();
    if (wheel) {
      this.inputSource = "wheel";
      this.padDriving = false;
      if (this.wheel.hShifter) {
        // Rolling forward, the gate's lockout: reverse is neutral.
        if (wheel.gear < 0 && this.read("Speed") > REVERSE_LOCKOUT_SPEED) wheel.gear = 0;
      } else if (keys.gear !== 0 && wheel.gear === 0) {
        // The keyboard can still shift alongside a wheel.
        wheel.gear = keys.gear;
      }
      return wheel;
    }
    this.gamepad.speed = this.read("Speed");
    const pad = this.gamepad.poll(this.hostDt);
    const padActive =
      pad !== undefined &&
      (pad.steer !== 0 || pad.throttle !== 0 || pad.brake !== 0 || pad.handbrake !== 0);
    if (padActive) {
      this.inputSource = "gamepad";
      this.padDriving = true;
      return pad;
    }
    this.inputSource = "keyboard";
    if (keys.steer !== 0 || keys.throttle !== 0 || keys.brake !== 0 || keys.handbrake !== 0) {
      this.padDriving = false;
    }
    return keys;
  }

  /** Route touch pointers on the canvas to the on-screen controls. */
  attachTouch(canvas: HTMLCanvasElement): () => void {
    const pos = (e: PointerEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    const down = (e: PointerEvent): void => {
      if (e.pointerType !== "touch") return;
      e.preventDefault();
      this.touch.pointerDown(e.pointerId, ...pos(e));
    };
    const move = (e: PointerEvent): void => {
      if (e.pointerType !== "touch") return;
      this.touch.pointerMove(e.pointerId, ...pos(e));
    };
    const up = (e: PointerEvent): void => {
      if (e.pointerType !== "touch") return;
      this.touch.pointerUp(e.pointerId);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }

  /** Turn an assist on or off on the running car (live definition swap). */
  setAssist(
    name: "abs" | "tractionControl" | "stabilityControl" | "steeringAssist",
    enabled: boolean,
  ): void {
    const a = this.definition.assists;
    this.definition.assists = { ...a, [name]: { ...a[name], enabled } };
    if (name === "steeringAssist") this.speedSensitiveSteering = enabled;
    this.world.setDefinition(this.vehicle, this.definition);
  }

  /** Render pose, interpolated between the last two sim steps. */
  snapshot(out: SimSnapshot): SimSnapshot {
    const a = this.alpha;
    const p = this.prevPose;
    const c = this.currPose;
    out.x = p.x + (c.x - p.x) * a;
    out.y = p.y + (c.y - p.y) * a;
    out.z = p.z + (c.z - p.z) * a;
    // Normalised lerp of the quaternions; the step-to-step rotation is small.
    let dot = 0;
    for (let i = 0; i < 4; i++) dot += p.quat[i]! * c.quat[i]!;
    const s = dot < 0 ? -1 : 1;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const v = p.quat[i]! * (1 - a) + s * c.quat[i]! * a;
      out.quat[i] = v;
      n += v * v;
    }
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < 4; i++) out.quat[i] = out.quat[i]! / n;
    out.yaw = p.yaw + wrapAngle(c.yaw - p.yaw) * a;
    out.steer = p.steer + (c.steer - p.steer) * a;
    out.wheelAngle = p.wheelAngle + (c.wheelAngle - p.wheelAngle) * a;
    out.speed = c.speed;
    for (let i = 0; i < 4; i++) {
      out.wheelSteer[i] = p.wheelSteer[i]! + (c.wheelSteer[i]! - p.wheelSteer[i]!) * a;
      out.wheelTravel[i] = p.wheelTravel[i]! + (c.wheelTravel[i]! - p.wheelTravel[i]!) * a;
      out.wheelSpin[i] = p.wheelSpin[i]! + wrapAngle(c.wheelSpin[i]! - p.wheelSpin[i]!) * a;
      out.wheelContact[i] = c.wheelContact[i]!;
    }
    return out;
  }

  dispose(): void {
    this.audio.dispose();
    void this.rumbleSink.stop();
    clearInterval(this.fastTimer);
    this.detach?.();
    this.host?.detach();
    this.scene?.free();
    this.world?.free();
  }
}

function copySnapshot(dst: SimSnapshot, src: SimSnapshot): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
  dst.yaw = src.yaw;
  dst.steer = src.steer;
  dst.wheelAngle = src.wheelAngle;
  dst.speed = src.speed;
  for (let i = 0; i < 4; i++) {
    dst.quat[i] = src.quat[i]!;
    dst.wheelSteer[i] = src.wheelSteer[i]!;
    dst.wheelTravel[i] = src.wheelTravel[i]!;
    dst.wheelSpin[i] = src.wheelSpin[i]!;
    dst.wheelContact[i] = src.wheelContact[i]!;
  }
}

/** The power unit kind of a definition, `"direct"` when it has none. */
export function powerUnitKind(def: VehicleDefinition | undefined): string {
  return def?.drivetrain?.powerUnit?.kind ?? "direct";
}

export { presetIds };
export type { PresetId };
