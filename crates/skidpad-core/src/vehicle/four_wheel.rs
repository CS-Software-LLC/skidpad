//! Four wheels on independent raycast suspension over a six-degree-of-freedom
//! chassis proxy (ADR-0002, ADR-0009).
//!
//! Sources: Milliken & Milliken, *Race Car Vehicle Dynamics*, ch. 16 and 18
//! (ride and roll rates, lateral load transfer through roll stiffness);
//! T. D. Gillespie, *Fundamentals of Vehicle Dynamics*, ch. 5 and 6;
//! Pacejka, *Tire and Vehicle Dynamics*, ch. 1 (vehicle-level load transfer).
//!
//! Each corner is a strut along the body's −z axis: a ray from the top of
//! travel finds the ground, the compression gives the spring force, the
//! compression rate the damper force, and the left-right travel difference
//! the anti-roll bar force. The tire sits at the ray hit with the corner's
//! total suspension force as its vertical load. By default there is no
//! unsprung mass: the wheel is massless and rigid, so the only vertical modes
//! are the body's heave, pitch and roll, which keeps every substep rate in the
//! supported range stable (stable beats accurate).
//!
//! An axle with `suspension.unsprungMass` above zero gives each of its wheels
//! its own travel along the strut (ADR-0028): the textbook two-mass quarter
//! car, with the tire a vertical spring and damper between the wheel and the
//! ray hit. The wheel is stepped with a linearly implicit Euler update, so
//! the wheel-hop mode stays stable at every supported rate.
//!
//! The chassis is the proxy of ADR-0002. In the built-in host the proxy *is*
//! the vehicle and this struct integrates its pose on flat ground. Under an
//! external host (Rapier, Jolt) the host writes pose and velocities at the
//! start of each host step, contact planes once per host step, and reads the
//! accumulated impulses at the end; the proxy pose integrated here is only
//! used to move the rays between substeps and is discarded.

use super::Derived;
use crate::assists::{self, AssistTelemetry, WheelObs};
use crate::definition::{ChassisDef, SuspensionKind, VehicleDefinition};
use crate::drivetrain::{Drivetrain, WheelDyn};
use crate::geom::{Quat, Vec3};
use crate::input::VehicleInput;
use crate::snapshot::Snapshottable;
use crate::surface::{Surface, SurfaceTable, Texture};
use crate::telemetry as t;
use crate::tire::envelope::{
    TireEnvelope, TireEnvelopeInput, TireEnvelopeResult, TirePoint, TirePointHit, TIRE_POINT_ASIDE,
    TIRE_POINT_COUNT, TIRE_POINT_EXTRA_REACH, TIRE_POINT_REACH,
};
use crate::tire::thermal::{
    self, TireThermalEffects, TireThermalFlows, TireThermalInput, TireThermalState,
};
use crate::tire::wear;
use crate::tire::{
    clamp_to_friction, kinematic_slip, low_speed_fade, TireInput, TireModel, TireOutput,
    TireTransient,
};
use crate::world::TireChange;
use crate::GRAVITY;
use skidpad_math as m;

pub const WHEEL_COUNT: usize = 4;
pub const FL: usize = 0;
pub const FR: usize = 1;
pub const RL: usize = 2;
pub const RR: usize = 3;

/// The body along its up axis as the sprung mass (ADR-0028): heave, roll
/// and pitch with the wheels' share of the mass and inertias taken out.
#[derive(Clone, Copy, Debug, Default)]
struct SprungBody {
    /// `Jᵢ`: (heave, roll rate, pitch rate) to corner `i`'s rate along up.
    jacobian: [[f64; 3]; WHEEL_COUNT],
    /// Inverse of the sprung mass matrix `M − Σ Jᵢᵀ M_u,ij Jⱼ`, summed over
    /// each axle's two wheels.
    inv: [[f64; 3]; 3],
    /// Each corner's acceleration along up from the forces before the
    /// wheels' own, gravity left out.
    corner_accel: [f64; WHEEL_COUNT],
    /// `Jᵢ M_s⁻¹ Jᵢᵀ`: the body's inverse mass at corner `i`.
    corner_inv_mass: [f64; WHEEL_COUNT],
}

impl SprungBody {
    #[allow(clippy::too_many_arguments)]
    fn new(
        mass: f64,
        roll_inertia: f64,
        pitch_inertia: f64,
        axle_mass: &[[[f64; 2]; 2]; 2],
        wheels: &[WheelState; WHEEL_COUNT],
        pos: Vec3,
        orient: Quat,
        load: [f64; 3],
    ) -> Self {
        let mut b = SprungBody::default();
        let mut mm = [
            [mass, 0.0, 0.0],
            [0.0, roll_inertia, 0.0],
            [0.0, 0.0, pitch_inertia],
        ];
        for (j, w) in b.jacobian.iter_mut().zip(wheels) {
            let r = orient.inverse_rotate(w.hub - pos);
            *j = [1.0, r.y, -r.x];
        }
        for (axle, ma) in axle_mass.iter().enumerate() {
            for (a, row_m) in ma.iter().enumerate() {
                for (c, &mab) in row_m.iter().enumerate() {
                    if mab == 0.0 {
                        continue;
                    }
                    let ja = b.jacobian[2 * axle + a];
                    let jb = b.jacobian[2 * axle + c];
                    for (row, jr) in mm.iter_mut().zip(ja) {
                        for (e, jc) in row.iter_mut().zip(jb) {
                            *e -= mab * jr * jc;
                        }
                    }
                }
            }
        }
        b.inv = inverse3(&mm);
        let q = b.solve(load);
        for i in 0..WHEEL_COUNT {
            let j = b.jacobian[i];
            b.corner_accel[i] = dot3(j, q);
            b.corner_inv_mass[i] = dot3(j, b.solve(j));
        }
        b
    }

    /// `Jᵢ M_s⁻¹ Jⱼᵀ`: how a force along up at corner `j` accelerates
    /// corner `i`.
    fn coupling(&self, i: usize, j: usize) -> f64 {
        dot3(self.jacobian[i], self.solve(self.jacobian[j]))
    }

    /// `M_s⁻¹ v`.
    fn solve(&self, v: [f64; 3]) -> [f64; 3] {
        [
            dot3(self.inv[0], v),
            dot3(self.inv[1], v),
            dot3(self.inv[2], v),
        ]
    }
}

fn dot3(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// Inverse of a 3×3 matrix by its adjugate.
fn inverse3(a: &[[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let c00 = a[1][1] * a[2][2] - a[1][2] * a[2][1];
    let c01 = a[1][2] * a[2][0] - a[1][0] * a[2][2];
    let c02 = a[1][0] * a[2][1] - a[1][1] * a[2][0];
    let det = a[0][0] * c00 + a[0][1] * c01 + a[0][2] * c02;
    let d = 1.0 / det;
    [
        [
            c00 * d,
            (a[0][2] * a[2][1] - a[0][1] * a[2][2]) * d,
            (a[0][1] * a[1][2] - a[0][2] * a[1][1]) * d,
        ],
        [
            c01 * d,
            (a[0][0] * a[2][2] - a[0][2] * a[2][0]) * d,
            (a[0][2] * a[1][0] - a[0][0] * a[1][2]) * d,
        ],
        [
            c02 * d,
            (a[0][1] * a[2][0] - a[0][0] * a[2][1]) * d,
            (a[0][0] * a[1][1] - a[0][1] * a[1][0]) * d,
        ],
    ]
}

/// Who integrates the chassis pose.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum HostMode {
    /// The built-in minimal host: flat ground at z = 0, pose integrated here.
    #[default]
    Builtin,
    /// An external rigid-body engine owns the pose and applies the impulses
    /// this model accumulates.
    External,
}

/// Ground under one wheel for the current host step: a plane through
/// `point` with unit `normal`, moving at `surface_velocity`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WheelContact {
    pub hit: bool,
    pub point: Vec3,
    pub normal: Vec3,
    pub surface_velocity: Vec3,
    pub surface_id: u32,
}

impl Default for WheelContact {
    fn default() -> Self {
        WheelContact::flat_ground()
    }
}

impl WheelContact {
    /// Level ground at z = 0.
    pub const fn flat_ground() -> Self {
        WheelContact {
            hit: true,
            point: Vec3::ZERO,
            normal: Vec3::Z,
            surface_velocity: Vec3::ZERO,
            surface_id: 0,
        }
    }

    pub const fn none() -> Self {
        WheelContact {
            hit: false,
            point: Vec3::ZERO,
            normal: Vec3::Z,
            surface_velocity: Vec3::ZERO,
            surface_id: 0,
        }
    }
}

/// Fixed geometry of one corner, derived from the definition.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WheelGeometry {
    /// Ray origin in the body frame (top of suspension travel).
    pub ray_origin: Vec3,
    /// Ray direction in the body frame (unit, −z).
    pub ray_direction: Vec3,
    /// Ray length beyond which the wheel is airborne.
    pub ray_length: f64,
    /// Tire unloaded radius, m.
    pub radius: f64,
    /// Static spring compression at ride height, m.
    pub static_compression: f64,
    /// Static vertical load, N.
    pub static_load: f64,
    /// +1 for left wheels, −1 for right.
    pub side: f64,
    /// Unsprung mass of this wheel, kg; zero for the massless strut
    /// (ADR-0028).
    pub unsprung_mass: f64,
    /// Tire vertical stiffness, N/m, and damping, N·s/m (ADR-0028). Used
    /// only with unsprung mass.
    pub tire_rate: f64,
    pub tire_damping: f64,
    /// Tire deflection at ride height under the static load, m (ADR-0028).
    /// The ray is this much longer than the massless strut's so the tire
    /// can unload fully before the wheel leaves the ground.
    pub tire_static_deflection: f64,
}

/// Dynamic state and last outputs of one wheel.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WheelState {
    /// Wheel angular velocity, rad/s.
    pub omega: f64,
    /// Transient slip state (ADR-0005).
    pub transient: TireTransient,
    /// Wheel spin angle for rendering, rad, wrapped to (−π, π].
    pub spin_angle: f64,
    /// Suspension travel of a wheel with unsprung mass, m (+ bump), and its
    /// rate, m/s (ADR-0028). In the snapshot only when the vehicle has
    /// unsprung mass; zero otherwise.
    pub hub_travel: f64,
    pub hub_rate: f64,
    /// Twist of a steered wheel against its contact patch, rad about the
    /// contact normal (ADR-0039): the wheel's yaw since the patch last
    /// stuck, less what rolling has unwound. In the snapshot only when the
    /// vehicle has the parking twist; zero otherwise.
    pub patch_twist: f64,
    // --- derived per substep, not part of the snapshot ---
    pub in_contact: bool,
    /// Suspension compression from the static ride position, m (+ bump).
    pub travel: f64,
    /// Compression rate, m/s.
    pub travel_rate: f64,
    /// Total suspension force along the strut, N.
    pub susp_force: f64,
    /// Tire vertical load, N.
    pub load: f64,
    /// Road-wheel steer angle, rad (+ toward +y).
    pub steer: f64,
    /// Inclination angle at the contact, rad (ISO camber).
    pub camber: f64,
    pub kinematic_ratio: f64,
    pub kinematic_angle: f64,
    pub out: TireOutput,
    pub drive_torque: f64,
    pub brake_torque: f64,
    pub locked: bool,
    /// Hub centre, world frame.
    pub hub: Vec3,
    /// Contact point, world frame.
    pub contact_point: Vec3,
    /// Surface id of the contact this substep ran on (ADR-0014).
    pub surface_id: u32,
    /// Grip scale of that surface.
    pub surface_grip: f64,
    /// Ploughing drag the surface put on the chassis at this contact, N.
    pub surface_drag: f64,
    /// Road texture under the contact this substep (ADR-0036); zero on a
    /// smooth surface.
    pub texture: Texture,
    /// Force of the texture's slope on the wheel along its heading, N,
    /// negative climbing a rise (ADR-0036).
    pub texture_fx: f64,
    /// Geometric lateral load transfer on this wheel through its axle's
    /// roll centre, N (ADR-0016). Positive adds load.
    pub geometric_load: f64,
    /// Vertical force this wheel's links put on the body from its axle's
    /// longitudinal tire force, N (anti-dive, anti-squat; ADR-0018).
    /// Positive adds load and pushes the body up.
    pub pitch_load: f64,
    /// Toe of this wheel, rad, positive toe-in: the static toe plus its
    /// travel curve (ADR-0026).
    pub toe: f64,
    /// Compliance steer of this wheel this substep, rad about +z (ADR-0027).
    pub compliance_steer: f64,
    /// Tire deflection beyond the ray hit, m, negative when the wheel is off
    /// the ground (ADR-0028). Zero for the massless strut.
    pub tire_deflection: f64,
    /// Rate of `tire_deflection`, m/s.
    pub tire_deflection_rate: f64,
    /// Tire vertical spring and damper force, N (ADR-0028). Zero for the
    /// massless strut, whose tire load is the suspension force.
    pub tire_force: f64,
    /// Moment of the twisted contact patch on the wheel, N·m about the
    /// contact normal (ADR-0039), included in `out.mz`. Zero without the
    /// parking twist.
    pub twist_moment: f64,
    /// Moment that slides this wheel's contact patch, N·m, faded with
    /// rolling speed like `twist_moment` (ADR-0039). Zero without the
    /// parking twist.
    pub twist_limit: f64,
    /// Tread, carcass and inside-air temperatures (ADR-0044). Held at the
    /// start values while `tireHeat` is off.
    pub thermal: TireThermalState,
    /// What the temperatures and pressure do to the tire this substep; all
    /// 1 while `tireHeat` is off.
    pub thermal_effects: TireThermalEffects,
    /// Inflation pressure, Pa gauge (ADR-0044).
    pub pressure: f64,
    /// Share of the tread worn away, 0 to 1 (ADR-0055). Stays at 0 while
    /// `tireWear` is off.
    pub tread_worn: f64,
    /// Power the contact force lost to sliding this substep, W (ADR-0044);
    /// only with `tireHeat` or `tireWear` on.
    pub sliding_power: f64,
    /// Mean heat flows of this substep, W (ADR-0044).
    pub heat_flows: TireThermalFlows,
    /// How much the air cools this tire, from its speed when last
    /// refreshed (ADR-0044); 0 until the first substep.
    pub air_factor: f64,
    /// The round tire on the five road checks this substep (ADR-0045);
    /// unchanged ground with one check.
    pub envelope: TireEnvelopeResult,
    /// Push from an edge being rolled over, along the wheel's heading, N
    /// (ADR-0045). Zero with one check.
    pub edge_force: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FourWheelVehicle {
    def: VehicleDefinition,
    /// Constants of the definition, rebuilt whenever it changes.
    derived: Derived,
    geometry: [WheelGeometry; WHEEL_COUNT],
    pub host_mode: HostMode,
    pub contacts: [WheelContact; WHEEL_COUNT],
    // --- simulation state (everything in the snapshot) ---
    pub time: f64,
    /// Centre of mass, world frame.
    pub pos: Vec3,
    /// Body orientation (body → world).
    pub orient: Quat,
    /// Linear velocity of the centre of mass, world frame.
    pub vel: Vec3,
    /// Angular velocity, body frame.
    pub omega: Vec3,
    pub wheels: [WheelState; WHEEL_COUNT],
    /// Power unit, clutch, gearbox and differentials (ADR-0011); its state
    /// is in the snapshot.
    pub drivetrain: Drivetrain,
    // --- host-step accumulators (external host mode) ---
    /// Net impulse of everything except gravity over the host step, world
    /// frame, N·s.
    pub impulse: Vec3,
    /// Net angular impulse over the host step, world frame, N·m·s.
    pub angular_impulse: Vec3,
    // --- derived outputs of the last substep ---
    pub steer_angle: f64,
    /// Body-frame acceleration from forces other than gravity, m/s².
    pub accel_body: Vec3,
    pub drag_force: f64,
    /// Hand-wheel torque in the sign of the steer input, N·m (ADR-0012).
    pub steering_torque: f64,
    /// Force on the steering rack, N.
    pub rack_force: f64,
    /// `steering_torque` split by source (ADR-0031), N·m at the hand wheel:
    /// see [`VehicleDefinition::steering_parts`].
    pub steering_parts: [f64; 5],
    /// The parking twist's share of `steering_torque`, N·m at the hand
    /// wheel in the same sign, and the hand-wheel torque that slides the
    /// steered patches (ADR-0039). A force-feedback host sends the share as
    /// wheel friction of that size instead of motor torque. Zero without
    /// the twist.
    pub steer_twist: f64,
    pub steer_twist_friction: f64,
    /// What the assists did this substep (ADR-0013).
    pub assist_telemetry: AssistTelemetry,
    /// Aero lift at the front and rear axle this substep, N, positive up
    /// (ADR-0015).
    pub aero_lift: [f64; 2],
    /// Shares of the drag and the lift lost to a car ahead (ADR-0058), set
    /// by the world every host step; zero without the slipstream.
    pub slipstream: [f64; 2],
    /// Mass on board beyond the definition's, kg (ADR-0057). Set by the
    /// host; not in the snapshot.
    pub extra_mass: f64,
    /// Lateral tire force of each axle in the body frame at the end of the
    /// last substep, N: the input to the next substep's geometric load
    /// transfer through the roll centres (ADR-0016). Lagging one substep
    /// keeps the load–force loop explicit; the loop gain `h_rc / t` times
    /// the load sensitivity is far below one. In the snapshot.
    pub axle_fy_prev: [f64; 2],
    /// Longitudinal tire force of each axle in the body frame over the last
    /// substep, N: the input to the next substep's anti-dive and anti-squat
    /// (ADR-0018), lagged one substep like `axle_fy_prev`. In the snapshot.
    pub axle_fx_prev: [f64; 2],
    /// Lateral tire force of each wheel in the body frame at the end of the
    /// last substep, N: the input to the per-wheel link forces of an axle
    /// with a roll-centre curve (ADR-0026), lagged like `axle_fy_prev`. In
    /// the snapshot.
    pub wheel_fy_prev: [f64; WHEEL_COUNT],
    /// Total kingpin torque of the steered wheels at the end of the last
    /// substep, N·m about +z: the input to the next substep's aligning-torque
    /// compliance steer (ADR-0027), lagged like `axle_fy_prev`. In the
    /// snapshot.
    pub kingpin_prev: f64,
    /// Whether the wheels' `steer` holds the last substep's angle, so the
    /// parking twist can take the change (ADR-0039). False after a reset,
    /// whose wheels were never steered. In the snapshot with the twist.
    pub twist_primed: bool,
    /// Surface id the built-in flat ground carries under each wheel
    /// (ADR-0014). An external host tags each contact itself.
    pub builtin_surface_ids: [u32; WHEEL_COUNT],
    /// Ground slope under the built-in host as the rise per metre along
    /// world +x (grade) and world +y (cross slope). The built-in ground
    /// stays the plane z = 0 and gravity is tilted instead, which is the
    /// same physics; an external host has real geometry and its own
    /// gravity, so the slope is ignored in external mode. Not part of the
    /// definition or the snapshot.
    pub ground_slope: [f64; 2],
    /// Each tire's five road checks (ADR-0045): this host step's hits and
    /// the remembered ground. Not in the snapshot; a restore forgets it.
    pub envelopes: [TireEnvelope; WHEEL_COUNT],
    /// Whether this host step's contacts came as five per tire and the
    /// definition asks for them (ADR-0045).
    pub five_points_live: bool,
    /// Surface ids under each tire's left, middle and right strips this
    /// host step (ADR-0045); all the contact's with one check.
    pub strip_surfaces: [[u32; 3]; WHEEL_COUNT],
}

impl FourWheelVehicle {
    pub fn new(def: VehicleDefinition) -> Self {
        let drivetrain = Drivetrain::new(def.drivetrain.clone(), def.driven_axles(), WHEEL_COUNT);
        let mut v = Self {
            geometry: [WheelGeometry::default(); WHEEL_COUNT],
            drivetrain,
            derived: Derived::of(&def),
            def,
            host_mode: HostMode::Builtin,
            contacts: [WheelContact::flat_ground(); WHEEL_COUNT],
            time: 0.0,
            pos: Vec3::ZERO,
            orient: Quat::IDENTITY,
            vel: Vec3::ZERO,
            omega: Vec3::ZERO,
            wheels: [WheelState::default(); WHEEL_COUNT],
            impulse: Vec3::ZERO,
            angular_impulse: Vec3::ZERO,
            steer_angle: 0.0,
            accel_body: Vec3::ZERO,
            drag_force: 0.0,
            steering_torque: 0.0,
            rack_force: 0.0,
            steering_parts: [0.0; 5],
            steer_twist: 0.0,
            steer_twist_friction: 0.0,
            assist_telemetry: AssistTelemetry::default(),
            aero_lift: [0.0, 0.0],
            slipstream: [0.0, 0.0],
            extra_mass: 0.0,
            axle_fy_prev: [0.0, 0.0],
            axle_fx_prev: [0.0, 0.0],
            wheel_fy_prev: [0.0; WHEEL_COUNT],
            kingpin_prev: 0.0,
            twist_primed: false,
            builtin_surface_ids: [0; WHEEL_COUNT],
            ground_slope: [0.0, 0.0],
            envelopes: [TireEnvelope::default(); WHEEL_COUNT],
            five_points_live: false,
            strip_surfaces: [[0; 3]; WHEEL_COUNT],
        };
        v.compute_geometry();
        v.reset(0.0, 0.0, 0.0);
        v
    }

    /// Set the ground slope of the built-in flat world as the rise per
    /// metre along world +x (`grade`, 0.1 for a 10 % grade) and world +y
    /// (`cross`). A car heading +x faces uphill on a positive grade.
    pub fn set_ground_slope(&mut self, grade: f64, cross: f64) {
        self.ground_slope = [grade, cross];
    }

    /// Surface id of the built-in flat ground under every wheel (ADR-0014).
    /// Ignored in external host mode, where the host tags each contact.
    pub fn set_surface(&mut self, id: u32) {
        for w in 0..WHEEL_COUNT {
            self.set_wheel_surface(w, id);
        }
    }

    /// Surface id of the built-in flat ground under one wheel. Ignored in
    /// external host mode; out-of-range wheels are ignored.
    pub fn set_wheel_surface(&mut self, wheel: usize, id: u32) {
        if wheel >= WHEEL_COUNT {
            return;
        }
        self.builtin_surface_ids[wheel] = id;
        if self.host_mode == HostMode::Builtin {
            self.contacts[wheel].surface_id = id;
        }
    }

    /// Gravity vector in the world frame, m/s². In the built-in host the
    /// ground is the plane z = 0 and a slope is represented by tilting
    /// gravity: `g (−gx, −gy, −1) / N` with `N² = 1 + gx² + gy²`, which has
    /// `g cos θ` into the ground and `g sin θ` along it.
    fn gravity(&self) -> Vec3 {
        if self.host_mode == HostMode::External {
            return Vec3::new(0.0, 0.0, -GRAVITY);
        }
        let [gx, gy] = self.ground_slope;
        let n = m::sqrt(1.0 + gx * gx + gy * gy);
        Vec3::new(-gx, -gy, -1.0) * (GRAVITY / n)
    }

    pub fn definition(&self) -> &VehicleDefinition {
        &self.def
    }

    /// Replace the definition while keeping the state (live tuning).
    pub fn set_definition(&mut self, def: VehicleDefinition) {
        self.drivetrain
            .set_definition(def.drivetrain.clone(), def.driven_axles());
        self.derived = Derived::of(&def);
        self.def = def;
        self.compute_geometry();
    }

    pub fn geometry(&self) -> &[WheelGeometry; WHEEL_COUNT] {
        &self.geometry
    }

    fn compute_geometry(&mut self) {
        let c = &self.def.chassis;
        for i in 0..WHEEL_COUNT {
            let axle = i / 2;
            let half_track = 0.5 * self.def.axle_track(axle);
            let a = &self.def.axles[axle];
            let x = if axle == 0 {
                c.cg_to_front_axle
            } else {
                -self.def.cg_to_rear_axle()
            };
            let side = if i % 2 == 0 { 1.0 } else { -1.0 };
            let radius = a.tire.unloaded_radius();
            let s = &a.suspension;
            let static_load = self.def.static_wheel_load(axle);
            let mu = s.unsprung_mass;
            let (tire_rate, tire_damping) = a.tire.vertical_rates();
            let (spring_load, tire_static_deflection) = if mu > 0.0 {
                // The spring holds the body, the tire the body and the
                // wheel; both preloaded so ride height stays the
                // definition's (ADR-0028).
                (
                    static_load - mu * GRAVITY,
                    static_load / m::max(tire_rate, 1.0),
                )
            } else {
                (static_load, 0.0)
            };
            self.geometry[i] = WheelGeometry {
                // At ride height the hub sits at z = radius above ground and
                // the centre of mass at z = cg_height; the ray starts a full
                // bump travel above the hub.
                ray_origin: Vec3::new(x, side * half_track, radius - c.cg_height + s.travel_bump),
                ray_direction: Vec3::new(0.0, 0.0, -1.0),
                ray_length: radius + s.travel_bump + s.travel_droop + tire_static_deflection,
                radius,
                static_compression: spring_load / s.spring_rate,
                static_load,
                side,
                unsprung_mass: mu,
                tire_rate,
                tire_damping,
                tire_static_deflection,
            };
        }
    }

    /// Place the vehicle level at ride height, at rest.
    pub fn reset(&mut self, x: f64, y: f64, yaw: f64) {
        self.time = 0.0;
        self.pos = Vec3::new(x, y, self.def.chassis.cg_height);
        self.orient = Quat::from_yaw(yaw);
        self.vel = Vec3::ZERO;
        self.omega = Vec3::ZERO;
        self.impulse = Vec3::ZERO;
        self.angular_impulse = Vec3::ZERO;
        self.accel_body = Vec3::ZERO;
        self.drag_force = 0.0;
        self.steering_torque = 0.0;
        self.rack_force = 0.0;
        self.steering_parts = [0.0; 5];
        self.steer_twist = 0.0;
        self.steer_twist_friction = 0.0;
        self.steer_angle = 0.0;
        self.aero_lift = [0.0, 0.0];
        self.axle_fy_prev = [0.0, 0.0];
        self.axle_fx_prev = [0.0, 0.0];
        self.wheel_fy_prev = [0.0; WHEEL_COUNT];
        self.kingpin_prev = 0.0;
        self.twist_primed = false;
        self.assist_telemetry = AssistTelemetry::default();
        self.envelopes = [TireEnvelope::default(); WHEEL_COUNT];
        self.five_points_live = false;
        for (i, w) in self.wheels.iter_mut().enumerate() {
            let g = self.geometry[i];
            let thermal_start = thermal::start(&self.def.axles[i / 2].thermal, &self.def.tire_heat);
            *w = WheelState {
                in_contact: true,
                load: g.static_load,
                susp_force: g.static_load - g.unsprung_mass * GRAVITY,
                tire_force: if g.unsprung_mass > 0.0 {
                    g.static_load
                } else {
                    0.0
                },
                surface_grip: 1.0,
                thermal: thermal_start,
                pressure: thermal::pressure(
                    &self.def.axles[i / 2].thermal,
                    self.def.tire_heat.ambient_c,
                    thermal_start.gas_c,
                ),
                tread_worn: if self.def.tire_wear.enabled {
                    self.def.tire_wear.start_worn[i]
                } else {
                    0.0
                },
                ..WheelState::default()
            };
        }
        if self.host_mode == HostMode::Builtin {
            for (c, &id) in self.contacts.iter_mut().zip(&self.builtin_surface_ids) {
                *c = WheelContact::flat_ground();
                c.surface_id = id;
            }
        }
        self.drivetrain.reset();
    }

    /// See [`super::VehicleModel::set_loaded_chassis`].
    pub(crate) fn set_loaded_chassis(&mut self, chassis: ChassisDef, extra: f64) {
        self.def.chassis = chassis;
        self.extra_mass = extra;
    }

    /// Grip of tire `i` from its temperature, pressure and wear, 1 as
    /// defined: what the next substep starts with (ADR-0057).
    pub fn tire_grip(&self, i: usize) -> f64 {
        let (w, a) = (&self.wheels[i], &self.def.axles[i / 2]);
        let mut grip = 1.0;
        if self.def.tire_heat.enabled {
            grip *= thermal::effects_at(&a.thermal, &self.def.tire_heat, &w.thermal).grip;
        }
        if self.def.tire_wear.enabled {
            grip *= wear::grip(&a.wear, w.tread_worn);
        }
        grip
    }

    /// Another tire on wheel `i`, or the same one in another state
    /// (ADR-0057). The inside air takes the carcass's temperature.
    pub(crate) fn set_tire(&mut self, i: usize, change: &TireChange) {
        let w = &mut self.wheels[i];
        if let Some(worn) = change.worn {
            w.tread_worn = worn;
        }
        if let Some(c) = change.tread_c {
            w.thermal.tread_c = c;
        }
        if let Some(c) = change.carcass_c {
            w.thermal.carcass_c = c;
            w.thermal.gas_c = c;
            w.pressure = thermal::pressure(
                &self.def.axles[i / 2].thermal,
                self.def.tire_heat.ambient_c,
                c,
            );
        }
    }

    /// Set a forward speed with the wheels rolling to match.
    pub fn set_speed(&mut self, vx: f64) {
        self.vel = self.orient.rotate(Vec3::new(vx, 0.0, 0.0));
        for (i, w) in self.wheels.iter_mut().enumerate() {
            w.omega = vx / self.geometry[i].radius;
            w.transient = TireTransient::default();
            w.patch_twist = 0.0;
        }
        let mut carrier = 0.0;
        let driven = self.def.driven_axles();
        let mut n = 0.0;
        for (i, w) in self.wheels.iter().enumerate() {
            if driven[i / 2] {
                carrier += w.omega;
                n += 1.0;
            }
        }
        self.drivetrain
            .match_speed(if n > 0.0 { carrier / n } else { 0.0 });
    }

    /// Velocity in the body frame.
    #[inline]
    pub fn vel_body(&self) -> Vec3 {
        self.orient.inverse_rotate(self.vel)
    }

    /// Forward speed component, m/s.
    #[inline]
    pub fn vx(&self) -> f64 {
        self.vel_body().x
    }

    /// Speed over ground (horizontal), m/s.
    #[inline]
    pub fn speed(&self) -> f64 {
        m::hypot(self.vel.x, self.vel.y)
    }

    #[inline]
    pub fn yaw_rate(&self) -> f64 {
        self.omega.z
    }

    /// One of a tire's five road-check rays (ADR-0045) in the body frame:
    /// `(origin, direction, length)`. The centre ray is the wheel's own;
    /// the others follow the wheel's steer angle, so ask for them each
    /// host step.
    pub fn contact_ray(&self, i: usize, point: TirePoint) -> (Vec3, Vec3, f64) {
        let g = &self.geometry[i];
        let (ahead, left) = match point {
            TirePoint::Centre => return (g.ray_origin, g.ray_direction, g.ray_length),
            TirePoint::Ahead => (TIRE_POINT_REACH * g.radius, 0.0),
            TirePoint::Behind => (-TIRE_POINT_REACH * g.radius, 0.0),
            TirePoint::Left => (0.0, TIRE_POINT_ASIDE * self.def.axles[i / 2].tire_width),
            TirePoint::Right => (0.0, -TIRE_POINT_ASIDE * self.def.axles[i / 2].tire_width),
        };
        let (sd, cd) = (m::sin(self.wheels[i].steer), m::cos(self.wheels[i].steer));
        let origin = g.ray_origin + Vec3::new(ahead * cd - left * sd, ahead * sd + left * cd, 0.0);
        let length = g.ray_length + TIRE_POINT_EXTRA_REACH * (m::abs(ahead) + m::abs(left));
        (origin, g.ray_direction, length)
    }

    /// This host step's five contacts per tire, indexed by [`TirePoint`]
    /// (ADR-0045). Sets each wheel's reference contact, its strips'
    /// surfaces and the remembered ground. Without `tireContact.fivePoints`
    /// only the centre contact is used, as with one check.
    pub fn set_contact_points(&mut self, sets: &[[WheelContact; TIRE_POINT_COUNT]; WHEEL_COUNT]) {
        self.five_points_live = self.def.tire_contact.five_points;
        let leading = if self.vel_body().x < 0.0 {
            TirePoint::Behind
        } else {
            TirePoint::Ahead
        };
        for (i, set) in sets.iter().enumerate() {
            self.contacts[i] = set[0];
            if !self.five_points_live {
                self.strip_surfaces[i] = [set[0].surface_id; 3];
                continue;
            }
            let hits = set.map(|c| TirePointHit {
                hit: c.hit,
                moving: c.surface_velocity.length() > 0.0,
                point: c.point,
                normal: c.normal,
            });
            self.envelopes[i].update(&hits, leading, self.geometry[i].radius);
            if let Some(r) = self.envelopes[i].reference() {
                self.contacts[i] = set[r];
            }
            let mid = self.contacts[i].surface_id;
            let side = |p: TirePoint| {
                let c = set[p as usize];
                if c.hit {
                    c.surface_id
                } else {
                    mid
                }
            };
            self.strip_surfaces[i] = [side(TirePoint::Left), mid, side(TirePoint::Right)];
        }
    }

    /// Hand the proxy the host body's state at the start of a host step and
    /// clear the impulse accumulators.
    pub fn begin_host_step(&mut self, pos: Vec3, orient: Quat, vel: Vec3, angvel_world: Vec3) {
        if pos.is_finite() && orient.is_finite() && vel.is_finite() && angvel_world.is_finite() {
            self.pos = pos;
            self.orient = orient.normalized();
            self.vel = vel;
            self.omega = self.orient.inverse_rotate(angvel_world);
        }
        self.impulse = Vec3::ZERO;
        self.angular_impulse = Vec3::ZERO;
    }

    /// Road-wheel steer angle for wheel `i` given the reference angle at the
    /// wheelbase midline, with the definition's Ackermann fraction. Ideal
    /// Ackermann: `tan δ_i = L / (R ∓ w/2)` with `R = L / tan δ`
    /// (Gillespie ch. 8, Milliken ch. 19).
    fn wheel_steer(&self, i: usize, delta: f64) -> f64 {
        let axle = i / 2;
        if !self.def.axles[axle].steered {
            return 0.0;
        }
        let ack = self.def.steering.ackermann;
        if ack <= 0.0 || m::abs(delta) < 1e-9 {
            return delta;
        }
        let l = self.def.chassis.wheelbase;
        let half = 0.5 * self.def.axle_track(axle);
        let td = m::tan(delta);
        let denom = m::max(l - self.geometry[i].side * half * td, 0.1 * l);
        let ideal = m::atan(l * td / denom);
        delta + ack * (ideal - delta)
    }

    /// Static toe of wheel `i` as a road-wheel angle about +z, rad: toe-in
    /// points the left wheel right (negative) and the right wheel left.
    #[inline]
    fn toe(&self, i: usize) -> f64 {
        -self.geometry[i].side * m::deg_to_rad(self.def.axles[i / 2].static_toe_deg)
    }

    /// Compliance steer of wheel `i` (ADR-0027), rad about +z, from the
    /// previous substep's forces. The steered wheels turn with the steering
    /// system's wind-up under the axle's kingpin torque; every wheel turns
    /// under its own lateral force, toward understeer for a positive rate:
    /// away from the force at the front, toward it at the rear.
    #[inline]
    fn compliance_steer(&self, i: usize) -> f64 {
        let axle = i / 2;
        let adef = &self.def.axles[axle];
        let mut angle = 0.0;
        let c_at = self.def.steering.align_torque_compliance_deg;
        if adef.steered && c_at != 0.0 {
            angle += m::deg_to_rad(c_at) * 1e-3 * self.kingpin_prev;
        }
        let c_lat = adef.lateral_compliance_steer_deg;
        if c_lat != 0.0 {
            let toward = if axle == 0 { -1.0 } else { 1.0 };
            angle += toward * m::deg_to_rad(c_lat) * 1e-3 * self.wheel_fy_prev[i];
        }
        angle
    }

    /// One substep of the pipeline on the reference surface everywhere.
    #[inline]
    pub fn substep(&mut self, dt: f64, input: &VehicleInput) {
        self.substep_on(dt, input, &SurfaceTable::REFERENCE);
    }

    /// One substep of the pipeline with the contacts' surface ids looked
    /// up in `surfaces` (ADR-0014).
    pub fn substep_on(&mut self, dt: f64, input: &VehicleInput, surfaces: &SurfaceTable) {
        let input = input.clamped();
        let mass = self.def.chassis.mass;
        let orient = self.orient;
        let omega_world = orient.rotate(self.omega);
        let down = orient.rotate(Vec3::new(0.0, 0.0, -1.0));
        let up = -down;
        let vb = self.vel_body();

        // Tire temperature and pressure (ADR-0044): what this substep's
        // temperatures do to each tire, from the state alone so a restored
        // snapshot sees the same.
        if self.def.tire_heat.enabled {
            for (i, w) in self.wheels.iter_mut().enumerate() {
                w.thermal_effects = thermal::effects_at(
                    &self.def.axles[i / 2].thermal,
                    &self.def.tire_heat,
                    &w.thermal,
                );
            }
        }

        // --- steering ----------------------------------------------------
        // Positive input steers right (toward −y): a negative angle about +z.
        // The steering assist (ADR-0013) caps the angle at speed.
        let steer_scale = assists::steer_scale(
            &self.def.assists.steering_assist,
            self.vx(),
            self.def.chassis.wheelbase,
            self.def.max_wheel_angle(),
        );
        self.assist_telemetry.steer_assist_scale = steer_scale;
        let delta = -input.steer * steer_scale * self.def.max_wheel_angle();
        self.steer_angle = delta;
        // Steering angle of each wheel, then its static toe on top.
        let steers = [
            self.wheel_steer(FL, delta),
            self.wheel_steer(FR, delta),
            self.wheel_steer(RL, delta),
            self.wheel_steer(RR, delta),
        ];
        let toes = [self.toe(FL), self.toe(FR), self.toe(RL), self.toe(RR)];
        let compliance = [
            self.compliance_steer(FL),
            self.compliance_steer(FR),
            self.compliance_steer(RL),
            self.compliance_steer(RR),
        ];

        // --- contacts: ray from the top of travel to the contact plane ------
        // --- suspension travel and rate ---------------------------------------
        // Last substep's road-wheel angles, for the parking twist (ADR-0039).
        let steer_prev = [
            self.wheels[FL].steer,
            self.wheels[FR].steer,
            self.wheels[RL].steer,
            self.wheels[RR].steer,
        ];
        for (i, &steer) in steers.iter().enumerate() {
            let g = self.geometry[i];
            let c = self.contacts[i];
            let origin = self.pos + orient.rotate(g.ray_origin);
            let w = &mut self.wheels[i];
            w.steer = steer + toes[i];
            if compliance[i] != 0.0 {
                w.steer += compliance[i];
            }
            w.compliance_steer = compliance[i];
            let dn = down.dot(c.normal);
            // Road texture (ADR-0036): the ground under the hit is raised
            // by the surface's height there, and rises at the rate the
            // contact moves across its slope.
            let surface = surfaces.get(c.surface_id);
            let mut texture_rate = None;
            w.texture = Texture::default();
            let hit_t = if c.hit && dn < -1e-6 {
                let mut tt = (c.point - origin).dot(c.normal) / dn;
                if surface.is_textured() && tt.is_finite() {
                    let p = origin + down * tt;
                    let tex = surface.texture(p.x, p.y);
                    tt += tex.height / dn;
                    let v = self.vel + omega_world.cross(origin - self.pos) - c.surface_velocity;
                    texture_rate = Some(-(tex.dx * v.x + tex.dy * v.y) / dn);
                    w.texture = tex;
                }
                if tt.is_finite() {
                    Some(tt)
                } else {
                    None
                }
            } else {
                None
            };
            // Jacking (ADR-0012): with steer, the inner wheel's contact moves
            // down the ray and the outer's up, as caster and kingpin
            // inclination do; the spring sees it as compression. It follows
            // the steering angle only: static toe is set at ride height.
            let jack = g.side * steer * self.def.steering.jacking_rate;
            // Five road checks (ADR-0045): the round tire on the ground
            // around the hub, as one height, slope and side shift. On any
            // single plane it is unchanged, so all below is as with one ray.
            w.envelope = TireEnvelopeResult::default();
            let mut env_forward = Vec3::ZERO;
            let mut env_left = Vec3::ZERO;
            let mut on_ray = matches!(hit_t, Some(tt) if tt >= 0.0 && tt <= g.ray_length);
            if let (true, Some(tt)) = (self.five_points_live, hit_t) {
                let (sd, cd) = (m::sin(w.steer), m::cos(w.steer));
                let heading = orient.rotate(Vec3::new(cd, sd, 0.0));
                env_forward = (heading - c.normal * heading.dot(c.normal)).normalized();
                env_left = c.normal.cross(env_forward);
                let s = &self.def.axles[i / 2].suspension;
                // Without a wheel mass the tire is rigid here; the strips
                // then share the load as at the static deflection.
                let deflection = if g.unsprung_mass > 0.0 {
                    g.ray_length - s.travel_droop - tt + jack - w.hub_travel
                } else {
                    g.static_load / m::max(g.tire_rate, 1.0)
                };
                w.envelope = self.envelopes[i].evaluate(&TireEnvelopeInput {
                    base: origin + down * tt,
                    normal: c.normal,
                    incidence: -dn,
                    up,
                    forward: env_forward,
                    left: env_left,
                    radius: g.radius,
                    width: self.def.axles[i / 2].tire_width,
                    deflection,
                });
                on_ray = tt >= 0.0 && tt - w.envelope.rise <= g.ray_length;
            }
            let env = w.envelope;
            match hit_t {
                // A ray is a finite forward segment, not an infinite line.
                // Behind-origin hits during rollover otherwise acquire an
                // unbounded lever arm as the strut becomes parallel to the
                // plane (ADR-0024).
                Some(tt) if on_ray && g.unsprung_mass > 0.0 => {
                    // A wheel with its own mass (ADR-0028): the ray hit
                    // sets how far the tire is pressed in, the wheel's own
                    // state the suspension travel.
                    w.in_contact = true;
                    let s = &self.def.axles[i / 2].suspension;
                    let ground =
                        g.ray_length - g.tire_static_deflection - s.travel_droop - tt + jack;
                    let v_origin = self.vel + omega_world.cross(origin - self.pos);
                    let mut ground_rate = (v_origin - c.surface_velocity).dot(c.normal) / dn;
                    if let Some(r) = texture_rate {
                        ground_rate += r;
                    }
                    w.travel = w.hub_travel;
                    w.travel_rate = w.hub_rate;
                    w.tire_deflection = ground - w.hub_travel;
                    w.tire_deflection_rate = ground_rate - w.hub_rate;
                    w.contact_point = origin + down * tt;
                    w.hub = origin + down * (s.travel_bump - w.hub_travel);
                    if env.changed {
                        w.tire_deflection = env.deflection - g.tire_static_deflection;
                        w.tire_deflection_rate = env.active * (ground_rate - w.hub_rate)
                            + env.climb * (v_origin - c.surface_velocity).dot(env_forward);
                        w.contact_point = w.contact_point - down * env.rise + env_left * env.shift;
                    }
                }
                _ if g.unsprung_mass > 0.0 => {
                    w.in_contact = false;
                    let s = &self.def.axles[i / 2].suspension;
                    w.travel = w.hub_travel;
                    w.travel_rate = w.hub_rate;
                    w.tire_deflection = -g.tire_static_deflection;
                    w.tire_deflection_rate = 0.0;
                    w.hub = origin + down * (s.travel_bump - w.hub_travel);
                    w.contact_point = w.hub + down * g.radius;
                }
                Some(tt) if on_ray => {
                    w.in_contact = true;
                    // At the static position the hit is one bump travel plus
                    // one radius down the ray; shorter hits are compression.
                    w.travel =
                        g.ray_length - self.def.axles[i / 2].suspension.travel_droop - tt + jack;
                    let v_origin = self.vel + omega_world.cross(origin - self.pos);
                    w.travel_rate = (v_origin - c.surface_velocity).dot(c.normal) / dn;
                    if let Some(r) = texture_rate {
                        w.travel_rate += r;
                    }
                    w.contact_point = origin + down * tt;
                    w.hub = origin + down * (tt - g.radius);
                    if env.changed {
                        let rise = env.deflection - g.static_load / m::max(g.tire_rate, 1.0);
                        w.travel += rise;
                        w.travel_rate +=
                            env.climb * (v_origin - c.surface_velocity).dot(env_forward);
                        w.contact_point = w.contact_point - down * rise + env_left * env.shift;
                        w.hub = w.hub - down * rise;
                    }
                }
                _ => {
                    w.in_contact = false;
                    w.travel = -self.def.axles[i / 2].suspension.travel_droop;
                    w.travel_rate = 0.0;
                    w.hub = origin + down * (g.ray_length - g.radius);
                    w.contact_point = origin + down * g.ray_length;
                }
            }
        }

        // --- wheel loads: spring, damper, anti-roll bar, bump stop -----------
        let mut force = Vec3::ZERO; // everything except gravity, world frame
        let mut torque = Vec3::ZERO; // world frame, about the centre of mass
        for i in 0..WHEEL_COUNT {
            let g = self.geometry[i];
            let s = &self.def.axles[i / 2].suspension;
            let other = self.wheels[i ^ 1].travel;
            let w = &mut self.wheels[i];
            let unsprung = g.unsprung_mass > 0.0;
            if !w.in_contact && !unsprung {
                w.susp_force = 0.0;
                w.load = 0.0;
                continue;
            }
            let spring = s.spring_rate * (g.static_compression + w.travel);
            let damper = if w.travel_rate > 0.0 {
                s.bump_damping * w.travel_rate
            } else {
                s.rebound_damping * w.travel_rate
            };
            let arb = s.anti_roll_stiffness * (w.travel - other);
            let stop = if w.travel > s.travel_bump {
                s.bump_stop_stiffness * (w.travel - s.travel_bump)
            } else {
                0.0
            };
            let n = self.contacts[i].normal;
            if unsprung {
                // ADR-0028: the strut pushes the body up and the wheel down
                // whether or not the tire touches; a droop stop as stiff as
                // the bump stop holds the hanging wheel. The tire is a
                // spring and damper on its deflection, preloaded with the
                // static load, and the ground can push but not pull.
                let droop = if w.travel < -s.travel_droop {
                    s.bump_stop_stiffness * (w.travel + s.travel_droop)
                } else {
                    0.0
                };
                w.susp_force = spring + damper + arb + stop + droop;
                let f = up * w.susp_force;
                force = force + f;
                torque = torque + (w.contact_point - self.pos).cross(f);
                if !w.in_contact {
                    w.tire_force = 0.0;
                    w.load = 0.0;
                    w.geometric_load = 0.0;
                    w.pitch_load = 0.0;
                    continue;
                }
                w.tire_force = m::max(
                    // Inflation pressure stiffens the tire (ADR-0044), with
                    // the last substep's pressure.
                    g.tire_rate
                        * w.thermal_effects.vertical_stiffness
                        * (w.tire_deflection + g.tire_static_deflection)
                        + g.tire_damping * w.tire_deflection_rate,
                    0.0,
                );
                // The wheel slides along the strut, so only the tire force
                // along it moves the wheel; the rest of a tilted contact's
                // normal force reaches the body through the links.
                let f = (n - up * n.dot(up)) * w.tire_force;
                force = force + f;
                torque = torque + (w.contact_point - self.pos).cross(f);
                w.load = w.tire_force;
            } else {
                // The ground can push but not pull.
                w.susp_force = m::max(spring + damper + arb + stop, 0.0);
                w.load = w.susp_force * m::max(-down.dot(n), 0.0);
            }
            // Roll centre (ADR-0016): the part of this axle's lateral load
            // transfer that the links carry straight to the ground, as a
            // couple on the body through the two contacts. Left wheels
            // (`side` +1) lose load when the axle pushes toward +y (a left
            // turn, outer wheel on the right). Milliken & Milliken ch. 18,
            // geometric load transfer `F_y · h_rc / t`.
            let rc = s.roll_center_height;
            let kin = s.kinematics.as_ref();
            w.geometric_load = if let Some(curve) = kin.and_then(|k| k.roll_center_height.as_ref())
            {
                // A roll centre that moves with travel (ADR-0026): each
                // wheel's link carries its own lateral force times the slope
                // from its contact to the roll centre at its own travel,
                // `F_y,i · h_rc(z_i) / (t/2)`. With equal forces and heights
                // the pair is the couple above; otherwise the remainder
                // jacks the body.
                let h = rc + curve.eval(w.travel);
                -2.0 * g.side * self.wheel_fy_prev[i] * h / self.def.axle_track(i / 2)
            } else if rc != 0.0 {
                -g.side * self.axle_fy_prev[i / 2] * rc / self.def.axle_track(i / 2)
            } else {
                0.0
            };
            // Anti-dive and anti-squat (ADR-0018): the share of the load
            // transfer caused by this axle's longitudinal force that its
            // links carry straight to the tires, `anti · F_x · h / L` for
            // the axle, split between its wheels. Braking at the front
            // (F_x < 0) lifts the nose; driving at the rear lifts the tail.
            // The force's sign picks the braking or the drive geometry, so
            // the load goes through zero continuously.
            let axle = i / 2;
            let fx = self.axle_fx_prev[axle];
            let (anti, curve) = if fx < 0.0 {
                (s.anti_brake, kin.and_then(|k| k.anti_brake.as_ref()))
            } else {
                (s.anti_drive, kin.and_then(|k| k.anti_drive.as_ref()))
            };
            // A fraction that moves with travel (ADR-0026), at this wheel's
            // own travel; the axle force still splits evenly.
            let anti = match curve {
                Some(c) => anti + c.eval(w.travel),
                None => anti,
            };
            w.pitch_load = if anti != 0.0 {
                let front = if axle == 0 { -1.0 } else { 1.0 };
                0.5 * front * anti * fx * self.def.chassis.cg_height / self.def.chassis.wheelbase
            } else {
                0.0
            };
            let f = if unsprung {
                // The links' share goes straight from the tire to the body.
                let link = w.geometric_load + w.pitch_load;
                w.load = m::max(w.load + link, 0.0);
                n * link
            } else {
                w.load = m::max(w.load + w.geometric_load + w.pitch_load, 0.0);
                n * w.load
            };
            force = force + f;
            torque = torque + (w.contact_point - self.pos).cross(f);
        }

        // --- aero lift (ADR-0015): at each axle, along the body's up axis ---
        // Lift follows the forward airspeed squared through the frontal
        // area; it reaches the tires through the springs, as it does on a
        // real car, so the raycast suspension needs no special case.
        {
            let aero = &self.def.aero;
            let q = aero.q_area() * vb.x * vb.x * (1.0 - self.slipstream[1]);
            let c = &self.def.chassis;
            let xs = [c.cg_to_front_axle, -self.def.cg_to_rear_axle()];
            let cls = [aero.lift_coefficient_front, aero.lift_coefficient_rear];
            for axle in 0..2 {
                let lift = cls[axle] * q;
                self.aero_lift[axle] = lift;
                if lift != 0.0 {
                    let f = up * lift;
                    let r = orient.rotate(Vec3::new(xs[axle], 0.0, 0.0));
                    force = force + f;
                    torque = torque + r.cross(f);
                }
            }
        }

        // --- tires, then the drivetrain solve (ADR-0011) ---------------------
        // Each wheel's tire force is evaluated at the start-of-step state and
        // becomes a boundary torque on the drivetrain system; the implicit
        // tire stiffness goes into the wheel's effective inertia (ADR-0010).
        let mut dyn_wheels = [WheelDyn::default(); WHEEL_COUNT];
        let mut tire_forces = [(Vec3::ZERO, Vec3::ZERO, 0.0); WHEEL_COUNT];
        // Solid axles (ADR-0016): the wheels stand on the beam, the line
        // through the axle's two contacts, not on the body. Each axle's
        // lateral axis (pointing left) is that line while both wheels touch.
        let mut beam_lat = [None; 2];
        for (axle, beam) in beam_lat.iter_mut().enumerate() {
            let s = &self.def.axles[axle].suspension;
            if s.kind == SuspensionKind::Solid {
                let l = &self.wheels[2 * axle];
                let r = &self.wheels[2 * axle + 1];
                if s.unsprung_mass > 0.0 {
                    // A beam with mass (ADR-0028) is the line through its
                    // hubs, touching the ground or not.
                    let d = l.hub - r.hub;
                    if d.length() > 1e-6 {
                        *beam = Some(d.normalized());
                    }
                } else if l.in_contact && r.in_contact {
                    let d = l.contact_point - r.contact_point;
                    if d.length() > 1e-6 {
                        *beam = Some(d.normalized());
                    }
                }
            }
        }
        let mut axle_fy = [0.0; 2];
        let mut axle_fx = [0.0; 2];
        let mut wheel_fy = [0.0; WHEEL_COUNT];
        for i in 0..WHEEL_COUNT {
            let axle = i / 2;
            let adef = &self.def.axles[axle];
            let tire = &adef.tire;
            let shape = &self.derived.tires[axle];
            let g = self.geometry[i];
            let radius = g.radius;
            let floor = tire.low_speed_floor();
            let (sigma_x, _) = tire.relaxation_lengths();
            let c = self.contacts[i];
            // The surface under each strip, by the load it carries
            // (ADR-0045).
            let blended;
            let surface = if self.five_points_live {
                let ids = self.strip_surfaces[i];
                blended = Surface::blend(
                    [
                        surfaces.get(ids[0]),
                        surfaces.get(ids[1]),
                        surfaces.get(ids[2]),
                    ],
                    self.wheels[i].envelope.share,
                );
                &blended
            } else {
                surfaces.get(c.surface_id)
            };
            let w = &mut self.wheels[i];
            w.surface_id = c.surface_id;
            w.surface_grip = surface.grip;

            // Toe and camber curves (ADR-0026), at the travel the contact
            // pass found. Travel already carries the steer jacking, which
            // reads the steering angle only, so there is no loop. A solid
            // axle's beam sets the wheel angles and ignores them.
            let kin = match adef.suspension.kinematics.as_ref() {
                Some(k) if adef.suspension.kind != SuspensionKind::Solid => Some(k),
                _ => None,
            };
            w.toe = m::deg_to_rad(adef.static_toe_deg);
            if let Some(curve) = kin.and_then(|k| k.toe_deg.as_ref()) {
                let toe = m::deg_to_rad(curve.eval(w.travel));
                w.toe += toe;
                w.steer += -g.side * toe;
            }

            // Wheel axes at the contact: lateral axis from the steer angle,
            // forward and lateral in the contact plane from the normal.
            let (sd, cd) = (m::sin(w.steer), m::cos(w.steer));
            let n = c.normal;
            let y_w = match beam_lat[axle] {
                // The beam's lateral axis, steered about the contact normal
                // (Rodrigues; the beam lies in the contact plane, so the
                // axial term vanishes).
                Some(b) => b * cd + n.cross(b) * sd,
                None => orient.rotate(Vec3::new(-sd, cd, 0.0)),
            };
            let fwd = y_w.cross(n).normalized();
            let lat = n.cross(fwd);
            // Static camber is quoted as negative = top toward the centreline;
            // in the ISO frame that is negative on the left wheel and
            // positive on the right.
            w.camber = -m::asin(m::clamp(y_w.dot(n), -1.0, 1.0))
                + g.side * m::deg_to_rad(adef.static_camber_deg);
            // Camber gain of the linkage relative to the body, signed by
            // side like the static camber; body lean stays in the first term.
            if let Some(curve) = kin.and_then(|k| k.camber_deg.as_ref()) {
                w.camber += g.side * m::deg_to_rad(curve.eval(w.travel));
            }

            let v_contact =
                self.vel + omega_world.cross(w.contact_point - self.pos) - c.surface_velocity;
            let wx = v_contact.dot(fwd);
            let wy = v_contact.dot(lat);

            let (kappa, alpha) = kinematic_slip(wx, wy, w.omega, radius, floor);
            w.kinematic_ratio = kappa;
            w.kinematic_angle = alpha;
            // Contact-patch deflection transient (ADR-0010), bounded at
            // standstill by the force peak or the floored kinematic slip.
            let at = tire.at_load(shape, w.load);
            // Tire temperature and pressure (ADR-0044) scale the grip and the
            // cornering stiffness, and the relaxation length with it.
            let cornering = w.thermal_effects.cornering_stiffness;
            // ADR-0038: the lateral length may follow the load.
            let sigma_y = if cornering != 1.0 && tire.relaxation_follows_stiffness() {
                at.relaxation_length_lat() * cornering
            } else {
                at.relaxation_length_lat()
            };
            let (kappa_peak, tan_alpha_peak) = tire.static_slip_bounds_in(shape);
            let slip_vx = w.omega * radius - wx;
            w.transient.update(
                slip_vx,
                wy,
                wx,
                dt,
                sigma_x,
                sigma_y,
                m::max(kappa_peak, m::abs(kappa)),
                m::max(tan_alpha_peak, m::abs(wy) / m::max(m::abs(wx), floor)),
            );
            // Low-speed damping (ADR-0010): a viscous term on the contact
            // slip velocities that fades out with rolling speed, with its
            // longitudinal part treated implicitly in the wheel equation.
            let fade = low_speed_fade(wx, tire.low_speed_damping_fade());
            let (c_x, c_y) = if fade > 0.0 && w.in_contact && w.load > 0.0 {
                let (cx, cy) = tire.low_speed_damping_coefficients_at(&at, dt);
                (cx * fade, cy * fade)
            } else {
                (0.0, 0.0)
            };
            let out = if w.in_contact && w.load > 0.0 {
                // A measured tire on the side it wasn't measured on is its
                // mirror image (ADR-0041): lateral slip and camber go in
                // reflected, side force and the moments about x and z come
                // out reflected.
                let mirror = if tire.mirrored_on(self.geometry[i].side) {
                    -1.0
                } else {
                    1.0
                };
                let mut grip = surface.grip;
                if self.def.tire_heat.enabled {
                    grip *= w.thermal_effects.grip;
                }
                if self.def.tire_wear.enabled {
                    grip *= wear::grip(&adef.wear, w.tread_worn);
                }
                let mut o = tire.eval_at(
                    shape,
                    &at,
                    &TireInput {
                        fz: w.load,
                        slip_ratio: w.transient.slip_ratio,
                        slip_angle: mirror * w.transient.slip_angle,
                        camber: mirror * w.camber,
                        vx: wx,
                        grip,
                        rolling_resistance: surface.rolling_resistance,
                        peak_slip_scale: surface.grip,
                        slide_scale: surface.slide_scale(),
                        cornering_scale: cornering,
                    },
                );
                o.fy *= mirror;
                o.mz *= mirror;
                o.mx *= mirror;
                let fx = o.fx + c_x * slip_vx;
                let fy = o.fy - c_y * wy;
                // Curve plus damping may not exceed what the curve allows:
                // the peak below it, the sliding force past it.
                let bound = m::max(m::hypot(o.fx, o.fy), m::max(o.fx_slide, o.fy_slide));
                let (fx, fy) = clamp_to_friction(fx, fy, bound);
                o.fx = fx;
                o.fy = fy;
                o
            } else {
                TireOutput::default()
            };
            let mut out = out;
            // Parking twist (ADR-0039): the patch holds while the wheel
            // turns over it, a torsional spring up to the moment that
            // slides the whole patch, and rolling unwinds it. Its moment
            // fades out with rolling speed like the low-speed damping, so
            // nothing changes above walking pace.
            w.twist_moment = 0.0;
            w.twist_limit = 0.0;
            if adef.steered {
                if let Some((a, k_per_kn)) = tire.patch_twist() {
                    if w.in_contact && w.load > 0.0 {
                        let turn = if self.twist_primed {
                            w.steer - steer_prev[i]
                        } else {
                            0.0
                        };
                        let (twist, moment) = patch_twist_step(
                            w.patch_twist,
                            turn + omega_world.dot(n) * dt,
                            wx,
                            dt,
                            a,
                            k_per_kn * 1e-3 * w.load,
                            out.fy_max,
                        );
                        w.patch_twist = twist;
                        if fade > 0.0 {
                            w.twist_moment = fade * moment;
                            w.twist_limit = fade * patch_slide_moment(a, out.fy_max);
                            out.mz += w.twist_moment;
                        }
                    } else {
                        w.patch_twist = 0.0;
                    }
                }
            }
            w.out = out;

            let mut brake_cap = 0.5 * input.brake * adef.max_brake_torque;
            if axle == 1 {
                brake_cap += 0.5 * input.handbrake * self.def.brakes.handbrake_torque;
            }
            w.brake_torque = brake_cap;

            // Implicit wheel spin (ADR-0005 item 3 as re-derived in
            // ADR-0010), one wheel: the force sensitivity to wheel speed is
            // `Cκ·R·dt / (σx + dt·|Vx|)` plus the damping `c_x·R`.
            let gain = TireTransient::deflection_gain(wx, dt, sigma_x);
            let dfx_domega = at.longitudinal_stiffness() * radius * gain + c_x * radius;
            dyn_wheels[i] = WheelDyn {
                omega: w.omega,
                inertia: adef.wheel_inertia + dt * radius * dfx_domega,
                torque: -radius * out.fx + out.my,
                brake_capacity: brake_cap,
                axle,
                ..WheelDyn::default()
            };
            // Tire heat (ADR-0044): the power the contact force loses to
            // sliding, and the rolling-resistance moment at the wheel's
            // speed. The surface's extra rolling resistance is work done on
            // the ground, not in the tire.
            if self.def.tire_heat.enabled || self.def.tire_wear.enabled {
                w.sliding_power = m::max(out.fx * slip_vx - out.fy * wy, 0.0);
            }
            // Tire wear (ADR-0055), at the temperature the substep began with.
            if self.def.tire_wear.enabled {
                let over = if self.def.tire_heat.enabled {
                    w.thermal.tread_c - adef.thermal.warm_tread_c
                } else {
                    0.0
                };
                let rated = adef.thermal.rated_load_for(tire.nominal_load());
                w.tread_worn =
                    wear::step(&adef.wear, rated, w.sliding_power, over, dt, w.tread_worn);
            }
            if self.def.tire_heat.enabled {
                let speed = m::hypot(wx, wy);
                // The air's share changes slowly, and its pow is most of
                // the heat step's cost, so it is refreshed AIR_REFRESH_HZ
                // times a second and on every substep below that rate.
                if w.air_factor <= 0.0
                    || m::floor((self.time + dt) * AIR_REFRESH_HZ)
                        != m::floor(self.time * AIR_REFRESH_HZ)
                {
                    w.air_factor = thermal::air_factor(speed);
                }
                let heat = TireThermalInput {
                    sliding_power: w.sliding_power,
                    rolling_power: m::abs(out.my * w.omega)
                        / m::max(surface.rolling_resistance, 1.0),
                    speed,
                    load: if w.in_contact { w.load } else { 0.0 },
                    ambient_c: self.def.tire_heat.ambient_c,
                    road_c: self.def.tire_heat.road_c,
                    air_factor: Some(w.air_factor),
                };
                let rated = adef.thermal.rated_load_for(tire.nominal_load());
                w.heat_flows = thermal::step(&adef.thermal, rated, &heat, dt, &mut w.thermal);
                w.pressure =
                    thermal::pressure(&adef.thermal, self.def.tire_heat.ambient_c, w.thermal.gas_c);
            }
            // Ploughing drag of the surface (ADR-0014): on the chassis at
            // the contact, against the contact-patch motion in the plane.
            // A sliding tread digs in further (ADR-0043).
            let v_plane = v_contact - n * v_contact.dot(n);
            let v_mag = v_plane.length();
            w.surface_drag = if w.in_contact && w.load > 0.0 {
                let slip_speed = if surface.locked_drag > 0.0 {
                    m::hypot(slip_vx, wy)
                } else {
                    0.0
                };
                surface.drag_force(w.load, v_mag, slip_speed, floor)
            } else {
                0.0
            };
            let drag = if w.surface_drag > 0.0 && v_mag > 1e-9 {
                v_plane * (-w.surface_drag / v_mag)
            } else {
                Vec3::ZERO
            };
            let mut f_tire = fwd * out.fx + lat * out.fy;
            // The texture's slope tilts the ground under the tire, so the
            // load pushes the wheel back up a rise and forward down a fall
            // (ADR-0036). The force acts through the wheel centre; it
            // reaches the chassis here and the steering below.
            w.texture_fx = 0.0;
            if w.in_contact && w.load > 0.0 && w.texture != Texture::default() {
                let slope = w.texture.dx * fwd.x + w.texture.dy * fwd.y;
                w.texture_fx = -w.load * slope;
                f_tire = f_tire + fwd * w.texture_fx;
            }
            // Rolling over an edge (ADR-0045): the tire pushes from the edge
            // toward the hub, so the vertical force comes with a horizontal
            // one, Fx = −Fz × slope, which does the same work as the lift.
            w.edge_force = 0.0;
            if w.in_contact && w.envelope.slope != 0.0 {
                let fz = if g.unsprung_mass > 0.0 {
                    w.tire_force
                } else {
                    w.load
                };
                w.edge_force = -fz * w.envelope.slope;
                f_tire = f_tire + fwd * w.edge_force;
            }
            // Lateral force of the axle in the body frame, for the roll
            // centre of the next substep.
            let f_body = orient.inverse_rotate(f_tire);
            axle_fy[axle] += f_body.y;
            axle_fx[axle] += f_body.x;
            wheel_fy[i] = f_body.y;
            // The parking twist's moment is left off the body (ADR-0039):
            // a parked car's static rolling resistance and brakes hold it,
            // and without them here it would set the car creeping.
            tire_forces[i] = (f_tire + drag, n, out.mz - w.twist_moment);
        }
        self.twist_primed = true;
        self.axle_fy_prev = axle_fy;
        self.axle_fx_prev = axle_fx;
        self.wheel_fy_prev = wheel_fy;

        // --- assists (ADR-0013): scale brakes, throttle for this substep ----
        let mut drive_input = input;
        if self.def.assists.any_enabled() {
            let mut obs = [WheelObs::default(); WHEEL_COUNT];
            let mut caps = [0.0; WHEEL_COUNT];
            let (mut fy_max, mut load) = (0.0, 0.0);
            for i in 0..WHEEL_COUNT {
                let w = &self.wheels[i];
                obs[i] = WheelObs {
                    kappa: w.kinematic_ratio,
                    driven: self.def.axles[i / 2].driven,
                    front: i < 2,
                    side: self.geometry[i].side,
                };
                caps[i] = dyn_wheels[i].brake_capacity;
                if i < 2 {
                    fy_max += w.out.fy_max;
                    load += w.load;
                }
            }
            let mu = if load > 0.0 { fy_max / load } else { 1.0 };
            drive_input.throttle = assists::apply(
                &self.def.assists,
                &obs,
                &mut caps,
                self.vx(),
                self.omega.z,
                self.steer_angle,
                self.def.chassis.wheelbase,
                mu,
                input.throttle,
                &mut self.assist_telemetry,
            );
            for i in 0..WHEEL_COUNT {
                dyn_wheels[i].brake_capacity = caps[i];
                self.wheels[i].brake_torque = caps[i];
            }
        } else {
            self.assist_telemetry.throttle_effective = input.throttle;
        }

        self.drivetrain
            .step_with_pedal(dt, &drive_input, input.throttle, &mut dyn_wheels);

        for i in 0..WHEEL_COUNT {
            let d = dyn_wheels[i];
            let w = &mut self.wheels[i];
            w.omega = d.omega;
            w.locked = d.locked;
            w.drive_torque = d.shaft_torque;
            w.spin_angle += w.omega * dt;
            if w.spin_angle > m::PI {
                w.spin_angle -= m::TAU;
            } else if w.spin_angle < -m::PI {
                w.spin_angle += m::TAU;
            }

            // --- tire forces into the world frame at the contact point ------
            if w.in_contact {
                let (f, n, mz) = tire_forces[i];
                force = force + f;
                torque = torque + (w.contact_point - self.pos).cross(f) + n * mz;
            }
        }

        // --- aero drag (ADR-0015) ----------------------------------------------
        // Against the velocity, on a line `dragHeightAboveCg` above the
        // centre of mass, so drag high on the body lifts the nose.
        let aero = &self.def.aero;
        let speed = self.vel.length();
        let q = aero.q_area() * aero.drag_coefficient * speed * (1.0 - self.slipstream[0]);
        self.drag_force = q * speed;
        let f_drag = -self.vel * q;
        force = force + f_drag;
        if aero.drag_height_above_cg != 0.0 {
            torque = torque + (up * aero.drag_height_above_cg).cross(f_drag);
        }

        // --- unsprung mass (ADR-0028) -----------------------------------------
        // The wheels move with the body except along its up axis, where each
        // rides on its own spring. Along up, the body heaves, rolls and
        // pitches as the sprung mass: its mass and inertias less the wheels'
        // share, `M_s = M − Σ m_u Jᵢᵀ Jᵢ` with `Jᵢ = (1, yᵢ, −xᵢ)` taking
        // (heave, roll rate, pitch rate) to corner `i`'s rate along up (a
        // solid axle's beam couples its two wheels: `Σ Jᵢᵀ M_u,ij Jⱼ`). Each
        // wheel pushes on its corner with the force that gives it the
        // corner's own acceleration along up, `m_u Jᵢ q̈`, so the integration
        // below and an external host keep the whole car's mass, inertias and
        // gravity, and at rest the corners carry the massless strut's loads.
        let unsprung: f64 = self.geometry.iter().map(|g| g.unsprung_mass).sum();
        let mut sprung = SprungBody::default();
        if unsprung > 0.0 {
            let c = &self.def.chassis;
            let iw = Vec3::new(
                c.roll_inertia * self.omega.x,
                c.pitch_inertia * self.omega.y,
                c.yaw_inertia * self.omega.z,
            );
            let net = orient.inverse_rotate(torque) - self.omega.cross(iw);
            let axle_mass = [self.axle_unsprung_mass(0), self.axle_unsprung_mass(1)];
            sprung = SprungBody::new(
                mass,
                c.roll_inertia,
                c.pitch_inertia,
                &axle_mass,
                &self.wheels,
                self.pos,
                orient,
                [force.dot(up), net.x, net.y],
            );
            for i in 0..WHEEL_COUNT {
                let ma = axle_mass[i / 2][i % 2];
                let (own, other) = (ma[i % 2], ma[1 - i % 2]);
                if own > 0.0 {
                    let mut fu = own * sprung.corner_accel[i];
                    if other != 0.0 {
                        fu += other * sprung.corner_accel[i ^ 1];
                    }
                    let f = up * fu;
                    force = force + f;
                    torque = torque + (self.wheels[i].hub - self.pos).cross(f);
                }
            }
        }

        // --- chassis proxy integration (semi-implicit Euler) ------------------
        self.impulse = self.impulse + force * dt;
        self.angular_impulse = self.angular_impulse + torque * dt;
        let accel = force * (1.0 / mass);
        self.accel_body = orient.inverse_rotate(accel);
        let gravity = self.gravity();
        self.vel = self.vel + (accel + gravity) * dt;

        let c = &self.def.chassis;
        let inertia = Vec3::new(c.roll_inertia, c.pitch_inertia, c.yaw_inertia);
        let torque_body = orient.inverse_rotate(torque);
        let iw = Vec3::new(
            inertia.x * self.omega.x,
            inertia.y * self.omega.y,
            inertia.z * self.omega.z,
        );
        let gyro = self.omega.cross(iw);
        let net = torque_body - gyro;
        self.omega = self.omega
            + Vec3::new(
                net.x / inertia.x * dt,
                net.y / inertia.y * dt,
                net.z / inertia.z * dt,
            );

        if unsprung > 0.0 {
            // The strut forces' change over the step, as the whole car's
            // impulse so an external host sees it too.
            let (roll_inertia, pitch_inertia) = (c.roll_inertia, c.pitch_inertia);
            let dq = self.step_hubs(dt, up, &sprung);
            let dw = Vec3::new(dq[1], dq[2], 0.0);
            self.vel = self.vel + up * dq[0];
            self.omega = self.omega + dw;
            self.impulse = self.impulse + up * (mass * dq[0]);
            self.angular_impulse = self.angular_impulse
                + orient.rotate(Vec3::new(roll_inertia * dw.x, pitch_inertia * dw.y, 0.0));
        }

        // --- pose integration (the minimal host, or the proxy's own copy) -----
        self.pos = self.pos + self.vel * dt;
        self.orient = self.orient.integrate(self.omega, dt);
        self.time += dt;

        // Kingpin torque of the steered wheels (ADR-0012): aligning moment,
        // mechanical trail and scrub radius, through the ratio and the assist
        // to the hand wheel, and over the knuckle arm to the rack.
        let mut kingpin = 0.0;
        let mut parts = [0.0; 4];
        let (mut twist, mut twist_limit) = (0.0, 0.0);
        for i in 0..WHEEL_COUNT {
            if self.def.axles[i / 2].steered {
                let w = &self.wheels[i];
                let g = &self.geometry[i];
                kingpin += self
                    .def
                    .kingpin_torque(w.out.mz, w.out.fy, w.out.fx, g.side);
                // The load through the steering lift (ADR-0030), from the
                // knuckle's own angle: toe is where the axis sits straight.
                let lift = self.derived.kingpin_lift_torque(
                    w.load,
                    w.steer - self.toe(i),
                    g.side,
                    g.radius,
                );
                kingpin += lift;
                let st = &self.def.steering;
                parts[0] += w.out.mz;
                twist += w.twist_moment;
                twist_limit += w.twist_limit;
                parts[1] -= st.mechanical_trail * w.out.fy;
                parts[2] -= g.side * st.scrub_radius * w.out.fx;
                parts[3] += lift;
                // The texture's kick at the wheel centre (ADR-0036), whose
                // lever about the kingpin is the scrub radius plus the
                // axis's inboard lean over one wheel radius; it counts with
                // the scrub-radius share.
                if w.texture_fx != 0.0 || w.edge_force != 0.0 {
                    let lever = st.scrub_radius + g.radius * self.derived.kpi_tan;
                    let kick = -g.side * lever * (w.texture_fx + w.edge_force);
                    kingpin += kick;
                    parts[2] += kick;
                }
            }
        }
        self.steering_torque = self.def.hand_wheel_torque_at(kingpin, self.speed());
        // The twist's share through the same (non-linear) assist, and its
        // slide limit at the hand wheel (ADR-0039).
        if twist_limit > 0.0 {
            let rest = self.def.hand_wheel_torque_at(kingpin - twist, self.speed());
            self.steer_twist = self.steering_torque - rest;
            self.steer_twist_friction =
                m::abs(self.def.hand_wheel_torque_at(twist_limit, self.speed()));
        } else {
            self.steer_twist = 0.0;
            self.steer_twist_friction = 0.0;
        }
        self.steering_parts = self
            .def
            .steering_parts(parts, kingpin, self.steering_torque);
        self.rack_force = kingpin / self.def.steering.steering_arm;
        self.kingpin_prev = kingpin;
    }

    /// Step each wheel with unsprung mass along its strut (ADR-0028). Its
    /// travel accelerates as `(F_t n·u − F_s) / m_u` less its corner's own
    /// acceleration along up (gravity cancels). A linearly implicit Euler
    /// step takes the tire, spring, bar and stop rates and both dampers on
    /// the wheel's own coordinate, the strut's against the reduced mass of
    /// the wheel and the sprung body at that corner, so the wheel-hop mode
    /// and the body's light corners in roll are stable at any substep; the
    /// strut force's change over the step goes back to the body, whose
    /// (heave, roll rate, pitch rate) change is returned. The coupling
    /// between corners stays explicit.
    fn step_hubs(&mut self, dt: f64, up: Vec3, sprung: &SprungBody) -> [f64; 3] {
        let mut impulse = [0.0; 3];
        for axle in 0..2 {
            let s = &self.def.axles[axle].suspension;
            if s.kind == SuspensionKind::Solid && s.unsprung_mass > 0.0 {
                self.step_beam(axle, dt, up, sprung, &mut impulse);
            }
        }
        for i in 0..WHEEL_COUNT {
            if self.def.axles[i / 2].suspension.kind == SuspensionKind::Solid {
                continue;
            }
            let g = self.geometry[i];
            let mu = g.unsprung_mass;
            if !(mu > 0.0) {
                continue;
            }
            let s = &self.def.axles[i / 2].suspension;
            let w = &mut self.wheels[i];
            let n_up = if w.in_contact && w.tire_force > 0.0 {
                self.contacts[i].normal.dot(up)
            } else {
                0.0
            };
            let accel = (w.tire_force * n_up - w.susp_force) / mu - sprung.corner_accel[i];
            let stop = if w.travel > s.travel_bump || w.travel < -s.travel_droop {
                s.bump_stop_stiffness
            } else {
                0.0
            };
            let k = s.spring_rate + s.anti_roll_stiffness + stop;
            let c = if w.travel_rate > 0.0 {
                s.bump_damping
            } else {
                s.rebound_damping
            };
            // Inverse reduced mass of the strut: the wheel's and the body's at
            // this corner.
            let inv = 1.0 / mu + sprung.corner_inv_mass[i];
            let damp = dt * (c * inv + g.tire_damping * n_up / mu);
            let stiff = dt
                * dt
                * (k * inv + g.tire_rate * w.thermal_effects.vertical_stiffness * n_up / mu);
            let d_rate = dt * accel / (1.0 + damp + stiff);
            w.hub_rate += d_rate;
            w.hub_travel += dt * w.hub_rate;
            let d_force = (c + dt * k) * d_rate * dt;
            let j = sprung.jacobian[i];
            for (a, jr) in impulse.iter_mut().zip(j) {
                *a += jr * d_force;
            }
        }
        sprung.solve(impulse)
    }

    /// The unsprung mass matrix of axle `axle` on its two wheels' travel,
    /// kg (ADR-0028): `m_u` on the diagonal for independent wheels; for a
    /// solid axle's beam of mass `m_a = 2 m_u` and roll inertia `I_a` over
    /// track `t`, `m_a/4 [[1, 1], [1, 1]] + I_a/t² [[1, −1], [−1, 1]]`, the
    /// beam's heave and roll in the wheels' coordinates.
    fn axle_unsprung_mass(&self, axle: usize) -> [[f64; 2]; 2] {
        let s = &self.def.axles[axle].suspension;
        let mu = s.unsprung_mass;
        if !(mu > 0.0) {
            return [[0.0; 2]; 2];
        }
        if s.kind != SuspensionKind::Solid {
            return [[mu, 0.0], [0.0, mu]];
        }
        let t = self.def.axle_track(axle);
        let heave = 0.5 * mu;
        let roll = self.def.unsprung_roll_inertia(axle) / (t * t);
        [[heave + roll, heave - roll], [heave - roll, heave + roll]]
    }

    /// Step a solid axle's beam (ADR-0028): both wheels' travel together,
    /// with the beam's mass matrix, as the linearly implicit step of
    /// [`Self::step_hubs`] in two coordinates. The anti-roll bar couples
    /// the two ends inside the step, and the body's response to each end's
    /// strut force at both ends enters through `J M_s⁻¹ Jᵀ`.
    fn step_beam(
        &mut self,
        axle: usize,
        dt: f64,
        up: Vec3,
        sprung: &SprungBody,
        impulse: &mut [f64; 3],
    ) {
        let ma = self.axle_unsprung_mass(axle);
        let s = &self.def.axles[axle].suspension;
        let ids = [2 * axle, 2 * axle + 1];
        let mut rhs = [0.0; 2];
        let mut k = [[0.0; 2]; 2];
        let mut c = [0.0; 2];
        let mut tire = [0.0; 2];
        for (a, &i) in ids.iter().enumerate() {
            let g = self.geometry[i];
            let w = &self.wheels[i];
            let n_up = if w.in_contact && w.tire_force > 0.0 {
                self.contacts[i].normal.dot(up)
            } else {
                0.0
            };
            rhs[a] = w.tire_force * n_up
                - w.susp_force
                - ma[a][0] * sprung.corner_accel[ids[0]]
                - ma[a][1] * sprung.corner_accel[ids[1]];
            let stop = if w.travel > s.travel_bump || w.travel < -s.travel_droop {
                s.bump_stop_stiffness
            } else {
                0.0
            };
            k[a][a] = s.spring_rate + s.anti_roll_stiffness + stop;
            k[a][1 - a] = -s.anti_roll_stiffness;
            c[a] = if w.travel_rate > 0.0 {
                s.bump_damping
            } else {
                s.rebound_damping
            };
            tire[a] = dt * g.tire_damping * n_up
                + dt * dt * g.tire_rate * w.thermal_effects.vertical_stiffness * n_up;
        }
        // The strut's impulse change per unit rate change: `dt (C + dt K)`.
        let mut strut = [[0.0; 2]; 2];
        for a in 0..2 {
            for b in 0..2 {
                strut[a][b] = dt * dt * k[a][b] + if a == b { dt * c[a] } else { 0.0 };
            }
        }
        // `M B`, with `B = J M_s⁻¹ Jᵀ` on the axle's two corners.
        let mut bm = [[0.0; 2]; 2];
        for a in 0..2 {
            for b in 0..2 {
                bm[a][b] = sprung.coupling(ids[a], ids[b]);
            }
        }
        // `A = M + (I + M B) dt (C + dt K) + dt (C_t + dt K_t)`.
        let mut a_mat = [[0.0; 2]; 2];
        for a in 0..2 {
            for b in 0..2 {
                let mut strut_ab = 0.0;
                for m in 0..2 {
                    let reduced =
                        if a == m { 1.0 } else { 0.0 } + ma[a][0] * bm[0][m] + ma[a][1] * bm[1][m];
                    strut_ab += reduced * strut[m][b];
                }
                a_mat[a][b] = ma[a][b] + strut_ab + if a == b { tire[a] } else { 0.0 };
            }
        }
        let det = a_mat[0][0] * a_mat[1][1] - a_mat[0][1] * a_mat[1][0];
        let d_rate = [
            dt * (a_mat[1][1] * rhs[0] - a_mat[0][1] * rhs[1]) / det,
            dt * (a_mat[0][0] * rhs[1] - a_mat[1][0] * rhs[0]) / det,
        ];
        for (a, &i) in ids.iter().enumerate() {
            let w = &mut self.wheels[i];
            w.hub_rate += d_rate[a];
            w.hub_travel += dt * w.hub_rate;
            // The strut's impulse change over the step.
            let d_impulse = strut[a][0] * d_rate[0] + strut[a][1] * d_rate[1];
            let j = sprung.jacobian[i];
            for (acc, jr) in impulse.iter_mut().zip(j) {
                *acc += jr * d_impulse;
            }
        }
    }

    /// Write the telemetry record for the current state.
    pub fn write_telemetry(&self, input: &VehicleInput, rec: &mut [f64]) {
        if rec.len() < t::STRIDE {
            return;
        }
        let vb = self.vel_body();
        let (yaw, pitch, roll) = self.orient.to_yaw_pitch_roll();
        let floor = self.def.axles[0].tire.low_speed_floor();
        rec[t::TIME] = self.time;
        rec[t::POS_X] = self.pos.x;
        rec[t::POS_Y] = self.pos.y;
        rec[t::POS_Z] = self.pos.z;
        rec[t::YAW] = yaw;
        rec[t::PITCH] = pitch;
        rec[t::ROLL] = roll;
        rec[t::QUAT_X] = self.orient.x;
        rec[t::QUAT_Y] = self.orient.y;
        rec[t::QUAT_Z] = self.orient.z;
        rec[t::QUAT_W] = self.orient.w;
        rec[t::VEL_X] = vb.x;
        rec[t::VEL_Y] = vb.y;
        rec[t::VEL_Z] = self.vel.z;
        rec[t::YAW_RATE] = self.omega.z;
        rec[t::PITCH_RATE] = self.omega.y;
        rec[t::ROLL_RATE] = self.omega.x;
        rec[t::SPEED] = self.speed();
        rec[t::LONG_ACCEL] = self.accel_body.x;
        rec[t::LAT_ACCEL] = self.accel_body.y;
        rec[t::VERT_ACCEL] = self.accel_body.z;
        rec[t::BODY_SLIP] = m::atan2(vb.y, m::max(m::abs(vb.x), floor));
        rec[t::STEERING_WHEEL_ANGLE] = self.steer_angle * self.def.steering.ratio;
        rec[t::STEER_ANGLE] = self.steer_angle;
        rec[t::THROTTLE] = input.throttle;
        rec[t::BRAKE] = input.brake;
        rec[t::HANDBRAKE] = input.handbrake;
        rec[t::STEERING_TORQUE] = self.steering_torque;
        // The host step's mean and slices are `World::step`'s; outside a step,
        // the value.
        rec[t::STEERING_TORQUE_MEAN] = self.steering_torque;
        rec[t::STEERING_TORQUE_SLICE_0..t::STEERING_TORQUE_SLICE_0 + t::STEERING_TORQUE_SLICES]
            .fill(self.steering_torque);
        rec[t::STEER_TORQUE_MZ..t::STEER_TORQUE_MZ + 5].copy_from_slice(&self.steering_parts);
        rec[t::RACK_FORCE] = self.rack_force;
        rec[t::COLUMN_DAMPING] = self.def.column_damping_at(self.speed());
        rec[t::STEER_TWIST] = self.steer_twist;
        rec[t::STEER_TWIST_FRICTION] = self.steer_twist_friction;
        rec[t::DRAG_FORCE] = self.drag_force;

        for axle in 0..2 {
            let l = &self.wheels[2 * axle];
            let r = &self.wheels[2 * axle + 1];
            let o = axle; // _F channels come first, _R second
            rec[t::WHEEL_SPEED_F + o] = 0.5 * (l.omega + r.omega);
            rec[t::LOAD_F + o] = l.load + r.load;
            rec[t::SLIP_RATIO_F + o] = 0.5 * (l.transient.slip_ratio + r.transient.slip_ratio);
            rec[t::SLIP_ANGLE_F + o] = 0.5 * (l.transient.slip_angle + r.transient.slip_angle);
            rec[t::FX_F + o] = l.out.fx + r.out.fx;
            rec[t::FY_F + o] = l.out.fy + r.out.fy;
            rec[t::MZ_F + o] = l.out.mz + r.out.mz;
            rec[t::FMAX_F + o] = l.out.fy_max + r.out.fy_max;
            rec[t::TRAIL_F + o] = 0.5 * (l.out.trail + r.out.trail);
            rec[t::DRIVE_TORQUE_F + o] = l.drive_torque + r.drive_torque;
            rec[t::BRAKE_TORQUE_F + o] = l.brake_torque + r.brake_torque;
            rec[t::WHEEL_LOCKED_F + o] = if l.locked || r.locked { 1.0 } else { 0.0 };
        }
        for (i, w) in self.wheels.iter().enumerate() {
            rec[t::WHEEL_SPEED_FL + i] = w.omega;
            rec[t::LOAD_FL + i] = w.load;
            rec[t::SLIP_RATIO_FL + i] = w.transient.slip_ratio;
            rec[t::SLIP_ANGLE_FL + i] = w.transient.slip_angle;
            rec[t::FX_FL + i] = w.out.fx;
            rec[t::FY_FL + i] = w.out.fy;
            rec[t::MZ_FL + i] = w.out.mz;
            rec[t::CAMBER_FL + i] = w.camber;
            rec[t::SUSP_TRAVEL_FL + i] = w.travel;
            rec[t::SUSP_RATE_FL + i] = w.travel_rate;
            rec[t::SUSP_FORCE_FL + i] = w.susp_force;
            rec[t::WHEEL_STEER_FL + i] = w.steer;
            rec[t::WHEEL_CONTACT_FL + i] = if w.in_contact { 1.0 } else { 0.0 };
            rec[t::WHEEL_LOCKED_FL + i] = if w.locked { 1.0 } else { 0.0 };
            rec[t::SPIN_ANGLE_FL + i] = w.spin_angle;
            rec[t::SURFACE_ID_FL + i] = w.surface_id as f64;
            rec[t::SURFACE_GRIP_FL + i] = w.surface_grip;
            let (tread, carcass, pressure) = if self.def.tire_heat.enabled {
                (w.thermal.tread_c, w.thermal.carcass_c, w.pressure)
            } else {
                (0.0, 0.0, 0.0)
            };
            rec[t::TREAD_TEMP_FL + i] = tread;
            rec[t::CARCASS_TEMP_FL + i] = carcass;
            rec[t::TIRE_PRESSURE_FL + i] = pressure;
            rec[t::TIRE_WEAR_FL + i] = w.tread_worn;
            rec[t::TIRE_GRIP_FL + i] = self.tire_grip(i);
            rec[t::TOE_FL + i] = w.toe;
            rec[t::COMPLIANCE_STEER_FL + i] = w.compliance_steer;
            rec[t::TIRE_DEFLECTION_FL + i] = if self.geometry[i].unsprung_mass > 0.0 {
                w.tire_deflection + self.geometry[i].tire_static_deflection
            } else {
                0.0
            };
            let tire = &self.def.axles[i / 2].tire;
            write_grip_telemetry(&w.out, 1.0, &w.transient, tire, i, rec);
        }
        rec[t::EXTRA_MASS] = self.extra_mass;
        rec[t::SLIPSTREAM_DRAG] = self.slipstream[0];
        rec[t::SLIPSTREAM_LIFT] = self.slipstream[1];
        rec[t::AERO_LIFT_F] = self.aero_lift[0];
        rec[t::AERO_LIFT_R] = self.aero_lift[1];
        // Outer-wheel gain through the links, as a positive number.
        for axle in 0..2 {
            let l = self.wheels[2 * axle].geometric_load;
            let r = self.wheels[2 * axle + 1].geometric_load;
            rec[t::GEOMETRIC_TRANSFER_F + axle] = m::max(m::abs(l), m::abs(r));
            rec[t::PITCH_LINK_LOAD_F + axle] =
                self.wheels[2 * axle].pitch_load + self.wheels[2 * axle + 1].pitch_load;
            // The roll-centre couple cancels; what is left lifts the body.
            rec[t::JACKING_FORCE_F + axle] = l + r;
        }
        write_drivetrain_telemetry(&self.drivetrain, input, rec);
        write_assist_telemetry(&self.assist_telemetry, rec);
    }
}

/// A tire's friction limit and slip past its peak into wheel `i`'s
/// channels, from an output covering `share` of the force (one wheel of a
/// single-track axle is half of it). Shared by both models.
pub(crate) fn write_grip_telemetry(
    out: &TireOutput,
    share: f64,
    slip: &TireTransient,
    tire: &TireModel,
    i: usize,
    rec: &mut [f64],
) {
    let (kappa_peak, tan_alpha_peak) = tire.static_slip_bounds();
    rec[t::TIRE_FMAX_FL + i] = share * out.fy_max;
    rec[t::PEAK_SLIP_FL + i] = m::hypot(
        slip.slip_ratio / kappa_peak,
        m::tan(slip.slip_angle) / tan_alpha_peak,
    );
}

/// The assist channels, shared by both models.
pub(crate) fn write_assist_telemetry(a: &AssistTelemetry, rec: &mut [f64]) {
    rec[t::ABS_ACTIVITY] = a.abs_activity;
    rec[t::TC_ACTIVITY] = a.tc_activity;
    rec[t::ESC_YAW_ERROR] = a.esc_yaw_error;
    rec[t::ESC_BRAKE_TORQUE] = a.esc_brake_torque;
    rec[t::STEER_ASSIST_SCALE] = a.steer_assist_scale;
    rec[t::THROTTLE_EFFECTIVE] = a.throttle_effective;
}

/// The drivetrain channels, shared by both models.
pub(crate) fn write_drivetrain_telemetry(d: &Drivetrain, input: &VehicleInput, rec: &mut [f64]) {
    let tel = &d.telemetry;
    rec[t::ENGINE_RPM] = tel.engine_rpm;
    rec[t::ENGINE_TORQUE] = tel.engine_torque;
    rec[t::GEAR] = tel.gear as f64;
    rec[t::CLUTCH_SLIP] = tel.clutch_slip;
    rec[t::CLUTCH_TORQUE] = tel.clutch_torque;
    rec[t::DIFF_LOCK_TORQUE_F] = tel.diff_lock_front;
    rec[t::DIFF_LOCK_TORQUE_R] = tel.diff_lock_rear;
    rec[t::CENTER_LOCK_TORQUE] = tel.center_lock;
    rec[t::CLUTCH] = input.clutch;
    rec[t::SHIFT_TIMER] = d.shift_timer;
    rec[t::REV_LIMITER] = d.rev_limiter_cut();
}

/// One substep of a steered wheel's contact-patch twist (ADR-0039), as
/// `(twist, moment)`: `twist` in rad about the contact normal and the
/// patch's `moment` on the wheel, N·m, against it.
///
/// The wheel turned by `turn` against the ground this substep, which winds
/// the patch up; rolling at `vx` unwinds it over one patch length `2a`,
/// implicitly so a fast roll cannot overshoot. The patch is a torsional
/// spring of rate `k`, N·m/rad, until the moment reaches the one that
/// slides a round patch of radius `a` under uniform pressure, `⅔·μ·Fz·a`
/// with `μ·Fz` the lateral force peak `fy_max`; past it the patch slips
/// and the twist stays at the limit.
#[inline]
pub fn patch_twist_step(
    twist: f64,
    turn: f64,
    vx: f64,
    dt: f64,
    a: f64,
    k: f64,
    fy_max: f64,
) -> (f64, f64) {
    let wound = (twist + turn) / (1.0 + m::abs(vx) * dt / (2.0 * a));
    let limit = patch_slide_moment(a, fy_max);
    let twist = if k * m::abs(wound) > limit {
        m::signum(wound) * limit / k
    } else {
        wound
    };
    (twist, -k * twist)
}

/// The moment that slides a round contact patch of radius `a` under
/// uniform pressure, `⅔·μ·Fz·a`, with `μ·Fz` the lateral force peak
/// `fy_max` (ADR-0039).
#[inline]
pub fn patch_slide_moment(a: f64, fy_max: f64) -> f64 {
    2.0 / 3.0 * m::max(fy_max, 0.0) * a
}

/// Snapshot values of the body, before the wheels.
pub const BODY_STATE_LEN: usize = 23;
/// Snapshot values per wheel.
pub const WHEEL_STATE_LEN: usize = 4;
/// Snapshot values of the whole four-wheel vehicle.
pub const STATE_LEN: usize =
    BODY_STATE_LEN + WHEEL_COUNT * WHEEL_STATE_LEN + crate::drivetrain::STATE_LEN;

/// Values per wheel appended to the snapshot when the vehicle has unsprung
/// mass (ADR-0028): its travel and travel rate.
pub const HUB_STATE_LEN: usize = 2;

/// Values appended to the snapshot when the vehicle has the parking twist
/// (ADR-0039): each wheel's patch twist and road-wheel angle, then whether
/// those angles are primed.
pub const TWIST_STATE_LEN: usize = 2 * WHEEL_COUNT + 1;

/// Values appended to the snapshot when tire heat is on (ADR-0044): each
/// wheel's tread, carcass and inside-air temperatures and its air factor.
pub const THERMAL_STATE_LEN: usize = 4 * WHEEL_COUNT;

/// Values appended to the snapshot when tire wear is on (ADR-0055): the
/// share of each wheel's tread gone.
pub const WEAR_STATE_LEN: usize = WHEEL_COUNT;

/// How often each tire's air factor follows its speed, Hz (ADR-0044).
/// Heat moves through a tire over seconds, so 100 Hz is ample.
const AIR_REFRESH_HZ: f64 = 100.0;

/// Snapshot length of a four-wheel vehicle with this definition: the
/// massless layout is unchanged, unsprung mass appends each wheel's
/// travel and rate after it, and the parking twist its own state after
/// that.
pub fn state_len(def: &VehicleDefinition) -> usize {
    thermal_state_end(def)
        + if def.tire_wear.enabled {
            WEAR_STATE_LEN
        } else {
            0
        }
}

/// Where the tire wear's snapshot values start.
fn thermal_state_end(def: &VehicleDefinition) -> usize {
    twist_state_end(def)
        + if def.tire_heat.enabled {
            THERMAL_STATE_LEN
        } else {
            0
        }
}

/// Where the tire temperatures' snapshot values start.
fn twist_state_end(def: &VehicleDefinition) -> usize {
    hub_state_end(def)
        + if def.has_patch_twist() {
            TWIST_STATE_LEN
        } else {
            0
        }
}

/// Where the parking twist's snapshot values start.
fn hub_state_end(def: &VehicleDefinition) -> usize {
    if def.has_unsprung_mass() {
        STATE_LEN + WHEEL_COUNT * HUB_STATE_LEN
    } else {
        STATE_LEN
    }
}

impl Snapshottable for FourWheelVehicle {
    fn state_len(&self) -> usize {
        state_len(&self.def)
    }

    fn write_state(&self, out: &mut [f64]) {
        out[0] = self.time;
        out[1] = self.pos.x;
        out[2] = self.pos.y;
        out[3] = self.pos.z;
        out[4] = self.orient.x;
        out[5] = self.orient.y;
        out[6] = self.orient.z;
        out[7] = self.orient.w;
        out[8] = self.vel.x;
        out[9] = self.vel.y;
        out[10] = self.vel.z;
        out[11] = self.omega.x;
        out[12] = self.omega.y;
        out[13] = self.omega.z;
        out[14] = self.axle_fy_prev[0];
        out[15] = self.axle_fy_prev[1];
        out[16] = self.axle_fx_prev[0];
        out[17] = self.axle_fx_prev[1];
        out[18..22].copy_from_slice(&self.wheel_fy_prev);
        out[22] = self.kingpin_prev;
        for (i, w) in self.wheels.iter().enumerate() {
            let o = BODY_STATE_LEN + WHEEL_STATE_LEN * i;
            out[o] = w.omega;
            out[o + 1] = w.transient.slip_ratio;
            out[o + 2] = w.transient.slip_angle;
            out[o + 3] = w.spin_angle;
        }
        let o = BODY_STATE_LEN + WHEEL_STATE_LEN * WHEEL_COUNT;
        self.drivetrain
            .write_state(&mut out[o..o + crate::drivetrain::STATE_LEN]);
        if self.def.has_unsprung_mass() {
            for (i, w) in self.wheels.iter().enumerate() {
                out[STATE_LEN + 2 * i] = w.hub_travel;
                out[STATE_LEN + 2 * i + 1] = w.hub_rate;
            }
        }
        if self.def.has_patch_twist() {
            let o = hub_state_end(&self.def);
            for (i, w) in self.wheels.iter().enumerate() {
                out[o + 2 * i] = w.patch_twist;
                out[o + 2 * i + 1] = w.steer;
            }
            out[o + 2 * WHEEL_COUNT] = if self.twist_primed { 1.0 } else { 0.0 };
        }
        if self.def.tire_heat.enabled {
            let o = twist_state_end(&self.def);
            for (i, w) in self.wheels.iter().enumerate() {
                out[o + 3 * i] = w.thermal.tread_c;
                out[o + 3 * i + 1] = w.thermal.carcass_c;
                out[o + 3 * i + 2] = w.thermal.gas_c;
                out[o + 3 * WHEEL_COUNT + i] = w.air_factor;
            }
        }
        if self.def.tire_wear.enabled {
            let o = thermal_state_end(&self.def);
            for (i, w) in self.wheels.iter().enumerate() {
                out[o + i] = w.tread_worn;
            }
        }
    }

    fn read_state(&mut self, v: &[f64]) {
        // The remembered ground is the host's world, not the car's state
        // (ADR-0045): a restore starts it afresh.
        self.envelopes = [TireEnvelope::default(); WHEEL_COUNT];
        self.time = v[0];
        self.pos = Vec3::new(v[1], v[2], v[3]);
        self.orient = Quat::new(v[4], v[5], v[6], v[7]);
        self.vel = Vec3::new(v[8], v[9], v[10]);
        self.omega = Vec3::new(v[11], v[12], v[13]);
        self.axle_fy_prev = [v[14], v[15]];
        self.axle_fx_prev = [v[16], v[17]];
        self.wheel_fy_prev = [v[18], v[19], v[20], v[21]];
        self.kingpin_prev = v[22];
        for (i, w) in self.wheels.iter_mut().enumerate() {
            let o = BODY_STATE_LEN + WHEEL_STATE_LEN * i;
            w.omega = v[o];
            w.transient.slip_ratio = v[o + 1];
            w.transient.slip_angle = v[o + 2];
            w.spin_angle = v[o + 3];
        }
        let o = BODY_STATE_LEN + WHEEL_STATE_LEN * WHEEL_COUNT;
        self.drivetrain
            .read_state(&v[o..o + crate::drivetrain::STATE_LEN]);
        if self.def.has_unsprung_mass() {
            for (i, w) in self.wheels.iter_mut().enumerate() {
                w.hub_travel = v[STATE_LEN + 2 * i];
                w.hub_rate = v[STATE_LEN + 2 * i + 1];
            }
        }
        if self.def.has_patch_twist() {
            let o = hub_state_end(&self.def);
            for (i, w) in self.wheels.iter_mut().enumerate() {
                w.patch_twist = v[o + 2 * i];
                w.steer = v[o + 2 * i + 1];
            }
            self.twist_primed = v[o + 2 * WHEEL_COUNT] != 0.0;
        }
        if self.def.tire_heat.enabled {
            let o = twist_state_end(&self.def);
            for (i, w) in self.wheels.iter_mut().enumerate() {
                w.thermal = TireThermalState {
                    tread_c: v[o + 3 * i],
                    carcass_c: v[o + 3 * i + 1],
                    gas_c: v[o + 3 * i + 2],
                };
                w.air_factor = v[o + 3 * WHEEL_COUNT + i];
                w.pressure = thermal::pressure(
                    &self.def.axles[i / 2].thermal,
                    self.def.tire_heat.ambient_c,
                    w.thermal.gas_c,
                );
            }
        }
        if self.def.tire_wear.enabled {
            let o = thermal_state_end(&self.def);
            for (i, w) in self.wheels.iter_mut().enumerate() {
                w.tread_worn = v[o + i];
            }
        }
    }
}
