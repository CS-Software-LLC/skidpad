/**
 * Vehicle definition types. These mirror `crates/skidpad-core/src/definition.rs`
 * and the JSON Schema in `schema/vehicle-definition.schema.json`. All units
 * are SI unless the field name says otherwise (`...Deg`).
 */

export const CURRENT_FORMAT_VERSION = 1;

/** The "feel" tire model (ADR-0008). All fields optional; defaults apply. */
export interface FeelTireParams {
  model: "feel";
  /** Unloaded radius, m. */
  radius?: number;
  /** Load at which the friction and stiffness parameters are quoted, N. */
  nominalLoad?: number;
  /** Peak friction coefficient at the nominal load. */
  peakFriction?: number;
  /**
   * Peak longitudinal (braking and driving) friction as a multiple of
   * `peakFriction`, which then sets the lateral peak only. Default 1.
   */
  longitudinalFrictionRatio?: number;
  /** Fractional drop in peak friction per unit of (Fz − Fz0) / Fz0. */
  loadSensitivity?: number;
  /** Slip ratio at which longitudinal force peaks. */
  peakSlipRatio?: number;
  /** Slip angle at which lateral force peaks, degrees. */
  peakSlipAngleDeg?: number;
  /** Longitudinal stiffness at the nominal load, normalised by load. */
  longitudinalStiffness?: number;
  /** Cornering stiffness at the nominal load, normalised by load, 1/rad. */
  corneringStiffness?: number;
  /** Load at which stiffness is highest, N. */
  stiffnessPeakLoad?: number;
  /** Sliding friction as a fraction of peak (longitudinal). */
  falloffLong?: number;
  /** Sliding friction as a fraction of peak (lateral). */
  falloffLat?: number;
  /** Lateral force per radian of camber, normalised by load, 1/rad. */
  camberStiffness?: number;
  /**
   * Peak lateral friction lost per radian squared of camber when the tire
   * leans away from the corner, 1/rad², 0 to 20 (Magic Formula PDY3,
   * ADR-0056). Default 0: the whole grip at any lean.
   */
  camberGripLoss?: number;
  /**
   * Lean that `peakFriction` already allows for, degrees, 0 to 45: the loss
   * starts there. Default 0.
   */
  camberGripLossFromDeg?: number;
  /** Most of the peak lateral friction a lean can take, 0 to 0.95. Default 0.4. */
  camberGripLossMax?: number;
  /** Pneumatic trail at zero slip, m. */
  pneumaticTrail?: number;
  /**
   * Equivalent slip angle at which the trail crosses zero, as a multiple of
   * `peakSlipAngleDeg` (ADR-0008). Default 1.
   */
  trailZeroCrossing?: number;
  /**
   * Depth of the negative trail lobe past the zero crossing, as a fraction
   * of `pneumaticTrail` (ADR-0008). Default 0.1.
   */
  trailReversal?: number;
  /**
   * Lateral offset of the longitudinal force per unit of `Fy / nominalLoad`,
   * m; adds `s · Fx` to the aligning moment (Magic Formula SSZ2). Default 0.
   */
  fxMomentArm?: number;
  /** Rolling resistance coefficient. */
  rollingResistance?: number;
  /**
   * Growth of the rolling resistance coefficient with speed: the coefficient
   * is `rollingResistance + rollingResistanceSpeed · |vx| / 16.7 m/s` (Magic
   * Formula QSY3). Default 0, a constant coefficient.
   */
  rollingResistanceSpeed?: number;
  /** Longitudinal relaxation length, m. */
  relaxationLengthLong?: number;
  /** Lateral relaxation length, m (at the nominal load when it follows the load). */
  relaxationLengthLat?: number;
  /**
   * Scale the lateral relaxation length with the cornering stiffness, so it
   * grows with load (ADR-0038). Default false: one length at every load.
   */
  lateralRelaxationFollowsLoad?: boolean;
  /**
   * Speed floor of the kinematic slip, m/s (ADR-0005): telemetry slips and
   * the standstill deflection bound. The deflection transient decays at the
   * true rolling speed (ADR-0010).
   */
  lowSpeedFloor?: number;
  /** Damping ratio of the contact-patch spring on the corner mass at standstill (ADR-0010). */
  lowSpeedDamping?: number;
  /** Rolling speed at which the low-speed damping has faded to zero, m/s (ADR-0010). */
  lowSpeedDampingFade?: number;
  /** Vertical stiffness, N/m; used only with unsprung mass (ADR-0028). Default 250000. */
  verticalStiffness?: number;
  /** Vertical damping, N·s/m; used only with unsprung mass (ADR-0028). Default 500. */
  verticalDamping?: number;
  /**
   * Radius of a round contact patch with this tire's area, m, for the
   * parking twist (ADR-0039). With `torsionalStiffness` also positive a
   * steered wheel resists being turned on the spot, up to `⅔·μ·Fz·a`, and
   * the effect fades out by walking pace. Default 0 (off). Four-wheel model only.
   */
  contactRadius?: number;
  /** Torsional stiffness of the contact patch per kN of load, N·m/rad, for the parking twist (ADR-0039). Default 0 (off). */
  torsionalStiffness?: number;
}

/**
 * Magic Formula 5.2 subset, with MF 6.x camber when `fittyp` is 61 or 62.
 * Keys are the lower-cased `.tir` coefficient names (`pky1`, `qbz1`, …)
 * plus the structural fields below. Use {@link Skidpad.importTir} to build
 * one from a `.tir` file.
 */
export interface MagicFormulaParams {
  model: "magicFormula";
  /** `FITTYP`: 61 or 62 selects the MF 6.x camber equations. Default 52 (MF 5.2). */
  fittyp?: number;
  /**
   * `TYRESIDE`: the side the tire was measured on, 1 left, -1 right, 0 never
   * mirrored. A four-wheel car uses the mirror image on the other side
   * (ADR-0041). `importTir` reads the file's `'LEFT'` or `'RIGHT'`. Default 1.
   */
  tyreside?: number;
  unloadedRadius?: number;
  fz0?: number;
  longvl?: number;
  relaxationLengthLong?: number;
  relaxationLengthLat?: number;
  /**
   * `PTY1` and `PTY2`: with both positive the lateral relaxation length is
   * `PTY1 · sin(2·atan(Fz / (PTY2·Fz0'))) · R0` instead of
   * `relaxationLengthLat` (ADR-0038). Default 0.
   */
  pty1?: number;
  pty2?: number;
  lowSpeedFloor?: number;
  lowSpeedDamping?: number;
  lowSpeedDampingFade?: number;
  /** `VERTICAL_STIFFNESS`, N/m; used only with unsprung mass (ADR-0028). Default 250000. */
  verticalStiffness?: number;
  /** `VERTICAL_DAMPING`, N·s/m; used only with unsprung mass (ADR-0028). Default 500. */
  verticalDamping?: number;
  /** `SKIDPAD_CONTACT_RADIUS`, m, for the parking twist (ADR-0039). Default 0 (off). */
  contactRadius?: number;
  /** `SKIDPAD_TORSIONAL_STIFFNESS`, N·m/rad per kN, for the parking twist (ADR-0039). Default 0 (off). */
  torsionalStiffness?: number;
  [coefficient: string]: number | string | undefined;
}

export type TireDefinition = FeelTireParams | MagicFormulaParams;

export interface ChassisDefinition {
  /** Total mass, kg. */
  mass: number;
  /** Yaw inertia about the centre of mass, kg·m². */
  yawInertia: number;
  /** Roll inertia about the centre of mass, kg·m² (four-wheel model). */
  rollInertia: number;
  /** Pitch inertia about the centre of mass, kg·m² (four-wheel model). */
  pitchInertia: number;
  /** Wheelbase, m. */
  wheelbase: number;
  /** Distance from the front axle to the centre of mass, m. */
  cgToFrontAxle: number;
  /** Centre-of-mass height above ground, m. */
  cgHeight: number;
  /** Track width, m. */
  trackWidth: number;
}

/**
 * One corner's spring, damper, travel limits and the axle's anti-roll bar
 * (ADR-0009). Values are per wheel.
 */
/** How the two wheels of an axle are held (ADR-0016). */
export type SuspensionKind = "independent" | "solid";

export interface SuspensionDefinition {
  /**
   * `"independent"` (default): each wheel on its own strut, leaning with
   * the body. `"solid"`: a beam axle that keeps both wheels upright to the
   * line through its two contacts (ADR-0016).
   */
  kind: SuspensionKind;
  /** Spring rate at the wheel, N/m. */
  springRate: number;
  /** Damping in compression, N·s/m. */
  bumpDamping: number;
  /** Damping in extension, N·s/m. */
  reboundDamping: number;
  /** Compression travel from the static ride height, m. */
  travelBump: number;
  /** Extension travel from the static ride height, m. */
  travelDroop: number;
  /** Anti-roll bar stiffness at the wheel, N/m of left-right travel difference. */
  antiRollStiffness: number;
  /** Bump-stop stiffness beyond the bump travel, N/m. */
  bumpStopStiffness: number;
  /**
   * Roll-centre height above the ground at ride height, m (ADR-0016). The
   * share `h_rc / h_cg` of this axle's lateral load transfer goes through
   * the links straight to the tires instead of rolling the body. Zero puts
   * the roll centre on the ground.
   */
  rollCenterHeight: number;
  /**
   * Anti-pitch geometry under braking, a fraction (ADR-0018): the share of
   * the load transfer this axle's braking force causes that its links carry
   * to the tires. Anti-dive at the front, anti-lift at the rear; negative is
   * pro-dive or pro-lift. `tan θ · L / h_cg` of the side-view swing arm.
   */
  antiBrake: number;
  /**
   * Anti-pitch geometry under drive, a fraction (ADR-0018): anti-squat on a
   * driven rear axle, anti-lift on a driven front axle.
   */
  antiDrive: number;
  /**
   * How the geometry changes with each wheel's travel (ADR-0025), as
   * offsets from the static values. Omit it, or leave it empty, to keep the
   * geometry fixed at ride height. Four-wheel model only.
   */
  kinematics?: KinematicsDefinition;
  /**
   * Unsprung mass per wheel, kg (ADR-0028): wheel, tire, brake, hub and the
   * share of the links that move with them, part of `chassis.mass`. Zero
   * (the default) keeps the massless strut; above zero each wheel rides on
   * the tire's vertical spring and can hop. On a solid axle the beam
   * carries both wheels' mass. Four-wheel model only.
   */
  unsprungMass?: number;
  /**
   * Roll inertia of a solid axle's beam with its wheels, kg·m², about its
   * own centre (ADR-0028). Zero (the default) puts the axle's unsprung mass
   * at the wheels, `2 m_u (t/2)²`; a housing and differential near the
   * middle make it smaller and the beam's roll (tramp) faster than its
   * hop. Solid axles with unsprung mass only.
   */
  beamRollInertia?: number;
}

/**
 * A piecewise-linear table of `[travel, value]` pairs (ADR-0025). Travel is
 * in metres from the static ride position, positive in bump, strictly
 * increasing, 2 to 16 points. The value is held at the end points outside
 * the table and must be zero at zero travel: it adds to the static value.
 */
export type TravelCurve = Array<[number, number]>;

/**
 * Travel curves of one axle (ADR-0025), describing the left wheel; the
 * right wheel mirrors them. Units match the scalar fields they offset.
 */
export interface KinematicsDefinition {
  /** Toe change, degrees, positive toe-in (bump steer). Not on a solid axle. */
  toeDeg?: TravelCurve;
  /** Camber change relative to the body, degrees, negative top-in. Not on a solid axle. */
  camberDeg?: TravelCurve;
  /** Roll-centre height change, m. Makes the links jack the body. */
  rollCenterHeight?: TravelCurve;
  /** Anti-brake fraction change. */
  antiBrake?: TravelCurve;
  /** Anti-drive fraction change. */
  antiDrive?: TravelCurve;
}

export interface AxleDefinition {
  tire: TireDefinition;
  /** Spin inertia of one wheel plus its share of the drivetrain, kg·m². */
  wheelInertia: number;
  driven: boolean;
  steered: boolean;
  /** Maximum service-brake torque for the whole axle, N·m. */
  maxBrakeTorque: number;
  /** Static camber, degrees; negative leans the top of each wheel inward. */
  staticCamberDeg: number;
  /**
   * Static toe per wheel, degrees; positive is toe-in (each wheel points
   * toward the centreline). Four-wheel model only.
   */
  staticToeDeg: number;
  /**
   * Lateral-force compliance steer (ADR-0027): each wheel's steer per kN of
   * its own lateral force, degrees, positive understeer on either axle (the
   * front steers away from its force, the rear toward it). Default 0.
   */
  lateralComplianceSteerDeg: number;
  /** Track width of this axle, m; 0 uses `chassis.trackWidth`. */
  trackWidth: number;
  /**
   * Tread width of this axle's tires, m, 0.05 to 1 (ADR-0045). Default
   * 0.225. Used by the five road checks: a wider tire meets a ledge beside
   * it sooner and moves its load further across.
   */
  tireWidth?: number;
  /** Independent suspension at each wheel of this axle (four-wheel model). */
  suspension: SuspensionDefinition;
  /**
   * Heat and pressure properties of this axle's tires (ADR-0044). Used only
   * when `tireHeat.enabled`; four-wheel model only. Missing fields take the
   * defaults, which suit a passenger-car tire of any size.
   */
  thermal?: Partial<TireThermalDefinition>;
  /**
   * How this axle's tires wear (ADR-0055). Used only when
   * `tireWear.enabled`; four-wheel model only. Missing fields take the
   * defaults, which suit a passenger-car tire of any size.
   */
  wear?: Partial<TireWearRates>;
}

/** How each tire finds the road (ADR-0045). */
export interface TireContactDefinition {
  /**
   * Five road checks per tire instead of one, so kerbs, steps and ledges
   * are met where a round tire meets them. Default false. Used only when
   * the host casts all five rays ({@link World.contactRays}); otherwise one
   * check, as before. Four-wheel model only.
   */
  fivePoints: boolean;
}

/**
 * Tire temperature and pressure for the whole car (ADR-0044). Four-wheel
 * model only.
 */
export interface TireHeatDefinition {
  /** Whether temperature and pressure change the tires. Default false: the tires always run at their warm figures. */
  enabled: boolean;
  /** Start every part of the tire at `ambientC`. Default false: tires start warm. */
  coldStart?: boolean;
  /** Air temperature, °C, −60 to 60. Default 25. Hotter air: hotter tires. */
  ambientC?: number;
  /** Road surface temperature, °C, −60 to 90. Default 25. Hotter road: hotter tread. */
  roadC?: number;
}

/**
 * One tire's heat and pressure properties (ADR-0044). Three lumped
 * temperatures, tread, carcass and inside air. Heat capacities and
 * conductances are for a tire rated at 5000 N and scale with `ratedLoad`.
 */
export interface TireThermalDefinition {
  /** Rated load, N. Default 0: the tire's nominal load over 0.8. A bigger tire heats and cools slower. */
  ratedLoad: number;
  /** Heat to warm the tread by 1 K, J/K, positive. Default 5600. Higher: the tread changes temperature slower. */
  treadHeatCapacity: number;
  /** Heat to warm the carcass (and wheel) by 1 K, J/K, positive. Default 24500. */
  carcassHeatCapacity: number;
  /** Heat to warm the inside air by 1 K, J/K, positive. Default 67. */
  gasHeatCapacity: number;
  /** Tread to carcass, W/K, ≥ 0. Default 53.3. Higher: tread and carcass stay closer. */
  treadCarcassConductance: number;
  /** Tread to road at rated load and 50 mph, W/K, ≥ 0. Default 59.1. Higher: the road cools the tread more. */
  treadRoadConductance: number;
  /** Tread to air at 50 mph, W/K, ≥ 0. Default 23. Higher: the air cools the tread more. */
  treadAirConductance: number;
  /** Carcass to air at 50 mph, W/K, ≥ 0. Default 6.3. Higher: a cooler carcass. */
  carcassAirConductance: number;
  /** Carcass to inside air, W/K, ≥ 0. Default 60. Higher: the pressure follows the carcass sooner. */
  carcassGasConductance: number;
  /** Share of the sliding heat that enters the tire, 0 to 1. Default 0.375; the road takes the rest. */
  slidingHeatShare: number;
  /** Tread temperature of peak grip, °C, 0 to 150. Default 45. */
  warmTreadC: number;
  /** Carcass temperature at which the cornering stiffness holds, °C, 0 to 150. Default 55. */
  warmCarcassC: number;
  /** Tread temperature error, hot or cold, that costs 10 % of the grip, K, 5 to 500. Default 50. Smaller: a narrower working range. */
  gripTemperatureWidth: number;
  /** Cornering stiffness lost per K of carcass warming, 1/K, 0 to 0.05. Default 0.0064. Higher: sharper when cold, softer when hot. */
  corneringStiffnessLoss: number;
  /** Pressure set cold at the ambient temperature, Pa gauge, 10 000 to 1 000 000. Default 230 000 (33 psi). */
  coldPressure: number;
  /** Pressure set at 25 °C at which the tire's figures hold once warm, Pa gauge. Default 230 000. */
  nominalColdPressure: number;
  /** Vertical stiffness change per pressure change, 0 to 1. Default 0.8. Cars with unsprung mass only. */
  pressureVerticalStiffness: number;
  /** Grip change per pressure change, −2 to 2. Default 0 (published tires disagree on the direction). */
  pressureGrip: number;
  /** Cornering stiffness change per pressure change, −2 to 2. Default 0. */
  pressureCorneringStiffness: number;
}

/** Tire wear for the whole car (ADR-0055). Four-wheel model only. */
export interface TireWearDefinition {
  /** Whether the tires wear. Default false: they stay new. */
  enabled: boolean;
  /**
   * Share of each tire's tread already gone at the start and after a reset,
   * 0 (new) to 1 (worn out): front left, front right, rear left, rear right.
   * Default all 0. To put a car back with the tires it has, set this from
   * its `TireWear_*` channels first.
   */
  startWorn?: [number, number, number, number];
}

/** How one axle's tires wear (ADR-0055). */
export interface TireWearRates {
  /** Rubber that can wear away, m, 0.0005 to 0.05. Default 0.0064. Higher: lasts longer. */
  treadDepth: number;
  /** Rubber lost per joule of sliding, mm³/J, 0 to 10. Default 0.02. Higher: wears faster. */
  abradability: number;
  /** Tread temperature above `thermal.warmTreadC` that doubles the wear, K, 5 to 500. Default 60. Only with `tireHeat` on. */
  hotWearWidth: number;
  /** Share of the grip gone when the tread is, 0 to 0.9, in proportion on the way. Default 0.1. */
  wornGripLoss: number;
}

export interface SteeringDefinition {
  /** Maximum road-wheel angle, degrees. */
  maxWheelAngleDeg: number;
  /** Hand-wheel degrees per road-wheel degree. */
  ratio: number;
  /** Ackermann fraction: 0 parallel steer, 1 ideal Ackermann (four-wheel model). */
  ackermann: number;
  /** Mechanical (caster) trail on the ground, m (ADR-0012). */
  mechanicalTrail: number;
  /** Scrub radius, m, positive with the contact outboard of the kingpin axis. */
  scrubRadius: number;
  /** Knuckle arm the rack pulls on, m; `RackForce` is the kingpin torque over it. */
  steeringArm: number;
  /**
   * Fraction of the rack torque the power assist removes at the hand wheel,
   * 0 … 1; with `powerAssistOnset` set, the fraction it tends to at large
   * torque.
   */
  powerAssist: number;
  /**
   * Boost curve (ADR-0029): the manual hand-wheel torque, N·m, around which
   * the assist comes in. Well below it the wheel carries the full manual
   * torque (no assist on centre); well above it, `1 − powerAssist` of it
   * plus `powerAssist × powerAssistOnset`. 0 (the default) is the constant
   * fraction. 0 … 20.
   */
  powerAssistOnset: number;
  /**
   * On-centre assist (ADR-0040): the share of the assist that already works
   * on centre, 0 … 1. With `powerAssistOnset` set, the hand torque's slope
   * on centre is `1 − powerAssist × powerAssistOnCentre` of the manual one.
   * 0 (the default) leaves the centre manual.
   */
  powerAssistOnCentre: number;
  /**
   * Speed-sensitive assist (ADR-0034): the assist fraction at and above
   * `powerAssistFadeEnd`, in place of `powerAssist`. 0 … 1.
   */
  powerAssistAtSpeed: number;
  /** Road speed, m/s, where the assist starts fading toward `powerAssistAtSpeed`. */
  powerAssistFadeStart: number;
  /**
   * Road speed, m/s, where the assist reaches `powerAssistAtSpeed`; 0 (the
   * default) keeps the assist the same at every speed. start ≤ end ≤ 100.
   */
  powerAssistFadeEnd: number;
  /** Column friction for the force-feedback device, N·m (not simulated). */
  columnFriction: number;
  /**
   * Column damping for the force-feedback device, N·m per rad/s; with
   * `columnDampingSpeed` set, the damping at standstill.
   */
  columnDamping: number;
  /**
   * Speed-sensitive damping (ADR-0033): the column damping reached at
   * `columnDampingSpeed` and held above it, N·m per rad/s, as an electric
   * assist's active damping rises with speed. Zero or positive.
   */
  columnDampingAtSpeed: number;
  /**
   * Road speed at which `columnDampingAtSpeed` is reached, m/s, linear
   * below it. 0 (the default) keeps the damping at `columnDamping`. 0 … 100.
   */
  columnDampingSpeed: number;
  /** Front contact travel along its ray per radian of steer, m/rad: inner down, outer up. */
  jackingRate: number;
  /**
   * Aligning-torque compliance steer (ADR-0027): road-wheel degrees per kN·m
   * of the steered axle's total kingpin torque, with the hand wheel held.
   * Zero or positive; default 0.
   */
  alignTorqueComplianceDeg: number;
  /**
   * Kingpin inclination, degrees, top of the axis inboard (ADR-0030). With
   * `casterDeg` it sets how far the corner rises as the wheel steers; the
   * wheel's load pushes back through that lift, the self-centring that
   * returns a parked car's wheel. Both 0 (the default) add nothing. 0 … 25.
   */
  kingpinInclinationDeg: number;
  /**
   * Caster angle, degrees, top of the axis rearward (ADR-0030); the axis tilt
   * for the steering lift only, the trail stays `mechanicalTrail`. −10 … 20.
   */
  casterDeg: number;
}

export interface BrakesDefinition {
  /** Maximum handbrake torque at the rear axle, N·m. */
  handbrakeTorque: number;
}

/**
 * The interim drive of milestones 1 to 3, kept as the `direct` power unit:
 * a carrier torque law with no engine state.
 */
export interface DirectDriveDefinition {
  kind: "direct";
  /** Carrier torque at full throttle and rest, N·m, shared by the driven wheels. */
  maxWheelTorque?: number;
  /** Carrier speed at which the torque has faded to zero, rad/s. */
  maxWheelSpeed?: number;
}

/** Internal combustion engine (ADR-0011). */
export interface CombustionEngineDefinition {
  kind: "combustion";
  /** Idle speed, rpm. */
  idleRpm?: number;
  /** Rev limiter, rpm; the torque is cut smoothly over the last 2 %. */
  redlineRpm?: number;
  /** Crank, flywheel and clutch cover inertia, kg·m². */
  inertia?: number;
  /** Full-throttle torque curve as `[rpm, N·m]` points in increasing rpm. */
  torqueCurve?: [number, number][];
  /** Closed-throttle drag torque at idle, N·m. */
  engineBrakingIdle?: number;
  /** Closed-throttle drag torque at redline, N·m. */
  engineBrakingRedline?: number;
  /**
   * Closed-throttle drag torque as `[rpm, N·m]` points in increasing rpm,
   * drag positive. When it has points it replaces the line from
   * `engineBrakingIdle` to `engineBrakingRedline`.
   */
  engineBrakingCurve?: [number, number][];
  /** Most torque the idle governor adds below idle, N·m. */
  idleTorqueMax?: number;
}

/** Electric motor (ADR-0011): constant torque, then constant power. */
export interface ElectricMotorDefinition {
  kind: "electric";
  /** Peak motor torque, N·m. */
  maxTorque?: number;
  /** Peak power, W. */
  maxPower?: number;
  /** Speed at which the torque has faded to zero, rpm. */
  maxRpm?: number;
  /** Rotor inertia, kg·m². */
  inertia?: number;
  /** Regenerative braking torque on a closed throttle, N·m. */
  regenTorque?: number;
}

export type PowerUnitDefinition =
  DirectDriveDefinition | CombustionEngineDefinition | ElectricMotorDefinition;

export type TransmissionMode = "automatic" | "manual";

export interface TransmissionDefinition {
  /** Forward ratios, first gear first. One entry is a single speed. */
  gears: number[];
  /** Reverse ratio magnitude; zero means no reverse. */
  reverse: number;
  finalDrive: number;
  /** `"automatic"` shifts by itself and treats a `gear` input of 0 as drive. */
  mode: TransmissionMode;
  /** Torque interruption while changing gear, s. */
  shiftTime: number;
  /** Time after a shift before the automatic shifts again, s. */
  shiftHold: number;
  /** Automatic upshift point at full throttle as a fraction of redline (gearbox input speed). */
  shiftUpAt: number;
  /** Automatic downshift point at full throttle as a fraction of redline. */
  shiftDownAt: number;
  /**
   * Automatic shift points with the throttle closed as a fraction of
   * `shiftUpAt` and `shiftDownAt`, moving linearly with the throttle to them
   * (ADR-0025). 1 shifts at the full-throttle points whatever the throttle.
   */
  shiftLightFactor: number;
  /**
   * Kickdown (ADR-0059): with the pedal on the floor an automatic takes the
   * lower gear that pulls hardest, if it stays below this fraction of
   * redline. 0 (default) is off; otherwise below `shiftUpAt`.
   */
  kickdownAt: number;
  /**
   * Downshifts on the brakes (ADR-0061): with the brake on an automatic also
   * shifts down as soon as the next lower gear's speed is below this fraction
   * of redline. 0 (default) is off; otherwise below `shiftUpAt`.
   */
  brakeDownAt: number;
  /**
   * Race launch (ADR-0064): engine speed the automatic clutch holds by
   * slipping, with the pedal on the floor in first, until the car
   * has caught up, rpm. With the brakes held too the revs wait there. Works
   * in manual and automatic. 0 (default) is off;
   * otherwise between idle and redline. Needs `clutchBiteRpm`.
   */
  launchRpm: number;
  /**
   * Climbing revs in a start (ADR-0066): how much of the gearbox input speed
   * the automatic clutch lets the engine climb by in first, until it locks.
   * Without it the revs stand still until the car has caught up. Works in
   * manual and automatic. 0 (default) is off, 0.3 is a good start, 0.5 is the
   * most. Needs `clutchBiteRpm`.
   */
  launchClimb: number;
  /**
   * Blip (ADR-0065): while a manual changes gear, the engine is brought up to
   * the new gear's speed if it is below it, so a downshift does not drag the
   * driven wheels. The clutch stays open for it, at most 0.25 s. Default false.
   */
  autoBlip: boolean;
  /**
   * Over-rev protection (ADR-0065): a manual refuses a forward gear in which
   * the engine would turn faster than this fraction of redline, and stays in
   * the gear it has; the gear goes in once the car is slow enough, if it is
   * still asked for. 0 (default) is off; otherwise 0.5 to 1.5.
   */
  overRevAt: number;
  /** Largest torque the clutch transmits when fully engaged, N·m. */
  clutchMaxTorque: number;
  /** Clutch re-engagement time after a shift, s. */
  clutchEngageTime: number;
  /** The automatic clutch bites from idle to this many rpm above idle; 0 disables it. */
  clutchBiteRpm: number;
  /** Gearbox input and clutch disc inertia, kg·m². */
  inputInertia: number;
  /** Gearbox output and propshaft inertia, kg·m². */
  outputInertia: number;
}

export type DifferentialKind = "open" | "locked" | "lsd";

export interface DifferentialDefinition {
  kind: DifferentialKind;
  /** Locking torque at zero carrier torque, N·m (LSD). */
  preload: number;
  /** Torque bias ratio under drive, ≥ 1 (LSD). */
  biasDrive: number;
  /** Torque bias ratio on the overrun, ≥ 1 (LSD). */
  biasCoast: number;
}

export interface CenterDifferentialDefinition extends DifferentialDefinition {
  /** Share of the carrier torque sent to the front axle when open, 0 … 1. */
  frontTorqueFraction: number;
}

/** Driving assists (ADR-0013), all off by default; stateless, inside the core. */
export interface AssistsDefinition {
  abs: {
    enabled: boolean;
    /** Braking slip ratio where the modulation starts. */
    slipTarget: number;
    /** Braking slip ratio where the brake is at its floor. */
    slipRelease: number;
    /** Smallest fraction of the brake capacity left to the wheel. */
    floor: number;
    /** Below this speed, m/s, wheels may lock. */
    minSpeed: number;
  };
  tractionControl: {
    enabled: boolean;
    slipTarget: number;
    slipRelease: number;
  };
  stabilityControl: {
    enabled: boolean;
    /** Brake torque per rad/s of yaw-rate error, N·m/(rad/s). */
    gain: number;
    /** Yaw-rate error ignored, rad/s. */
    deadBand: number;
    /** Throttle cut per rad/s of error. */
    throttleCut: number;
    minSpeed: number;
    /**
     * The car's own understeer gradient, road-wheel deg/g (ADR-0042): the
     * yaw-rate reference is `v·tan δ / (L + K·v²)`, so the control does not
     * brake a car for understeer it was built with. 0 to 10, default 0
     * (neutral car).
     */
    understeerGradientDeg?: number;
  };
  steeringAssist: {
    enabled: boolean;
    /** Lateral acceleration the steering limit aims for, m/s². */
    latAccelLimit: number;
  };
}

export type PartialAssistsDefinition = {
  abs?: Partial<AssistsDefinition["abs"]>;
  tractionControl?: Partial<AssistsDefinition["tractionControl"]>;
  stabilityControl?: Partial<AssistsDefinition["stabilityControl"]>;
  steeringAssist?: Partial<AssistsDefinition["steeringAssist"]>;
};

/** Power unit, transmission and differentials (ADR-0011). */
export interface DrivetrainDefinition {
  powerUnit: PowerUnitDefinition;
  transmission: TransmissionDefinition;
  /** Front axle differential (four-wheel model). */
  front: DifferentialDefinition;
  /** Rear axle differential (four-wheel model). */
  rear: DifferentialDefinition;
  /** Centre differential, used when both axles are driven. */
  center: CenterDifferentialDefinition;
}

export interface AeroDefinition {
  dragCoefficient: number;
  /** Frontal area, m²; the reference area of every coefficient here. */
  frontalArea: number;
  /** Air density, kg/m³. */
  airDensity: number;
  /** Lift coefficient at the front axle on `frontalArea`; negative is downforce (ADR-0015). */
  liftCoefficientFront: number;
  /** Lift coefficient at the rear axle on `frontalArea`; negative is downforce. */
  liftCoefficientRear: number;
  /** Height of the drag's line of action above the centre of mass, m; drag up high lifts the nose. */
  dragHeightAboveCg: number;
  /**
   * Most of its drag the car loses close behind another, 0 to 1 (ADR-0058).
   * Default 0.31. Used only with `World.setSlipstream` on.
   */
  slipstreamDragLoss: number;
  /** Most of its lift or downforce the car loses there, 0 to 1. Default 0.54, for a winged car. */
  slipstreamLiftLoss: number;
}

/**
 * One entry of a world's surface table (ADR-0014): what the ground under a
 * wheel does to its tire. Wheel contacts carry a surface id that indexes
 * the table set with {@link World.setSurfaces}.
 */
export interface SurfaceDefinition {
  /**
   * Scale on the tire's peak friction; 1 is the surface the tire was tuned on.
   * Below 1 the tire also lets go at a smaller slip, with its stiffness kept
   * (ADR-0043).
   */
  grip: number;
  /**
   * Scale on the tire's sliding friction, 0 to 5, when it differs from `grip`
   * (ADR-0043). Wet asphalt slides with less than it peaks at, so a locked
   * wheel loses more than a rolling one. Default: `grip`. The tire never
   * slides with more than its peak.
   */
  slideGrip?: number;
  /** Scale on the tire's rolling resistance. */
  rollingResistance: number;
  /** Ploughing drag, N per N of load, opposing the contact-patch motion (gravel, sand, snow). */
  drag: number;
  /**
   * More ploughing drag from a sliding tire that digs itself in, N per N of
   * load for a locked wheel, 0 to 1 (ADR-0043). Grows with the share of its
   * travel the tread slides. Default 0. Higher: locked wheels stop shorter.
   */
  lockedDrag?: number;
  /**
   * Road roughness (ADR-0036): the ISO 8608 displacement spectral density at
   * 0.1 cycles/m in 10⁻⁶ m³ (class A up to 32, B 32–128, C 128–512). 0 is
   * perfectly smooth (default).
   */
  roughness?: number;
  /** Crest height of a ridge grid such as a kerb's ripples, m (ADR-0036). 0 for none. */
  ridgeHeight?: number;
  /** Crest-to-crest spacing of the ridge grid, m; at least 0.1 when `ridgeHeight` is set. */
  ridgeSpacing?: number;
}

/** The vehicle models. Both read the same definition. */
export type VehicleModelKind = "singleTrack" | "fourWheel";

export interface SimulationDefinition {
  /** Internal substep rate, Hz. */
  substepRateHz: number;
  /**
   * `"fourWheel"` (default): independent suspension on a 6-DOF chassis
   * proxy, host-drivable. `"singleTrack"`: the planar bicycle model, the
   * level-of-detail model for traffic.
   */
  model: VehicleModelKind;
}

/**
 * What the vehicle sounds like: metadata for the application's audio,
 * carried and validated by the core but never simulated.
 */
export interface SoundDefinition {
  /**
   * Combustion firings per crankshaft revolution, so the engine note's
   * fundamental is `EngineRpm / 60 × firingsPerRev` Hz: half the cylinder
   * count for a four-stroke (2 for an inline four, 3 for a six, 4 for a
   * V8), the cylinder count for a two-stroke. 0 to 16; 0 (the default)
   * means not given, as for an electric motor or the direct drive.
   */
  firingsPerRev: number;
}

/** Sources and notes for a reference vehicle. */
export interface DataSheet {
  description?: string;
  sources?: string[];
  notes?: string;
}

export interface VehicleDefinition {
  formatVersion: number;
  name: string;
  chassis: ChassisDefinition;
  /** Front axle first, rear axle second. */
  axles: AxleDefinition[];
  steering: SteeringDefinition;
  brakes: BrakesDefinition;
  drivetrain: DrivetrainDefinition;
  assists: AssistsDefinition;
  /** Tire temperature and pressure (ADR-0044), off when missing. */
  tireHeat?: TireHeatDefinition;
  /** Tire wear (ADR-0055), off when missing. */
  tireWear?: TireWearDefinition;
  /** Road checks per tire (ADR-0045), one when missing. */
  tireContact?: TireContactDefinition;
  aero: AeroDefinition;
  simulation: SimulationDefinition;
  sound: SoundDefinition;
  dataSheet?: DataSheet;
}

export type PartialDrivetrainDefinition = {
  powerUnit?: PowerUnitDefinition;
  transmission?: Partial<TransmissionDefinition>;
  front?: Partial<DifferentialDefinition>;
  rear?: Partial<DifferentialDefinition>;
  center?: Partial<CenterDifferentialDefinition>;
};

/** A definition where every component may be partially specified. */
export type PartialVehicleDefinition = {
  formatVersion?: number;
  name?: string;
  chassis?: Partial<ChassisDefinition>;
  axles?: Array<
    Partial<Omit<AxleDefinition, "suspension">> & { suspension?: Partial<SuspensionDefinition> }
  >;
  steering?: Partial<SteeringDefinition>;
  brakes?: Partial<BrakesDefinition>;
  drivetrain?: PartialDrivetrainDefinition;
  assists?: PartialAssistsDefinition;
  tireHeat?: Partial<TireHeatDefinition>;
  tireWear?: Partial<TireWearDefinition>;
  tireContact?: Partial<TireContactDefinition>;
  aero?: Partial<AeroDefinition>;
  simulation?: Partial<SimulationDefinition>;
  sound?: Partial<SoundDefinition>;
  dataSheet?: DataSheet;
};
