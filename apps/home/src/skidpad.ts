/**
 * The live skidpad on the home page: the real core drives one car round a
 * painted circle, seen from above. Nothing here is faked for looks: the pose,
 * the tire forces and the numbers are the core's telemetry, and the car slides
 * off when its tires run out of grip.
 *
 * World frame is the core's (x right, y up on screen, metres).
 */
import tarmac from "/tarmac.webp?url";
import { init, WHEEL_ORDER, type World } from "@skidpad/core";
import { preset, surfaceId, surfaceTable, type PresetId, type SurfaceId } from "@skidpad/presets";

/** Radius of the painted circle, m. */
const RADIUS = 20;
/** Distance from the centre to the edge of the stage, m. */
const VIEW = 23.5;
/** Past this distance from the centre the car counts as having slid off, m. */
const LOST = 31;
const STEP = 1 / 120;
/** Arrow length per newton of tire force, m. */
const ARROW = 1 / 1100;

interface Look {
  color: string;
  detail: string;
  /** Body overhang ahead of and behind the axles, m. */
  front: number;
  rear: number;
  style: "coupe" | "hatch" | "pickup" | "open";
}

const LOOKS: Record<PresetId, Look & { label: string }> = {
  hatchbackFwd: {
    label: "Hatchback",
    color: "#f08a2c",
    detail: "#1d2226",
    front: 0.75,
    rear: 0.6,
    style: "hatch",
  },
  sportsRwd: {
    label: "Sports car",
    color: "#ffc800",
    detail: "#141517",
    front: 0.85,
    rear: 0.85,
    style: "coupe",
  },
  kart: {
    label: "Kart",
    color: "#2f86d6",
    detail: "#c9262b",
    front: 0.3,
    rear: 0.2,
    style: "open",
  },
  pickup4x4: {
    label: "Pickup",
    color: "#d3b98a",
    detail: "#23211d",
    front: 0.9,
    rear: 1.15,
    style: "pickup",
  },
  crossoverEv: {
    label: "Electric crossover",
    color: "#c4e0e0",
    detail: "#1a2226",
    front: 0.85,
    rear: 0.8,
    style: "hatch",
  },
  openWheeler: {
    label: "Open-wheeler",
    color: "#f4f7f7",
    detail: "#1a9c8b",
    front: 0.95,
    rear: 0.7,
    style: "open",
  },
};

/** `texture` is how much of the tarmac shows through the tint. */
const SURFACES: { id: SurfaceId; label: string; tint: string; texture: number }[] = [
  { id: "asphaltDry", label: "Dry asphalt", tint: "#48494b", texture: 1 },
  { id: "asphaltWet", label: "Wet asphalt", tint: "#2f3338", texture: 0.45 },
  { id: "snow", label: "Snow", tint: "#6b757d", texture: 0.12 },
];

/** Width of one tile of the tarmac, as in `style.css`, CSS pixels. */
const TILE = 512;

const PATH = Array.from({ length: 96 }, (_, k) => {
  const a = (k / 96) * 2 * Math.PI;
  return [RADIUS * Math.cos(a), RADIUS * Math.sin(a)] as const;
});

interface Readouts {
  speed: HTMLElement;
  lateral: HTMLElement;
  steering: HTMLElement;
}

export class Skidpad {
  static readonly cars = Object.entries(LOOKS).map(([id, { label }]) => ({ id, label }));
  static readonly surfaces = SURFACES.map(({ id, label }) => ({ id, label }));

  /** Called with the speed in km/h when the car leaves the pad. */
  onSlideOff: (kmh: number) => void = () => {};

  private readonly ctx: CanvasRenderingContext2D;
  /** Painted ground and tire marks, redrawn only on resize or surface change. */
  private readonly ground = document.createElement("canvas");
  private readonly tarmac = new Image();
  private world: World | undefined;
  private vehicle = 0;
  private carId: PresetId = "sportsRwd";
  private surface = SURFACES[0]!;
  private targetSpeed = 40 / 3.6;
  private paused = false;
  private visible = true;
  private frame = 0;
  private last = 0;
  private owed = 0;
  private readAt = 0;
  // Pixels per metre and the circle's centre, in canvas pixels.
  private scale = 1;
  private cx = 0;
  private cy = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly stage: HTMLElement,
    private readonly out: Readouts,
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.tarmac.onload = () => this.layout();
    this.tarmac.src = tarmac;
    new ResizeObserver(() => this.layout()).observe(canvas);
    new IntersectionObserver(([entry]) => {
      this.visible = entry!.isIntersecting;
      this.run();
    }).observe(stage);
  }

  async load(): Promise<void> {
    const core = await init();
    this.world = core.createWorld(1);
    this.world.setSurfaces(surfaceTable());
    this.vehicle = this.world.addVehicle(preset(this.carId));
    this.restart();
    this.run();
  }

  setTargetSpeed(kmh: number): void {
    this.targetSpeed = kmh / 3.6;
    this.applyDriver();
  }

  setCar(id: string): void {
    this.carId = id as PresetId;
    this.world?.setDefinition(this.vehicle, preset(this.carId));
    this.restart();
  }

  setSurface(id: string): void {
    this.surface = SURFACES.find((s) => s.id === id) ?? SURFACES[0]!;
    this.restart();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.run();
  }

  /** Put the car back on the circle on a clean pad. */
  private restart(): void {
    const { world, vehicle } = this;
    if (world) {
      world.resetVehicle(vehicle, RADIUS, 0, [0, 1]);
      world.setInput(vehicle, { steer: 0, throttle: 0, brake: 0, gear: 1 });
      world.setSurface(vehicle, surfaceId(this.surface.id));
      this.applyDriver();
    }
    this.layout();
  }

  private applyDriver(): void {
    // The driver steers for the circle and holds the target speed. Its own
    // cornering limit is set out of reach, so grip is what decides.
    this.world?.setAi(this.vehicle, PATH, {
      closed: true,
      maxSpeed: this.targetSpeed,
      lateralAccel: 30,
      brakeDecel: 5,
      driveAccel: 3,
    });
  }

  private run(): void {
    cancelAnimationFrame(this.frame);
    if (!this.world) return;
    this.last = 0;
    this.draw();
    if (this.paused || !this.visible) return;
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick);
      // A hidden tab or a slow frame skips time instead of catching up.
      this.owed += Math.min(this.last ? (now - this.last) / 1000 : 0, 0.05);
      this.last = now;
      while (this.owed >= STEP) {
        this.owed -= STEP;
        this.step();
      }
      this.draw();
      if (now - this.readAt > 100) {
        this.readAt = now;
        this.showReadouts();
      }
    };
    this.frame = requestAnimationFrame(tick);
  }

  private step(): void {
    const world = this.world!;
    world.step(STEP);
    this.markTires();
    const { vehicle } = this;
    if (Math.hypot(world.read(vehicle, "PosX"), world.read(vehicle, "PosY")) > LOST) {
      this.onSlideOff(Math.round(world.read(vehicle, "Speed") * 3.6));
      this.restart();
    }
  }

  private showReadouts(): void {
    const { world, vehicle, out } = this;
    if (!world) return;
    out.speed.textContent = (world.read(vehicle, "Speed") * 3.6).toFixed(0);
    out.lateral.textContent = Math.abs(world.read(vehicle, "LatAccel") / 9.81).toFixed(2);
    const degrees = (world.read(vehicle, "SteeringWheelAngle") * 180) / Math.PI;
    out.steering.textContent = Math.abs(degrees).toFixed(0);
  }

  // ---- drawing -------------------------------------------------------------

  private layout(): void {
    const { canvas, ground } = this;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const box = canvas.getBoundingClientRect();
    const stage = this.stage.getBoundingClientRect();
    canvas.width = ground.width = Math.max(1, Math.round(box.width * dpr));
    canvas.height = ground.height = Math.max(1, Math.round(box.height * dpr));
    this.scale = (Math.min(stage.width, stage.height) / 2 / VIEW) * dpr;
    this.cx = (stage.left + stage.width / 2 - box.left) * dpr;
    this.cy = (stage.top + stage.height / 2 - box.top) * dpr;
    this.paintGround();
    this.draw();
  }

  private toWorld(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(this.scale, 0, 0, -this.scale, this.cx, this.cy);
  }

  private paintGround(): void {
    const ctx = this.ground.getContext("2d")!;
    const { width, height } = this.ground;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.surface.tint;
    ctx.fillRect(0, 0, width, height);
    if (this.tarmac.naturalWidth) {
      const pattern = ctx.createPattern(this.tarmac, "repeat")!;
      const tile = TILE * Math.min(devicePixelRatio || 1, 2);
      const size = tile / this.tarmac.naturalWidth;
      // The first one in the middle of the top edge, as on the page.
      pattern.setTransform(new DOMMatrix([size, 0, 0, size, (width - tile) / 2, 0]));
      ctx.fillStyle = pattern;
      ctx.globalAlpha = this.surface.texture;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = 1;
    }

    this.toWorld(ctx);
    ctx.strokeStyle = "#f4f3ee";
    ctx.lineWidth = 0.32;
    ctx.beginPath();
    ctx.arc(0, 0, RADIUS, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.lineWidth = 0.14;
    ctx.beginPath();
    ctx.moveTo(-1, 0);
    ctx.lineTo(1, 0);
    ctx.moveTo(0, -1);
    ctx.lineTo(0, 1);
    ctx.stroke();
    for (let k = 0; k < 12; k++) {
      const a = ((k + 0.5) / 12) * 2 * Math.PI;
      cone(ctx, 15.5 * Math.cos(a), 15.5 * Math.sin(a));
    }
  }

  /** Lay rubber where a tire slides. */
  private markTires(): void {
    const world = this.world!;
    const ctx = this.ground.getContext("2d")!;
    const hubs = world.wheelPositionsView(this.vehicle);
    this.toWorld(ctx);
    ctx.fillStyle = this.surface.id === "snow" ? "rgb(70 80 90 / 9%)" : "rgb(12 12 14 / 14%)";
    WHEEL_ORDER.forEach((wheel, i) => {
      if (!this.sliding(wheel) || world.read(this.vehicle, "Speed") < 2) return;
      ctx.beginPath();
      ctx.arc(hubs[i * 6 + 3]!, hubs[i * 6 + 4]!, 0.11, 0, 2 * Math.PI);
      ctx.fill();
    });
  }

  /** Whether the tire's combined slip is past the peak of its grip. */
  private sliding(wheel: (typeof WHEEL_ORDER)[number]): boolean {
    return this.world!.read(this.vehicle, `PeakSlip_${wheel}`) > 1;
  }

  private draw(): void {
    const { ctx, world, vehicle } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.ground, 0, 0);
    if (!world) return;
    this.toWorld(ctx);
    const yaw = world.read(vehicle, "Yaw");
    const x = world.read(vehicle, "PosX");
    const y = world.read(vehicle, "PosY");
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const hubs = world.wheelPositionsView(vehicle);
    // Wheels in the body frame: x forward, y left.
    const wheels = WHEEL_ORDER.map((name, i) => {
      const dx = hubs[i * 6]! - x;
      const dy = hubs[i * 6 + 1]! - y;
      return {
        name,
        x: dx * cos + dy * sin,
        y: dy * cos - dx * sin,
        steer: world.read(vehicle, `WheelSteer_${name}`),
      };
    });

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(yaw);
    drawCar(ctx, LOOKS[this.carId], wheels);
    for (const w of wheels) {
      const fx = world.read(vehicle, `TireFx_${w.name}`) * ARROW;
      const fy = world.read(vehicle, `TireFy_${w.name}`) * ARROW;
      ctx.save();
      ctx.translate(w.x, w.y);
      ctx.rotate(w.steer);
      arrow(ctx, fx, fy, this.sliding(w.name) ? "#ff4a12" : "#ffffff");
      ctx.restore();
    }
    ctx.restore();
  }
}

function cone(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = "rgb(0 0 0 / 28%)";
  ctx.beginPath();
  ctx.ellipse(x + 0.22, y - 0.22, 0.5, 0.42, -Math.PI / 4, 0, 2 * Math.PI);
  ctx.fill();
  for (const [radius, color] of [
    [0.42, "#d93a08"],
    [0.3, "#ff4a12"],
    [0.2, "#ffffff"],
    [0.1, "#ff4a12"],
  ] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  }
}

function arrow(ctx: CanvasRenderingContext2D, fx: number, fy: number, color: string): void {
  const length = Math.hypot(fx, fy);
  if (length < 0.25) return;
  const head = Math.min(0.55, length * 0.6);
  ctx.save();
  ctx.rotate(Math.atan2(fy, fx));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0.07);
  ctx.lineTo(length - head, 0.07);
  ctx.lineTo(length - head, 0.26);
  ctx.lineTo(length, 0);
  ctx.lineTo(length - head, -0.26);
  ctx.lineTo(length - head, -0.07);
  ctx.lineTo(0, -0.07);
  ctx.fill();
  ctx.restore();
}

interface WheelSpot {
  x: number;
  y: number;
  steer: number;
}

/** A car from above, x forward, sized from where the core puts its wheels. */
function drawCar(ctx: CanvasRenderingContext2D, look: Look, wheels: WheelSpot[]): void {
  const box = (x0: number, x1: number, half: number, r: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x0, -half, x1 - x0, 2 * half, r);
    ctx.fill();
  };
  /** A pane across the car, `a` wide at x0 and `b` wide at x1 (half widths). */
  const pane = (x0: number, x1: number, a: number, b: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x0, a);
    ctx.lineTo(x1, b);
    ctx.lineTo(x1, -b);
    ctx.lineTo(x0, -a);
    ctx.fill();
  };
  const axleF = wheels[0]!.x;
  const axleR = wheels[2]!.x;
  const base = axleF - axleR;
  const trackHalf = Math.abs(wheels[2]!.y);
  const nose = axleF + look.front;
  const tail = axleR - look.rear;
  const open = look.style === "open";
  const small = base < 1.5;
  const half = open ? trackHalf * (small ? 0.42 : 0.4) : trackHalf + 0.14;

  const drawWheels = () => {
    for (const w of wheels) {
      ctx.save();
      ctx.translate(w.x, w.y);
      ctx.rotate(w.steer);
      const l = small ? 0.14 : 0.33;
      const h = small ? 0.08 : open ? 0.17 : 0.12;
      ctx.fillStyle = "#111315";
      ctx.beginPath();
      ctx.roundRect(-l, -h, 2 * l, 2 * h, 0.05);
      ctx.fill();
      ctx.restore();
    }
  };

  // Shadow, offset the same way as the cones' whatever the heading.
  ctx.save();
  ctx.shadowColor = "rgb(0 0 0 / 45%)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 5;
  ctx.shadowOffsetY = 5;
  box(tail, nose, half, open ? 0.2 : 0.42, look.color);
  ctx.restore();

  if (open) {
    ctx.strokeStyle = "#15181a";
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    for (const w of wheels) {
      ctx.moveTo(w.x, 0);
      ctx.lineTo(w.x, w.y);
    }
    ctx.stroke();
    drawWheels();
    box(tail, axleF, half, 0.15, look.detail);
    pane(axleR + base * 0.35, nose, half * 0.8, half * 0.35, look.color);
    box(axleR + base * 0.25, axleR + base * 0.6, half * 0.55, 0.12, "#15181a");
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(axleR + base * 0.38, 0, small ? 0.13 : 0.16, 0, 2 * Math.PI);
    ctx.fill();
    box(nose - (small ? 0.12 : 0.35), nose, trackHalf * 0.95, 0.05, look.detail);
    if (!small) box(tail - 0.1, tail + 0.25, trackHalf * 0.75, 0.05, look.detail);
    return;
  }

  drawWheels();
  box(tail, nose, half, 0.42, look.color);
  const screen = axleF - base * (look.style === "coupe" ? 0.4 : 0.2);
  const roofFront = screen - 0.6;
  const roofRear =
    look.style === "pickup" ? axleR + base * 0.36 : axleR + (look.style === "coupe" ? 0.25 : -0.05);
  const glassRear = look.style === "pickup" ? roofRear - 0.2 : roofRear - 0.5;
  const w = half - 0.16;
  pane(glassRear, screen, w * 0.95, w, look.detail);
  box(roofRear, roofFront, w * 0.84, 0.12, look.color);
  if (look.style === "pickup") box(tail + 0.15, glassRear - 0.12, w, 0.06, look.detail);
  if (look.style === "coupe") {
    // Two tire marks from nose to tail, as on the cars of Skidpad Sim.
    ctx.fillStyle = look.detail;
    for (const y of [-0.42, 0.22]) {
      ctx.fillRect(screen, y, nose - screen, 0.2);
      ctx.fillRect(roofRear, y, roofFront - roofRear, 0.2);
      ctx.fillRect(tail, y, glassRear - tail, 0.2);
    }
  }
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#fff6d8";
    ctx.fillRect(nose - 0.24, side * (half - 0.3) - 0.17, 0.14, 0.34);
    ctx.fillStyle = "#e0262b";
    ctx.fillRect(tail + 0.05, side * (half - 0.3) - 0.17, 0.1, 0.34);
  }
}
