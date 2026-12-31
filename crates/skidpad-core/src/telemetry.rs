//! Telemetry channel layout. Every value that influences the simulation is a
//! channel. The layout is a flat `f64` record per vehicle; the WASM layer
//! exposes the names so the TypeScript side never hard-codes indices.
//!
//! Channel names follow iRacing / Assetto Corsa export conventions where an
//! equivalent exists (`Speed`, `YawRate`, `LatAccel`, `LongAccel`,
//! `SteeringWheelAngle`, `Throttle`, `Brake`), so external tools can diff
//! exports directly.

/// One telemetry channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Channel {
    pub name: &'static str,
    pub unit: &'static str,
}

macro_rules! channels {
    ( $( $const:ident => ($name:literal, $unit:literal) ),* $(,)? ) => {
        channels!(@idx 0usize; $( $const ),*);
        pub const CHANNELS: &[Channel] = &[ $( Channel { name: $name, unit: $unit } ),* ];
    };
    (@idx $i:expr; $head:ident $(, $tail:ident)*) => {
        pub const $head: usize = $i;
        channels!(@idx $i + 1usize; $( $tail ),*);
    };
    (@idx $i:expr;) => {};
}

channels! {
    TIME => ("Time", "s"),
    POS_X => ("PosX", "m"),
    POS_Y => ("PosY", "m"),
    YAW => ("Yaw", "rad"),
    VEL_X => ("VelX", "m/s"),
    VEL_Y => ("VelY", "m/s"),
    YAW_RATE => ("YawRate", "rad/s"),
    SPEED => ("Speed", "m/s"),
    LONG_ACCEL => ("LongAccel", "m/s^2"),
    LAT_ACCEL => ("LatAccel", "m/s^2"),
    BODY_SLIP => ("BodySlipAngle", "rad"),
    STEERING_WHEEL_ANGLE => ("SteeringWheelAngle", "rad"),
    STEER_ANGLE => ("SteerAngle", "rad"),
    THROTTLE => ("Throttle", "-"),
    BRAKE => ("Brake", "-"),
    HANDBRAKE => ("Handbrake", "-"),
    STEERING_TORQUE => ("SteeringTorque", "N*m"),
    DRAG_FORCE => ("DragForce", "N"),
    // Per-axle channels (front = F, rear = R). Forces and moments are axle
    // sums; speeds, slips and trail are axle means.
    WHEEL_SPEED_F => ("WheelSpeed_F", "rad/s"),
    WHEEL_SPEED_R => ("WheelSpeed_R", "rad/s"),
    LOAD_F => ("TireLoad_F", "N"),
    LOAD_R => ("TireLoad_R", "N"),
    SLIP_RATIO_F => ("SlipRatio_F", "-"),
    SLIP_RATIO_R => ("SlipRatio_R", "-"),
    SLIP_ANGLE_F => ("SlipAngle_F", "rad"),
    SLIP_ANGLE_R => ("SlipAngle_R", "rad"),
    FX_F => ("TireFx_F", "N"),
    FX_R => ("TireFx_R", "N"),
    FY_F => ("TireFy_F", "N"),
    FY_R => ("TireFy_R", "N"),
    MZ_F => ("TireMz_F", "N*m"),
    MZ_R => ("TireMz_R", "N*m"),
    FMAX_F => ("TireFmax_F", "N"),
    FMAX_R => ("TireFmax_R", "N"),
    TRAIL_F => ("PneumaticTrail_F", "m"),
    TRAIL_R => ("PneumaticTrail_R", "m"),
    DRIVE_TORQUE_F => ("DriveTorque_F", "N*m"),
    DRIVE_TORQUE_R => ("DriveTorque_R", "N*m"),
    BRAKE_TORQUE_F => ("BrakeTorque_F", "N*m"),
    BRAKE_TORQUE_R => ("BrakeTorque_R", "N*m"),
    WHEEL_LOCKED_F => ("WheelLocked_F", "-"),
    WHEEL_LOCKED_R => ("WheelLocked_R", "-"),
    // Body pose and rates beyond the plane (four-wheel model; the
    // single-track model reports ride height and zero roll and pitch).
    POS_Z => ("PosZ", "m"),
    ROLL => ("Roll", "rad"),
    PITCH => ("Pitch", "rad"),
    ROLL_RATE => ("RollRate", "rad/s"),
    PITCH_RATE => ("PitchRate", "rad/s"),
    // World-frame vertical (heave) velocity; VelX and VelY are body-frame.
    VEL_Z => ("VelZ", "m/s"),
    VERT_ACCEL => ("VertAccel", "m/s^2"),
    QUAT_X => ("QuatX", "-"),
    QUAT_Y => ("QuatY", "-"),
    QUAT_Z => ("QuatZ", "-"),
    QUAT_W => ("QuatW", "-"),
    // Per-wheel channels, front-left, front-right, rear-left, rear-right.
    WHEEL_SPEED_FL => ("WheelSpeed_FL", "rad/s"),
    WHEEL_SPEED_FR => ("WheelSpeed_FR", "rad/s"),
    WHEEL_SPEED_RL => ("WheelSpeed_RL", "rad/s"),
    WHEEL_SPEED_RR => ("WheelSpeed_RR", "rad/s"),
    LOAD_FL => ("TireLoad_FL", "N"),
    LOAD_FR => ("TireLoad_FR", "N"),
    LOAD_RL => ("TireLoad_RL", "N"),
    LOAD_RR => ("TireLoad_RR", "N"),
    SLIP_RATIO_FL => ("SlipRatio_FL", "-"),
    SLIP_RATIO_FR => ("SlipRatio_FR", "-"),
    SLIP_RATIO_RL => ("SlipRatio_RL", "-"),
    SLIP_RATIO_RR => ("SlipRatio_RR", "-"),
    SLIP_ANGLE_FL => ("SlipAngle_FL", "rad"),
    SLIP_ANGLE_FR => ("SlipAngle_FR", "rad"),
    SLIP_ANGLE_RL => ("SlipAngle_RL", "rad"),
    SLIP_ANGLE_RR => ("SlipAngle_RR", "rad"),
    FX_FL => ("TireFx_FL", "N"),
    FX_FR => ("TireFx_FR", "N"),
    FX_RL => ("TireFx_RL", "N"),
    FX_RR => ("TireFx_RR", "N"),
    FY_FL => ("TireFy_FL", "N"),
    FY_FR => ("TireFy_FR", "N"),
    FY_RL => ("TireFy_RL", "N"),
    FY_RR => ("TireFy_RR", "N"),
    MZ_FL => ("TireMz_FL", "N*m"),
    MZ_FR => ("TireMz_FR", "N*m"),
    MZ_RL => ("TireMz_RL", "N*m"),
    MZ_RR => ("TireMz_RR", "N*m"),
    CAMBER_FL => ("Camber_FL", "rad"),
    CAMBER_FR => ("Camber_FR", "rad"),
    CAMBER_RL => ("Camber_RL", "rad"),
    CAMBER_RR => ("Camber_RR", "rad"),
    SUSP_TRAVEL_FL => ("SuspTravel_FL", "m"),
    SUSP_TRAVEL_FR => ("SuspTravel_FR", "m"),
    SUSP_TRAVEL_RL => ("SuspTravel_RL", "m"),
    SUSP_TRAVEL_RR => ("SuspTravel_RR", "m"),
    SUSP_RATE_FL => ("SuspRate_FL", "m/s"),
    SUSP_RATE_FR => ("SuspRate_FR", "m/s"),
    SUSP_RATE_RL => ("SuspRate_RL", "m/s"),
    SUSP_RATE_RR => ("SuspRate_RR", "m/s"),
    SUSP_FORCE_FL => ("SuspForce_FL", "N"),
    SUSP_FORCE_FR => ("SuspForce_FR", "N"),
    SUSP_FORCE_RL => ("SuspForce_RL", "N"),
    SUSP_FORCE_RR => ("SuspForce_RR", "N"),
    WHEEL_STEER_FL => ("WheelSteer_FL", "rad"),
    WHEEL_STEER_FR => ("WheelSteer_FR", "rad"),
    WHEEL_STEER_RL => ("WheelSteer_RL", "rad"),
    WHEEL_STEER_RR => ("WheelSteer_RR", "rad"),
    WHEEL_CONTACT_FL => ("WheelContact_FL", "-"),
    WHEEL_CONTACT_FR => ("WheelContact_FR", "-"),
    WHEEL_CONTACT_RL => ("WheelContact_RL", "-"),
    WHEEL_CONTACT_RR => ("WheelContact_RR", "-"),
    WHEEL_LOCKED_FL => ("WheelLocked_FL", "-"),
    WHEEL_LOCKED_FR => ("WheelLocked_FR", "-"),
    WHEEL_LOCKED_RL => ("WheelLocked_RL", "-"),
    WHEEL_LOCKED_RR => ("WheelLocked_RR", "-"),
    SPIN_ANGLE_FL => ("SpinAngle_FL", "rad"),
    SPIN_ANGLE_FR => ("SpinAngle_FR", "rad"),
    SPIN_ANGLE_RL => ("SpinAngle_RL", "rad"),
    SPIN_ANGLE_RR => ("SpinAngle_RR", "rad"),
    // Drivetrain (ADR-0011).
    ENGINE_RPM => ("EngineRpm", "rpm"),
    ENGINE_TORQUE => ("EngineTorque", "N*m"),
    GEAR => ("Gear", "-"),
    CLUTCH_SLIP => ("ClutchSlip", "rad/s"),
    CLUTCH_TORQUE => ("ClutchTorque", "N*m"),
    DIFF_LOCK_TORQUE_F => ("DiffLockTorque_F", "N*m"),
    DIFF_LOCK_TORQUE_R => ("DiffLockTorque_R", "N*m"),
    CENTER_LOCK_TORQUE => ("CenterLockTorque", "N*m"),
    CLUTCH => ("Clutch", "-"),
    // Steering geometry (ADR-0012).
    RACK_FORCE => ("RackForce", "N"),
    // Assists (ADR-0013).
    ABS_ACTIVITY => ("AbsActivity", "-"),
    TC_ACTIVITY => ("TcActivity", "-"),
    ESC_YAW_ERROR => ("EscYawError", "rad/s"),
    ESC_BRAKE_TORQUE => ("EscBrakeTorque", "N*m"),
    STEER_ASSIST_SCALE => ("SteerAssistScale", "-"),
    THROTTLE_EFFECTIVE => ("ThrottleEffective", "-"),
    // Surfaces (ADR-0014): the contact surface id under each wheel and the
    // grip scale the tire ran on.
    SURFACE_ID_FL => ("SurfaceId_FL", "-"),
    SURFACE_ID_FR => ("SurfaceId_FR", "-"),
    SURFACE_ID_RL => ("SurfaceId_RL", "-"),
    SURFACE_ID_RR => ("SurfaceId_RR", "-"),
    SURFACE_GRIP_FL => ("SurfaceGrip_FL", "-"),
    SURFACE_GRIP_FR => ("SurfaceGrip_FR", "-"),
    SURFACE_GRIP_RL => ("SurfaceGrip_RL", "-"),
    SURFACE_GRIP_RR => ("SurfaceGrip_RR", "-"),
    // Aero (ADR-0015): lift at each axle, positive up (downforce negative).
    AERO_LIFT_F => ("AeroLift_F", "N"),
    AERO_LIFT_R => ("AeroLift_R", "N"),
    // Roll centres (ADR-0016): geometric lateral load transfer per axle,
    // N moved from the inner to the outer wheel through the links.
    GEOMETRIC_TRANSFER_F => ("GeometricTransfer_F", "N"),
    GEOMETRIC_TRANSFER_R => ("GeometricTransfer_R", "N"),
    // Anti-dive and anti-squat (ADR-0018): vertical force the axle's links
    // put on the body from its longitudinal tire force, positive up.
    PITCH_LINK_LOAD_F => ("PitchLinkLoad_F", "N"),
    PITCH_LINK_LOAD_R => ("PitchLinkLoad_R", "N"),
    // Travel-dependent geometry (ADR-0026): the net vertical force the
    // axle's links put on the body from its tires' lateral forces, positive
    // up (zero unless the axle has a roll-centre curve), and each wheel's
    // toe, static plus its travel curve, positive toe-in.
    JACKING_FORCE_F => ("JackingForce_F", "N"),
    JACKING_FORCE_R => ("JackingForce_R", "N"),
    TOE_FL => ("Toe_FL", "rad"),
    TOE_FR => ("Toe_FR", "rad"),
    TOE_RL => ("Toe_RL", "rad"),
    TOE_RR => ("Toe_RR", "rad"),
    // Each tire's friction limit at its load and surface (the peak lateral
    // force; `TireFmax_F`/`_R` are the axle sums), and its combined slip
    // relative to the slip of its peak force, |(κ/κ_peak, tan α/tan α_peak)|:
    // below 1 the tire is gripping, above 1 it is past its limit and
    // sliding. For tire sound and grip meters. The Magic Formula has no
    // closed-form peak, so for it the peak is a typical value (κ 0.15, α 8°).
    TIRE_FMAX_FL => ("TireFmax_FL", "N"),
    TIRE_FMAX_FR => ("TireFmax_FR", "N"),
    TIRE_FMAX_RL => ("TireFmax_RL", "N"),
    TIRE_FMAX_RR => ("TireFmax_RR", "N"),
    PEAK_SLIP_FL => ("PeakSlip_FL", "-"),
    PEAK_SLIP_FR => ("PeakSlip_FR", "-"),
    PEAK_SLIP_RL => ("PeakSlip_RL", "-"),
    PEAK_SLIP_RR => ("PeakSlip_RR", "-"),
    // Compliance steer (ADR-0027): each wheel's steer from the steering
    // system's wind-up and its own lateral force, rad about +z. Included in
    // `WheelSteer_*`.
    COMPLIANCE_STEER_FL => ("ComplianceSteer_FL", "rad"),
    COMPLIANCE_STEER_FR => ("ComplianceSteer_FR", "rad"),
    COMPLIANCE_STEER_RL => ("ComplianceSteer_RL", "rad"),
    COMPLIANCE_STEER_RR => ("ComplianceSteer_RR", "rad"),
    // Tire deflection of a wheel with unsprung mass (ADR-0028), m:
    // positive pressed in, negative the gap to the ground once the wheel is
    // off it. Zero for the massless strut.
    TIRE_DEFLECTION_FL => ("TireDeflection_FL", "m"),
    TIRE_DEFLECTION_FR => ("TireDeflection_FR", "m"),
    TIRE_DEFLECTION_RL => ("TireDeflection_RL", "m"),
    TIRE_DEFLECTION_RR => ("TireDeflection_RR", "m"),
    // Force feedback (ADR-0031). `SteeringTorque` is the last substep's;
    // `SteeringTorqueMean` is its mean over the host step's substeps, the
    // value to send to a wheel read once per host step, since it carries
    // no alias of anything faster than half the host rate. The five
    // `SteerTorque*` channels split the last substep's `SteeringTorque` by
    // source at the hand wheel and sum to it: the tire's aligning moment,
    // mechanical trail on the lateral force, scrub radius on the
    // longitudinal force, steering lift (ADR-0030), and what the power
    // assist took away (opposite in sign to the rest when it helps).
    STEERING_TORQUE_MEAN => ("SteeringTorqueMean", "N*m"),
    STEER_TORQUE_MZ => ("SteerTorqueMz", "N*m"),
    STEER_TORQUE_TRAIL => ("SteerTorqueTrail", "N*m"),
    STEER_TORQUE_SCRUB => ("SteerTorqueScrub", "N*m"),
    STEER_TORQUE_LIFT => ("SteerTorqueLift", "N*m"),
    STEER_TORQUE_ASSIST => ("SteerTorqueAssist", "N*m"),
    // The host step's `SteeringTorque` in eight equal slices of time
    // (ADR-0032), oldest first: each slice's substep mean, or with fewer
    // than eight substeps the substep the slice falls in. A force-feedback
    // sink plays them out between host steps, one step behind, at eight
    // times the host rate.
    STEERING_TORQUE_SLICE_0 => ("SteeringTorqueSlice0", "N*m"),
    STEERING_TORQUE_SLICE_1 => ("SteeringTorqueSlice1", "N*m"),
    STEERING_TORQUE_SLICE_2 => ("SteeringTorqueSlice2", "N*m"),
    STEERING_TORQUE_SLICE_3 => ("SteeringTorqueSlice3", "N*m"),
    STEERING_TORQUE_SLICE_4 => ("SteeringTorqueSlice4", "N*m"),
    STEERING_TORQUE_SLICE_5 => ("SteeringTorqueSlice5", "N*m"),
    STEERING_TORQUE_SLICE_6 => ("SteeringTorqueSlice6", "N*m"),
    STEERING_TORQUE_SLICE_7 => ("SteeringTorqueSlice7", "N*m"),
    // The column damping for the force-feedback device at the current
    // speed (ADR-0033), N·m per rad/s of hand-wheel rate.
    COLUMN_DAMPING => ("ColumnDamping", "N*m*s/rad"),
    // Parking twist (ADR-0039): its share of `SteeringTorque` at the hand
    // wheel, and the hand-wheel torque that slides the steered contact
    // patches. A force-feedback sink takes the share out of the motor
    // torque and sends the limit as wheel friction, which the device runs
    // itself without the host step's delay. Zero without the twist.
    STEER_TWIST => ("SteerTwist", "N*m"),
    STEER_TWIST_FRICTION => ("SteerTwistFriction", "N*m"),
    // Tire temperature and pressure (ADR-0044), per wheel: tread and
    // carcass temperature and gauge inflation pressure. Zero unless
    // `tireHeat.enabled` (four-wheel model only).
    TREAD_TEMP_FL => ("TireTreadTemp_FL", "degC"),
    TREAD_TEMP_FR => ("TireTreadTemp_FR", "degC"),
    TREAD_TEMP_RL => ("TireTreadTemp_RL", "degC"),
    TREAD_TEMP_RR => ("TireTreadTemp_RR", "degC"),
    CARCASS_TEMP_FL => ("TireCarcassTemp_FL", "degC"),
    CARCASS_TEMP_FR => ("TireCarcassTemp_FR", "degC"),
    CARCASS_TEMP_RL => ("TireCarcassTemp_RL", "degC"),
    CARCASS_TEMP_RR => ("TireCarcassTemp_RR", "degC"),
    TIRE_PRESSURE_FL => ("TirePressure_FL", "Pa"),
    TIRE_PRESSURE_FR => ("TirePressure_FR", "Pa"),
    TIRE_PRESSURE_RL => ("TirePressure_RL", "Pa"),
    TIRE_PRESSURE_RR => ("TirePressure_RR", "Pa"),
    // Share of each tire's tread worn away (ADR-0055), 0 new to 1 worn
    // out. Zero unless `tireWear.enabled` (four-wheel model only).
    TIRE_WEAR_FL => ("TireWear_FL", "-"),
    TIRE_WEAR_FR => ("TireWear_FR", "-"),
    TIRE_WEAR_RL => ("TireWear_RL", "-"),
    TIRE_WEAR_RR => ("TireWear_RR", "-"),
    // Divergence guard: how many times the world has found this vehicle's
    // state non-finite or running away and reset it (`World::health`).
    // Zero for a healthy car; a host watches it for a change.
    DIVERGED => ("Diverged", "-"),
    // Drivetrain events for sound (F-30). The time left in the current
    // shift: set to `shiftTime + shiftHold` when a gear engages and counting
    // down to zero, with the torque interrupted while it is above
    // `shiftHold`; a rise marks a shift, and it lasts long enough to be seen
    // when reading once per frame. And how far the engine is into its rev
    // limiter: 0 at or below redline, 1 where the throttle is fully cut, 2 %
    // above it (always 0 without a combustion engine).
    SHIFT_TIMER => ("ShiftTimer", "s"),
    REV_LIMITER => ("RevLimiter", "-"),
    // Each tire's grip from its temperature, pressure and wear (ADR-0057),
    // 1 as defined; the surface's share is `SurfaceGrip_*`.
    TIRE_GRIP_FL => ("TireGrip_FL", "-"),
    TIRE_GRIP_FR => ("TireGrip_FR", "-"),
    TIRE_GRIP_RL => ("TireGrip_RL", "-"),
    TIRE_GRIP_RR => ("TireGrip_RR", "-"),
    // Mass on board beyond the definition's (ADR-0057).
    EXTRA_MASS => ("ExtraMass", "kg"),
    // Shares of its drag and its lift the car loses to one ahead
    // (ADR-0058). Zero unless the world's slipstream is on.
    SLIPSTREAM_DRAG => ("SlipstreamDrag", "-"),
    SLIPSTREAM_LIFT => ("SlipstreamLift", "-"),
}

/// Number of `SteeringTorqueSlice*` channels.
pub const STEERING_TORQUE_SLICES: usize = 8;

/// Index of the first channel in each per-wheel group; the four wheels follow
/// in order FL, FR, RL, RR.
pub const WHEEL_GROUPS: &[usize] = &[
    WHEEL_SPEED_FL,
    LOAD_FL,
    SLIP_RATIO_FL,
    SLIP_ANGLE_FL,
    FX_FL,
    FY_FL,
    MZ_FL,
    CAMBER_FL,
    SUSP_TRAVEL_FL,
    SUSP_RATE_FL,
    SUSP_FORCE_FL,
    WHEEL_STEER_FL,
    WHEEL_CONTACT_FL,
    WHEEL_LOCKED_FL,
    SPIN_ANGLE_FL,
    SURFACE_ID_FL,
    SURFACE_GRIP_FL,
    TIRE_FMAX_FL,
    PEAK_SLIP_FL,
    TOE_FL,
    COMPLIANCE_STEER_FL,
    TIRE_DEFLECTION_FL,
    TREAD_TEMP_FL,
    CARCASS_TEMP_FL,
    TIRE_PRESSURE_FL,
    TIRE_WEAR_FL,
    TIRE_GRIP_FL,
];

/// Number of `f64` slots in one vehicle's telemetry record.
pub const STRIDE: usize = CHANNELS.len();

/// JSON description of the layout, for the WASM ABI.
pub fn layout_json() -> String {
    let mut s = String::from("[");
    for (i, c) in CHANNELS.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&format!(
            "{{\"name\":\"{}\",\"unit\":\"{}\"}}",
            c.name, c.unit
        ));
    }
    s.push(']');
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indices_match_order() {
        assert_eq!(CHANNELS[TIME].name, "Time");
        assert_eq!(CHANNELS[SPEED].name, "Speed");
        assert_eq!(CHANNELS[WHEEL_LOCKED_R].name, "WheelLocked_R");
        assert_eq!(CHANNELS[SPIN_ANGLE_RR].name, "SpinAngle_RR");
        assert_eq!(CHANNELS[ENGINE_RPM].name, "EngineRpm");
        assert_eq!(STRIDE, SLIPSTREAM_LIFT + 1);
        assert_eq!(
            STEERING_TORQUE_SLICE_7,
            STEERING_TORQUE_SLICE_0 + STEERING_TORQUE_SLICES - 1
        );
        assert_eq!(STEER_TORQUE_ASSIST, STEER_TORQUE_MZ + 4);
        for &g in WHEEL_GROUPS {
            let base = CHANNELS[g].name.trim_end_matches("_FL");
            for (k, side) in ["_FL", "_FR", "_RL", "_RR"].iter().enumerate() {
                assert_eq!(CHANNELS[g + k].name, format!("{base}{side}"));
            }
        }
    }

    #[test]
    fn names_are_unique() {
        for (i, a) in CHANNELS.iter().enumerate() {
            for b in &CHANNELS[i + 1..] {
                assert_ne!(a.name, b.name);
            }
        }
    }
}
