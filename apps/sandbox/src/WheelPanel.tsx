/**
 * Wheel setup: which devices are seen, assigning and calibrating each
 * control by moving it, force feedback over WebHID with a diagnostics log,
 * and the driving assists.
 */
import { useEffect, useRef, useState } from "react";
import {
  AUTO_GAIN_MAX,
  AxisCalibrator,
  AxisFinder,
  DIRECT_DRIVE_SCALER,
  LogitechWebHidSink,
  MIN_STRENGTH,
  PidWebHidSink,
  STANDARD_STRENGTH,
  STANDSTILL_FORCE,
  webHid,
  wheelForce,
  type AxisBinding,
  type DeviceRole,
  type LogitechProtocol,
  type WebHidSink,
  type WheelModel,
  type WheelProfile,
} from "@skidpad/input";
import { FfbGraph } from "./FfbGraph.js";
import { WheelGuide, keepProfile } from "./WheelGuide.js";
import type { Sim } from "./sim.js";
import { TESTED_WHEELS_URL, wheelReportUrl } from "./wheelReport.js";

type Control = "steer" | "throttle" | "brake" | "clutch";
const CONTROLS: Control[] = ["steer", "throttle", "brake", "clutch"];
const ASSISTS = [
  ["abs", "ABS"],
  ["tractionControl", "Traction control"],
  ["stabilityControl", "Stability control"],
  ["steeringAssist", "Speed-sensitive steering"],
] as const;

interface Status {
  source: string;
  profile: string;
  wheel: string;
  pedals: string;
  /** What the H-shifter is doing, when the profile has one. */
  shifter: string | undefined;
  /** Whether a worker zeroes the wheel if the page hangs. */
  guard: WebHidSink["guardState"] | undefined;
  angle: number;
  ffb: string;
  clip: number;
  peak: number;
  lapPeak: number | undefined;
  tripped: string | undefined;
  torque: number;
  /** The car's peak |torque| over the last minute, N·m (before the gain). */
  carPeak: number;
  /** The rim's torque limit, N·m. */
  rimLimit: number;
  /** What Auto would set the gain to, or undefined before enough driving. */
  auto: number | undefined;
  /** Constant-force reports the wheel took in the last second. */
  reportRate: number;
  loopRate: number;
  /** No force until Test pulse has seen which way it turns this wheel. */
  held: boolean;
  /** The car can read the wheel: it is matched to a profile. */
  mapped: boolean;
  /** Pedals held at zero because they were pressed when first seen. */
  blocked: string[];
}

/** Logitech's own protocols, or the USB standard other makers use (ADR-0054). */
type Protocol = LogitechProtocol | "auto" | "standard";

/** Lifetime of each force report with Stop on stall on, s. */
const STALL_TIMEOUT = 0.25;

export function WheelPanel({
  sim,
  revision,
  onAssistChanged,
}: {
  sim: Sim;
  /** Bumped on every definition change (preset switch, tuning edit). */
  revision: number;
  /** Called after an assist toggle, which changes the definition too. */
  onAssistChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [assigning, setAssigning] = useState<Control | null>(null);
  const [message, setMessage] = useState("");
  const [protocol, setProtocol] = useState<Protocol>("auto");
  const [updateMode, setUpdateMode] = useState<"modify" | "recreate">("modify");
  const [guiding, setGuiding] = useState(false);
  // Strength (ADR-0050): on a wheel driven above the standard 0.4, one
  // choice sets the gain, limit and slew together, until one of them is
  // moved by hand. Undefined is the wheel's own default.
  const [model, setModel] = useState<WheelModel | undefined>(undefined);
  const [strength, setStrength] = useState(loadStrength);
  const [byHand, setByHand] = useState(false);
  // Conservative defaults: this page is public and a direct-drive wheel is
  // strong enough to hurt. Raise them deliberately.
  const [gain, setGain] = useState(0.5);
  const [maxOutput, setMaxOutput] = useState(0.4);
  const [invert, setInvert] = useState(false);
  // Multiplier on the car's column friction and damping, which the wheel's
  // firmware applies; they resist motion, so raising it is safe. 2× is
  // what felt right on a G PRO (2026-10-25).
  const [columnScale, setColumnScale] = useState(2);
  // Ease the force off as the car stops (ADR-0060), as the sinks do by default.
  const [softStop, setSoftStop] = useState(true);
  // Road detail (ADR-0036): gain on the torque above 10 Hz, the road
  // texture and kerbs, on top of the gain. 1× is the model as it is.
  const [detail, setDetail] = useState(1);
  // Polish items 1B, 2 and 3, on since a drive on a G PRO (2026-10-25):
  // playing the core's torque slices out between frames, a direct-drive
  // slew and smoothing, and setting the wheel's rotation to the car's lock.
  // A gear or belt wheel can take the "Gear / belt" button.
  const [playout, setPlayout] = useState(true);
  const [playoutRate, setPlayoutRate] = useState(500);
  const [fastLoop, setFastLoop] = useState(sim.fastLoop);
  const [slewRate, setSlewRate] = useState<number>(DIRECT_DRIVE_SCALER.slewRate);
  const [smoothingMs, setSmoothingMs] = useState(DIRECT_DRIVE_SCALER.smoothing * 1000);
  const [matchRotation, setMatchRotation] = useState(true);
  const [rotationNote, setRotationNote] = useState("");
  // Polish item 4: the firmware damper's units, measured on this wheel and
  // remembered per browser; until then the sink uses the model's (the G
  // PRO's is measured).
  const [damperRate, setDamperRate] = useState(loadDamperRate);
  const [measuring, setMeasuring] = useState(false);
  // Stop on stall: each force report carries a lifetime, so the wheel ends
  // the force by itself when the page stops sending. Off until Measure
  // loop has shown this wheel's firmware honours it.
  const [hShifterDrives, setHShifterDrives] = useState(sim.hShifterDrives);
  const [stopOnStall, setStopOnStall] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [assists, setAssists] = useState(() => currentAssists(sim));
  const sink = useRef<WebHidSink | null>(null);

  // Each preset ships its own assists, so re-read them whenever the
  // definition changes rather than only on mount.
  useEffect(() => {
    setAssists(currentAssists(sim));
  }, [sim, revision]);

  const force =
    model?.strength || model?.torqueCap
      ? wheelForce(model, {
          strength,
          steering: sim.definition?.steering,
          hostDt: fastLoop ? 1 / 240 : 1 / 60,
        })
      : { gain: 0.5, maxOutput: 0.4, slewRate: DIRECT_DRIVE_SCALER.slewRate, capped: undefined };
  useEffect(() => {
    if (byHand) return;
    setGain(force.gain);
    setMaxOutput(force.maxOutput);
    setSlewRate(force.slewRate);
  }, [byHand, force.gain, force.maxOutput, force.slewRate]);

  // Live status at 10 Hz.
  useEffect(() => {
    const id = setInterval(() => {
      const w = sim.wheel.status;
      const s = sim.output;
      setStatus({
        source: sim.inputSource,
        profile: w.profile?.name ?? "none matched",
        wheel: w.wheel?.id ?? "no wheel",
        pedals: w.pedals?.id ?? (w.wheel ? "on the wheel base" : "none"),
        shifter: w.profile?.hShifter && (sim.wheel.hShifter ? leverText(sim) : "not connected"),
        guard: sink.current?.ready ? sink.current.guardState : undefined,
        angle: w.wheelAngleDeg,
        ffb: s ? `${s.name}${s.connected ? "" : " (not connected)"}` : "off",
        clip: s?.scaler?.clipFraction ?? 0,
        peak: s?.scaler?.peak ?? 0,
        lapPeak: sim.ffbLapPeak,
        tripped: sink.current?.scaler.tripped,
        torque: sim.world.read(sim.vehicle, "SteeringTorque"),
        carPeak: sink.current?.scaler.carPeak.peak ?? 0,
        rimLimit: sink.current?.scaler.rimLimit ?? 0,
        auto: sink.current?.scaler.autoGain(),
        reportRate: sink.current?.reportRate ?? 0,
        loopRate: sim.loopRate,
        held: sim.forceHeld || (sink.current?.awaitingDirection ?? false),
        mapped: sim.wheel.status.wheel !== undefined,
        blocked: (["throttle", "brake", "clutch"] as const).filter((p) => sim.wheel.blocked(p)),
      });
      if (sink.current) setLog(sink.current.diagnostics.slice(-12));
    }, 100);
    return () => clearInterval(id);
  }, [sim]);

  // Keep the wheel's rotation on the car's lock (checked at 2 Hz, so a car
  // change follows), or hand it back to the profile.
  useEffect(() => {
    const id = setInterval(() => {
      const s = sink.current;
      if (!s?.connected) return;
      if (!s.canSetRotation) {
        sim.wheel.rotationDeg = undefined;
        const profile = sim.wheel.status.profile?.rotationDeg ?? 900;
        setRotationNote(
          `this wheel's rotation is set in its maker's software: set it to ${profile}° there, or run the guided setup`,
        );
        return;
      }
      if (!matchRotation) {
        if (sim.wheel.rotationDeg !== undefined) {
          const profile = sim.wheel.status.profile?.rotationDeg ?? 900;
          sim.wheel.rotationDeg = undefined;
          void s.setRotation(profile);
          setRotationNote("");
        }
        return;
      }
      const st = sim.definition.steering;
      const car = 2 * st.ratio * st.maxWheelAngleDeg;
      const want = Math.round(Math.min(car, s.maxRotationDeg));
      if (sim.wheel.rotationDeg === want) return;
      sim.wheel.rotationDeg = want;
      void s.setRotation(want);
      setRotationNote(
        car > s.maxRotationDeg + 0.5
          ? `car lock ${Math.round(car)}° is wider than the wheel's ${s.maxRotationDeg}°: steering scaled to reach it`
          : `wheel set to the car's ${want}°`,
      );
    }, 500);
    return () => clearInterval(id);
  }, [sim, matchRotation]);

  // Assigning a control: watch every axis of both devices for about three
  // seconds, take the one that moved most, and record its end stops.
  useEffect(() => {
    if (!assigning) return;
    const finder = new AxisFinder();
    const cal = new AxisCalibrator(assigning === "steer");
    let rested = false;
    const start = performance.now();
    const id = setInterval(() => {
      const w = sim.wheel.status;
      const devices: Array<[DeviceRole, typeof w.wheel]> = [
        ["wheel", w.wheel],
        ["pedals", w.pedals],
      ];
      for (const [role, pad] of devices) if (pad) finder.sample(role, pad);
      const found = finder.result(0.6);
      if (found) {
        const pad = found.device === "pedals" ? (w.pedals ?? w.wheel) : w.wheel;
        const raw = pad?.axes[found.axis];
        if (raw !== undefined) {
          if (!rested) {
            // The first reading after the control was found is treated as
            // its rest for a pedal; the wheel's rest is sampled at the end.
            rested = true;
            if (assigning !== "steer") cal.rest(raw);
          }
          cal.sample(raw);
        }
      }
      if (performance.now() - start > 3500) {
        clearInterval(id);
        const result = cal.result();
        if (!found || !result || !w.profile) {
          setMessage(`No clear movement seen for ${assigning}; try again and move it fully.`);
        } else {
          if (assigning === "steer") {
            const pad = w.wheel;
            result.center = pad?.axes[found.axis] ?? 0.5 * (result.min + result.max);
          }
          const binding: AxisBinding = {
            device: found.device,
            axis: found.axis,
            calibration: result,
          };
          const profile: WheelProfile = { ...w.profile, [assigning]: binding };
          keepProfile(sim, profile);
          setMessage(
            `${assigning}: ${found.device} axis ${found.axis}, ${result.min.toFixed(2)} … ${result.max.toFixed(2)}${result.invert ? ", inverted" : ""}. Saved.`,
          );
        }
        setAssigning(null);
      }
    }, 30);
    return () => clearInterval(id);
  }, [assigning, sim]);

  const connect = async () => {
    try {
      const rotation = sim.wheel.status.profile?.rotationDeg ?? 900;
      const options = {
        rotationDeg: rotation,
        gain,
        invert,
        maxOutput,
        columnScale,
        standstillForce: softStop ? STANDSTILL_FORCE : 1,
        detail,
        slewRate,
        smoothing: smoothingMs / 1000,
        playoutRate: playout ? playoutRate : 0,
        forceTimeout: stopOnStall ? STALL_TIMEOUT : 0,
        guard: () =>
          new Worker(new URL("./forceGuard.worker.ts", import.meta.url), { type: "module" }),
      };
      const s: WebHidSink =
        protocol === "standard"
          ? new PidWebHidSink(options)
          : new LogitechWebHidSink({ ...options, protocol, updateMode });
      // Keep the sink even when the force path fails, so its diagnostics
      // log stays on screen.
      sink.current = s;
      await s.connect(webHid());
      sim.ffbSink = s;
      setModel(s.wheel);
      setDamperRate(loadDamperRate(damperKey(s)));
      setMessage(
        `Connected: ${s.name}.${sim.forceHeld || s.awaitingDirection ? "" : " Drive, or press Test pulse."}`,
      );
    } catch (e) {
      setMessage(`Force feedback: ${String(e)}`);
    }
  };

  useEffect(() => {
    if (sink.current) {
      sink.current.scaler.gain = gain;
      sink.current.scaler.invert = invert;
      sink.current.maxOutput = maxOutput;
      sink.current.columnScale = columnScale;
      sink.current.standstillForce = softStop ? STANDSTILL_FORCE : 1;
      sink.current.scaler.detail = detail;
      sink.current.scaler.slewRate = slewRate;
      sink.current.scaler.smoothing = smoothingMs / 1000;
      sink.current.playoutRate = playout ? playoutRate : 0;
      sink.current.forceTimeout = stopOnStall ? STALL_TIMEOUT : 0;
      sink.current.damperRate = damperRate;
    }
  }, [
    stopOnStall,
    gain,
    invert,
    maxOutput,
    columnScale,
    softStop,
    detail,
    slewRate,
    smoothingMs,
    playout,
    playoutRate,
    damperRate,
  ]);

  /**
   * The wheel to push, if the car can read it: one without a profile reads
   * 0° however far it is pushed, so nothing would stop the push early.
   */
  const testable = (): WebHidSink | undefined => {
    const s = sink.current;
    if (!s?.ready) return undefined;
    if (sim.wheel.status.wheel) return s;
    setMessage(SET_UP_FIRST);
    return undefined;
  };

  /** NaN once the wheel is gone, which ends the push. */
  const readAngle = (): number => (sim.wheel.status.wheel ? sim.wheel.readAngleDeg() : NaN);

  /** A gentle push to the right: does the wheel, as the car reads it, turn right? */
  const testPulse = async () => {
    const s = testable();
    if (!s) return;
    setMeasuring(true);
    setMessage("Hands off: the wheel turns a little by itself.");
    try {
      const way = await s.checkDirection(readAngle);
      if (way === "none") {
        setMessage(
          "The wheel was not seen to turn. Take your hands off it and press Test pulse again.",
        );
        return;
      }
      if (way === "left") {
        s.scaler.invert = !s.scaler.invert;
        setInvert(s.scaler.invert);
      }
      sim.directionChecked();
      if (s instanceof PidWebHidSink && s.refusal) {
        setMessage(
          `No force on this wheel: ${s.refusal}. Copy the log into a wheel report (the link is under Devices).`,
        );
        return;
      }
      setMessage(
        way === "right"
          ? "The force turns the wheel the right way. Drive."
          : "The force turned the wheel left, so invert was switched. If the car steers the wrong way, run the guided setup again.",
      );
    } finally {
      setMeasuring(false);
    }
  };

  /** Freeze this page on purpose: does the wheel stop pushing? */
  const testFreeze = async () => {
    const s = testable();
    if (!s) return;
    setMeasuring(true);
    setMessage("Hands off: the wheel turns slowly, then this page freezes for a moment.");
    try {
      const result = await s.testGuard(() => sim.wheel.readAngleDeg());
      setMessage(
        result === "stopped"
          ? "The page froze and the wheel stopped pushing. The freeze guard works."
          : result === "kept"
            ? "The page froze and the wheel KEPT pushing. The freeze guard does not work here: copy the log into an issue."
            : "The wheel was not seen to turn. Take your hands off it and try again.",
      );
    } finally {
      setMeasuring(false);
    }
  };

  const measureDamping = async () => {
    const s = testable();
    if (!s) return;
    setMeasuring(true);
    setMessage("Measuring damping: hands off the wheel; it will turn slowly each way three times.");
    try {
      const { fit } = await s.measureDamper(() => sim.wheel.status.wheelAngleDeg);
      if (fit) {
        setDamperRate(fit.damperRate);
        saveDamperRate(damperKey(s), fit.damperRate);
        setMessage(
          `Damping measured: damperRate ${fit.damperRate.toFixed(1)} rad/s ` +
            `(firmware friction ${fit.friction.toFixed(2)} N·m, runs within ${(100 * fit.spread).toFixed(0)} %). Saved.`,
        );
      } else {
        setMessage(
          "Damping: no usable runs (see the log). Try the other update mode, or a wider rotation.",
        );
      }
    } finally {
      setMeasuring(false);
    }
  };

  const measureLoop = async () => {
    const s = testable();
    if (!s) return;
    setMeasuring(true);
    setMessage(
      "Measuring the loop: hands off the wheel; it will twitch each way for a few seconds.",
    );
    try {
      const r = await s.measureLoop(() => sim.wheel.readAngleDeg());
      if (!r || r.pulses === 0) {
        setMessage(
          "Loop: the rim was not seen moving (see the log). Try a car with a wider lock, or turn Match rotation off.",
        );
        return;
      }
      const stall =
        r.timeoutExpires === undefined || r.timeoutRenews === undefined
          ? "Stop on stall could not be checked."
          : r.timeoutExpires && r.timeoutRenews
            ? "The wheel ends a force by itself and renews it on every report: Stop on stall can be turned on."
            : r.timeoutExpires
              ? "The wheel ends a force by itself but re-sending did not keep it going: leave Stop on stall off."
              : "The wheel ignores the force's lifetime: Stop on stall would do nothing here.";
      setMessage(
        `Loop: the wheel takes ${r.reportRate.toFixed(0)} reports/s (${r.roundTripMs.toFixed(1)} ms each); ` +
          `the page's angle updates at ${r.angleRate?.toFixed(0) ?? "?"} Hz; ` +
          `torque to seen movement ${r.latencyMs?.toFixed(0) ?? "?"} ms; ` +
          `rim inertia about ${r.inertia?.toFixed(3) ?? "?"} kg·m². ${stall}`,
      );
    } finally {
      setMeasuring(false);
    }
  };

  const disconnect = async () => {
    await sink.current?.disconnect();
    await sim.ffbSink?.stop();
    sink.current = null;
    sim.ffbSink = undefined;
    setModel(undefined);
    setMessage("Force feedback off.");
  };

  return (
    <div className={`panel${open ? " open" : ""}`}>
      <button className="panel-toggle" onClick={() => setOpen(!open)}>
        {open ? "Close wheel setup" : "Wheel setup & assists"}
      </button>
      {open && status && (
        <div className="panel-body">
          <h2>Devices</h2>
          <div className="row">
            Input: <b>{status.source}</b> · profile: {status.profile}
          </div>
          <div className="row small">
            wheel: {status.wheel}
            <br />
            pedals: {status.pedals}
            {status.shifter && (
              <>
                <br />
                H-shifter: {status.shifter}
              </>
            )}
          </div>
          <div className="row small">
            <a href={TESTED_WHEELS_URL} target="_blank" rel="noreferrer">
              Tested wheels
            </a>{" "}
            ·{" "}
            <a
              href={wheelReportUrl(
                sim.wheel.status.wheel?.id,
                sim.wheel.status.pedals?.id,
                navigator.userAgent,
              )}
              target="_blank"
              rel="noreferrer"
              title="Opens a form on GitHub with your wheel and browser filled in. Nothing is sent until you submit it"
            >
              Report this wheel
            </a>
          </div>
          {status.shifter && (
            <div className="row">
              <label title="An automatic takes only drive and reverse from the lever. On, a car with more than one gear gets a manual gearbox while the H-shifter is connected. The clutch works itself, so a clutch pedal is optional">
                <input
                  type="checkbox"
                  checked={hShifterDrives}
                  onChange={(e) => {
                    sim.hShifterDrives = e.target.checked;
                    setHShifterDrives(e.target.checked);
                  }}
                />
                Shift with the H-shifter (manual gearbox)
              </label>
            </div>
          )}
          <div className="row">
            Hand wheel {status.angle.toFixed(0)}° · torque {status.torque.toFixed(2)} N·m
          </div>
          {guiding ? (
            <WheelGuide
              sim={sim}
              onDone={(saved) => {
                setGuiding(false);
                if (!saved) setMessage("Wheel setup cancelled. Nothing was changed.");
                else setMessage(`Wheel setup saved for ${saved.name}.`);
              }}
            />
          ) : (
            <div className="row">
              <button disabled={assigning !== null || measuring} onClick={() => setGuiding(true)}>
                Guided setup
              </button>
              <span className="small">Works with any wheel and pedals. Takes a minute.</span>
            </div>
          )}
          {status.blocked.length > 0 && (
            <div className="row message">
              Not listening to the {status.blocked.join(" and ")}: it was fully pressed when first
              seen. Take your feet off and press{" "}
              <button onClick={() => sim.wheel.recheckPedals()}>Check again</button> If that does
              not help, run the guided setup.
            </div>
          )}
          <div className="row">
            {CONTROLS.map((c) => (
              <button
                key={c}
                disabled={assigning !== null || guiding || !sim.wheel.status.wheel}
                onClick={() => {
                  setMessage(`Move the ${c} fully, end to end, within three seconds…`);
                  setAssigning(c);
                }}
              >
                {assigning === c ? "listening…" : `Assign ${c}`}
              </button>
            ))}
          </div>
          <h2>Force feedback (WebHID, Chromium)</h2>
          <div className="row">
            <select value={protocol} onChange={(e) => setProtocol(e.target.value as Protocol)}>
              <option value="auto">Logitech, protocol from the model</option>
              <option value="hidpp">Logitech HID++ (G PRO, G923, G920)</option>
              <option value="classic">Logitech classic (G29, G27, G25)</option>
              <option value="standard">
                USB standard, untested (MOZA, Simucube, Asetek, Cammus, VRS, PXN…)
              </option>
            </select>
            <select
              value={updateMode}
              onChange={(e) => setUpdateMode(e.target.value as "modify" | "recreate")}
            >
              <option value="modify">update: modify effect</option>
              <option value="recreate">update: recreate effect</option>
            </select>
            <button onClick={connect}>Connect wheel</button>
            <button
              onClick={() => void testPulse()}
              disabled={!sink.current || measuring || guiding}
              title="Hands off: a gentle push to the right that stops once the wheel has moved"
            >
              Test pulse
            </button>
            <button
              onClick={() => void measureDamping()}
              disabled={!sink.current || measuring || guiding}
              title="Hands off: spins the wheel slowly with the damper on to find its units"
            >
              {measuring ? "Measuring…" : "Measure damping"}
            </button>
            <button
              onClick={() => void measureLoop()}
              disabled={!sink.current || measuring || guiding}
              title="Hands off: short pulses to find the report rate, the delay from torque to seen movement, and whether the wheel ends a force by itself"
            >
              {measuring ? "Measuring…" : "Measure loop"}
            </button>
            <button
              onClick={() => void testFreeze()}
              disabled={
                status.guard?.state !== "on" || protocol === "classic" || measuring || guiding
              }
              title="Hands off: turns the wheel slowly, freezes this page for 0.7 s, and checks that the wheel stopped being pushed"
            >
              Test freeze guard
            </button>
            <button onClick={disconnect}>Off</button>
          </div>
          {status.guard && (
            <div className={`row ${status.guard.state === "on" ? "small" : "message"}`}>
              {status.guard.state === "on"
                ? "Freeze guard on: if this page hangs, the wheel lets go."
                : `No freeze guard: if this page hangs, the wheel keeps its last force. ${status.guard.reason ?? ""}`}
            </div>
          )}
          {status.held && !guiding && sink.current?.ready && (
            <div className="row message">{status.mapped ? CHECK_FIRST : SET_UP_FIRST}</div>
          )}
          {model?.torqueCap !== undefined && (
            <div className="row message">
              Nobody on this project has driven this wheel, so it is held to {model.torqueCap} N·m
              and gets no force until Test pulse has seen it turn. Keep its emergency stop or power
              switch within reach. A wheel report (the link is under Devices) helps either way.
            </div>
          )}
          {model?.strength !== undefined && (
            <div className="row">
              <label title="How hard the wheel may push. Sets gain, max output and slew together, so nothing clips sooner and the force never changes faster">
                Strength
                <input
                  type="range"
                  min={MIN_STRENGTH}
                  max={1}
                  step={0.05}
                  value={strength ?? model.strength}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setStrength(v);
                    saveStrength(v);
                    setByHand(false);
                  }}
                />
                {(100 * (strength ?? model.strength)).toFixed(0)}% (
                {(model.peakTorque * (strength ?? model.strength)).toFixed(1)} N·m at most)
              </label>
              <span className="small">
                {byHand
                  ? "Not in use: gain, max output or slew was set by hand. Move it to go back."
                  : force.capped === "light-assist"
                    ? `Held at ${100 * STANDARD_STRENGTH}% in this car: it has little or no power steering, and a released wheel could swing.`
                    : force.capped === "slow-loop"
                      ? `Held at ${100 * STANDARD_STRENGTH}% while Fast wheel loop is off.`
                      : (strength ?? model.strength) > 0.8
                        ? "Close to the wheel's full force: hold it firmly."
                        : ""}
              </span>
            </div>
          )}
          <div className="row">
            <label title="Rim N·m per car N·m: 1× is the car's steering torque at true scale">
              Gain
              <input
                type="range"
                min={0}
                max={AUTO_GAIN_MAX}
                step={0.05}
                value={gain}
                list="ffb-gain-ticks"
                onChange={(e) => {
                  setByHand(true);
                  setGain(Number(e.target.value));
                }}
              />
              <datalist id="ffb-gain-ticks">
                <option value={1} label="true scale" />
              </datalist>
              {gain.toFixed(2)}× rim N·m per car N·m{gain === 1 ? " (true scale)" : ""}
            </label>
            <button
              onClick={() => {
                if (status.auto === undefined) return;
                setByHand(true);
                setGain(Math.round(status.auto * 100) / 100);
              }}
              disabled={status.auto === undefined}
              title={
                status.auto === undefined
                  ? "Drive for at least 10 s with the wheel connected first"
                  : `Sets the gain so the last minute's peak (${status.carPeak.toFixed(1)} N·m) sits at 90 % of the rim's ${status.rimLimit.toFixed(1)} N·m limit`
              }
            >
              Auto{status.auto !== undefined ? ` (${status.auto.toFixed(2)}×)` : ""}
            </button>
            <label>
              Max output
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={maxOutput}
                onChange={(e) => {
                  setByHand(true);
                  setMaxOutput(Number(e.target.value));
                }}
              />
              {(100 * maxOutput).toFixed(0)}%
              {sink.current
                ? ` (${(sink.current.peakTorque * Math.min(maxOutput, sink.current.maxOutput)).toFixed(1)} N·m)`
                : ""}
            </label>
            <label title="Multiplier on the car's steering column friction and damping">
              Column feel
              <input
                type="range"
                min={0}
                max={4}
                step={0.25}
                value={columnScale}
                onChange={(e) => setColumnScale(Number(e.target.value))}
              />
              {columnScale.toFixed(2)}×
            </label>
            <label title="Gain on the fast part of the torque (above 10 Hz): road texture and kerbs, without making the steering heavier. 1× is the car as modelled">
              Road detail
              <input
                type="range"
                min={0}
                max={4}
                step={0.25}
                value={detail}
                onChange={(e) => setDetail(Number(e.target.value))}
              />
              {detail.toFixed(2)}×
            </label>
            <label title="Ease the force down to a fifth as the car stops, and back as it pulls away, all of it from 18 km/h. Stopped tires hold whatever force they stopped with, which a strong wheel turns into a push out of nowhere">
              <input
                type="checkbox"
                checked={softStop}
                onChange={(e) => setSoftStop(e.target.checked)}
              />
              Softer when stopped
            </label>
            <label>
              <input
                type="checkbox"
                checked={invert}
                onChange={(e) => setInvert(e.target.checked)}
              />
              invert
            </label>
            <span>
              {status.ffb} · clipping {(100 * status.clip).toFixed(0)}% · peak{" "}
              {status.peak.toFixed(1)} N·m
              {status.lapPeak !== undefined && ` (last lap ${status.lapPeak.toFixed(1)})`}
            </span>
            {sink.current && (
              <span>
                last minute: car peak {status.carPeak.toFixed(1)} N·m →{" "}
                {(gain * status.carPeak).toFixed(1)} N·m at the rim, limit{" "}
                {status.rimLimit.toFixed(1)} N·m
                {status.auto === undefined && " · drive a lap for Auto"}
              </span>
            )}
          </div>
          {sim.output?.scaler && (
            <div className="row">
              <FfbGraph trace={sim.ffbTrace} />
            </div>
          )}
          <div className="row">
            <label title="Run the simulation at 240 Hz from a timer while the wheel is connected, reading the wheel and sending its torque every step, instead of once per 60 Hz frame. About halves the delay around the rim, which is what lets a released wheel settle at speed">
              <input
                type="checkbox"
                checked={fastLoop}
                onChange={(e) => {
                  sim.fastLoop = e.target.checked;
                  setFastLoop(e.target.checked);
                }}
              />
              Fast wheel loop
            </label>
            {sink.current && (
              <span
                className="small"
                title="How many times a second the simulation stepped and sent the wheel its torque. About 240 when the fast loop keeps up; lower when drawing a frame holds the page up"
              >
                loop {status.loopRate} /s
              </span>
            )}
          </div>
          <div className="row">
            <label
              title={
                fastLoop
                  ? "Not used with the fast wheel loop, which sends each 4 ms step's torque as it is"
                  : "Play the core's 1 kHz torque out between frames, one frame behind, instead of one value per 60 Hz frame"
              }
            >
              <input
                type="checkbox"
                checked={playout}
                disabled={fastLoop}
                onChange={(e) => setPlayout(e.target.checked)}
              />
              Sub-frame playout
              <select
                value={playoutRate}
                onChange={(e) => setPlayoutRate(Number(e.target.value))}
                disabled={!playout || fastLoop}
              >
                {[250, 360, 500].map((hz) => (
                  <option key={hz} value={hz}>
                    {hz} Hz
                  </option>
                ))}
              </select>
            </label>
            {sink.current && (
              <span
                className="small"
                title="Reports the wheel took in the last second. A browser holds a repeating timer to 4 ms, so this tops out near 250 whatever the playout asks for"
              >
                sending {status.reportRate} /s
              </span>
            )}
            <label title="Give each force a 250 ms lifetime that every report renews, so the wheel lets go by itself if the page hangs or is paused. Run Measure loop first to check this wheel supports it">
              <input
                type="checkbox"
                checked={stopOnStall}
                onChange={(e) => setStopOnStall(e.target.checked)}
              />
              Stop on stall
            </label>
            <label title="Fastest change of the output, full scale per second">
              Slew
              <input
                type="range"
                min={5}
                max={100}
                step={1}
                value={slewRate}
                onChange={(e) => {
                  setByHand(true);
                  setSlewRate(Number(e.target.value));
                }}
              />
              {Math.round(slewRate)}/s
            </label>
            <label title="First-order smoothing time constant">
              Smoothing
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={smoothingMs}
                onChange={(e) => setSmoothingMs(Number(e.target.value))}
              />
              {smoothingMs} ms
            </label>
            <button
              title="Slew and smoothing for a direct-drive base such as the G PRO"
              onClick={() => {
                setByHand(true);
                setSlewRate(DIRECT_DRIVE_SCALER.slewRate);
                setSmoothingMs(DIRECT_DRIVE_SCALER.smoothing * 1000);
              }}
            >
              Direct drive
            </button>
            <button
              onClick={() => {
                setByHand(true);
                setSlewRate(5);
                setSmoothingMs(10);
              }}
            >
              Gear / belt
            </button>
            <label title="Set the wheel's rotation to the car's lock, so the wheel's end stop is the car's">
              <input
                type="checkbox"
                checked={matchRotation}
                onChange={(e) => setMatchRotation(e.target.checked)}
              />
              Match rotation to car
            </label>
            {rotationNote && <span className="small">{rotationNote}</span>}
          </div>
          {status.tripped && (
            <div className="row message">
              Force feedback stopped: {status.tripped}. Check the sign with Test pulse (it should
              turn the wheel right) before re-enabling.{" "}
              <button
                onClick={() => {
                  sink.current?.scaler.rearm();
                  setMessage("Force feedback re-enabled.");
                }}
              >
                Re-enable
              </button>
            </div>
          )}
          <div className="row small">
            Safety: a force-feedback wheel is a motor and can spin hard on its own, for example if
            the sign is wrong or the car spins. Keep your hands clear for the first test, start with
            low gain and max output, and press Test pulse first: it turns the wheel gently to the
            right and sets invert by itself if the wheel goes left. The force stops if the wheel
            runs away under force, if the tab is hidden, if the simulation stops and, with the
            freeze guard on, if this page hangs. It can&apos;t stop if the whole browser crashes:
            then switch the wheel off.
          </div>
          {log.length > 0 && (
            <div className="row">
              <textarea readOnly value={log.join("\n")} rows={6} />
              <button
                onClick={() =>
                  void navigator.clipboard?.writeText(sink.current?.diagnostics.join("\n") ?? "")
                }
              >
                Copy log
              </button>
            </div>
          )}
          <h2>Assists</h2>
          <div className="row">
            {ASSISTS.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={assists[key]}
                  onChange={(e) => {
                    sim.setAssist(key, e.target.checked);
                    setAssists(currentAssists(sim));
                    onAssistChanged();
                  }}
                />
                {label}
              </label>
            ))}
          </div>
          {message && <div className="row message">{message}</div>}
          <div className="row small">
            Logitech&apos;s protocol constants are reconstructed from open-source drivers and marked
            [VERIFY] until tried on hardware. If the wheel does nothing, try the other protocol or
            update mode, then press Copy log and paste it into a wheel report (the link is under
            Devices).
          </div>
        </div>
      )}
    </div>
  );
}

function currentAssists(sim: Sim): Record<(typeof ASSISTS)[number][0], boolean> {
  const a = sim.definition.assists;
  return {
    abs: a.abs.enabled,
    tractionControl: a.tractionControl.enabled,
    stabilityControl: a.stabilityControl.enabled,
    steeringAssist: a.steeringAssist.enabled,
  };
}

function leverText(sim: Sim): string {
  const gear = sim.wheel.gear;
  if (gear === 0) return "neutral";
  return gear < 0 ? "reverse" : `gear ${gear}`;
}

const CHECK_FIRST =
  "No force yet: take your hands off the wheel and press Test pulse, so the direction of the force is known.";

const SET_UP_FIRST =
  "No force yet: the car can't read this wheel, so nobody could tell which way a push turns it. Run the guided setup first.";

const STRENGTH_KEY = "skidpad.wheelStrength";

/** The strength chosen on this browser, if any. */
function loadStrength(): number | undefined {
  try {
    const v = Number(globalThis.localStorage?.getItem(STRENGTH_KEY));
    return v >= MIN_STRENGTH && v <= 1 ? v : undefined;
  } catch {
    return undefined;
  }
}

function saveStrength(v: number): void {
  try {
    globalThis.localStorage?.setItem(STRENGTH_KEY, String(v));
  } catch {
    // Storage blocked: the value lasts for this page only.
  }
}

const DAMPER_KEY = "skidpad.damperRate";

/** Wheels by the USB standard each keep their own; Logitech's share the first key. */
function damperKey(s: WebHidSink): string {
  return s instanceof PidWebHidSink ? `${DAMPER_KEY}.${s.name}` : DAMPER_KEY;
}

/** The damperRate measured on this browser's wheel, if any. */
function loadDamperRate(key = DAMPER_KEY): number | undefined {
  try {
    const v = Number(globalThis.localStorage?.getItem(key));
    return v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

function saveDamperRate(key: string, v: number): void {
  try {
    globalThis.localStorage?.setItem(key, String(v));
  } catch {
    // Storage blocked: the value lasts for this page only.
  }
}
