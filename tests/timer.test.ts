// tests/timer.test.ts — Task 9: timestamp logic thuần (không đếm tick),
// trần 24h dựng bằng seed, format MM:SS.cs / HH:MM:SS.cs + nhãn tab.

import { describe, expect, it } from "vitest";
import {
  TIMER_MAX_MS,
  createTimerState,
  elapsedAt,
  formatTimerMain,
  formatTimerTab,
  isTimerCapped,
  resetTimer,
  settleTimerAtCap,
  timerActionLabel,
  timerTabLabel,
  toggleTimer,
} from "../src/timer";

describe("timer timestamp logic", () => {
  it("elapsed tính từ startedAt, không phụ thuộc số lần đọc (không đếm tick)", () => {
    const state = createTimerState();
    toggleTimer(state, 10_000); // Start
    expect(elapsedAt(state, 10_000)).toBe(0);
    expect(elapsedAt(state, 71_000)).toBe(61_000);
    // Đọc lại nhiều lần không cộng dồn.
    expect(elapsedAt(state, 71_000)).toBe(61_000);
    expect(elapsedAt(state, 72_500)).toBe(62_500);
  });

  it("Pause đóng băng số, Resume chạy tiếp từ số tích luỹ (không xoá)", () => {
    const state = createTimerState();
    toggleTimer(state, 0);
    toggleTimer(state, 30_000); // Pause ở 30s
    expect(state.accumulatedMs).toBe(30_000);
    expect(elapsedAt(state, 999_000)).toBe(30_000);
    toggleTimer(state, 100_000); // Resume
    expect(elapsedAt(state, 105_000)).toBe(35_000);
  });

  it("Reset về 0 và không tự chạy", () => {
    const state = createTimerState();
    toggleTimer(state, 0);
    resetTimer(state);
    expect(elapsedAt(state, 50_000)).toBe(0);
    expect(state.startedAt).toBeNull();
  });

  it("chạm trần 24h: tự dừng, giữ số, nút thành Reset, toggle no-op", () => {
    const state = createTimerState(TIMER_MAX_MS - 1_000);
    toggleTimer(state, 0);
    expect(isTimerCapped(state, 2_000)).toBe(true);
    expect(elapsedAt(state, 60_000)).toBe(TIMER_MAX_MS);
    expect(timerActionLabel(state, 60_000)).toBe("Reset");
    expect(settleTimerAtCap(state, 60_000)).toBe(true);
    expect(state.startedAt).toBeNull();
    expect(state.accumulatedMs).toBe(TIMER_MAX_MS);
    toggleTimer(state, 100_000); // no-op ở trần
    expect(state.startedAt).toBeNull();
    expect(elapsedAt(state, 200_000)).toBe(TIMER_MAX_MS);
  });

  it("nhãn nút theo state: Start -> Pause -> Resume", () => {
    const state = createTimerState();
    expect(timerActionLabel(state, 0)).toBe("Start");
    toggleTimer(state, 1_000);
    expect(timerActionLabel(state, 2_000)).toBe("Pause");
    toggleTimer(state, 5_000);
    expect(timerActionLabel(state, 9_000)).toBe("Resume");
  });
});

describe("timer formatting", () => {
  it("MM:SS.cs dưới 1 giờ, tabular-ready", () => {
    expect(formatTimerMain(0)).toBe("00:00.00");
    expect(formatTimerMain(61_500)).toBe("01:01.50");
    expect(formatTimerMain(59_990)).toBe("00:59.99");
  });

  it("HH:MM:SS.cs từ 1 giờ", () => {
    expect(formatTimerMain(3_600_000)).toBe("01:00:00.00");
    expect(formatTimerMain(3_661_230)).toBe("01:01:01.23");
  });

  it("state trần dựng bằng seed: 23:59:59.99 và 24:00:00.00 khi clamp", () => {
    const almostCap = TIMER_MAX_MS - 10;
    expect(formatTimerMain(almostCap)).toBe("23:59:59.99");
    expect(formatTimerMain(TIMER_MAX_MS)).toBe("24:00:00.00");
    expect(formatTimerMain(TIMER_MAX_MS + 60_000)).toBe("24:00:00.00");
    expect(formatTimerMain(-5)).toBe("00:00.00");
  });

  it("nhãn tab theo D1: bỏ centisecond, giờ không pad (H:MM:SS), 0 thì chỉ 'Timer'", () => {
    const state = createTimerState();
    expect(timerTabLabel(state, 0)).toBe("Timer");
    expect(formatTimerTab(61_500)).toBe("01:01");
    expect(formatTimerTab(3_600_000)).toBe("1:00:00");
    expect(formatTimerTab(36_000_000)).toBe("10:00:00");
    toggleTimer(state, 0);
    expect(timerTabLabel(state, 61_500)).toBe("Timer 01:01");
    expect(timerTabLabel(state, 3_600_000)).toBe("Timer 1:00:00");
  });
});
