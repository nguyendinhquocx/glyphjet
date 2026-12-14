// timer.ts — logic bấm giờ thuần theo timestamp (SPEC đợt 2 Task 9).
// elapsed = accumulated + (now - startedAt) khi chạy; cấm đếm tick.
// Trần 24h: chạm trần tự dừng, giữ số; nút thành Reset.

export const TIMER_MAX_MS = 24 * 60 * 60 * 1000;

export interface TimerState {
  accumulatedMs: number;
  /** Epoch ms lúc bắt đầu chạy, null khi đang dừng. */
  startedAt: number | null;
}

export function createTimerState(accumulatedMs = 0): TimerState {
  return { accumulatedMs: clampElapsed(accumulatedMs), startedAt: null };
}

export function isTimerRunning(state: TimerState): boolean {
  return state.startedAt !== null;
}

export function clampElapsed(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.min(ms, TIMER_MAX_MS);
}

/** Số hiển thị tại thời điểm now (ms epoch). Đã clamp trần 24h. */
export function elapsedAt(state: TimerState, now: number): number {
  const raw = state.accumulatedMs + (state.startedAt !== null ? now - state.startedAt : 0);
  return clampElapsed(raw);
}

export function isTimerCapped(state: TimerState, now: number): boolean {
  return elapsedAt(state, now) >= TIMER_MAX_MS;
}

/** Nếu đang chạy và đã chạm trần: đóng băng accumulated ở trần, dừng. Trả true nếu vừa chạm. */
export function settleTimerAtCap(state: TimerState, now: number): boolean {
  if (state.startedAt === null || elapsedAt(state, now) < TIMER_MAX_MS) return false;
  state.accumulatedMs = TIMER_MAX_MS;
  state.startedAt = null;
  return true;
}

/** Start / Pause / Resume. Ở trần thì no-op (nút lúc đó là Reset, không phải nút này). */
export function toggleTimer(state: TimerState, now: number): void {
  if (state.startedAt !== null) {
    state.accumulatedMs = elapsedAt(state, now);
    state.startedAt = null;
    return;
  }
  if (state.accumulatedMs >= TIMER_MAX_MS) return;
  state.startedAt = now;
}

export function resetTimer(state: TimerState): void {
  state.accumulatedMs = 0;
  state.startedAt = null;
}

export type TimerActionLabel = "Start" | "Pause" | "Resume" | "Reset";

/** Nhãn nút theo state: chưa chạy Start · đang chạy Pause · dừng giữ số Resume · trần Reset. */
export function timerActionLabel(state: TimerState, now: number): TimerActionLabel {
  if (isTimerCapped(state, now)) return "Reset";
  if (state.startedAt !== null) return "Pause";
  return state.accumulatedMs > 0 ? "Resume" : "Start";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

interface TimeParts {
  hours: number;
  minutes: number;
  seconds: number;
  centiseconds: number;
}

function timeParts(ms: number): TimeParts {
  const clamped = clampElapsed(Math.floor(ms));
  return {
    hours: Math.floor(clamped / 3_600_000),
    minutes: Math.floor(clamped / 60_000) % 60,
    seconds: Math.floor(clamped / 1_000) % 60,
    centiseconds: Math.floor((clamped % 1_000) / 10),
  };
}

/** Số chính: MM:SS.cs, ≥1h thêm giờ HH:MM:SS.cs. */
export function formatTimerMain(ms: number): string {
  const p = timeParts(ms);
  const body = `${pad2(p.minutes)}:${pad2(p.seconds)}.${pad2(p.centiseconds)}`;
  return p.hours > 0 ? `${pad2(p.hours)}:${body}` : body;
}

/** Nhãn tab Timer theo D1: MM:SS, ≥1h là H:MM:SS (giờ KHÔNG pad số) —
 * khác số chính HH:MM:SS.cs ở chỗ pad giờ. */
export function formatTimerTab(ms: number): string {
  const p = timeParts(ms);
  const body = `${pad2(p.minutes)}:${pad2(p.seconds)}`;
  return p.hours > 0 ? `${p.hours}:${body}` : body;
}

/** Nhãn đầy đủ trên thanh view: "Timer" khi 0, "Timer MM:SS" khi đã có số (D1). */
export function timerTabLabel(state: TimerState, now: number): string {
  const elapsed = elapsedAt(state, now);
  return elapsed > 0 ? `Timer ${formatTimerTab(elapsed)}` : "Timer";
}
