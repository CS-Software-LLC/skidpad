// Cars from figures (ADR-0047): a full definition from the numbers on a
// spec sheet, by scaling the class preset. Ported from Contact Patch
// (ADR-0008, Figures.cpp), Colin's own C++ port of this engine. Every
// scaled value is the preset's value times ratios of figures to the class's
// own figures, so the class's figures give back the preset exactly
// (x / x is exactly one in IEEE 754 arithmetic).
import {
  axleTrack,
  dragLimitedTopSpeed,
  peakPower,
  sprungCornerMass,
  staticWheelLoad,
  stiffestModeFrequency,
  tirePeakFrictionLong,
  tireRadius,
  type FeelTireParams,
  type PartialVehicleDefinition,
  type TransmissionMode,
  type VehicleDefinition,
} from "@skidpad/core";
import { presets, type PresetId } from "./index.js";

/** Which axles drive. */
export type DriveLayout = "frontWheelDrive" | "rearWheelDrive" | "allWheelDrive";

/**
 * A tire set: the feel-tire parameters of one class preset, adapted to the
 * car's loads and wheel size.
 */
export type TireType =
  /** The hatchback's. */
  | "road"
  /** The sports car's staggered set. */
  | "sport"
  /** The open-wheeler's. */
  | "semiSlick"
  /** The pickup's. */
  | "offRoad"
  /** The kart's. */
  | "kartSlick";

export const DRIVE_LAYOUTS: readonly DriveLayout[] = [
  "frontWheelDrive",
  "rearWheelDrive",
  "allWheelDrive",
];
export const TIRE_TYPES: readonly TireType[] = [
  "road",
  "sport",
  "semiSlick",
  "offRoad",
  "kartSlick",
];

/**
 * The figures on a spec sheet. SI units. {@link classFigures} gives each
 * class's own; {@link classFigureLimits} the range each may take.
 */
export interface VehicleFigures {
  /** Total mass, unsprung included, kg. Scales springs, dampers, bars, brakes, tire loads and inertias with it. */
  mass: number;
  /** Static share of weight on the front axle, 0 to 1. Moves the centre of mass along the wheelbase. */
  frontWeightShare: number;
  /** m. Sets the axle positions. */
  wheelbase: number;
  /** Track width, both axles, m. Wider: less load transfer, more roll stiffness from the same springs. */
  trackWidth: number;
  /** Body bounding box (from the mesh), m. Height scales the centre-of-mass height; all three scale the inertias and the frontal area. */
  bodyLength: number;
  bodyWidth: number;
  bodyHeight: number;
  /** Peak power of the engine or motor, W. */
  peakPower: number;
  /** Engine speed of peak power, rpm; combustion only, ignored for electric. Stretches the torque curve, idle and redline with it. */
  peakPowerRpm: number;
  drive: DriveLayout;
  gearbox: TransmissionMode;
  tires: TireType;
  /** Unloaded tire radius per axle (from the mesh), m. Sets the gearing with the top speed, the brake torque and the wheel inertia. */
  frontWheelRadius: number;
  rearWheelRadius: number;
  /** Frontal area, m². 0: the class's area scaled by body width × height. */
  frontalArea: number;
}

/** The numeric figures, the ones with a range. */
export type NumericFigure = Exclude<keyof VehicleFigures, "drive" | "gearbox" | "tires">;

export const NUMERIC_FIGURES: readonly NumericFigure[] = [
  "mass",
  "frontWeightShare",
  "wheelbase",
  "trackWidth",
  "bodyLength",
  "bodyWidth",
  "bodyHeight",
  "peakPower",
  "peakPowerRpm",
  "frontWheelRadius",
  "rearWheelRadius",
  "frontalArea",
];

/** Inclusive `[min, max]` of each figure for a class, and the choices it offers. */
export type FigureLimits = Record<NumericFigure, [number, number]> & {
  drive: DriveLayout[];
  tires: TireType[];
};

/** Anything that completes a partial definition: a `Skidpad` from `@skidpad/core`. */
export interface DefinitionCompleter {
  completeDefinition(def: PartialVehicleDefinition): VehicleDefinition;
}

// ------------------------------------------------------- class data --

/**
 * Body box per class, m [ILLUSTRATIVE]: the presets have no body. Typical
 * outside dimensions for each class from manufacturers' specification
 * sheets (sports two-seater, B/C-segment hatchback, mid-size electric
 * crossover, single-seat formula car, rental kart without driver,
 * full-size crew-cab pickup). Same values as Contact Patch.
 */
const CLASS_BODY: Record<PresetId, [number, number, number]> = {
  sportsRwd: [4.3, 1.85, 1.25],
  hatchbackFwd: [4.1, 1.78, 1.45],
  crossoverEv: [4.6, 1.9, 1.62],
  openWheeler: [4.2, 1.75, 0.95],
  kart: [1.8, 1.35, 0.6],
  pickup4x4: [5.4, 2.0, 1.85],
};

/** The tire set each class fits. */
const OWN_TIRES: Record<PresetId, TireType> = {
  sportsRwd: "sport",
  hatchbackFwd: "road",
  crossoverEv: "road",
  openWheeler: "semiSlick",
  kart: "kartSlick",
  pickup4x4: "offRoad",
};

/** The class whose tires each set is. */
const TIRE_SOURCE: Record<TireType, PresetId> = {
  road: "hatchbackFwd",
  sport: "sportsRwd",
  semiSlick: "openWheeler",
  offRoad: "pickup4x4",
  kartSlick: "kart",
};

/** The drive layouts and tire sets each class offers. */
const CLASS_CHOICES: Record<PresetId, { drive: DriveLayout[]; tires: TireType[] }> = {
  sportsRwd: { drive: [...DRIVE_LAYOUTS], tires: ["road", "sport", "semiSlick"] },
  hatchbackFwd: { drive: [...DRIVE_LAYOUTS], tires: ["road", "sport"] },
  crossoverEv: { drive: [...DRIVE_LAYOUTS], tires: ["road", "sport", "offRoad"] },
  openWheeler: { drive: ["rearWheelDrive"], tires: ["semiSlick", "sport"] },
  // A kart's live rear axle is its only drive and its tires are its own.
  kart: { drive: ["rearWheelDrive"], tires: ["kartSlick"] },
  pickup4x4: { drive: ["rearWheelDrive", "allWheelDrive"], tires: ["road", "offRoad"] },
};

const completed = new WeakMap<DefinitionCompleter, Map<PresetId, VehicleDefinition>>();

/** The class preset, completed by the core (cached per completer). */
function classDefinition(sp: DefinitionCompleter, id: PresetId): VehicleDefinition {
  let byId = completed.get(sp);
  if (!byId) {
    byId = new Map();
    completed.set(sp, byId);
  }
  let d = byId.get(id);
  if (!d) {
    d = sp.completeDefinition(structuredClone(presets[id]));
    for (const axle of d.axles) {
      if (axle.tire.model !== "feel")
        throw new Error(`preset ${id} has a tire other than the feel tire`);
    }
    byId.set(id, d);
  }
  return structuredClone(d);
}

function layoutOf(d: VehicleDefinition): DriveLayout {
  if (d.axles[0]!.driven && d.axles[1]!.driven) return "allWheelDrive";
  return d.axles[0]!.driven ? "frontWheelDrive" : "rearWheelDrive";
}

/** A feel tire with every field given, as a completed definition has it. */
type CompleteFeelTire = Required<FeelTireParams>;

function feel(d: VehicleDefinition, axle: number): CompleteFeelTire {
  return d.axles[axle]!.tire as CompleteFeelTire;
}

/** Redline of the power unit, rad/s (the direct drive's top carrier speed). */
function redline(d: VehicleDefinition): number {
  const pu = d.drivetrain.powerUnit;
  const rpmToRad = (2 * Math.PI) / 60;
  switch (pu.kind) {
    case "combustion":
      return (pu.redlineRpm ?? 0) * rpmToRad;
    case "electric":
      return (pu.maxRpm ?? 0) * rpmToRad;
    case "direct":
      return pu.maxWheelSpeed ?? 0;
  }
}

// ---------------------------------------------------------- figures --

/** A class's own figures: from its preset, with the body box an illustrative size for the class. */
export function classFigures(sp: DefinitionCompleter, id: PresetId): VehicleFigures {
  const d = classDefinition(sp, id);
  const [bodyLength, bodyWidth, bodyHeight] = CLASS_BODY[id];
  const power = peakPower(d.drivetrain.powerUnit);
  return {
    mass: d.chassis.mass,
    frontWeightShare: (d.chassis.wheelbase - d.chassis.cgToFrontAxle) / d.chassis.wheelbase,
    wheelbase: d.chassis.wheelbase,
    trackWidth: d.chassis.trackWidth,
    bodyLength,
    bodyWidth,
    bodyHeight,
    peakPower: power.power,
    peakPowerRpm: power.rpm,
    drive: layoutOf(d),
    gearbox: d.drivetrain.transmission.mode,
    tires: OWN_TIRES[id],
    frontWheelRadius: tireRadius(d.axles[0]!),
    rearWheelRadius: tireRadius(d.axles[1]!),
    frontalArea: 0,
  };
}

/**
 * The range of each figure for a class, inclusive, and the choices it
 * offers. Bands around the class's own figures [DERIVED]: wide enough for
 * the cars of the class, narrow enough that the class's tuning still fits.
 * Outside them, pick another class. `frontalArea` 0 is always allowed.
 */
export function classFigureLimits(sp: DefinitionCompleter, id: PresetId): FigureLimits {
  const f = classFigures(sp, id);
  const area = classDefinition(sp, id).aero.frontalArea;
  const band = (v: number, lo: number, hi: number): [number, number] => [lo * v, hi * v];
  return {
    mass: band(f.mass, 0.85, 1.2),
    frontWeightShare: [
      Math.max(0.3, f.frontWeightShare - 0.06),
      Math.min(0.7, f.frontWeightShare + 0.06),
    ],
    wheelbase: band(f.wheelbase, 0.9, 1.1),
    trackWidth: band(f.trackWidth, 0.93, 1.07),
    bodyLength: band(f.bodyLength, 0.9, 1.1),
    bodyWidth: band(f.bodyWidth, 0.9, 1.1),
    bodyHeight: band(f.bodyHeight, 0.9, 1.1),
    peakPower: band(f.peakPower, 0.6, 1.5),
    peakPowerRpm: band(f.peakPowerRpm, 0.85, 1.15),
    frontWheelRadius: band(f.frontWheelRadius, 0.9, 1.1),
    rearWheelRadius: band(f.rearWheelRadius, 0.9, 1.1),
    frontalArea: band(area, 0.8, 1.25),
    drive: [...CLASS_CHOICES[id].drive],
    tires: [...CLASS_CHOICES[id].tires],
  };
}

function inside(v: number, [lo, hi]: [number, number]): boolean {
  return Number.isFinite(v) && v >= lo && v <= hi;
}

/** Problems with a set of figures for a class: each one non-finite or outside the class's limits. Empty when fine. */
export function validateFigures(
  sp: DefinitionCompleter,
  id: PresetId,
  figures: VehicleFigures,
): string[] {
  const lim = classFigureLimits(sp, id);
  const errors: string[] = [];
  const electric = classDefinition(sp, id).drivetrain.powerUnit.kind !== "combustion";
  for (const key of NUMERIC_FIGURES) {
    if (key === "peakPowerRpm" && electric) continue;
    const v = figures[key];
    if (key === "frontalArea" && v === 0) continue;
    if (!inside(v, lim[key])) {
      const [lo, hi] = lim[key];
      errors.push(
        `${key} must be between ${lo.toPrecision(4)} and ${hi.toPrecision(4)} for ${id} (got ${String(v)})`,
      );
    }
  }
  if (!lim.drive.includes(figures.drive))
    errors.push(`${id} does not offer ${String(figures.drive)}`);
  if (!lim.tires.includes(figures.tires))
    errors.push(`${id} does not offer the ${String(figures.tires)} tires`);
  if (figures.gearbox !== "automatic" && figures.gearbox !== "manual")
    errors.push(`gearbox must be automatic or manual (got ${String(figures.gearbox)})`);
  return errors;
}

/** The figures clamped to the class's limits; a non-finite figure or a choice the class does not offer takes the class's own. */
export function clampFigures(
  sp: DefinitionCompleter,
  id: PresetId,
  figures: VehicleFigures,
): VehicleFigures {
  const own = classFigures(sp, id);
  const lim = classFigureLimits(sp, id);
  const out: VehicleFigures = { ...figures };
  for (const key of NUMERIC_FIGURES) {
    const v = figures[key];
    const [lo, hi] = lim[key];
    if (key === "frontalArea")
      out[key] = v === 0 ? 0 : Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0;
    else out[key] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : own[key];
  }
  if (!lim.drive.includes(figures.drive)) out.drive = own.drive;
  if (!lim.tires.includes(figures.tires)) out.tires = own.tires;
  if (figures.gearbox !== "automatic" && figures.gearbox !== "manual") out.gearbox = own.gearbox;
  return out;
}

/**
 * A complete definition from a spec sheet's figures: the class preset
 * scaled to them, after {@link clampFigures}. The class's own figures give
 * back the class preset's physics exactly. Check the result with
 * `checkSetup` from `@skidpad/core`.
 *
 * ```ts
 * const sp = await init();
 * const figures = { ...classFigures(sp, "hatchbackFwd"), mass: 1310, peakPower: 110e3 };
 * const def = fromFigures(sp, "hatchbackFwd", figures);
 * ```
 */
export function fromFigures(
  sp: DefinitionCompleter,
  id: PresetId,
  figures: VehicleFigures,
): VehicleDefinition {
  const ref = classDefinition(sp, id);
  const rf = classFigures(sp, id);
  const f = clampFigures(sp, id, figures);
  const d = classDefinition(sp, id);

  // ---- Chassis.
  const massRatio = f.mass / rf.mass;
  const heightRatio = f.bodyHeight / rf.bodyHeight;
  const wheelbaseRatio = f.wheelbase / rf.wheelbase;
  const ch = d.chassis;
  const rc = ref.chassis;
  ch.mass = rc.mass * massRatio;
  ch.wheelbase = rc.wheelbase * wheelbaseRatio;
  // Centre of mass from the weight share (statics: W_f L = W b, so the
  // distance behind the front axle is (1 − share) L).
  ch.cgToFrontAxle =
    rc.cgToFrontAxle * wheelbaseRatio * ((1 - f.frontWeightShare) / (1 - rf.frontWeightShare));
  // Height: the class's ratio of centre-of-mass height to body height [DERIVED].
  ch.cgHeight = rc.cgHeight * heightRatio;
  const trackRatio = f.trackWidth / rf.trackWidth;
  ch.trackWidth = rc.trackWidth * trackRatio;
  // Inertias: the class's radii of gyration as fractions of the body box,
  // so I scales with m (a² + b²) of the box's two dimensions across the
  // axis (uniform-box inertia; the preset carries the real mass
  // distribution) [DERIVED]. NHTSA's measured inertial parameters
  // (Heydinger et al., SAE 1999-01-1336) put road cars' ratios close to
  // constant within a class [VERIFY].
  const box = (a: number, b: number): number => a * a + b * b;
  ch.yawInertia =
    rc.yawInertia * massRatio * (box(f.bodyLength, f.bodyWidth) / box(rf.bodyLength, rf.bodyWidth));
  ch.rollInertia =
    rc.rollInertia *
    massRatio *
    (box(f.bodyWidth, f.bodyHeight) / box(rf.bodyWidth, rf.bodyHeight));
  ch.pitchInertia =
    rc.pitchInertia *
    massRatio *
    (box(f.bodyLength, f.bodyHeight) / box(rf.bodyLength, rf.bodyHeight));
  // Stability control turns a yaw-rate error into a yaw moment, so for the
  // same yaw acceleration its gain follows the yaw inertia [DERIVED].
  d.assists.stabilityControl.gain =
    ref.assists.stabilityControl.gain * (ch.yawInertia / rc.yawInertia);

  // ---- Axles: loads, tires, wheels, suspension, brakes.
  const src = f.tires === OWN_TIRES[id] ? ref : classDefinition(sp, TIRE_SOURCE[f.tires]);
  const radius = [f.frontWheelRadius, f.rearWheelRadius];
  const refRadius = [rf.frontWheelRadius, rf.rearWheelRadius];
  // Roll stiffness scales with m h, so the roll gradient m h / K (Milliken
  // & Milliken, RCVD ch. 18; Gillespie ch. 7) and the front share of roll
  // stiffness stay the class's.
  const rollScale = massRatio * heightRatio;
  for (let a = 0; a < 2; a++) {
    const ax = d.axles[a]!;
    const rax = ref.axles[a]!;
    const s = ax.suspension;
    const rs = rax.suspension;
    if (rax.trackWidth > 0) ax.trackWidth = rax.trackWidth * trackRatio;
    const loadRatio = staticWheelLoad(d, a) / staticWheelLoad(ref, a);
    const radiusRatio = radius[a]! / refRadius[a]!;

    // Tires: the set's normalised parameters unchanged; its loads and
    // vertical rate follow this car's static wheel load, and its relaxation
    // lengths the wheel size (Pacejka, Tire and Vehicle Dynamics, ch. 7:
    // relaxation length grows with tire size) [DERIVED]. The set brings its
    // tread width and heat properties with it.
    const sax = src.axles[a]!;
    const st = feel(src, a);
    const tireLoadRatio = staticWheelLoad(d, a) / staticWheelLoad(src, a);
    const tireRadiusRatio = radius[a]! / st.radius;
    const t: CompleteFeelTire = { ...st };
    t.radius = st.radius * tireRadiusRatio;
    t.nominalLoad = st.nominalLoad * tireLoadRatio;
    t.stiffnessPeakLoad = st.stiffnessPeakLoad * tireLoadRatio;
    t.verticalStiffness = st.verticalStiffness * tireLoadRatio;
    t.verticalDamping = st.verticalDamping * tireLoadRatio;
    t.relaxationLengthLong = st.relaxationLengthLong * tireRadiusRatio;
    t.relaxationLengthLat = st.relaxationLengthLat * tireRadiusRatio;
    ax.tire = t;
    if (src !== ref) {
      if (sax.tireWidth !== undefined) ax.tireWidth = sax.tireWidth;
      if (sax.thermal) ax.thermal = structuredClone(sax.thermal);
      else delete ax.thermal;
    }
    const muRatio = tirePeakFrictionLong(ax) / tirePeakFrictionLong(rax);

    // Wheel spin inertia m r² with the wheel's mass following its load
    // rating [DERIVED].
    ax.wheelInertia = rax.wheelInertia * loadRatio * (radiusRatio * radiusRatio);

    // Unsprung mass follows the wheel load [DERIVED]; a beam's roll inertia
    // also the track squared.
    s.unsprungMass = (rs.unsprungMass ?? 0) * loadRatio;
    s.beamRollInertia = (rs.beamRollInertia ?? 0) * loadRatio * (trackRatio * trackRatio);

    // Springs keep the class's ride frequency, k = m_s (2π f)², and dampers
    // its damping ratio, c = 2 ζ sqrt(k m_s); both scale with the sprung
    // corner mass (Milliken & Milliken, RCVD ch. 16; Gillespie ch. 6).
    // Wheel rates: the core has no motion ratio.
    const sprungRatio = sprungCornerMass(d, a) / sprungCornerMass(ref, a);
    s.springRate = rs.springRate * sprungRatio;
    s.bumpDamping = rs.bumpDamping * sprungRatio;
    s.reboundDamping = rs.reboundDamping * sprungRatio;
    s.bumpStopStiffness = rs.bumpStopStiffness * sprungRatio;
    s.rollCenterHeight = rs.rollCenterHeight * heightRatio;

    // Anti-roll bar: the axle's roll stiffness K = k t² / 2 + k_bar t² (the
    // core's bar acts on the travel difference) scaled by rollScale, with
    // the new springs' share taken out. A class without a bar keeps none.
    if (rs.antiRollStiffness > 0) {
      // The springs' new share is springRef × sprungRatio × (tNew / tRef)²,
      // so the difference is springRef times a factor that is exactly zero
      // at the class's figures.
      const tRef = axleTrack(ref, a);
      const tNew = axleTrack(d, a);
      const trackSq = (tNew * tNew) / (tRef * tRef);
      const springRef = 0.5 * rs.springRate * tRef * tRef;
      const bar =
        (rs.antiRollStiffness * rollScale) / trackSq +
        (springRef * (rollScale - sprungRatio * trackSq)) / (tNew * tNew);
      s.antiRollStiffness = Math.max(0, bar);
    }

    // Brakes keep the class's bias against the axle's grip: torque follows
    // load × radius × friction (T = mu W r at the lock).
    ax.maxBrakeTorque = rax.maxBrakeTorque * loadRatio * radiusRatio * muRatio;
    if (a === 1)
      d.brakes.handbrakeTorque = ref.brakes.handbrakeTorque * loadRatio * radiusRatio * muRatio;
  }

  // ---- Aero: the class's Cd on the frontal area, measured or scaled from
  // the body box.
  d.aero.frontalArea =
    f.frontalArea > 0
      ? f.frontalArea
      : ref.aero.frontalArea * ((f.bodyWidth * f.bodyHeight) / (rf.bodyWidth * rf.bodyHeight));

  // ---- Drive layout. A newly driven axle gets the class's own driven
  // differential; a new centre differential is the core's default open one.
  const front = f.drive !== "rearWheelDrive";
  const rear = f.drive !== "frontWheelDrive";
  const dt = d.drivetrain;
  const primary = ref.axles[1]!.driven ? ref.drivetrain.rear : ref.drivetrain.front;
  if (front && !ref.axles[0]!.driven) dt.front = structuredClone(primary);
  if (rear && !ref.axles[1]!.driven) dt.rear = structuredClone(primary);
  if (front && rear && !(ref.axles[0]!.driven && ref.axles[1]!.driven))
    dt.center = sp.completeDefinition({}).drivetrain.center;
  d.axles[0]!.driven = front;
  d.axles[1]!.driven = rear;
  dt.transmission.mode = f.gearbox;

  // ---- Power unit: the class's torque curve stretched along rpm to the
  // peak-power speed and scaled to the peak power (P = T w, so the torque
  // scales by the power ratio over the speed ratio) [DERIVED].
  const powerRatio = f.peakPower / rf.peakPower;
  const pu = dt.powerUnit;
  const rpu = ref.drivetrain.powerUnit;
  const rtr = ref.drivetrain.transmission;
  if (pu.kind === "combustion" && rpu.kind === "combustion") {
    const rpmRatio = f.peakPowerRpm / rf.peakPowerRpm;
    const torqueRatio = powerRatio / rpmRatio;
    const stretch = (c: [number, number][] | undefined): [number, number][] =>
      (c ?? []).map(([rpm, t]) => [rpm * rpmRatio, t * torqueRatio]);
    pu.torqueCurve = stretch(rpu.torqueCurve);
    pu.engineBrakingCurve = stretch(rpu.engineBrakingCurve);
    pu.idleRpm = rpu.idleRpm! * rpmRatio;
    pu.redlineRpm = rpu.redlineRpm! * rpmRatio;
    pu.engineBrakingIdle = rpu.engineBrakingIdle! * torqueRatio;
    pu.engineBrakingRedline = rpu.engineBrakingRedline! * torqueRatio;
    pu.idleTorqueMax = rpu.idleTorqueMax! * torqueRatio;
    // A bigger engine has a heavier crank and flywheel [DERIVED].
    pu.inertia = rpu.inertia! * torqueRatio;
    dt.transmission.clutchMaxTorque = rtr.clutchMaxTorque * torqueRatio;
    dt.transmission.clutchBiteRpm = rtr.clutchBiteRpm * rpmRatio;
  } else if (pu.kind === "electric" && rpu.kind === "electric") {
    // Same base speed and top speed; torque and power together.
    pu.maxPower = rpu.maxPower! * powerRatio;
    pu.maxTorque = rpu.maxTorque! * powerRatio;
    dt.transmission.clutchMaxTorque = rtr.clutchMaxTorque * powerRatio;
  } else if (pu.kind === "direct" && rpu.kind === "direct") {
    pu.maxWheelTorque = rpu.maxWheelTorque! * powerRatio;
  }

  // ---- Gearing: the road speed at the redline in top gear, redline ×
  // radius / (top gear × final drive), keeps the class's ratio to the
  // drag-limited top speed when the car is faster than the class, and the
  // class's own speed when it is slower, so a slower car is never geared
  // short of speeds its class reaches [DERIVED; Contact Patch ADR-0008:
  // the presets are not geared for the redline at the top speed]. The
  // ratios keep their spread. The direct drive has no gearbox.
  if (pu.kind !== "direct") {
    const redlineRatio = redline(d) / redline(ref);
    const drivenRadius = d.axles[1]!.driven ? tireRadius(d.axles[1]!) : tireRadius(d.axles[0]!);
    const radiusRatio =
      drivenRadius / (d.axles[1]!.driven ? rf.rearWheelRadius : rf.frontWheelRadius);
    const speedRatio = Math.max(1, dragLimitedTopSpeed(d) / dragLimitedTopSpeed(ref));
    dt.transmission.finalDrive = (rtr.finalDrive * redlineRatio * radiusRatio) / speedRatio;
  }

  // ---- Substep rate: at least the class's, and ten substeps per period of
  // the stiffest mode, in 100 Hz steps, at most the core's 10 kHz.
  const needed = Math.ceil((10 * stiffestModeFrequency(d)) / 100) * 100;
  d.simulation.substepRateHz = Math.min(10000, Math.max(ref.simulation.substepRateHz, needed));
  return d;
}
