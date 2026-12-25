import { useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import {
  BufferAttribute,
  BufferGeometry,
  Euler,
  Quaternion,
  Vector3,
  type DirectionalLight,
  type Group,
  type Material,
  type Mesh,
  type PerspectiveCamera,
} from "three";
import type { GhostPose } from "@skidpad/replay";
import type { SurfaceId } from "@skidpad/presets";
import {
  circuitGeometryOnce,
  isCircuitMap,
  emptySnapshot,
  type MapKind,
  type Sim,
  type SimSnapshot,
} from "./sim.js";
import { CircuitScene } from "./circuit/CircuitScene.js";
import { OBSTACLES, obstacleQuaternion, trackRibbon } from "./track.js";
import { VehicleModel } from "./models/VehicleModel.js";
import { VehicleWheel } from "./models/Wheel.js";
import { Cockpit } from "./models/Cockpit.js";
import { cockpitLayout, modelDimensions, tireRadius } from "./models/cabin.js";
import { InteriorView } from "./models/parts.js";
import { WHEEL_STYLES } from "./models/types.js";
import { ProvingGround } from "./ProvingGround.js";

export type CameraView = "chase" | "offsetChase" | "frontQuarter" | "cockpit";

/** Vertical field of view of the outside cameras, degrees. */
const CHASE_FOV = 60;
/** Near clip planes: the cockpit view needs the rim and pillars a few centimetres away. */
const CHASE_NEAR = 0.5;
const COCKPIT_NEAR = 0.04;

const CAMERA_OFFSETS: Record<
  Exclude<CameraView, "cockpit">,
  { back: number; side: number; ahead: number }
> = {
  chase: { back: 8, side: 0, ahead: 3 },
  offsetChase: { back: 6.8, side: 1.5, ahead: 2 },
  frontQuarter: { back: -5.5, side: 3.8, ahead: 0 },
};

/**
 * Coordinate mapping: the core is ISO (x forward, y left, z up). Three.js is
 * y up. We map core (x, y, z) → three (x, z, −y) so +y (left) becomes −z.
 * The car's meshes are laid out in core body coordinates mapped the same
 * way, and the group takes the body quaternion converted in `sim.ts`.
 */
function Car({
  sim,
  primitives,
  cameraView,
  cockpitFov,
}: {
  sim: Sim;
  primitives: boolean;
  cameraView: CameraView;
  cockpitFov: number;
}) {
  const group = useRef<Group>(null);
  const snap = useRef<SimSnapshot>(emptySnapshot());
  const wheelGroups = useRef<(Group | null)[]>([null, null, null, null]);
  const spinGroups = useRef<(Group | null)[]>([null, null, null, null]);
  const detailed = !primitives;
  const wheels = WHEEL_STYLES[sim.presetId];
  const light = useRef<DirectionalLight>(null);
  const previousView = useRef(cameraView);
  const def = sim.definition;
  const a = def.chassis.cgToFrontAxle;
  const b = def.chassis.wheelbase - a;
  // Each axle's own track, or the chassis track when it sets none.
  const halfTrack = (axle: number) => (def.axles[axle]!.trackWidth || def.chassis.trackWidth) / 2;
  const halfF = halfTrack(0);
  const halfR = halfTrack(1);
  const h = def.chassis.cgHeight;
  const rF = tireRadius(def.axles[0]!.tire);
  const rR = tireRadius(def.axles[1]!.tire);
  const length = def.chassis.wheelbase * 1.5;
  const width = 2 * Math.max(halfF, halfR) * 1.05;
  // Wheel hub positions in core body coordinates at static ride height.
  const hubs: Array<[number, number, number, number]> = [
    [a, halfF, rF - h, rF],
    [a, -halfF, rF - h, rF],
    [-b, halfR, rR - h, rR],
    [-b, -halfR, rR - h, rR],
  ];
  const dimensions = modelDimensions(def, sim.presetId);
  const cockpit = cameraView === "cockpit";
  // Eye point in the vehicle group's frame (the model sits h below the CG),
  // and the camera's rotation in that frame: look along +X, a little down.
  const layout = cockpitLayout(sim.presetId, dimensions);
  const eye = useMemo(
    () => new Vector3(layout.eye[0], layout.eye[1] - h, layout.eye[2]),
    [layout.eye[0], layout.eye[1], layout.eye[2], h],
  );
  const eyeTurn = useMemo(
    () => new Quaternion().setFromEuler(new Euler(-layout.pitch, -Math.PI / 2, 0, "YXZ")),
    [layout.pitch],
  );

  useFrame((state, delta) => {
    sim.frame(state.clock.elapsedTime * 1000);
    const s = sim.snapshot(snap.current);
    const g = group.current;
    if (g) {
      g.position.set(s.x, s.z, -s.y);
      g.quaternion.set(s.quat[0], s.quat[1], s.quat[2], s.quat[3]);
    }
    for (let i = 0; i < 4; i++) {
      const wg = wheelGroups.current[i];
      const hub = hubs[i]!;
      if (wg) {
        // Suspension travel moves the hub up the body's z (three y) axis.
        wg.position.set(hub[0], hub[2] + s.wheelTravel[i]!, -hub[1]);
        wg.rotation.y = s.wheelSteer[i]!;
      }
      const wheel = spinGroups.current[i];
      // Rotate the tire, rim and spokes together about the world-mapped axle.
      if (wheel) wheel.rotation.z = -s.wheelSpin[i]!;
    }
    const cam = state.camera as PerspectiveCamera;
    const fov = cockpit ? cockpitFov : CHASE_FOV;
    const near = cockpit ? COCKPIT_NEAR : CHASE_NEAR;
    if (cam.fov !== fov || cam.near !== near) {
      cam.fov = fov;
      cam.near = near;
      cam.updateProjectionMatrix();
    }
    if (cockpit && g) {
      // Cockpit camera: rigidly at the driver's eyes, so it rolls, pitches
      // and heaves with the body exactly as the sim moves it.
      g.updateMatrixWorld();
      cam.position.copy(eye).applyMatrix4(g.matrixWorld);
      cam.quaternion.copy(g.quaternion).multiply(eyeTurn);
      previousView.current = cameraView;
    }
    // Chase camera: frame-rate independent follow with a gain high enough
    // that the car stays framed at speed, looking a little ahead of it.
    const dt = delta || 1 / 60;
    const { back, side, ahead } = CAMERA_OFFSETS[cockpit ? "chase" : cameraView];
    // Inspection framing fits the kart and pickup; driving views keep their offsets.
    const framing =
      cameraView === "frontQuarter"
        ? Math.max(0.5, Math.min(1.3, def.chassis.wheelbase / 2.55))
        : 1;
    const tx = s.x + (-Math.cos(s.yaw) * back + Math.sin(s.yaw) * side) * framing;
    const tz = -s.y + (Math.sin(s.yaw) * back + Math.cos(s.yaw) * side) * framing;
    const k = 1 - Math.exp(-10 * dt);
    // Switching sides snaps the camera so it does not fly through the cabin.
    const blend = previousView.current === cameraView ? k : 1;
    previousView.current = cameraView;
    if (!cockpit) {
      cam.position.lerp({ x: tx, y: s.z + 2.6 * framing, z: tz } as never, blend);
      cam.lookAt(s.x + Math.cos(s.yaw) * ahead, s.z, -s.y - Math.sin(s.yaw) * ahead);
    }
    // The shadow-casting light follows the car so its shadow frustum never
    // runs out; a fixed light would pop shadows a few metres from the origin.
    const l = light.current;
    if (l) {
      l.position.set(s.x + 30, s.z + 50, -s.y + 20);
      l.target.position.set(s.x, s.z, -s.y);
      l.target.updateMatrixWorld();
    }
    if (debug) {
      debug.push(performance.now(), s.x, s.y, cam.position.x, cam.position.z);
    }
  }, -1); // Publish the snapshot before animated model details consume it.

  return (
    <>
      <directionalLight
        ref={light}
        position={[30, 50, 20]}
        intensity={2.0}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-25}
        shadow-camera-right={25}
        shadow-camera-top={25}
        shadow-camera-bottom={-25}
        shadow-camera-near={1}
        shadow-camera-far={150}
        shadow-bias={-0.0005}
      />
      <group ref={group} name="vehicle">
        {detailed ? (
          <group position={[0, -h, 0]}>
            <InteriorView.Provider value={cockpit}>
              <VehicleModel preset={sim.presetId} dimensions={dimensions} snapshot={snap} />
              {cockpit && <Cockpit preset={sim.presetId} d={dimensions} snapshot={snap} />}
            </InteriorView.Provider>
          </group>
        ) : (
          <>
            {/* Body and cabin, in core body coordinates mapped to three. */}
            <mesh position={[(a - b) / 2 + 0.1, rF + 0.35 - h, 0]} castShadow>
              <boxGeometry args={[length, 0.6, width]} />
              <meshStandardMaterial color="#d84a3a" metalness={0.3} roughness={0.5} />
            </mesh>
            <mesh position={[(a - b) / 2 - 0.3, rF + 0.95 - h, 0]} castShadow>
              <boxGeometry args={[length * 0.5, 0.5, width * 0.8]} />
              <meshStandardMaterial color="#3a3f4a" roughness={0.3} />
            </mesh>
          </>
        )}
        {hubs.map((hub, i) => (
          <group
            key={i}
            name={`wheel-hub-${i}`}
            ref={(el) => {
              wheelGroups.current[i] = el;
            }}
            position={[hub[0], hub[2], -hub[1]]}
          >
            <group
              ref={(el) => {
                spinGroups.current[i] = el;
              }}
            >
              {detailed ? (
                <VehicleWheel
                  radius={hub[3]}
                  width={wheels.widths[i < 2 ? 0 : 1]}
                  style={wheels.style}
                  side={i % 2 === 0 ? -1 : 1}
                />
              ) : (
                <>
                  <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
                    <cylinderGeometry args={[hub[3], hub[3], 0.22, 24]} />
                    <meshStandardMaterial color="#1c1f26" roughness={0.9} />
                  </mesh>
                  <mesh position={[0, 0, i % 2 === 0 ? -0.12 : 0.12]}>
                    <boxGeometry args={[hub[3] * 1.4, 0.06, 0.02]} />
                    <meshStandardMaterial color="#9aa4b5" />
                  </mesh>
                </>
              )}
            </group>
          </group>
        ))}
      </group>
    </>
  );
}

/**
 * The best lap's ghost: the same preset's model, translucent, posed from
 * the stored ghost at the current lap time. Wheels are drawn but not
 * animated; a ghost carries the body pose only.
 */
function GhostCar({ sim }: { sim: Sim }) {
  const group = useRef<Group>(null);
  const pose = useRef<GhostPose>({
    t: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    steer: 0,
    speed: 0,
  });
  const quat = useRef<[number, number, number, number]>([0, 0, 0, 1]);
  const snap = useRef<SimSnapshot>(emptySnapshot());
  const def = sim.definition;
  const a = def.chassis.cgToFrontAxle;
  const b = def.chassis.wheelbase - a;
  const halfTrack = (axle: number) => (def.axles[axle]!.trackWidth || def.chassis.trackWidth) / 2;
  const halfF = halfTrack(0);
  const halfR = halfTrack(1);
  const h = def.chassis.cgHeight;
  const rF = tireRadius(def.axles[0]!.tire);
  const rR = tireRadius(def.axles[1]!.tire);
  const wheels = WHEEL_STYLES[sim.presetId];
  const hubs: Array<[number, number, number, number]> = [
    [a, halfF, rF - h, rF],
    [a, -halfF, rF - h, rF],
    [-b, halfR, rR - h, rR],
    [-b, -halfR, rR - h, rR],
  ];
  // Make every material see-through, on copies so the real car keeps its own.
  useLayoutEffect(() => {
    group.current?.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      const swap = (m: Material) => {
        const c = m.clone();
        c.transparent = true;
        c.opacity = 0.32;
        c.depthWrite = false;
        return c;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
      mesh.castShadow = false;
    });
  }, []);
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    const p = sim.ghostPose(pose.current);
    g.visible = p !== null;
    if (!p) return;
    g.position.set(p.x, p.z, -p.y);
    const q = sim.ghostQuat(p, quat.current);
    g.quaternion.set(q[0], q[1], q[2], q[3]);
    snap.current.steer = p.steer;
    snap.current.speed = p.speed;
  });
  return (
    <group ref={group} name="ghost" visible={false}>
      <group position={[0, -h, 0]}>
        <VehicleModel
          preset={sim.presetId}
          dimensions={{
            frontAxle: a,
            rearAxle: -b,
            frontHalfTrack: halfF,
            rearHalfTrack: halfR,
            halfWidth: Math.max(halfF + wheels.widths[0] / 2, halfR + wheels.widths[1] / 2) - 0.01,
            frontRadius: rF,
            rearRadius: rR,
          }}
          snapshot={snap}
        />
      </group>
      {hubs.map((hub, i) => (
        <group key={i} position={[hub[0], hub[2], -hub[1]]}>
          <VehicleWheel
            radius={hub[3]}
            width={wheels.widths[i < 2 ? 0 : 1]}
            style={wheels.style}
            side={i % 2 === 0 ? -1 : 1}
          />
        </group>
      ))}
    </group>
  );
}

/** Per-frame samples for the smoothness check, enabled with `?debug`. */
const debug: number[] | null =
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("debug")
    ? ((window as unknown as { __skidpadFrames: number[] }).__skidpadFrames = [])
    : null;

const CAMERA = {
  position: [-8, 3, 0] as [number, number, number],
  fov: CHASE_FOV,
  near: CHASE_NEAR,
  far: 3000,
};
const GL = { preserveDrawingBuffer: true };

function Track() {
  const { ribbon, left, right } = useMemo(() => {
    const r = trackRibbon();
    const ribbon = new BufferGeometry();
    ribbon.setAttribute("position", new BufferAttribute(r.positions, 3));
    ribbon.setIndex(new BufferAttribute(r.index, 1));
    ribbon.computeVertexNormals();
    const left = new BufferGeometry();
    left.setAttribute("position", new BufferAttribute(r.left, 3));
    const right = new BufferGeometry();
    right.setAttribute("position", new BufferAttribute(r.right, 3));
    return { ribbon, left, right };
  }, []);
  return (
    <>
      <mesh geometry={ribbon} receiveShadow>
        <meshStandardMaterial color="#2b303b" roughness={0.95} />
      </mesh>
      <lineLoop geometry={left}>
        <lineBasicMaterial color="#e8ecf1" />
      </lineLoop>
      <lineLoop geometry={right}>
        <lineBasicMaterial color="#e8ecf1" />
      </lineLoop>
    </>
  );
}

function Obstacles({ active }: { active: boolean }) {
  return (
    <>
      {OBSTACLES.map((o, i) => {
        const q = obstacleQuaternion(o);
        return (
          <mesh
            key={i}
            position={o.position}
            quaternion={[q.x, q.y, q.z, q.w]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={o.size} />
            <meshStandardMaterial
              color={o.color}
              transparent={!active}
              opacity={active ? 1 : 0.25}
              roughness={0.8}
            />
          </mesh>
        );
      })}
    </>
  );
}

/** Ground plane colour hinting at the selected surface. */
const GROUND_COLORS: Record<SurfaceId, string> = {
  asphaltDry: "#454c5c",
  concrete: "#5b606a",
  asphaltWet: "#343f52",
  cobbles: "#5a5147",
  gravel: "#6e6150",
  dirt: "#5f4a37",
  grass: "#3d5a34",
  sand: "#9a8961",
  snow: "#d7dde6",
  ice: "#a7c6dc",
  kerb: "#6a6a6a",
  grassWet: "#2f4a2a",
  kerbWet: "#555a60",
};

function Ground({ surface }: { surface: SurfaceId }) {
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[2000, 2000]} />
        <meshStandardMaterial
          color={GROUND_COLORS[surface] ?? GROUND_COLORS.asphaltDry}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      <gridHelper args={[2000, 400, "#8f9ab3", "#5e6778"]} position={[0, 0.02, 0]} />
      {/* A 40 m skidpad circle, matching the understeer validation radius. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, -40]}>
        <ringGeometry args={[39.5, 40.5, 128]} />
        <meshBasicMaterial color="#7c8aa5" />
      </mesh>
    </>
  );
}

export function Scene({
  sim,
  hostKind,
  mapKind,
  surface,
  revision,
  primitives,
  cameraView,
  cockpitFov,
  canvasRef,
}: {
  sim: Sim;
  hostKind: string;
  mapKind: MapKind;
  /** The selected ground surface, for the ground colour. */
  surface: SurfaceId;
  /** Bumped when the definition changed, so the car's geometry is rebuilt. */
  revision: number;
  primitives: boolean;
  cameraView: CameraView;
  /** Vertical field of view in the cockpit view, degrees. */
  cockpitFov: number;
  canvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
}) {
  return (
    <Canvas
      shadows
      camera={CAMERA}
      gl={GL}
      onCreated={({ gl }) => {
        canvasRef.current = gl.domElement;
      }}
    >
      {isCircuitMap(mapKind) ? (
        <>
          <color attach="background" args={["#8fa9c4"]} />
          <fog attach="fog" args={["#8fa9c4", 250, 1400]} />
          <hemisphereLight args={["#e6efff", "#4a5a3c", 1.5]} />
          <CircuitScene key={mapKind} geometry={circuitGeometryOnce(mapKind)} />
          <GhostCar key={`ghost:${sim.presetId}:${revision}`} sim={sim} />
        </>
      ) : (
        <>
          <color attach="background" args={["#10131a"]} />
          <fog attach="fog" args={["#10131a", 80, 400]} />
          <hemisphereLight args={["#dde6ff", "#3a3f4c", 1.4]} />
          <Ground surface={surface} />
          <Track />
          <Obstacles active={hostKind === "rapier"} />
          {!primitives && <ProvingGround active={hostKind === "rapier"} />}
        </>
      )}
      <Car
        key={`${sim.presetId}:${revision}`}
        sim={sim}
        primitives={primitives}
        cameraView={cameraView}
        cockpitFov={cockpitFov}
      />
    </Canvas>
  );
}
