// Setup checks (ADR-0047): plain-language warnings about a complete
// definition that is valid but unlikely to drive well. Pure TypeScript:
// nothing here runs in a physics step. Ported from Contact Patch
// (ADR-0008, Figures.cpp), Colin's own C++ port of this engine; each check
// cites its source beside the equation.
import type { AxleDefinition, PowerUnitDefinition, VehicleDefinition } from "./types.js";
import { validateDefinition } from "./validate.js";

/** Standard gravity, m/s², as the core uses it. */
const GRAVITY = 9.80665;
const RPM_TO_RAD = (2 * Math.PI) / 60;
const RAD_TO_RPM = 60 / (2 * Math.PI);

/** What a setup warning is about. */
export type SetupWarningCode =
  /** `validateDefinition` failed; no other check runs. */
  | "invalidDefinition"
  /** The front springs reach the bump stops under 1 g of braking. */
  | "bottomsUnderBraking"
  /** The spring is stiffer than the tire, so the wheel skips. */
  | "springStifferThanTire"
  /** The ride frequency is outside the band a car drives well in. */
  | "rideFrequency"
  /** The damping ratio is outside the band a car drives well in. */
  | "dampingRatio"
  /** The static stability factor is below 1. */
  | "rolloverRisk"
  /** Without ABS the rear wheels lock before the fronts. */
  | "rearBrakesLockFirst"
  /** An inertia is far below a solid box's of the car's size. */
  | "inertiaTooLow"
  /** The top-gear drive force beats the driven tires' grip. */
  | "wheelspinInEveryGear"
  /** Too few substeps per period of the stiffest mode. */
  | "substepRateTooLow"
  /** The tire radius differs from the wheel on the mesh. */
  | "wheelRadiusMismatch";

export interface SetupWarning {
  code: SetupWarningCode;
  /** What the driver will notice, in plain language. */
  message: string;
  /** The definition field to change, as a path such as `axles[0].suspension.springRate`. */
  field: string;
  /** 0 front, 1 rear, -1 the whole car. */
  axle: number;
  /** +1 raise the field, -1 lower it, 0 see the message. */
  direction: 1 | -1 | 0;
  /** The checked quantity. */
  value: number;
  /** The limit it crossed. */
  limit: number;
}

/** Facts from outside the definition, all optional. */
export interface SetupContext {
  /** Wheel radius measured on the render mesh, front then rear, m; 0 when unknown. */
  meshWheelRadius?: [number, number];
}

/**
 * The limits {@link checkSetup} uses. Each one's source is beside its
 * check in `setup.ts`. Every class preset passes all of them, apart from
 * the kart's and the pickup's rear brakes (see `rearBrakesLockFirst`).
 */
export const SETUP_LIMITS = {
  /** g, for `bottomsUnderBraking`. */
  brakingDecel: 1.0,
  /** Hz. */
  rideFrequencyMin: 0.5,
  /** Hz. */
  rideFrequencyMax: 10.0,
  /** -. */
  dampingRatioMin: 0.15,
  /** -. */
  dampingRatioMax: 1.0,
  /** Track over twice the centre-of-mass height. */
  staticStabilityMin: 1.0,
  /** g: the rears may not lock first up to this braking ratio (FMVSS 135 S7.2.1). */
  rearLockBrakingRatio: 0.8,
  /** Share of a uniform box on wheelbase, track and twice the centre-of-mass height. */
  boxInertiaShare: 0.4,
  /** Substeps per period of the stiffest mode. */
  substepsPerPeriod: 10,
  /** Fraction of the mesh's wheel radius. */
  wheelRadiusTolerance: 0.05,
} as const;

// ------------------------------------------------------------ helpers --

/** Track width of one axle, m: its own, or the chassis's when 0. */
export function axleTrack(def: VehicleDefinition, axle: number): number {
  const t = def.axles[axle]!.trackWidth;
  return t > 0 ? t : def.chassis.trackWidth;
}

/** Static vertical load on one wheel of an axle, N (statics: W_f L = W b). */
export function staticWheelLoad(def: VehicleDefinition, axle: number): number {
  const c = def.chassis;
  const share =
    axle === 0 ? (c.wheelbase - c.cgToFrontAxle) / c.wheelbase : c.cgToFrontAxle / c.wheelbase;
  return 0.5 * c.mass * GRAVITY * share;
}

/** Sprung mass over one corner of an axle, kg. */
export function sprungCornerMass(def: VehicleDefinition, axle: number): number {
  return staticWheelLoad(def, axle) / GRAVITY - (def.axles[axle]!.suspension.unsprungMass ?? 0);
}

/** Unloaded radius of an axle's tire, m. */
export function tireRadius(axle: AxleDefinition): number {
  const t = axle.tire;
  return (t.model === "feel" ? t.radius : t.unloadedRadius) ?? 0.31;
}

/** Vertical stiffness of an axle's tire, N/m. */
export function tireVerticalStiffness(axle: AxleDefinition): number {
  const t = axle.tire;
  return t.verticalStiffness ?? 250000;
}

/**
 * Peak longitudinal friction coefficient of an axle's tire at its nominal
 * load: the feel tire's `peakFriction × longitudinalFrictionRatio`
 * (ADR-0037); the Magic Formula's `PDX1 × LMUX` [DERIVED: the peak at the
 * nominal load, no camber or pressure].
 */
export function tirePeakFrictionLong(axle: AxleDefinition): number {
  const t = axle.tire;
  if (t.model === "feel") return (t.peakFriction ?? 1) * (t.longitudinalFrictionRatio ?? 1);
  const pdx1 = typeof t.pdx1 === "number" ? t.pdx1 : 1;
  const lmux = typeof t.lmux === "number" ? t.lmux : 1;
  return pdx1 * lmux;
}

/** A `[rpm, value]` curve, linear between points and held at the ends. */
function curveAt(curve: ReadonlyArray<readonly [number, number]>, rpm: number): number {
  const first = curve[0];
  if (first === undefined) return 0;
  if (!(rpm > first[0])) return first[1];
  for (let k = 1; k < curve.length; k++) {
    const [x1, y1] = curve[k]!;
    if (rpm < x1) {
      const [x0, y0] = curve[k - 1]!;
      return y0 + ((y1 - y0) * (rpm - x0)) / (x1 - x0);
    }
  }
  return curve[curve.length - 1]![1];
}

/** Peak power of a power unit, W, and the engine speed it comes at, rpm. */
export function peakPower(pu: PowerUnitDefinition): { power: number; rpm: number } {
  switch (pu.kind) {
    case "combustion": {
      // The curve is piecewise linear, so T·w is quadratic on each segment:
      // its maximum is at a point or at the vertex inside a falling segment.
      // Only rpm up to the redline counts.
      const curve = pu.torqueCurve ?? [];
      const redline = pu.redlineRpm ?? Infinity;
      let best = 0;
      let bestRpm = 0;
      const consider = (rpm: number): void => {
        if (!(rpm > 0) || rpm > redline) return;
        const p = curveAt(curve, rpm) * rpm * RPM_TO_RAD;
        if (p > best) {
          best = p;
          bestRpm = rpm;
        }
      };
      for (let i = 0; i < curve.length; i++) {
        const [r0, t0] = curve[i]!;
        consider(r0);
        const next = curve[i + 1];
        if (next) {
          const s = (next[1] - t0) / (next[0] - r0);
          if (s < 0) {
            const vertex = (s * r0 - t0) / (2 * s);
            if (vertex > r0 && vertex < next[0]) consider(vertex);
          }
        }
      }
      return { power: best, rpm: bestRpm };
    }
    case "electric": {
      const power = pu.maxPower ?? 0;
      const torque = pu.maxTorque ?? 0;
      return { power, rpm: torque > 0 ? (power / torque) * RAD_TO_RPM : 0 };
    }
    case "direct": {
      // T = Tmax (1 − w / wmax) peaks in power at wmax / 2.
      const t = pu.maxWheelTorque ?? 0;
      const w = pu.maxWheelSpeed ?? 0;
      return { power: 0.25 * t * w, rpm: 0.5 * w * RAD_TO_RPM };
    }
  }
}

/**
 * Drag-limited top speed on the flat, m/s: peak power equals drag plus
 * rolling resistance, P = (½ ρ Cd A v² + Crr m g) v (Gillespie,
 * Fundamentals of Vehicle Dynamics, ch. 2) [DERIVED: no gearing or
 * transmission loss, no lift]. Solved by bisection.
 */
export function dragLimitedTopSpeed(def: VehicleDefinition): number {
  const power = peakPower(def.drivetrain.powerUnit).power;
  const drag = 0.5 * def.aero.airDensity * def.aero.dragCoefficient * def.aero.frontalArea;
  const crr = (a: AxleDefinition): number =>
    a.tire.model === "feel" ? (a.tire.rollingResistance ?? 0.012) : 0.012;
  const rolling = 0.5 * (crr(def.axles[0]!) + crr(def.axles[1]!)) * def.chassis.mass * GRAVITY;
  let lo = 0;
  let hi = 300;
  for (let i = 0; i < 100; i++) {
    const v = 0.5 * (lo + hi);
    if ((drag * v * v + rolling) * v > power) hi = v;
    else lo = v;
  }
  return 0.5 * (lo + hi);
}

/** Highest torque of the power unit anywhere, N·m at the gearbox input (at the carrier for the direct drive). */
function maxPowerUnitTorque(pu: PowerUnitDefinition): number {
  switch (pu.kind) {
    case "combustion":
      return (pu.torqueCurve ?? []).reduce((m, [, t]) => Math.max(m, t), 0);
    case "electric":
      return pu.maxTorque ?? 0;
    case "direct":
      return pu.maxWheelTorque ?? 0;
  }
}

/** Radius of the driven tires, m: the rear's when it is driven. */
function drivenRadius(def: VehicleDefinition): number {
  return tireRadius(def.axles[1]!.driven ? def.axles[1]! : def.axles[0]!);
}

/**
 * Highest natural frequency the checks know of, Hz: wheel hop on the bump
 * stop, a solid beam's roll, or a massless corner on its bump stop.
 */
export function stiffestModeFrequency(def: VehicleDefinition): number {
  let highest = 0;
  for (let a = 0; a < 2; a++) {
    const axle = def.axles[a]!;
    const s = axle.suspension;
    const kt = tireVerticalStiffness(axle);
    const mu = s.unsprungMass ?? 0;
    let omega2: number;
    if (mu > 0) {
      // Wheel hop on the bump stop, the bar working against the other
      // wheel: (k + k_bar + k_stop + k_t) / m_u (Gillespie ch. 5).
      omega2 = (s.springRate + s.antiRollStiffness + s.bumpStopStiffness + kt) / mu;
      if (s.kind === "solid") {
        // The beam's roll (tramp): stiffness about its centre over its roll
        // inertia (ADR-0028).
        const half = 0.5 * axleTrack(def, a);
        const inertia = (s.beamRollInertia ?? 0) > 0 ? s.beamRollInertia! : 2 * mu * half * half;
        const k =
          2 * (s.springRate + s.bumpStopStiffness + kt) * half * half +
          s.antiRollStiffness * 4 * half * half;
        omega2 = Math.max(omega2, k / inertia);
      }
    } else {
      // Massless corner: the body corner on its bump stop.
      const m = Math.max(1e-6, sprungCornerMass(def, a));
      omega2 = (s.springRate + s.antiRollStiffness + s.bumpStopStiffness) / m;
    }
    highest = Math.max(highest, Math.sqrt(Math.max(0, omega2)) / (2 * Math.PI));
  }
  return highest;
}

// ------------------------------------------------------------- checks --

/**
 * Check a complete definition (from `Skidpad.completeDefinition`) for
 * setups that are valid but will not drive well, in a fixed order. An
 * empty list means nothing was found. An invalid definition gives one
 * `invalidDefinition` warning and nothing else, since the other checks
 * divide by fields that may be zero.
 */
export function checkSetup(def: VehicleDefinition, context: SetupContext = {}): SetupWarning[] {
  const out: SetupWarning[] = [];
  const add = (
    code: SetupWarningCode,
    message: string,
    field: string,
    axle: number,
    direction: 1 | -1 | 0,
    value: number,
    limit: number,
  ): void => {
    out.push({ code, message, field, axle, direction, value, limit });
  };

  const valid = validateDefinition(def);
  if (!valid.ok || def.axles?.length !== 2) {
    add(
      "invalidDefinition",
      valid.errors[0] ?? "the definition needs two axles",
      "",
      -1,
      0,
      valid.errors.length,
      0,
    );
    return out;
  }

  const L = SETUP_LIMITS;
  const c = def.chassis;
  const weight = c.mass * GRAVITY;
  const hOverL = c.cgHeight / c.wheelbase;

  // Bottoming: under 1 g of braking each front spring carries half the
  // pitch transfer m g h / L that the links do not (anti-dive, ADR-0018;
  // Gillespie ch. 3). The compression must stay inside the bump travel.
  {
    const s = def.axles[0]!.suspension;
    const transfer = 0.5 * weight * L.brakingDecel * hOverL * Math.max(0, 1 - s.antiBrake);
    const compression = transfer / s.springRate;
    if (compression > s.travelBump)
      add(
        "bottomsUnderBraking",
        "The front springs are too soft for their travel: the car hits the bump stops under hard braking.",
        "axles[0].suspension.springRate",
        0,
        1,
        compression,
        s.travelBump,
      );
  }

  for (let a = 0; a < 2; a++) {
    const axle = def.axles[a]!;
    const s = axle.suspension;
    const kt = tireVerticalStiffness(axle);
    // Tire skip: with a real wheel mass the tire must be the stiffer
    // spring, or the hop mode is barely damped by the body and the tire
    // leaves the road over bumps [DERIVED; Gillespie ch. 5 puts road tires
    // near ten times the suspension rate].
    if ((s.unsprungMass ?? 0) > 0 && s.springRate > kt)
      add(
        "springStifferThanTire",
        "The spring is stiffer than the tire: the wheel will skip over bumps instead of following the road.",
        `axles[${a}].suspension.springRate`,
        a,
        -1,
        s.springRate,
        kt,
      );

    // Ride frequency f = sqrt(k / m_s) / 2π (Milliken & Milliken, RCVD
    // ch. 16): road cars 1 to 2 Hz, race cars and karts higher. The band is
    // wide; outside it the car wallows or is rigid.
    const ms = sprungCornerMass(def, a);
    const f = Math.sqrt(s.springRate / ms) / (2 * Math.PI);
    if (f < L.rideFrequencyMin)
      add(
        "rideFrequency",
        "The springs are very soft for the car's weight: it will wallow and pitch.",
        `axles[${a}].suspension.springRate`,
        a,
        1,
        f,
        L.rideFrequencyMin,
      );
    else if (f > L.rideFrequencyMax)
      add(
        "rideFrequency",
        "The springs are very stiff for the car's weight: the body will shake on every bump.",
        `axles[${a}].suspension.springRate`,
        a,
        -1,
        f,
        L.rideFrequencyMax,
      );

    // Damping ratio of the corner, mean of bump and rebound over the
    // critical 2 sqrt(k m_s) (same sources). Below the band the body keeps
    // bouncing; above it the damper acts as a strut.
    const zeta = (0.5 * (s.bumpDamping + s.reboundDamping)) / (2 * Math.sqrt(s.springRate * ms));
    if (zeta < L.dampingRatioMin)
      add(
        "dampingRatio",
        "The dampers are too weak for the springs: the body will keep bouncing after a bump.",
        `axles[${a}].suspension.bumpDamping`,
        a,
        1,
        zeta,
        L.dampingRatioMin,
      );
    else if (zeta > L.dampingRatioMax)
      add(
        "dampingRatio",
        "The dampers are stiffer than critical: the suspension will barely move over bumps.",
        `axles[${a}].suspension.bumpDamping`,
        a,
        -1,
        zeta,
        L.dampingRatioMax,
      );
  }

  // Static stability factor T / 2h: below 1 the car tips before its tires
  // slide on dry road (NHTSA rollover resistance rating, 68 FR 59250, 2003).
  {
    const track = Math.min(axleTrack(def, 0), axleTrack(def, 1));
    const ssf = track / (2 * c.cgHeight);
    if (ssf < L.staticStabilityMin)
      add(
        "rolloverRisk",
        "The centre of mass is high for the track width: the car may roll over in hard cornering.",
        "chassis.cgHeight",
        -1,
        -1,
        ssf,
        L.staticStabilityMin,
      );
  }

  // Lock order without ABS. Adhesion each axle uses at braking ratio z:
  // f_front = B_f z / (psi_f + z h / L), f_rear = B_r z / (psi_r − z h / L),
  // B the axle's share of brake force and psi its static share (FMVSS 135
  // S7.4.4; Limpert, Brake Design and Safety, ch. 7). An axle locks where f
  // reaches its tire's peak friction. The rears may not lock first at
  // braking ratios up to 0.8, as in FMVSS 135 S7.2.1, which exempts cars
  // with ABS.
  if (!def.assists.abs.enabled) {
    const forceFront = def.axles[0]!.maxBrakeTorque / tireRadius(def.axles[0]!);
    const forceRear = def.axles[1]!.maxBrakeTorque / tireRadius(def.axles[1]!);
    const total = forceFront + forceRear;
    if (total > 0 && forceRear > 0) {
      const bf = forceFront / total;
      const br = forceRear / total;
      const psiF = (c.wheelbase - c.cgToFrontAxle) / c.wheelbase;
      const psiR = c.cgToFrontAxle / c.wheelbase;
      const muF = tirePeakFrictionLong(def.axles[0]!);
      const muR = tirePeakFrictionLong(def.axles[1]!);
      const zRear = (muR * psiR) / (br + muR * hOverL);
      const denomFront = bf - muF * hOverL;
      const zFront = denomFront > 0 ? (muF * psiF) / denomFront : 1e9;
      // Both brakes at full pedal: maxBrakeTorque is the whole axle's.
      const zReach = total / weight;
      if (zRear < zFront && zRear <= zReach && zRear <= L.rearLockBrakingRatio)
        add(
          "rearBrakesLockFirst",
          "Too much rear brake: without ABS the rear wheels lock first and the car will spin under braking.",
          "axles[1].maxBrakeTorque",
          1,
          -1,
          zRear,
          L.rearLockBrakingRatio,
        );
    }
  }

  // Inertia against a uniform box on wheelbase, track and twice the
  // centre-of-mass height, I = m (a² + b²) / 12. A car carries mass past
  // its axles, so far less than a share of that box is not a car [DERIVED:
  // the lowest class preset ratio is the kart's roll, 0.50].
  {
    const lw = c.wheelbase;
    const tw = Math.min(axleTrack(def, 0), axleTrack(def, 1));
    const hh = 2 * c.cgHeight;
    const share = L.boxInertiaShare;
    const boxYaw = (c.mass * (lw * lw + tw * tw)) / 12;
    const boxRoll = (c.mass * (tw * tw + hh * hh)) / 12;
    const boxPitch = (c.mass * (lw * lw + hh * hh)) / 12;
    if (c.yawInertia < share * boxYaw)
      add(
        "inertiaTooLow",
        "The yaw inertia is too low for a car this size: it will turn twitchily.",
        "chassis.yawInertia",
        -1,
        1,
        c.yawInertia / boxYaw,
        share,
      );
    if (c.rollInertia < share * boxRoll)
      add(
        "inertiaTooLow",
        "The roll inertia is too low for a car this size: the body will flick in roll.",
        "chassis.rollInertia",
        -1,
        1,
        c.rollInertia / boxRoll,
        share,
      );
    if (c.pitchInertia < share * boxPitch)
      add(
        "inertiaTooLow",
        "The pitch inertia is too low for a car this size: the body will flick in pitch.",
        "chassis.pitchInertia",
        -1,
        1,
        c.pitchInertia / boxPitch,
        share,
      );
  }

  // Wheelspin in top gear: the largest drive force in the tallest gear
  // against the driven tires' grip, mu W (Gillespie ch. 2), with each
  // axle's aerodynamic lift at the speed where that force comes (ADR-0015:
  // L = ½ ρ A C_L v² per axle, positive up).
  {
    const dt = def.drivetrain;
    const tr = dt.transmission;
    const pu = dt.powerUnit;
    const ratio = pu.kind === "direct" ? 1 : tr.gears[tr.gears.length - 1]! * tr.finalDrive;
    const radius = drivenRadius(def);
    const force = (maxPowerUnitTorque(pu) * ratio) / radius;
    // Power-unit speed of that torque: the combustion curve's peak; motors
    // and the direct drive make it from standstill.
    let peakOmega = 0;
    if (pu.kind === "combustion") {
      let best = -1;
      for (const [rpm, t] of pu.torqueCurve ?? []) {
        if (t > best) {
          best = t;
          peakOmega = rpm * RPM_TO_RAD;
        }
      }
    }
    const speed = (peakOmega / ratio) * radius;
    const q = 0.5 * def.aero.airDensity * def.aero.frontalArea * speed * speed;
    const lift = [q * def.aero.liftCoefficientFront, q * def.aero.liftCoefficientRear];
    let grip = 0;
    for (let a = 0; a < 2; a++)
      if (def.axles[a]!.driven)
        grip +=
          Math.max(0, 2 * staticWheelLoad(def, a) - lift[a]!) * tirePeakFrictionLong(def.axles[a]!);
    if (grip > 0 && force > grip)
      add(
        "wheelspinInEveryGear",
        "More torque than the tires can put down: the driven wheels will spin at full throttle even in top gear.",
        "drivetrain.transmission.finalDrive",
        -1,
        -1,
        force,
        grip,
      );
  }

  // Substeps per period of the stiffest mode. Semi-implicit Euler is
  // stable below w dt = 2 (Hairer, Lubich & Wanner, Geometric Numerical
  // Integration, ch. I); ten per period (w dt = 0.63) keeps the margin the
  // divergence guard should never need [DERIVED].
  {
    const needed = L.substepsPerPeriod * stiffestModeFrequency(def);
    if (def.simulation.substepRateHz < needed)
      add(
        "substepRateTooLow",
        "The substep rate is too low for how stiff the suspension and tires are: the car may shake or reset.",
        "simulation.substepRateHz",
        -1,
        1,
        def.simulation.substepRateHz,
        needed,
      );
  }

  for (let a = 0; a < 2; a++) {
    const mesh = context.meshWheelRadius?.[a] ?? 0;
    if (mesh > 0) {
      const r = tireRadius(def.axles[a]!);
      if (Math.abs(r - mesh) / mesh > L.wheelRadiusTolerance)
        add(
          "wheelRadiusMismatch",
          "The tire radius differs from the wheel on the mesh: the car will float above or sink into the road.",
          def.axles[a]!.tire.model === "feel"
            ? `axles[${a}].tire.radius`
            : `axles[${a}].tire.unloadedRadius`,
          a,
          r < mesh ? 1 : -1,
          r,
          mesh,
        );
    }
  }
  return out;
}
