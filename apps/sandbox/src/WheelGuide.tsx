/**
 * The guided wheel setup's screen (ADR-0051): one step at a time, with the
 * wheel's force held at zero and the car not listening to it until it ends.
 */
import { useEffect, useRef, useState } from "react";
import {
  WheelInput,
  WheelSetup,
  loadProfiles,
  saveProfiles,
  withBuiltinProfiles,
  type GamepadLike,
  type WheelProfile,
  type WheelSetupKeys,
  type WheelSetupProblem,
  type WheelSetupStep,
} from "@skidpad/input";
import type { Sim } from "./sim.js";

const STEPS: Array<[WheelSetupStep, string, string]> = [
  ["straight", "Hold the wheel straight, with your feet off the pedals.", "Next"],
  ["turn", "Turn the wheel a quarter turn to the right and hold it there.", "Next"],
  ["throttle", "Press the throttle all the way, then let go.", "Skip"],
  ["brake", "Press the brake as hard as you will when driving, then let go.", "Skip"],
  ["clutch", "Press the clutch all the way, then let go. Skip it if you have none.", "Skip"],
  ["shiftUp", "Press the paddle or button for shift up.", "Skip"],
  ["shiftDown", "Press the paddle or button for shift down.", "Skip"],
  ["gear", "", "Skip"],
  ["review", "Try everything. Save if it follows your hands and feet.", "Save"],
];

/** What to do with the H-shifter for the gear asked for. */
function gearText(gear: number): string {
  if (gear === 1) {
    return "H-shifter: put the lever in 1st gear and leave it there. Skip it if you have none.";
  }
  if (gear < 0) return "Now reverse, and leave it there.";
  const name = gear === 2 ? "2nd" : gear === 3 ? "3rd" : `${gear}th`;
  return `Now ${name} gear, and leave it there. Skip it if there is none.`;
}

const PROBLEMS: Record<WheelSetupProblem, string> = {
  "wheel-missing":
    "No wheel is answering. Check its cable and power, then press any button on it so the browser sees it.",
  "turn-too-small":
    "The wheel did not seem to turn. Turn it further right, hold it and press Next.",
  "turned-left": "That was a turn to the left. Turn the wheel to the right and press Next.",
};

const pads = (): ArrayLike<GamepadLike | null> => navigator.getGamepads();

/** Keep a profile for its wheel, ahead of the other saved and built-in ones. */
export function keepProfile(sim: Sim, profile: WheelProfile): void {
  const saved = [
    profile,
    ...loadProfiles(globalThis.localStorage).filter((p) => p.id !== profile.id),
  ];
  saveProfiles(globalThis.localStorage, saved);
  sim.wheel.setProfiles(withBuiltinProfiles(saved));
}

export function WheelGuide({
  sim,
  onDone,
}: {
  sim: Sim;
  /** Called once, with the saved profile, or nothing when cancelled. */
  onDone: (saved: WheelProfile | undefined) => void;
}) {
  const keys = useRef<WheelSetupKeys>({});
  const next = useRef<HTMLButtonElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const [view, setView] = useState<{
    step: WheelSetupStep;
    problem: WheelSetupProblem | undefined;
    profile: WheelProfile | undefined;
    text: string;
    gear: number;
  }>({ step: "straight", gear: 1, problem: undefined, profile: undefined, text: "" });

  useEffect(() => {
    // The rotation is known when a sink has set it; the profile then keeps
    // the wheel's own, not the one matched to the car.
    const own = sim.wheel.status.profile?.rotationDeg;
    const set = sim.wheel.rotationDeg ?? (sim.ffbSink?.connected ? own : undefined);
    const setup = new WheelSetup(
      set === undefined ? {} : { rotationDeg: set, profileRotationDeg: own ?? set },
    );
    sim.wheelGuide = true;
    const trial = new WheelInput({ profiles: [] });
    let trying: string | undefined;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      setup.update(pads(), (now - last) / 1000, keys.current);
      last = now;
      keys.current = {};
      const { step, problem, profile, gear } = setup;
      if (!setup.running) {
        clearInterval(id);
        if (step === "saved" && profile) keepProfile(sim, profile);
        sim.wheelGuide = false;
        done.current(step === "saved" ? profile : undefined);
        return;
      }
      let text = "";
      if (step === "review" && profile) {
        const now = JSON.stringify(profile);
        if (now !== trying) trial.setProfiles([profile]);
        trying = now;
        if (sim.wheel.rotationDeg !== undefined) trial.rotationDeg = sim.wheel.rotationDeg;
        trial.match(pads());
        const f = trial.map();
        const pedal = (name: "throttle" | "brake" | "clutch"): string =>
          `${name} ${profile[name] ? `${Math.round(100 * (f?.[name] ?? 0))} %` : "not set"}`;
        const up = profile.shiftUp ? "set" : "not set";
        const down = profile.shiftDown ? "set" : "not set";
        text =
          `Wheel ${trial.status.wheelAngleDeg.toFixed(0)}° · ${pedal("throttle")} · ` +
          `${pedal("brake")} · ${pedal("clutch")} · shift up ${up} · shift down ${down}`;
        if (profile.hShifter) {
          const g = f?.gear ?? 0;
          text += ` · H-shifter ${g < 0 ? "reverse" : g === 0 ? "neutral" : `gear ${g}`}`;
        }
      }
      setView((v) =>
        v.step === step &&
        v.gear === gear &&
        v.problem === problem &&
        v.text === text &&
        v.profile?.rotationDeg === profile?.rotationDeg
          ? v
          : { step, gear, problem, profile, text },
      );
    }, 16);
    return () => {
      clearInterval(id);
      sim.wheelGuide = false;
    };
  }, [sim]);

  // Enter presses the main button at every step.
  useEffect(() => next.current?.focus(), [view.step, view.gear]);

  const n = STEPS.findIndex(([s]) => s === view.step);
  const [, text, action] = STEPS[Math.max(n, 0)]!;
  const adjustable = view.step === "review" && sim.wheel.rotationDeg === undefined;
  return (
    <div className="row guide">
      <div className="small">
        Step {n + 1} of {STEPS.length} · no force until this ends
      </div>
      <div className="guide-text">{view.step === "gear" ? gearText(view.gear) : text}</div>
      {view.text && <div>{view.text}</div>}
      {adjustable && view.profile && (
        <div>
          Rotation {view.profile.rotationDeg}°{" "}
          <button aria-label="Less rotation" onClick={() => (keys.current = { adjust: -1 })}>
            −
          </button>
          <button aria-label="More rotation" onClick={() => (keys.current = { adjust: 1 })}>
            +
          </button>{" "}
          <span className="small">Match it to the wheel&apos;s own software.</span>
        </div>
      )}
      {view.problem && <div className="message">{PROBLEMS[view.problem]}</div>}
      <button ref={next} onClick={() => (keys.current = { confirm: true })}>
        {action} (Enter)
      </button>
      <button onClick={() => (keys.current = { cancel: true })}>Cancel</button>
    </div>
  );
}
