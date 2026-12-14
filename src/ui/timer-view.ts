// ui/timer-view.ts — Timer full-view (SPEC đợt 2 Task 9): không ô search,
// số to tabular-nums, nút Start/Pause/Resume/Reset, segmented pin
// "Open in Timer" đặt giá trị tuyệt đối, một dòng hint nhìn thấy.
//
// Cập nhật tick: main chỉ sửa text qua updateTimerView (không re-render)
// để nút đang focus không bị hủy giữa chừng.

export interface TimerViewElements {
  root: HTMLElement;
}

export function renderTimerView(options: {
  timeText: string;
  actionLabel: string;
  pinOnOpen: boolean;
  onToggleRun: () => void;
  onPinChange: (pin: boolean) => void;
}): TimerViewElements {
  const root = document.createElement("section");
  root.className = "i-timer-view";
  root.setAttribute("aria-label", "Timer");

  const time = document.createElement("div");
  time.className = "i-timer-time" + (options.timeText.length > 8 ? " is-long" : "");
  time.textContent = options.timeText;
  root.appendChild(time);

  const action = document.createElement("button");
  action.type = "button";
  action.className = "i-timer-btn";
  action.dataset.navZone = "timer";
  action.dataset.timerZone = "run";
  action.textContent = options.actionLabel;
  action.setAttribute("aria-label", options.actionLabel);
  action.addEventListener("click", () => options.onToggleRun());
  root.appendChild(action);

  const pinRow = document.createElement("div");
  pinRow.className = "i-timer-pin-row";
  const pinLabel = document.createElement("span");
  pinLabel.className = "i-timer-pin-label";
  pinLabel.textContent = "Open in Timer";
  pinRow.appendChild(pinLabel);

  const segmented = document.createElement("div");
  segmented.className = "i-segmented";
  segmented.setAttribute("role", "group");
  segmented.setAttribute("aria-label", "Open in Timer");
  for (const value of [true, false] as const) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "i-segmented-btn" + (options.pinOnOpen === value ? " i-segmented-btn-active" : "");
    btn.dataset.navZone = "timer";
    btn.dataset.timerZone = "pin";
    btn.dataset.pin = String(value);
    btn.textContent = value ? "On" : "Off";
    btn.setAttribute("aria-pressed", String(options.pinOnOpen === value));
    btn.setAttribute("aria-label", value ? "Open in Timer: On" : "Open in Timer: Off");
    btn.addEventListener("click", () => options.onPinChange(value));
    segmented.appendChild(btn);
  }
  pinRow.appendChild(segmented);
  root.appendChild(pinRow);

  const hint = document.createElement("p");
  hint.className = "i-timer-hint";
  hint.textContent = "Space to run/pause · Delete to reset";
  root.appendChild(hint);

  return { root };
}

/** Sửa text/aria tại chỗ — tuyệt đối không thay nút (focus phải sống sót). */
export function updateTimerView(options: {
  timeText: string;
  actionLabel: string;
  pinOnOpen: boolean;
}): void {
  const time = document.querySelector<HTMLElement>(".i-timer-time");
  if (time) {
    if (time.textContent !== options.timeText) time.textContent = options.timeText;
    time.classList.toggle("is-long", options.timeText.length > 8);
  }
  const action = document.querySelector<HTMLButtonElement>(".i-timer-btn");
  if (action && action.textContent !== options.actionLabel) {
    action.textContent = options.actionLabel;
    action.setAttribute("aria-label", options.actionLabel);
  }
  document.querySelectorAll<HTMLButtonElement>(".i-segmented-btn").forEach((btn) => {
    const active = btn.dataset.pin === String(options.pinOnOpen);
    btn.classList.toggle("i-segmented-btn-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

export function focusTimerActionButton(): void {
  document.querySelector<HTMLElement>(".i-timer-btn")?.focus({ preventScroll: true });
}
