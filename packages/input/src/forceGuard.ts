/**
 * The page's side of the freeze guard (ADR-0052). A wheel can keep playing
 * the last force it was sent, and a page that hangs can not send a zero. So a
 * worker holds its own handle to the wheel and a ready-made zero-force
 * report, listens to a heartbeat from the page, and sends that report when
 * the beat stops. The worker's side is `serveForceGuard`, in
 * `@skidpad/input/force-guard`.
 */

/** A `Worker` running `@skidpad/input/force-guard`, or anything shaped like one. */
export interface ForceGuardPort {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  terminate?(): void;
}

/** An output report, ready to send. */
export interface GuardReport {
  reportId: number;
  data: Uint8Array;
}

/** How a wheel is spoken to, which decides how the worker finds and tests it. */
export type GuardProtocol = "hidpp" | "classic" | "pid";

/** Page to worker. */
export type GuardRequest =
  | {
      type: "arm";
      vendorId: number;
      productId: number;
      protocol: GuardProtocol;
      /** Beat silence after which the force is zeroed, s. */
      timeout: number;
      zero: GuardReport;
    }
  /** The report to send from now on (the effect moved to another slot). */
  | { type: "zero"; zero: GuardReport }
  | { type: "beat" }
  /**
   * Whether the page is hidden, and the guard with it off duty: a browser
   * slows a hidden page's timers to about one a second, and the beat with
   * them, while the sink has already zeroed the force.
   */
  | { type: "hidden"; hidden: boolean };

/** Worker to page. */
export type GuardReply =
  /** The answer to `arm`: whether the wheel took a zero from the worker. */
  | { type: "armed"; ok: boolean; reason?: string }
  /** The beat stopped and the worker sent zero; `ok` is false when it could not. */
  | { type: "stalled"; ok: boolean; reason?: string };

export type ForceGuardState = "off" | "on" | "failed";

/**
 * Beat silence taken as a hung page, s. Longer than the frames a loading
 * scene drops, and short enough that a hand holding the wheel barely moves.
 * This project's own choice.
 */
export const GUARD_TIMEOUT = 0.15;
const BEAT_INTERVAL = 0.04;
/** How long to wait for the worker to load, open the wheel and hear from it, s. */
const ARM_TIMEOUT = 2;

export class ForceGuard {
  private stateValue: ForceGuardState = "off";
  private reasonValue: string | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private armed: ((reply: { ok: boolean; reason?: string }) => void) | undefined;

  constructor(
    private readonly port: ForceGuardPort,
    /** The worker cut the force (or could not); called once the page runs again. */
    private readonly onStall: (ok: boolean, reason?: string) => void = () => {},
  ) {
    port.addEventListener("message", (e) => this.receive(e.data as GuardReply));
    port.addEventListener("error", () => this.fail("its worker did not run"));
  }

  get state(): ForceGuardState {
    return this.stateValue;
  }

  /** Why the guard is not on, when it failed. */
  get reason(): string | undefined {
    return this.reasonValue;
  }

  /**
   * Have the worker open the wheel and prove it can zero it. Send it only
   * while no force plays. False, with `reason`, when it can not.
   */
  async arm(
    device: { vendorId: number; productId: number },
    protocol: GuardProtocol,
    zero: GuardReport,
  ): Promise<boolean> {
    const { vendorId, productId } = device;
    const reply = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      const timer = setTimeout(
        () => resolve({ ok: false, reason: "its worker did not answer" }),
        ARM_TIMEOUT * 1000,
      );
      this.armed = (r) => {
        clearTimeout(timer);
        resolve(r);
      };
      this.post({ type: "arm", vendorId, productId, protocol, timeout: GUARD_TIMEOUT, zero });
    });
    this.armed = undefined;
    if (!reply.ok) {
      this.fail(reply.reason ?? "unknown");
      return false;
    }
    this.stateValue = "on";
    const doc = (globalThis as { document?: EventTarget }).document;
    doc?.addEventListener("visibilitychange", this.onVisibility);
    this.onVisibility();
    this.beat = setInterval(() => this.post({ type: "beat" }), BEAT_INTERVAL * 1000);
    this.post({ type: "beat" });
    return true;
  }

  /** The report that zeroes the force from now on. */
  setZero(zero: GuardReport): void {
    this.post({ type: "zero", zero });
  }

  private readonly onVisibility = (): void => {
    const doc = (globalThis as { document?: { visibilityState?: string } }).document;
    this.post({ type: "hidden", hidden: doc?.visibilityState === "hidden" });
  };

  /** Stop the worker, which lets go of the wheel. Zero the force first. */
  stop(): void {
    if (this.beat !== undefined) clearInterval(this.beat);
    this.beat = undefined;
    const doc = (globalThis as { document?: EventTarget }).document;
    doc?.removeEventListener("visibilitychange", this.onVisibility);
    this.stateValue = "off";
    this.port.terminate?.();
  }

  private post(message: GuardRequest): void {
    this.port.postMessage(message);
  }

  private fail(reason: string): void {
    if (this.armed) {
      this.armed({ ok: false, reason });
      return;
    }
    this.stop();
    this.stateValue = "failed";
    this.reasonValue = reason;
  }

  private receive(reply: GuardReply): void {
    if (reply.type === "armed") {
      this.armed?.(reply);
    } else if (reply.type === "stalled") {
      // One that could not send the zero is no guard at all.
      if (!reply.ok) this.fail(reply.reason ?? "it could not reach the wheel");
      this.onStall(reply.ok, reply.reason);
    }
  }
}
