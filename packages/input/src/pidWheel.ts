/**
 * Wheels that speak the USB standard for force feedback, over WebHID
 * (Chromium-based browsers only): "Device Class Definition for Physical
 * Interface Devices (PID)", version 1.0, USB-IF, usage page 0x0F.
 * https://usb.org/sites/default/files/pid1_01.pdf
 *
 * Written from that document and tested against simulated wheels only: no
 * wheel here has been driven by this project, so each is held to
 * `UNTESTED_TORQUE_CAP` and gets no force until `checkDirection()` has seen
 * it turn (ADR-0054).
 *
 * The standard fixes what each field means but not where it sits, so the
 * layout is read from the report descriptor the browser hands over.
 */
import type { GuardReport } from "./forceGuard.js";
import {
  COLUMN_OFF,
  PULSE_TORQUE,
  WebHidSink,
  hex,
  webHid,
  type ConditionKind,
  type HidDeviceLike,
  type HidLike,
  type HidReportItemLike,
  type WebHidSinkOptions,
  type WheelModel,
} from "./webHidSink.js";

/**
 * Most torque a wheel nobody here has driven is sent, N·m: that of a
 * gear-driven G29. This project's own choice.
 */
export const UNTESTED_TORQUE_CAP = 2.5;

/**
 * Peak torque assumed for a wheel that is not in the table, N·m: a Simucube
 * 2 Ultimate's, the strongest in it. Too high a guess makes the wheel
 * weaker than intended, too low a one stronger.
 */
const UNKNOWN_PEAK_TORQUE = 32;

export interface PidWheelModel extends WheelModel {
  vendorId: number;
}

type Row = [vendorId: number, productId: number, name: string, peakTorque: number, gear?: "gear"];

/**
 * Wheels whose USB descriptor carries the standard's force feedback, by the
 * ids in the Linux kernel's `hid-ids.h` and the linux-steering-wheels list.
 * Peak torques are the makers' figures as listed by simracingsetup.com,
 * simracingbeast.pro and racingrigguide.com (2026-12). Where ids are shared
 * or figures differ, the highest is used, which errs on the weak side.
 *
 * Fanatec, Thrustmaster and Simagic speak protocols of their own.
 */
const ROWS: readonly Row[] = [
  [0x346e, 0x0005, "MOZA R3", 3.9],
  [0x346e, 0x0015, "MOZA R3", 3.9],
  [0x346e, 0x0004, "MOZA R5", 5.5],
  [0x346e, 0x0014, "MOZA R5", 5.5],
  [0x346e, 0x0002, "MOZA R9", 9],
  [0x346e, 0x0012, "MOZA R9", 9],
  [0x346e, 0x0006, "MOZA R12", 12],
  [0x346e, 0x0016, "MOZA R12", 12],
  [0x346e, 0x0000, "MOZA R16 / R21", 21],
  [0x346e, 0x0010, "MOZA R16 / R21", 21],
  [0x16d0, 0x0d61, "Simucube 2 Sport", 17],
  [0x16d0, 0x0d60, "Simucube 2 Pro", 25],
  [0x16d0, 0x0d5f, "Simucube 2 Ultimate", 32],
  // The motor is the builder's choice.
  [0x16d0, 0x0d5a, "Simucube 1", UNKNOWN_PEAK_TORQUE],
  [0x1209, 0xffb0, "OpenFFBoard", UNKNOWN_PEAK_TORQUE],
  [0x045b, 0x59d7, "FFBeast Wheel", UNKNOWN_PEAK_TORQUE],
  [0x2433, 0xf303, "Asetek La Prima", 16],
  [0x2433, 0xf301, "Asetek Forte", 18],
  [0x2433, 0xf300, "Asetek Invicta", 27],
  [0x2433, 0xf306, "Asetek Tony Kanaan", 27],
  [0x3416, 0x0301, "Cammus C5", 7],
  [0x3416, 0x0302, "Cammus C12", 12],
  [0x0483, 0xa355, "VRS DirectForce Pro", 20],
  [0x1fc9, 0x804c, "SimXperience AccuForce Pro", 13],
  [0x10f5, 0x7077, "Turtle Beach VelocityOne Race", 7.2],
  [0x11ff, 0x3245, "PXN V10", 3.2, "gear"],
  [0x11ff, 0x1212, "PXN V12", 10],
  [0x11ff, 0x1112, "PXN V12 Lite", 6],
  [0x11ff, 0x1211, "PXN V12 Lite", 6],
];

export const PID_WHEELS: readonly PidWheelModel[] = ROWS.map(
  ([vendorId, productId, name, peakTorque, gear]) => ({
    vendorId,
    productId,
    name,
    peakTorque,
    directDrive: gear === undefined,
    torqueCap: UNTESTED_TORQUE_CAP,
  }),
);

/** The known wheel with these ids, if any. */
export function pidWheel(vendorId: number, productId: number): PidWheelModel | undefined {
  return PID_WHEELS.find((w) => w.vendorId === vendorId && w.productId === productId);
}

// --- usages (PID 1.0, usage table) ----------------------------------------------

const PID = 0x000f0000;
const BLOCK_INDEX = PID | 0x22;
const TYPE_CONSTANT = PID | 0x26;
const TYPE_CUSTOM = PID | 0x28;
const TYPE_DAMPER = PID | 0x41;
const TYPE_FRICTION = PID | 0x43;
const DURATION = PID | 0x50;
const EFFECT_GAIN = PID | 0x52;
const TRIGGER_BUTTON = PID | 0x53;
const DIRECTION_ENABLE = PID | 0x56;
const POSITIVE_COEFFICIENT = PID | 0x61;
const NEGATIVE_COEFFICIENT = PID | 0x62;
const POSITIVE_SATURATION = PID | 0x63;
const NEGATIVE_SATURATION = PID | 0x64;
const MAGNITUDE = PID | 0x70;
const PERIOD = PID | 0x72;
const OP_START = PID | 0x79;
const OP_STOP = PID | 0x7b;
const LOOP_COUNT = PID | 0x7c;
const DEVICE_GAIN = PID | 0x7e;
const LOAD_SUCCESS = PID | 0x8c;
const ENABLE_ACTUATORS = PID | 0x97;
const DEVICE_RESET = PID | 0x9a;
/** Generic Desktop X, the wheel's axis. */
const AXIS_X = 0x00010030;
/** Ordinals, instance 1: the direction's first (here only) angle. */
const FIRST_ANGLE = 0x000a0001;

/** How long a wheel has to clear its memory after a reset, s. Our own choice. */
const RESET_TIME = 0.05;
/** Reads of the load status before giving up on an effect, and their spacing, s. */
const LOAD_TRIES = 10;
const LOAD_INTERVAL = 0.005;

// --- report layout --------------------------------------------------------------

/** One field: a value for one usage, or for an array the choice between several. */
interface Field {
  usages: readonly number[];
  array: boolean;
  bit: number;
  size: number;
  min: number;
  max: number;
}

interface Report {
  id: number;
  bytes: number;
  fields: Field[];
}

/** Largest value a field of `size` bits holds, used for "null" (PID 1.0's INFINITE). */
const allOnes = (size: number): number => 2 ** size - 1;

function usagesOf(item: HidReportItemLike): number[] {
  if (!item.isRange) return [...(item.usages ?? [])];
  const from = item.usageMinimum ?? 0;
  const n = Math.min((item.usageMaximum ?? from) - from + 1, 1024);
  return Array.from({ length: Math.max(n, 0) }, (_, k) => from + k);
}

/** In the order of their numbers, but for the custom force, which wheels tend to list last. */
const inOrder = (usages: readonly number[]): boolean => {
  const u = usages.filter((x) => x !== TYPE_CUSTOM);
  return u.every((x, i) => i === 0 || x > u[i - 1]!);
};

/**
 * The choices of an array field in the order the wheel counts them. Windows
 * keeps no descriptor: Chromium rebuilds one from the parser's capability
 * list, which holds an array's usages in reverse (Microsoft, "Button
 * capability arrays"), and then sorts it without keeping ties in order. So
 * undo the reversal, and if that leaves no sensible order put them in the
 * usual one. `checkDirection()` shows whether the result is right: under
 * any other effect type the wheel does not turn.
 */
function choices(usages: number[], rebuilt: boolean): number[] {
  if (!rebuilt) return usages;
  const reversed = [...usages].reverse();
  if (inOrder(reversed)) return reversed;
  if (inOrder(usages)) return usages;
  const last = (u: number): number => (u === TYPE_CUSTOM ? Infinity : u);
  return [...usages].sort((a, b) => last(a) - last(b));
}

function layOut(id: number, items: readonly HidReportItemLike[], rebuilt: boolean): Report {
  const fields: Field[] = [];
  let bit = 0;
  for (const item of items) {
    const size = item.reportSize ?? 0;
    const count = item.reportCount ?? 0;
    let min = item.logicalMinimum ?? 0;
    let max = item.logicalMaximum ?? 0;
    const usages = usagesOf(item);
    if (!item.isConstant && usages.length > 0 && size > 0 && size <= 32) {
      if (item.isArray) {
        // Rebuilt descriptors can lose the range; choices then count from 1.
        if (max <= min) min = 1;
        fields.push({ usages: choices(usages, rebuilt), array: true, bit, size, min, max });
      } else {
        // The same loss on a plain value: it uses all its bits.
        if (max <= min) [min, max] = [0, allOnes(size)];
        for (let k = 0; k < count; k++) {
          const usage = usages[Math.min(k, usages.length - 1)]!;
          fields.push({ usages: [usage], array: false, bit: bit + k * size, size, min, max });
        }
      }
    }
    bit += size * count;
  }
  return { id, bytes: Math.ceil(bit / 8), fields };
}

const has = (r: Report, usage: number): boolean => r.fields.some((f) => f.usages.includes(usage));

function write(data: Uint8Array, f: Field, value: number): void {
  const v = BigInt.asUintN(f.size, BigInt(Math.round(value)));
  for (let k = 0; k < f.size; k++) {
    const at = f.bit + k;
    if ((v >> BigInt(k)) & 1n) data[at >> 3]! |= 1 << (at & 7);
  }
}

function read(data: Uint8Array, f: Field): number {
  let v = 0;
  for (let k = 0; k < f.size; k++) {
    const at = f.bit + k;
    v += (((data[at >> 3] ?? 0) >> (at & 7)) & 1) * 2 ** k;
  }
  return v;
}

/** A field's value: a plain number, or worked out from the field's own range. */
type Value = number | ((f: Field) => number);
const full: Value = (f) => f.max;
const none: Value = (f) => allOnes(f.size);
const share =
  (x: number): Value =>
  (f) =>
    x * f.max;

/**
 * A report with these choices made and values set; every other field is
 * zero. What the wheel does not declare is left out.
 */
function encode(r: Report, choose: readonly number[], values: ReadonlyArray<[number, Value]>) {
  const data = new Uint8Array(r.bytes);
  for (const usage of choose) {
    const f = r.fields.find((x) => x.usages.includes(usage));
    if (f) write(data, f, f.array ? f.min + f.usages.indexOf(usage) : 1);
  }
  for (const [usage, value] of values) {
    const f = r.fields.find((x) => !x.array && x.usages[0] === usage);
    if (f) write(data, f, typeof value === "number" ? value : value(f));
  }
  return data;
}

/** The reports a wheel is driven with. */
interface PidLayout {
  setEffect: Report;
  constant: Report;
  condition: Report;
  operation: Report;
  create: Report;
  load: Report;
  control: Report | undefined;
  gain: Report | undefined;
}

/**
 * Find the standard's reports in a device's descriptor by the fields they
 * hold: a rebuilt descriptor (Windows) has lost the collections that name
 * them. The layout, or the names of what is missing.
 */
function findLayout(device: HidDeviceLike): PidLayout | string[] {
  const outputs: Report[] = [];
  const features: Report[] = [];
  for (const c of device.collections ?? []) {
    // The standard nests every report in a collection of its own, so a
    // descriptor without any was rebuilt.
    const rebuilt = !c.children?.length;
    for (const r of c.outputReports ?? []) {
      outputs.push(layOut(r.reportId ?? 0, r.items ?? [], rebuilt));
    }
    for (const r of c.featureReports ?? []) {
      features.push(layOut(r.reportId ?? 0, r.items ?? [], rebuilt));
    }
  }
  const setEffect = outputs.find(
    (r) => has(r, DURATION) && [TYPE_CONSTANT, TYPE_DAMPER, TYPE_FRICTION].every((u) => has(r, u)),
  );
  const constant = outputs.find(
    (r) => !has(r, PERIOD) && r.fields.some((f) => f.usages[0] === MAGNITUDE && f.min < 0),
  );
  const condition = outputs.find((r) => has(r, POSITIVE_COEFFICIENT));
  const operation = outputs.find((r) => has(r, OP_START));
  const create = features.find((r) => has(r, TYPE_CONSTANT));
  const load = features.find((r) => has(r, LOAD_SUCCESS) && has(r, BLOCK_INDEX));
  if (setEffect && constant && condition && operation && create && load) {
    return {
      setEffect,
      constant,
      condition,
      operation,
      create,
      load,
      control: outputs.find((r) => has(r, DEVICE_RESET)),
      gain: outputs.find((r) => has(r, DEVICE_GAIN)),
    };
  }
  const found = { setEffect, constant, condition, operation, create, load };
  return Object.entries(found).flatMap(([name, r]) => (r ? [] : [name]));
}

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/**
 * Force-feedback sink for wheels that speak the USB standard: MOZA,
 * Simucube, Asetek, Cammus, VRS and others (`PID_WHEELS`). `connect()` from
 * a click handler, then `checkDirection()` with the hands off: until that
 * has seen the wheel turn, and `scaler.invert` agrees with it, `update()`
 * sends no force.
 *
 * `maxTorque` names the peak torque of a wheel that is not in the table; for
 * one that is it can only be raised. The wheel's rotation is set in its
 * maker's software: the standard has no report for it.
 */
export class PidWebHidSink extends WebHidSink {
  protected readonly family = "Standard USB";
  protected readonly guardProtocol = "pid";
  readonly canSetRotation = false;
  private model: PidWheelModel | undefined;
  private layout: PidLayout | undefined;
  private constantBlock = 0;
  private readonly conditionBlocks: Record<ConditionKind, number> = { friction: 0, damper: 0 };
  /** Whether the effects run; `stop()` ends them and the next force starts them again. */
  private playing = false;
  /** The `scaler.invert` with which a force to the right was seen to turn the wheel right. */
  private rightInvert: boolean | undefined;
  private refusalReason: string | undefined;

  constructor(options: WebHidSinkOptions = {}) {
    // A report waits for no reply here, so the host's step sets the pace.
    super({ minInterval: 1 / 300, ...options });
    this.torqueChanged();
  }

  get name(): string {
    return `${this.model?.name ?? "Wheel"} (USB standard, untested)`;
  }

  get wheel(): PidWheelModel | undefined {
    return this.model;
  }

  get peakTorque(): number {
    const own = this.torqueOverride;
    const listed = this.model?.peakTorque;
    if (listed === undefined) return own ?? UNKNOWN_PEAK_TORQUE;
    return Math.max(listed, own ?? 0);
  }

  override get awaitingDirection(): boolean {
    return this.rightInvert !== this.scaler.invert;
  }

  /** Why `checkDirection()` found this wheel unsafe to drive, if it did. */
  get refusal(): string | undefined {
    return this.refusalReason;
  }

  /**
   * On a low gain the wheel's own damping must not shrink with it: a
   * released wheel swings without it (docs/validation/ffb-hands-off.md).
   */
  protected override get columnGain(): number {
    return Math.max(this.scaler.gain, 0.5);
  }

  async connect(hid: HidLike | undefined = webHid()): Promise<void> {
    if (!hid) throw new Error("WebHID is not available in this browser (Chromium only)");
    // Joystick, game pad, multi-axis controller, and the simulation page.
    const chosen = await hid.requestDevice({
      filters: [
        { usagePage: 0x01, usage: 0x04 },
        { usagePage: 0x01, usage: 0x05 },
        { usagePage: 0x01, usage: 0x08 },
        { usagePage: 0x02 },
      ],
    });
    const first = chosen[0];
    if (!first) throw new Error("no device chosen");
    const siblings = (await hid.getDevices()).filter(
      (d) => d.vendorId === first.vendorId && d.productId === first.productId,
    );
    const usable = [...chosen, ...siblings].find((d) => !Array.isArray(findLayout(d)));
    await this.attach(usable ?? first);
  }

  protected identify(device: HidDeviceLike): void {
    const { vendorId, productId, productName } = device;
    this.model = pidWheel(vendorId, productId) ?? {
      vendorId,
      productId,
      name: productName || "Unknown wheel",
      peakTorque: this.torqueOverride ?? UNKNOWN_PEAK_TORQUE,
      torqueCap: UNTESTED_TORQUE_CAP,
    };
    this.layout = undefined;
    this.playing = false;
    this.constantBlock = this.conditionBlocks.friction = this.conditionBlocks.damper = 0;
    this.rightInvert = undefined;
    this.refusalReason = undefined;
  }

  protected describe(): string {
    const { vendorId, productId, name } = this.model!;
    return `pid (${pidWheel(vendorId, productId) ? name : "wheel not in the table"})`;
  }

  protected async setUp(): Promise<string | undefined> {
    const device = this.device!;
    const layout = findLayout(device);
    if (Array.isArray(layout)) {
      return `this device does not offer the USB standard for force feedback (missing: ${layout.join(", ")})`;
    }
    if (!device.sendFeatureReport || !device.receiveFeatureReport) {
      return "this browser cannot send feature reports";
    }
    this.layout = layout;
    if (layout.control) {
      await this.send(layout.control.id, encode(layout.control, [DEVICE_RESET], []));
      await sleep(RESET_TIME);
      await this.send(layout.control.id, encode(layout.control, [ENABLE_ACTUATORS], []));
    }
    if (layout.gain) {
      await this.send(layout.gain.id, encode(layout.gain, [], [[DEVICE_GAIN, full]]));
    }
    for (const kind of ["damper", "friction"] as const) {
      const type = kind === "damper" ? TYPE_DAMPER : TYPE_FRICTION;
      const block = await this.createEffect(type);
      if (block === undefined) return `the wheel did not accept a ${kind} effect`;
      this.conditionBlocks[kind] = block;
      await this.setCondition(kind, 0, 0);
      await this.operate(block, OP_START);
    }
    this.lastColumn = COLUMN_OFF;
    const block = await this.createEffect(TYPE_CONSTANT);
    if (block === undefined) return "the wheel did not accept a constant-force effect";
    this.constantBlock = block;
    await this.sendForce(0);
    await this.operate(block, OP_START);
    this.playing = true;
    return undefined;
  }

  /** Have the wheel make an effect that plays until stopped; its block, if it did. */
  private async createEffect(type: number): Promise<number | undefined> {
    const { create, load, setEffect } = this.layout!;
    const device = this.device!;
    const request = encode(create, [type], []);
    this.record(`-> feature ${create.id.toString(16)} ${hex(request)}`);
    await device.sendFeatureReport!(create.id, request);
    const block = load.fields.find((f) => f.usages[0] === BLOCK_INDEX)!;
    const status = load.fields.find((f) => f.usages.includes(LOAD_SUCCESS))!;
    const success = status.array ? status.min + status.usages.indexOf(LOAD_SUCCESS) : 1;
    const taken = [this.constantBlock, ...Object.values(this.conditionBlocks)];
    for (let i = 0; i < LOAD_TRIES; i++) {
      const view = await device.receiveFeatureReport!(load.id);
      const whole = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      this.record(`<- feature ${load.id.toString(16)} ${hex(whole)}`);
      const data = load.id === 0 ? whole : whole.subarray(1);
      const index = read(data, block);
      // An index already in use is the answer to the effect before.
      if (index > 0 && !taken.includes(index) && read(data, status) === success) {
        await this.send(
          setEffect.id,
          encode(
            setEffect,
            [type],
            [
              [BLOCK_INDEX, index],
              [DURATION, none],
              [EFFECT_GAIN, full],
              [TRIGGER_BUTTON, none],
              [AXIS_X, 1],
              [DIRECTION_ENABLE, 1],
              // 90° of the full circle, along the wheel's axis.
              [FIRST_ANGLE, (f) => Math.round(f.min + (f.max - f.min) / 4)],
            ],
          ),
        );
        return index;
      }
      await sleep(LOAD_INTERVAL);
    }
    return undefined;
  }

  private async operate(block: number, operation: number): Promise<void> {
    const r = this.layout!.operation;
    await this.send(
      r.id,
      encode(
        r,
        [operation],
        [
          [BLOCK_INDEX, block],
          [LOOP_COUNT, 1],
        ],
      ),
    );
  }

  private forceReport(out: number): GuardReport {
    const r = this.layout!.constant;
    const data = encode(
      r,
      [],
      [
        [BLOCK_INDEX, this.constantBlock],
        [MAGNITUDE, share(Math.max(-1, Math.min(1, out)))],
      ],
    );
    return { reportId: r.id, data };
  }

  protected zeroReport(): GuardReport {
    return this.forceReport(0);
  }

  protected async sendForce(out: number): Promise<boolean> {
    if (!this.layout) return false;
    const { reportId, data } = this.forceReport(out);
    const reports: Promise<void>[] = [];
    // Handed over together, without waiting in between, so that the reports
    // of a `stop()` can only come before all of them or after.
    if (!this.playing && out !== 0) {
      this.playing = true;
      reports.push(...this.operateAll(OP_START));
    }
    reports.push(this.send(reportId, data));
    await Promise.all(reports);
    return true;
  }

  /** Start or stop every effect, the damper and friction first. */
  private operateAll(operation: number): Promise<void>[] {
    const { damper, friction } = this.conditionBlocks;
    return [damper, friction, this.constantBlock].map((block) => this.operate(block, operation));
  }

  protected get hasConditions(): boolean {
    return this.layout !== undefined;
  }

  protected async setCondition(
    kind: ConditionKind,
    coefficient: number,
    saturation: number,
  ): Promise<void> {
    if (!this.layout) return;
    const r = this.layout.condition;
    await this.send(
      r.id,
      encode(
        r,
        [],
        [
          [BLOCK_INDEX, this.conditionBlocks[kind]],
          [POSITIVE_COEFFICIENT, share(coefficient)],
          [NEGATIVE_COEFFICIENT, share(coefficient)],
          [POSITIVE_SATURATION, share(saturation)],
          [NEGATIVE_SATURATION, share(saturation)],
        ],
      ),
    );
  }

  protected async writeRotation(): Promise<void> {}

  protected async stopEffects(): Promise<void> {
    if (!this.layout || this.constantBlock === 0) return;
    this.playing = false;
    // Together, as in `sendForce`.
    await Promise.all([this.sendForce(0), ...this.operateAll(OP_STOP)]);
  }

  /**
   * As on every wheel, and what lets a force through on this one. While the
   * rim still coasts it also turns the damper on: one that speeds the rim
   * up, instead of slowing it, has its sign the wrong way round, and the
   * wheel stays without force (`refusal`).
   */
  override async checkDirection(
    readAngleDeg: () => number,
    o: { torque?: number; seconds?: number; turnDeg?: number } = {},
  ): Promise<"right" | "left" | "none"> {
    this.rightInvert = undefined;
    this.refusalReason = undefined;
    const way = await super.checkDirection(readAngleDeg, o);
    if (way === "none") return way;
    if (await this.damperPushes(readAngleDeg)) {
      this.refusalReason = "the wheel's damper pushes it along instead of slowing it";
      this.record(`   no force: ${this.refusalReason}`);
    } else {
      this.rightInvert = way === "right" ? this.scaler.invert : !this.scaler.invert;
    }
    return way;
  }

  private async damperPushes(readAngleDeg: () => number): Promise<boolean> {
    const now = () => performance.now() / 1000;
    this.measuring = true;
    try {
      const speed = async (seconds: number): Promise<number> => {
        const a = readAngleDeg();
        const t = now();
        await sleep(seconds);
        return Math.abs(readAngleDeg() - a) / Math.max(now() - t, 1e-3);
      };
      const before = await speed(0.03);
      await this.setCondition("damper", 1, PULSE_TORQUE / this.peakTorque);
      for (let i = 0; i < 10; i++) {
        if ((await speed(0.03)) > 1.3 * before + 30) return true;
      }
      return false;
    } finally {
      await this.setCondition("damper", 0, 0);
      this.lastColumn = COLUMN_OFF;
      this.measuring = false;
    }
  }
}
