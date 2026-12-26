import { Skidpad } from "./skidpad.js";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const note = byId("note");
const pad = new Skidpad(byId<HTMLCanvasElement>("pad"), byId("stage"), {
  speed: byId("r-speed"),
  lateral: byId("r-lat"),
  steering: byId("r-steer"),
});

const speed = byId<HTMLInputElement>("speed");
const car = byId<HTMLSelectElement>("car");
const surface = byId<HTMLSelectElement>("surface");
const pause = byId<HTMLButtonElement>("pause");

const applySpeed = () => {
  byId("target").textContent = `${speed.value} km/h`;
  pad.setTargetSpeed(Number(speed.value));
};
const setPaused = (paused: boolean) => {
  pad.setPaused(paused);
  pause.textContent = paused ? "Play" : "Pause";
};

for (const { id, label } of Skidpad.cars) car.add(new Option(label, id));
for (const { id, label } of Skidpad.surfaces) surface.add(new Option(label, id));

car.value = "sportsRwd";

speed.addEventListener("input", applySpeed);
car.addEventListener("change", () => pad.setCar(car.value));
surface.addEventListener("change", () => pad.setSurface(surface.value));
pause.addEventListener("click", () => setPaused(pause.textContent === "Pause"));
byId("panel").addEventListener("submit", (e) => e.preventDefault());

pad.onSlideOff = (kmh) => {
  // Back to a speed every car holds on the chosen surface.
  speed.value = surface.value === "snow" ? "20" : "40";
  applySpeed();
  note.textContent = `It slid off at ${kmh} km/h, so it’s back on the circle.`;
};

applySpeed();
setPaused(matchMedia("(prefers-reduced-motion: reduce)").matches);
pad.load().catch((error: unknown) => {
  console.error(error);
  note.textContent = "The live car couldn’t load in this browser.";
});

const copy = byId<HTMLButtonElement>("copy");
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(byId("snippet").textContent ?? "");
    copy.textContent = "Copied";
  } catch {
    copy.textContent = "Copy failed";
  }
  setTimeout(() => (copy.textContent = "Copy"), 2000);
});
