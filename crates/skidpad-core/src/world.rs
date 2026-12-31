//! A world holds many vehicles and steps them in one batched call. All
//! per-vehicle inputs and telemetry live in flat `f64` buffers so the WASM
//! layer can expose them as typed-array views with no copying.

use crate::ai::{AiConfig, AiDriver, AiStatus};
use crate::definition::{ChassisDef, VehicleDefinition, VehicleModelKind};
use crate::geom::{Quat, Vec3};
use crate::input::VehicleInput;
use crate::snapshot::{SnapshotError, Snapshottable};
use crate::surface::{Surface, SurfaceTable};
use crate::telemetry;
use crate::tire::envelope::{TIRE_POINTS, TIRE_POINT_COUNT};
use crate::vehicle::{slipstream, HostMode, VehicleModel, WheelContact, WHEEL_COUNT};
use skidpad_math as m;

/// Largest state any vehicle type can have, in `f64` values.
pub const MAX_STATE_LEN: usize = 256;

/// Host-sync input record, one per vehicle (external host mode, ADR-0002):
/// `[pos xyz, quat xyzw, linear velocity xyz, angular velocity xyz (world)]`
/// followed by [`HOST_CONTACT_STRIDE`] values per wheel.
pub const HOST_IN_BODY_LEN: usize = 13;
/// Per-wheel contact record inside the host-sync input:
/// `[hit, point xyz, normal xyz, surface velocity xyz, surface id]`.
pub const HOST_CONTACT_STRIDE: usize = 11;
/// Where the five road checks' block starts (ADR-0045): one flag, 1 when
/// the host cast every tire's other four rays this step, then
/// [`HOST_CONTACT_STRIDE`] values for each wheel's ahead, behind, left and
/// right point in turn. The core clears the flag once it has read the
/// block, so a host that stops casting them falls back to one check.
pub const HOST_POINTS_OFFSET: usize = HOST_IN_BODY_LEN + WHEEL_COUNT * HOST_CONTACT_STRIDE;
/// Extra points per wheel in that block.
pub const HOST_EXTRA_POINTS: usize = TIRE_POINT_COUNT - 1;
pub const HOST_IN_STRIDE: usize =
    HOST_POINTS_OFFSET + 1 + WHEEL_COUNT * HOST_EXTRA_POINTS * HOST_CONTACT_STRIDE;
/// Host-sync output record, one per vehicle: `[impulse xyz, angular impulse
/// xyz]` (world frame, over the last host step) followed by
/// `[hub xyz, contact xyz]` per wheel in world coordinates.
pub const HOST_OUT_BODY_LEN: usize = 6;
pub const HOST_OUT_WHEEL_STRIDE: usize = 6;
pub const HOST_OUT_STRIDE: usize = HOST_OUT_BODY_LEN + WHEEL_COUNT * HOST_OUT_WHEEL_STRIDE;
/// Wheel ray record: `[origin xyz, direction xyz, length, radius]`, body
/// frame.
pub const WHEEL_RAY_STRIDE: usize = 8;

/// Level of detail of one vehicle (ADR-0019).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Lod {
    /// The model the definition asks for.
    #[default]
    Full,
    /// The single-track model, whatever the definition asks for: about a
    /// fifth of the four-wheel cost, for traffic far from the camera.
    SingleTrack,
    /// Not stepped at all: the state, telemetry and clock hold until the
    /// vehicle is raised again. For parked or far-away cars.
    Frozen,
}

impl Lod {
    pub fn from_u32(v: u32) -> Option<Self> {
        match v {
            0 => Some(Lod::Full),
            1 => Some(Lod::SingleTrack),
            2 => Some(Lod::Frozen),
            _ => None,
        }
    }

    pub fn as_u32(self) -> u32 {
        match self {
            Lod::Full => 0,
            Lod::SingleTrack => 1,
            Lod::Frozen => 2,
        }
    }
}

/// Physical limits past which a vehicle's state counts as running away
/// rather than merely fast: no car reaches them, and an integrator that has
/// gone unstable passes them within a few steps on its way to infinity.
/// Body speed, m/s.
pub const RUNAWAY_SPEED: f64 = 1000.0;
/// Body yaw, roll or pitch rate, rad/s.
pub const RUNAWAY_BODY_RATE: f64 = 100.0;
/// Wheel spin, rad/s.
pub const RUNAWAY_WHEEL_SPEED: f64 = 5000.0;

/// Why the divergence guard last reset a vehicle (see [`World::health`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Divergence {
    /// Never reset.
    #[default]
    None,
    /// A state value was NaN or infinite.
    NonFinite,
    /// A speed or rate passed its runaway limit ([`RUNAWAY_SPEED`] and the
    /// rest) while still finite.
    Runaway,
}

impl Divergence {
    pub fn as_u32(self) -> u32 {
        match self {
            Divergence::None => 0,
            Divergence::NonFinite => 1,
            Divergence::Runaway => 2,
        }
    }
}

/// What the divergence guard has done to one vehicle. After every step the
/// world checks each stepped vehicle's state; a non-finite value or a
/// runaway speed resets the vehicle to rest at its last healthy planar
/// pose, keeping its clock, and is counted here and in the `Diverged`
/// telemetry channel. A healthy vehicle is never touched, so its state and
/// hashes are those of a world without the guard.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Health {
    /// Resets since the vehicle was added or [`World::clear_health`].
    pub recoveries: u32,
    /// The world's step count just after the last reset.
    pub last_step: u64,
    pub cause: Divergence,
    /// The first telemetry channel that was non-finite or past its limit
    /// on the step of the last reset, if any was (a non-finite value can be
    /// in state the telemetry does not show).
    pub channel: Option<usize>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Vehicle {
    pub model: VehicleModel,
    /// Substep rate of the definition, Hz.
    pub substep_rate_hz: f64,
    /// The definition as given, with the model it asks for; the running
    /// model may differ at a reduced level of detail.
    authored: VehicleDefinition,
    lod: Lod,
    /// Substep rate override of the level of detail, Hz; zero runs the
    /// definition's rate.
    lod_rate_hz: f64,
    health: Health,
    /// Planar pose `(x, y, yaw)` at the end of the last healthy step: where
    /// the divergence guard puts the vehicle back.
    last_good: [f64; 3],
    /// Mass on board beyond the definition's, kg (ADR-0057).
    extra_mass: f64,
}

/// New values for one tire (ADR-0057); what is `None` stays as it is.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TireChange {
    /// Share of the tread gone, 0 (new) to 1 (worn out). Needs `tireWear`.
    pub worn: Option<f64>,
    /// Tread temperature, °C, -60 to 300. Needs `tireHeat`.
    pub tread_c: Option<f64>,
    /// Temperature of the carcass and the air inside, °C, the same limits.
    pub carcass_c: Option<f64>,
}

/// The chassis with `extra` kg in it, spread as the car's own mass is, so
/// the centre of mass stays and the inertias grow in proportion.
fn loaded_chassis(def: &VehicleDefinition, extra: f64) -> Result<ChassisDef, WorldError> {
    let mut c = def.chassis.clone();
    if extra == 0.0 {
        return Ok(c);
    }
    let share = 1.0 + extra / c.mass;
    if !(0.5..=2.0).contains(&share) {
        return Err(WorldError::Invalid(vec![format!(
            "extra mass must leave the car between half and twice chassis.mass (got {extra} kg on {} kg)",
            c.mass
        )]));
    }
    c.mass += extra;
    c.yaw_inertia *= share;
    c.roll_inertia *= share;
    c.pitch_inertia *= share;
    let mut loaded = def.clone();
    loaded.chassis = c.clone();
    loaded.validate().map_err(WorldError::Invalid)?;
    Ok(c)
}

impl Vehicle {
    pub fn lod(&self) -> Lod {
        self.lod
    }

    /// The definition as given (its `simulation.model` is the full-detail
    /// model).
    pub fn authored_definition(&self) -> &VehicleDefinition {
        &self.authored
    }

    /// Substep rate the vehicle runs at, Hz.
    pub fn effective_rate_hz(&self) -> f64 {
        if self.lod_rate_hz > 0.0 {
            self.lod_rate_hz
        } else {
            self.substep_rate_hz
        }
    }
}

#[derive(Clone, Debug)]
pub struct World {
    capacity: usize,
    vehicles: Vec<Vehicle>,
    inputs: Vec<f64>,
    telemetry: Vec<f64>,
    host_in: Vec<f64>,
    host_out: Vec<f64>,
    scratch: Vec<f64>,
    /// What each contact surface id means (ADR-0014).
    surfaces: SurfaceTable,
    /// Whether cars take the air off those behind them (ADR-0058).
    slipstream: bool,
    /// Path-following drivers (ADR-0020), one slot per vehicle.
    ai: Vec<Option<AiDriver>>,
    /// Number of host steps taken.
    pub step_count: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WorldError {
    Full {
        capacity: usize,
    },
    Invalid(Vec<String>),
    NoSuchVehicle(usize),
    Snapshot(SnapshotError),
    /// The operation needs the four-wheel model.
    WrongModel(usize),
}

impl core::fmt::Display for WorldError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            WorldError::Full { capacity } => write!(f, "world is full ({capacity} vehicles)"),
            WorldError::Invalid(errs) => {
                write!(f, "invalid vehicle definition: {}", errs.join("; "))
            }
            WorldError::NoSuchVehicle(i) => write!(f, "no vehicle at index {i}"),
            WorldError::Snapshot(e) => write!(f, "snapshot error: {e}"),
            WorldError::WrongModel(i) => write!(
                f,
                "vehicle {i} runs the single-track model; host sync needs simulation.model = \"fourWheel\""
            ),
        }
    }
}

impl World {
    /// Create a world with room for `capacity` vehicles. All buffers are
    /// allocated here; nothing allocates during `step`.
    pub fn new(capacity: usize) -> Self {
        let capacity = capacity.max(1);
        Self {
            capacity,
            vehicles: Vec::with_capacity(capacity),
            inputs: vec![0.0; capacity * VehicleInput::STRIDE],
            telemetry: vec![0.0; capacity * telemetry::STRIDE],
            host_in: vec![0.0; capacity * HOST_IN_STRIDE],
            host_out: vec![0.0; capacity * HOST_OUT_STRIDE],
            scratch: vec![0.0; MAX_STATE_LEN],
            surfaces: SurfaceTable::REFERENCE,
            slipstream: false,
            ai: Vec::with_capacity(capacity),
            step_count: 0,
        }
    }

    /// The surface table every vehicle's contacts index (ADR-0014).
    pub fn surfaces(&self) -> &SurfaceTable {
        &self.surfaces
    }

    /// Replace the surface table: entry `i` is surface id `i`. Validates
    /// every entry first and leaves the table unchanged on error.
    pub fn set_surfaces(&mut self, list: &[Surface]) -> Result<(), WorldError> {
        SurfaceTable::validate(list).map_err(WorldError::Invalid)?;
        self.surfaces = SurfaceTable::from_slice(list);
        Ok(())
    }

    /// Surface id of the built-in flat ground under vehicle `i`. An
    /// external host tags each wheel contact itself.
    pub fn set_surface(&mut self, i: usize, id: u32) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        v.model.set_surface(id);
        Ok(())
    }

    /// Surface id of the built-in flat ground under one wheel of vehicle
    /// `i` ([`WHEEL_COUNT`] order: FL, FR, RL, RR). An external host tags
    /// each wheel contact itself.
    pub fn set_wheel_surface(&mut self, i: usize, wheel: usize, id: u32) -> Result<(), WorldError> {
        if wheel >= WHEEL_COUNT {
            return Err(WorldError::Invalid(vec![String::from(
                "wheel index must be 0 to 3 (FL, FR, RL, RR)",
            )]));
        }
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        v.model.set_wheel_surface(wheel, id);
        Ok(())
    }

    /// Set the host step counter, for restoring a whole world from
    /// per-vehicle snapshots (the counter is part of [`World::world_hash`]).
    pub fn set_step_count(&mut self, count: u64) {
        self.step_count = count;
    }

    pub fn capacity(&self) -> usize {
        self.capacity
    }

    pub fn len(&self) -> usize {
        self.vehicles.len()
    }

    pub fn is_empty(&self) -> bool {
        self.vehicles.is_empty()
    }

    /// Validate and add a vehicle. Returns its index.
    pub fn add_vehicle(&mut self, def: VehicleDefinition) -> Result<usize, WorldError> {
        if self.vehicles.len() >= self.capacity {
            return Err(WorldError::Full {
                capacity: self.capacity,
            });
        }
        def.validate().map_err(WorldError::Invalid)?;
        let rate = def.simulation.substep_rate_hz;
        let idx = self.vehicles.len();
        self.vehicles.push(Vehicle {
            model: VehicleModel::new(def.clone()),
            substep_rate_hz: rate,
            authored: def,
            lod: Lod::Full,
            lod_rate_hz: 0.0,
            health: Health::default(),
            last_good: [0.0; 3],
            extra_mass: 0.0,
        });
        self.ai.push(None);
        self.clear_host_records(idx);
        let rec = &mut self.telemetry[idx * telemetry::STRIDE..(idx + 1) * telemetry::STRIDE];
        self.vehicles[idx]
            .model
            .write_telemetry(&VehicleInput::default(), rec);
        self.remember_pose(idx);
        Ok(idx)
    }

    pub fn vehicle(&self, i: usize) -> Result<&Vehicle, WorldError> {
        self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))
    }

    pub fn vehicle_mut(&mut self, i: usize) -> Result<&mut Vehicle, WorldError> {
        self.vehicles.get_mut(i).ok_or(WorldError::NoSuchVehicle(i))
    }

    /// Flat input buffer, `capacity × VehicleInput::STRIDE`.
    pub fn inputs(&self) -> &[f64] {
        &self.inputs
    }

    pub fn inputs_mut(&mut self) -> &mut [f64] {
        &mut self.inputs
    }

    pub fn set_input(&mut self, i: usize, input: VehicleInput) -> Result<(), WorldError> {
        if i >= self.vehicles.len() {
            return Err(WorldError::NoSuchVehicle(i));
        }
        let s = &mut self.inputs[i * VehicleInput::STRIDE..(i + 1) * VehicleInput::STRIDE];
        input.write_slice(s);
        Ok(())
    }

    /// Flat telemetry buffer, `capacity × telemetry::STRIDE`.
    pub fn telemetry(&self) -> &[f64] {
        &self.telemetry
    }

    pub fn telemetry_of(&self, i: usize) -> &[f64] {
        &self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE]
    }

    /// Flat host-sync input buffer, `capacity × HOST_IN_STRIDE`. An external
    /// host writes its body state and wheel contacts here before `step`.
    pub fn host_in(&self) -> &[f64] {
        &self.host_in
    }

    pub fn host_in_mut(&mut self) -> &mut [f64] {
        &mut self.host_in
    }

    /// Flat host-sync output buffer, `capacity × HOST_OUT_STRIDE`: the
    /// impulses to apply after `step`, plus wheel positions for debug drawing.
    pub fn host_out(&self) -> &[f64] {
        &self.host_out
    }

    fn clear_host_records(&mut self, i: usize) {
        let rec = &mut self.host_in[i * HOST_IN_STRIDE..(i + 1) * HOST_IN_STRIDE];
        rec.fill(0.0);
        rec[6] = 1.0; // identity quaternion w
        for w in 0..WHEEL_COUNT {
            let o = HOST_IN_BODY_LEN + w * HOST_CONTACT_STRIDE;
            rec[o] = 1.0; // hit
            rec[o + 6] = 1.0; // normal +z
        }
        self.host_out[i * HOST_OUT_STRIDE..(i + 1) * HOST_OUT_STRIDE].fill(0.0);
    }

    /// Switch a vehicle between the built-in host and an external one. In
    /// external mode the vehicle reads the host-sync input record at the
    /// start of every step and writes the output record at the end. Switching
    /// back to the built-in host resets the vehicle at its current planar
    /// pose, since the external pose may be anywhere.
    pub fn set_host_mode(&mut self, i: usize, mode: HostMode) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        let four = v
            .model
            .as_four_wheel_mut()
            .ok_or(WorldError::WrongModel(i))?;
        if four.host_mode != mode {
            four.host_mode = mode;
            if mode == HostMode::Builtin {
                let (x, y, yaw) = v.model.pose2d();
                v.model.reset(x, y, yaw);
            }
        }
        self.clear_host_records(i);
        Ok(())
    }

    /// Ground slope of the built-in flat world under vehicle `i`: rise per
    /// metre along world +x (grade, 0.1 for 10 %) and world +y (cross
    /// slope). Gravity then has a component along the ground. An external
    /// host has its own geometry and gravity and ignores this.
    pub fn set_ground_slope(&mut self, i: usize, grade: f64, cross: f64) -> Result<(), WorldError> {
        if !grade.is_finite() || !cross.is_finite() {
            return Err(WorldError::Invalid(vec![String::from(
                "ground slope must be finite",
            )]));
        }
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        v.model.set_ground_slope(grade, cross);
        Ok(())
    }

    pub fn host_mode(&self, i: usize) -> Result<HostMode, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        let four = v.model.as_four_wheel().ok_or(WorldError::WrongModel(i))?;
        Ok(four.host_mode)
    }

    /// Wheel rays in the body frame, `WHEEL_COUNT × WHEEL_RAY_STRIDE` values.
    /// An external host casts these from its body pose each host step.
    pub fn wheel_rays(&self, i: usize, out: &mut [f64]) -> Result<usize, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        let four = v.model.as_four_wheel().ok_or(WorldError::WrongModel(i))?;
        let need = WHEEL_COUNT * WHEEL_RAY_STRIDE;
        if out.len() < need {
            return Ok(need);
        }
        for (w, g) in four.geometry().iter().enumerate() {
            let o = w * WHEEL_RAY_STRIDE;
            out[o] = g.ray_origin.x;
            out[o + 1] = g.ray_origin.y;
            out[o + 2] = g.ray_origin.z;
            out[o + 3] = g.ray_direction.x;
            out[o + 4] = g.ray_direction.y;
            out[o + 5] = g.ray_direction.z;
            out[o + 6] = g.ray_length;
            out[o + 7] = g.radius;
        }
        Ok(need)
    }

    /// The five road-check rays of every wheel (ADR-0045), body frame:
    /// `WHEEL_COUNT × TIRE_POINT_COUNT × WHEEL_RAY_STRIDE` values, wheel by
    /// wheel in [`crate::tire::envelope::TirePoint`] order. They follow the
    /// steer angle, so a host casts them afresh each step.
    pub fn contact_rays(&self, i: usize, out: &mut [f64]) -> Result<usize, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        let four = v.model.as_four_wheel().ok_or(WorldError::WrongModel(i))?;
        let need = WHEEL_COUNT * TIRE_POINT_COUNT * WHEEL_RAY_STRIDE;
        if out.len() < need {
            return Ok(need);
        }
        for w in 0..WHEEL_COUNT {
            for (p, point) in TIRE_POINTS.iter().enumerate() {
                let (origin, dir, length) = four.contact_ray(w, *point);
                let o = (w * TIRE_POINT_COUNT + p) * WHEEL_RAY_STRIDE;
                out[o..o + WHEEL_RAY_STRIDE].copy_from_slice(&[
                    origin.x,
                    origin.y,
                    origin.z,
                    dir.x,
                    dir.y,
                    dir.z,
                    length,
                    four.geometry()[w].radius,
                ]);
            }
        }
        Ok(need)
    }

    /// Advance every vehicle by one host step of `dt` seconds.
    // Kept out of line so `step_many` and the WASM exports share one copy
    // of the whole substep pipeline (the WASM size budget).
    #[inline(never)]
    pub fn step(&mut self, dt: f64) {
        // `clamp` passes NaN through; the negated test rejects it.
        let dt = m::clamp(dt, 0.0, 1.0);
        if !(dt > 0.0) {
            return;
        }
        if self.slipstream {
            self.find_slipstreams();
        }
        for (i, v) in self.vehicles.iter_mut().enumerate() {
            let external =
                matches!(&v.model, VehicleModel::FourWheel(f) if f.host_mode == HostMode::External);
            if v.lod == Lod::Frozen {
                // A frozen car pushes nothing onto an external body.
                if external {
                    self.host_out[i * HOST_OUT_STRIDE..i * HOST_OUT_STRIDE + HOST_OUT_BODY_LEN]
                        .fill(0.0);
                }
                continue;
            }
            if external {
                let rec = &mut self.host_in[i * HOST_IN_STRIDE..(i + 1) * HOST_IN_STRIDE];
                if let Some(f) = v.model.as_four_wheel_mut() {
                    read_host_in(f, rec);
                }
            }
            let slot = &mut self.inputs[i * VehicleInput::STRIDE..(i + 1) * VehicleInput::STRIDE];
            if let Some(ai) = self.ai[i].as_mut() {
                let mut wanted = VehicleInput::from_slice(slot);
                ai.drive(&v.model, dt, &mut wanted);
                wanted.write_slice(slot);
            }
            let input = VehicleInput::from_slice(slot);
            let n = m::max(m::round(dt * v.effective_rate_hz()), 1.0) as usize;
            let sub_dt = dt / n as f64;
            // The steering torque's mean over the step and over each of its
            // slices (ADR-0031, ADR-0032).
            const S: usize = telemetry::STEERING_TORQUE_SLICES;
            let mut torque_sum = 0.0;
            let mut slice_sum = [0.0; S];
            let mut slice_n = [0u32; S];
            for j in 0..n {
                v.model.substep_on(sub_dt, &input, &self.surfaces);
                let torque = v.model.steering_torque();
                torque_sum += torque;
                let k = j * S / n;
                slice_sum[k] += torque;
                slice_n[k] += 1;
            }
            if let Some(f) = v.model.as_four_wheel() {
                let out = &mut self.host_out[i * HOST_OUT_STRIDE..(i + 1) * HOST_OUT_STRIDE];
                write_host_out(f, out);
            }
            let rec = &mut self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
            v.model.write_telemetry(&input, rec);
            rec[telemetry::STEERING_TORQUE_MEAN] = torque_sum / n as f64;
            // Slice 0 always holds the first substep; an empty slice (fewer
            // substeps than slices) repeats the one before it.
            for k in 0..S {
                rec[telemetry::STEERING_TORQUE_SLICE_0 + k] = if slice_n[k] > 0 {
                    slice_sum[k] / slice_n[k] as f64
                } else {
                    rec[telemetry::STEERING_TORQUE_SLICE_0 + k - 1]
                };
            }
            // Divergence guard: the state decides every later step, so it is
            // what must stay finite.
            let len = v.model.state_len();
            v.model.write_state(&mut self.scratch[..len]);
            match diverged(&self.scratch[..len], rec) {
                None => {
                    v.last_good = [
                        rec[telemetry::POS_X],
                        rec[telemetry::POS_Y],
                        rec[telemetry::YAW],
                    ]
                }
                Some(cause) => {
                    let t = v.model.time();
                    let [x, y, yaw] = v.last_good;
                    v.model.reset(x, y, yaw);
                    v.model.set_time(t);
                    if let Some(ai) = self.ai[i].as_mut() {
                        ai.reset();
                    }
                    v.health = Health {
                        recoveries: v.health.recoveries.saturating_add(1),
                        last_step: self.step_count + 1,
                        cause,
                        channel: first_bad_channel(rec),
                    };
                    // The reset zeroed the impulses: an external body gets
                    // nothing from the bad step.
                    if let Some(f) = v.model.as_four_wheel() {
                        let out =
                            &mut self.host_out[i * HOST_OUT_STRIDE..(i + 1) * HOST_OUT_STRIDE];
                        write_host_out(f, out);
                    }
                    v.model.write_telemetry(&input, rec);
                    let torque = v.model.steering_torque();
                    rec[telemetry::STEERING_TORQUE_MEAN] = torque;
                    rec[telemetry::STEERING_TORQUE_SLICE_0..telemetry::STEERING_TORQUE_SLICE_0 + S]
                        .fill(torque);
                }
            }
            rec[telemetry::DIVERGED] = v.health.recoveries as f64;
        }
        self.step_count += 1;
    }

    /// Take `count` host steps of `dt` seconds in one call, with the inputs
    /// as they stand (path-following drivers update theirs every step).
    /// Bit-identical to `count` calls of [`World::step`]; it saves the
    /// per-call overhead across the WASM boundary when a host runs the
    /// simulation ahead (a server, a replay seek, a worker catching up).
    pub fn step_many(&mut self, dt: f64, count: u32) {
        for _ in 0..count {
            self.step(dt);
        }
    }

    /// Set a vehicle's level of detail (ADR-0019). Moving between the full
    /// model and the single-track model rebuilds the vehicle as the other
    /// model, carrying its motion over (see [`VehicleModel::convert_to`]).
    /// `substep_rate_hz` overrides the definition's substep rate while at
    /// this level; zero keeps the definition's. A vehicle on an external
    /// host can be frozen but not reduced to the single-track model, which
    /// has no host contract.
    pub fn set_lod(&mut self, i: usize, lod: Lod, substep_rate_hz: f64) -> Result<(), WorldError> {
        if !(0.0..=100_000.0).contains(&substep_rate_hz) {
            return Err(WorldError::Invalid(vec![String::from(
                "level-of-detail substep rate must be between 0 and 100000 Hz",
            )]));
        }
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        let target = match lod {
            Lod::Full => v.authored.simulation.model,
            Lod::SingleTrack => VehicleModelKind::SingleTrack,
            Lod::Frozen => v.model.kind(),
        };
        if target != v.model.kind() {
            if matches!(&v.model, VehicleModel::FourWheel(f) if f.host_mode == HostMode::External) {
                return Err(WorldError::WrongModel(i));
            }
            let chassis = loaded_chassis(&v.authored, v.extra_mass)?;
            v.model.convert_to(target, &v.authored);
            v.model.set_loaded_chassis(chassis, v.extra_mass);
        }
        v.lod = lod;
        v.lod_rate_hz = substep_rate_hz;
        if lod != Lod::Frozen {
            let rec = &mut self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
            let input = VehicleInput::from_slice(
                &self.inputs[i * VehicleInput::STRIDE..(i + 1) * VehicleInput::STRIDE],
            );
            v.model.write_telemetry(&input, rec);
        }
        Ok(())
    }

    pub fn lod(&self, i: usize) -> Result<Lod, WorldError> {
        Ok(self.vehicle(i)?.lod)
    }

    /// Hand vehicle `i` to a path-following driver (ADR-0020) along
    /// `points` (`[x0, y0, x1, y1, …]`, world frame). It sets the steer,
    /// throttle and brake inputs every step from then on.
    pub fn set_ai(&mut self, i: usize, points: &[f64], config: AiConfig) -> Result<(), WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        let driver = AiDriver::new(&v.authored, points, config).map_err(WorldError::Invalid)?;
        self.ai[i] = Some(driver);
        Ok(())
    }

    /// Take the driver away; the inputs keep their last values.
    pub fn clear_ai(&mut self, i: usize) -> Result<(), WorldError> {
        self.vehicle(i)?;
        self.ai[i] = None;
        Ok(())
    }

    /// What the vehicle's driver did on its last step, if it has one.
    pub fn ai_status(&self, i: usize) -> Result<Option<AiStatus>, WorldError> {
        self.vehicle(i)?;
        Ok(self.ai[i].as_ref().map(|d| d.status()))
    }

    /// What the divergence guard has done to vehicle `i` (see [`Health`]).
    pub fn health(&self, i: usize) -> Result<Health, WorldError> {
        Ok(self.vehicle(i)?.health)
    }

    /// Forget the divergence guard's record of vehicle `i`, after a host
    /// has dealt with it (fixed the tuning, say). Zeroes `Diverged`.
    pub fn clear_health(&mut self, i: usize) -> Result<(), WorldError> {
        self.vehicle_mut(i)?.health = Health::default();
        self.telemetry[i * telemetry::STRIDE + telemetry::DIVERGED] = 0.0;
        Ok(())
    }

    /// Take vehicle `i`'s telemetry pose as its last healthy one.
    fn remember_pose(&mut self, i: usize) {
        let rec = &self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
        let pose = [
            rec[telemetry::POS_X],
            rec[telemetry::POS_Y],
            rec[telemetry::YAW],
        ];
        if pose.iter().all(|p| p.is_finite()) {
            self.vehicles[i].last_good = pose;
        }
    }

    pub fn state_hash(&mut self, i: usize) -> Result<u64, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        Ok(v.model.state_hash(&mut self.scratch))
    }

    /// Hash of every vehicle's state plus the step count.
    pub fn world_hash(&mut self) -> u64 {
        let mut h = skidpad_math::StateHasher::new();
        h.write_u64(self.step_count);
        for v in &self.vehicles {
            h.write_u64(v.model.state_hash(&mut self.scratch));
        }
        h.finish()
    }

    pub fn snapshot_len(&self, i: usize) -> Result<usize, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        Ok(v.model.snapshot_len())
    }

    /// Encode a vehicle's snapshot into `out`. Returns bytes written, or the
    /// number needed if `out` is too small.
    pub fn snapshot(&mut self, i: usize, out: &mut [u8]) -> Result<usize, WorldError> {
        let v = self.vehicles.get(i).ok_or(WorldError::NoSuchVehicle(i))?;
        Ok(v.model.snapshot_into(out, &mut self.scratch))
    }

    /// Restore a vehicle's snapshot. A snapshot taken at the other model
    /// (another level of detail) switches the vehicle to that model first,
    /// and its level of detail follows: the full level if that is the
    /// definition's model, the single-track level otherwise.
    pub fn restore(&mut self, i: usize, bytes: &[u8]) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        if bytes.len() >= 12 {
            let count = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
            let current = v.model.kind();
            let other = match current {
                VehicleModelKind::FourWheel => VehicleModelKind::SingleTrack,
                VehicleModelKind::SingleTrack => VehicleModelKind::FourWheel,
            };
            let external =
                matches!(&v.model, VehicleModel::FourWheel(f) if f.host_mode == HostMode::External);
            // Only a well-formed snapshot of the other model switches it, so
            // a bad one leaves the vehicle as it was.
            if count != VehicleModel::state_len_of(current, &v.authored)
                && count == VehicleModel::state_len_of(other, &v.authored)
                && !external
                && &bytes[0..4] == crate::snapshot::MAGIC
                && bytes[4..8] == crate::snapshot::VERSION.to_le_bytes()
                && bytes.len() >= 12 + 8 * count
            {
                let chassis = loaded_chassis(&v.authored, v.extra_mass)?;
                v.model.convert_to(other, &v.authored);
                v.model.set_loaded_chassis(chassis, v.extra_mass);
                v.model
                    .restore_from(bytes, &mut self.scratch)
                    .map_err(WorldError::Snapshot)?;
                if v.lod != Lod::Frozen {
                    v.lod = if other == v.authored.simulation.model {
                        Lod::Full
                    } else {
                        Lod::SingleTrack
                    };
                }
                if let Some(ai) = self.ai[i].as_mut() {
                    ai.reset();
                }
                self.refresh_telemetry(i);
                return Ok(());
            }
        }
        v.model
            .restore_from(bytes, &mut self.scratch)
            .map_err(WorldError::Snapshot)?;
        if let Some(ai) = self.ai[i].as_mut() {
            ai.reset();
        }
        self.refresh_telemetry(i);
        Ok(())
    }

    /// Rewrite vehicle `i`'s telemetry from its state, with its current
    /// inputs, so the pose channels follow a restore before the next step.
    fn refresh_telemetry(&mut self, i: usize) {
        let input = VehicleInput::from_slice(
            &self.inputs[i * VehicleInput::STRIDE..(i + 1) * VehicleInput::STRIDE],
        );
        let rec = &mut self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
        self.vehicles[i].model.write_telemetry(&input, rec);
        self.remember_pose(i);
    }

    /// Mass on board vehicle `i` beyond its definition's, kg: fuel, a
    /// passenger, ballast; negative for less (ADR-0057). It stays through
    /// resets, new definitions and levels of detail, and is not in the
    /// snapshot. An external host's body must be given it too.
    pub fn set_extra_mass(&mut self, i: usize, extra: f64) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        let chassis = loaded_chassis(&v.authored, extra)?;
        v.extra_mass = extra;
        v.model.set_loaded_chassis(chassis, extra);
        self.telemetry[i * telemetry::STRIDE + telemetry::EXTRA_MASS] = extra;
        Ok(())
    }

    /// Change the tire on one wheel of vehicle `i` and nothing else about
    /// the car (ADR-0057).
    pub fn set_tire(&mut self, i: usize, wheel: usize, c: TireChange) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        let bad = |what: &str| Err(WorldError::Invalid(vec![String::from(what)]));
        if wheel >= WHEEL_COUNT {
            return bad("wheel index must be 0 to 3 (FL, FR, RL, RR)");
        }
        let Some(four) = v.model.as_four_wheel_mut() else {
            return bad("a tire can only be changed on the four-wheel model");
        };
        if let Some(worn) = c.worn {
            if !four.definition().tire_wear.enabled {
                return bad("a tire's wear needs tireWear.enabled");
            }
            if !(0.0..=1.0).contains(&worn) {
                return bad("a tire's wear must be between 0 and 1");
            }
        }
        for t in [c.tread_c, c.carcass_c].into_iter().flatten() {
            if !four.definition().tire_heat.enabled {
                return bad("a tire's temperature needs tireHeat.enabled");
            }
            if !(-60.0..=300.0).contains(&t) {
                return bad("a tire's temperature must be between -60 and 300 °C");
            }
        }
        four.set_tire(wheel, &c);
        self.refresh_telemetry(i);
        Ok(())
    }

    /// Whether a car close behind another has less drag and less lift
    /// (ADR-0058). Default off. Not in the snapshot.
    pub fn set_slipstream(&mut self, on: bool) {
        self.slipstream = on;
        if !on {
            for v in &mut self.vehicles {
                v.model.set_slipstream([0.0, 0.0]);
            }
        }
    }

    /// Every car's slipstream for the coming step, from where all of them
    /// are at its start, so their order does not matter. The strongest one
    /// counts.
    #[inline(never)]
    fn find_slipstreams(&mut self) {
        for i in 0..self.vehicles.len() {
            if self.vehicles[i].lod == Lod::Frozen {
                continue;
            }
            let own = self.motion(i);
            let mut most = [0.0, 0.0];
            for j in 0..self.vehicles.len() {
                if j == i || self.vehicles[j].lod == Lod::Frozen {
                    continue;
                }
                let s = slipstream::strength(&self.vehicles[j].authored, self.motion(j), own);
                most = [m::max(most[0], s[0]), m::max(most[1], s[1])];
            }
            let v = &mut self.vehicles[i];
            let aero = &v.authored.aero;
            let loss = [
                aero.slipstream_drag_loss * most[0],
                aero.slipstream_lift_loss * most[1],
            ];
            v.model.set_slipstream(loss);
        }
    }

    /// Where vehicle `i`'s centre of mass is and how it moves as the next
    /// step begins. An external host has already written its own.
    fn motion(&self, i: usize) -> (Vec3, Vec3) {
        let model = &self.vehicles[i].model;
        match model {
            VehicleModel::FourWheel(f) if f.host_mode == HostMode::External => {
                let rec = &self.host_in[i * HOST_IN_STRIDE..(i + 1) * HOST_IN_STRIDE];
                (
                    Vec3::new(rec[0], rec[1], rec[2]),
                    Vec3::new(rec[7], rec[8], rec[9]),
                )
            }
            VehicleModel::FourWheel(f) => (f.pos, f.vel),
            VehicleModel::SingleTrack(b) => {
                let (vx, vy) = model.planar_velocity();
                let z = b.definition().chassis.cg_height;
                (Vec3::new(b.x, b.y, z), Vec3::new(vx, vy, 0.0))
            }
        }
    }

    pub fn reset_vehicle(&mut self, i: usize, x: f64, y: f64, yaw: f64) -> Result<(), WorldError> {
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        v.model.reset(x, y, yaw);
        let rec = &mut self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
        v.model.write_telemetry(&VehicleInput::default(), rec);
        if let Some(ai) = self.ai[i].as_mut() {
            ai.reset();
        }
        self.remember_pose(i);
        Ok(())
    }

    /// [`World::reset_vehicle`] facing along the direction `(dx, dy)`
    /// (any length) instead of a yaw angle, so a host can reset onto a
    /// track direction without computing the angle itself: the core's own
    /// `atan2` is deterministic, a host's may not be.
    pub fn reset_vehicle_heading(
        &mut self,
        i: usize,
        x: f64,
        y: f64,
        dx: f64,
        dy: f64,
    ) -> Result<(), WorldError> {
        if !dx.is_finite() || !dy.is_finite() || (dx == 0.0 && dy == 0.0) {
            return Err(WorldError::Invalid(vec![String::from(
                "heading must be a finite, non-zero vector",
            )]));
        }
        self.reset_vehicle(i, x, y, m::atan2(dy, dx))
    }

    /// Swap in a new definition for live tuning. State is preserved.
    pub fn set_definition(&mut self, i: usize, def: VehicleDefinition) -> Result<(), WorldError> {
        def.validate().map_err(WorldError::Invalid)?;
        let v = self
            .vehicles
            .get_mut(i)
            .ok_or(WorldError::NoSuchVehicle(i))?;
        let chassis = loaded_chassis(&def, v.extra_mass)?;
        v.substep_rate_hz = def.simulation.substep_rate_hz;
        if let Some(ai) = self.ai[i].as_mut() {
            ai.set_definition(&def);
        }
        let mut running = def.clone();
        if v.lod == Lod::SingleTrack
            || (v.lod == Lod::Frozen && v.model.kind() != def.simulation.model)
        {
            running.simulation.model = v.model.kind();
        }
        v.authored = def;
        v.model.set_definition(running);
        v.model.set_loaded_chassis(chassis, v.extra_mass);
        let rec = &mut self.telemetry[i * telemetry::STRIDE..(i + 1) * telemetry::STRIDE];
        v.model.write_telemetry(&VehicleInput::default(), rec);
        Ok(())
    }
}

/// Whether a stepped vehicle has diverged: any state value non-finite, or a
/// speed or rate in its telemetry past the runaway limits.
#[inline]
fn diverged(state: &[f64], rec: &[f64]) -> Option<Divergence> {
    // `x * 0.0` is ±0 for a finite `x` and NaN otherwise, so the sum is
    // nonzero (NaN) exactly when some value is not finite: one test for
    // the whole state, no branch per value.
    let mut z = 0.0;
    for &x in state {
        z += x * 0.0;
    }
    if z != 0.0 {
        return Some(Divergence::NonFinite);
    }
    if past_limits(rec).is_some() {
        return Some(Divergence::Runaway);
    }
    None
}

/// The first runaway channel of a telemetry record, if any.
fn past_limits(rec: &[f64]) -> Option<usize> {
    use telemetry as t;
    if m::abs(rec[t::SPEED]) > RUNAWAY_SPEED {
        return Some(t::SPEED);
    }
    for c in [t::YAW_RATE, t::ROLL_RATE, t::PITCH_RATE] {
        if m::abs(rec[c]) > RUNAWAY_BODY_RATE {
            return Some(c);
        }
    }
    (t::WHEEL_SPEED_FL..t::WHEEL_SPEED_FL + WHEEL_COUNT)
        .find(|&c| m::abs(rec[c]) > RUNAWAY_WHEEL_SPEED)
}

/// The first non-finite or runaway channel of a telemetry record: for
/// diagnosis only, off the hot path.
#[inline(never)]
fn first_bad_channel(rec: &[f64]) -> Option<usize> {
    rec.iter()
        .position(|x| !x.is_finite())
        .or_else(|| past_limits(rec))
}

fn read_contact(rec: &[f64], o: usize) -> WheelContact {
    let normal = Vec3::new(rec[o + 4], rec[o + 5], rec[o + 6]).normalized();
    let point = Vec3::new(rec[o + 1], rec[o + 2], rec[o + 3]);
    let surface_velocity = Vec3::new(rec[o + 7], rec[o + 8], rec[o + 9]);
    let hit =
        rec[o] > 0.5 && normal.length() > 0.5 && point.is_finite() && surface_velocity.is_finite();
    if hit {
        WheelContact {
            hit: true,
            point,
            normal,
            surface_velocity,
            surface_id: m::max(rec[o + 10], 0.0) as u32,
        }
    } else {
        WheelContact::none()
    }
}

fn read_host_in(f: &mut crate::vehicle::FourWheelVehicle, rec: &mut [f64]) {
    let pos = Vec3::new(rec[0], rec[1], rec[2]);
    let orient = Quat::new(rec[3], rec[4], rec[5], rec[6]);
    let vel = Vec3::new(rec[7], rec[8], rec[9]);
    let angvel = Vec3::new(rec[10], rec[11], rec[12]);
    f.begin_host_step(pos, orient, vel, angvel);
    if rec[HOST_POINTS_OFFSET] > 0.5 {
        // Five road checks per tire (ADR-0045).
        rec[HOST_POINTS_OFFSET] = 0.0;
        let mut sets = [[WheelContact::none(); TIRE_POINT_COUNT]; WHEEL_COUNT];
        for (w, set) in sets.iter_mut().enumerate() {
            set[0] = read_contact(rec, HOST_IN_BODY_LEN + w * HOST_CONTACT_STRIDE);
            for (p, c) in set.iter_mut().enumerate().skip(1) {
                let o =
                    HOST_POINTS_OFFSET + 1 + (w * HOST_EXTRA_POINTS + p - 1) * HOST_CONTACT_STRIDE;
                *c = read_contact(rec, o);
            }
        }
        f.set_contact_points(&sets);
    } else {
        f.five_points_live = false;
        for w in 0..WHEEL_COUNT {
            f.contacts[w] = read_contact(rec, HOST_IN_BODY_LEN + w * HOST_CONTACT_STRIDE);
        }
    }
}

fn write_host_out(f: &crate::vehicle::FourWheelVehicle, out: &mut [f64]) {
    out[0] = f.impulse.x;
    out[1] = f.impulse.y;
    out[2] = f.impulse.z;
    out[3] = f.angular_impulse.x;
    out[4] = f.angular_impulse.y;
    out[5] = f.angular_impulse.z;
    for (w, ws) in f.wheels.iter().enumerate() {
        let o = HOST_OUT_BODY_LEN + w * HOST_OUT_WHEEL_STRIDE;
        out[o] = ws.hub.x;
        out[o + 1] = ws.hub.y;
        out[o + 2] = ws.hub.z;
        out[o + 3] = ws.contact_point.x;
        out[o + 4] = ws.contact_point.y;
        out[o + 5] = ws.contact_point.z;
    }
}
