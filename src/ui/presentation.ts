import { effectPlayer } from "../audio/effects";
import { formatClock } from "../domain/math";
import {
  EXPORT_H,
  EXPORT_W,
  type Settings,
  type Project,
} from "../domain/types";
import { renderFrame } from "../render/render-frame";
import { h } from "./dom";
import { icon } from "./icons";

export type PresentationOptions = {
  project: Project;
  settings: Settings;
};

/**
 * 상영 모드: 편집 도구를 모두 숨기고 16:9 무대만 크게 보여 주는 전체 화면 다이얼로그.
 * 클릭 직후 자동 재생하며 일시정지·처음으로·반복·진행 막대·키보드 조작을 지원한다.
 */
export function openPresentationDialog(opts: PresentationOptions): void {
  const project = opts.project;
  const settings = opts.settings;
  const duration = project.durationSec;

  const canvas = h("canvas", {
    id: "presentation-canvas",
    class: "presentation-canvas",
    width: String(EXPORT_W),
    height: String(EXPORT_H),
    role: "img",
    "aria-label": `‘${project.title}’ 공연 상영 화면. 전체 ${duration}초.`,
  }) as HTMLCanvasElement;
  const ctx = canvas.getContext("2d");

  const playIcon = h("span", { class: "presentation-play-icon", "aria-hidden": "true" }, icon("pause", 20));
  const playLabel = h("span", {}, "일시정지");
  const playBtn = h(
    "button",
    {
      type: "button",
      id: "presentation-play",
      class: "btn btn-accent presentation-btn",
      "aria-label": "공연 일시정지",
      onclick: () => togglePlay(),
    },
    playIcon,
    playLabel,
  );
  const restartBtn = h(
    "button",
    {
      type: "button",
      id: "presentation-restart",
      class: "btn presentation-ghost-btn",
      "aria-label": "처음으로",
      onclick: () => restart(),
    },
    icon("skipStart", 18),
    "처음으로",
  );
  const timeEl = h("span", { class: "presentation-time", id: "presentation-time" }, `${formatClock(0, 1)} / ${formatClock(duration, 1)}`);
  const scrubber = h("input", {
    type: "range",
    id: "presentation-scrubber",
    class: "presentation-scrubber",
    min: "0",
    max: String(duration),
    step: "0.1",
    value: "0",
    "aria-label": "공연 재생 위치",
    "aria-valuetext": `0.0초, 전체 ${duration}초`,
    oninput: (event: Event) => {
      const value = Number((event.target as HTMLInputElement).value);
      seek(value);
    },
  }) as HTMLInputElement;
  const loopCheckbox = h("input", {
    type: "checkbox",
    id: "presentation-loop",
    onchange: () => undefined,
  }) as HTMLInputElement;
  const closeBtn = h(
    "button",
    {
      type: "button",
      id: "presentation-close",
      class: "btn presentation-ghost-btn",
      "aria-label": "상영 모드 닫기",
      onclick: () => close(),
    },
    icon("close", 18),
    "닫기",
  );
  const liveEl = h("div", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  const content = h(
    "div",
    { class: "presentation-shell" },
    h(
      "header",
      { class: "presentation-top" },
      h(
        "div",
        { class: "presentation-heading" },
        h("span", { class: "presentation-kicker" }, "상영 모드"),
        h("h1", { id: "presentation-title" }, project.title),
      ),
      h("span", { class: "presentation-meta" }, `${duration}초 · 그림자 인형극 스튜디오`),
    ),
    h("div", { class: "presentation-stage" }, canvas),
    h(
      "footer",
      { class: "presentation-controls", role: "group", "aria-label": "상영 조작" },
      playBtn,
      restartBtn,
      timeEl,
      scrubber,
      h(
        "label",
        { class: "presentation-loop", for: "presentation-loop" },
        loopCheckbox,
        h("span", {}, "반복 재생"),
      ),
      closeBtn,
    ),
    liveEl,
  );

  const dialog = h(
    "dialog",
    {
      class: "presentation-dialog",
      "aria-labelledby": "presentation-title",
      "aria-modal": "true",
    },
    content,
  );
  document.body.appendChild(dialog);

  let playing = false;
  let disposed = false;
  let rafId = 0;
  let startPerf = 0;
  let startTime = 0;
  let currentTime = 0;
  let session = 0;
  let lastUiUpdate = 0;

  function announce(message: string): void {
    liveEl.textContent = "";
    window.setTimeout(() => {
      if (!disposed) liveEl.textContent = message;
    }, 30);
  }

  function paint(time: number): void {
    if (!ctx) return;
    renderFrame(project, Math.max(0, Math.min(duration, time)), ctx, {
      edit: false,
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
    });
  }

  function updateUi(): void {
    const atEnd = !playing && currentTime >= duration - 0.02;
    const label = playing ? "일시정지" : atEnd ? "다시 재생" : "재생";
    playIcon.replaceChildren(icon(playing ? "pause" : "play", 20));
    playLabel.textContent = label;
    playBtn.setAttribute("aria-label", playing ? "공연 일시정지" : atEnd ? "처음부터 다시 재생" : "공연 계속 재생");
    timeEl.textContent = `${formatClock(currentTime, 1)} / ${formatClock(duration, 1)}`;
    const value = currentTime.toFixed(1);
    if (scrubber.value !== value) scrubber.value = Number(value) > duration ? String(duration) : value;
    scrubber.setAttribute("aria-valuetext", `${currentTime.toFixed(1)}초, 전체 ${duration}초`);
  }

  function stopLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function tick(now: number, activeSession: number): void {
    if (disposed || activeSession !== session) return;
    const elapsed = (now - startPerf) / 1000;
    const t = startTime + elapsed;
    if (t >= duration) {
      paint(duration);
      currentTime = duration;
      if (loopCheckbox.checked) {
        playing = true;
        startTime = 0;
        startPerf = performance.now();
        currentTime = 0;
        effectPlayer.start(project.effects, {
          enabled: project.soundEnabled,
          volume: settings.volume,
          fromTimeSec: 0,
          speed: 1,
        });
        session += 1;
        const nextSession = session;
        updateUi();
        rafId = requestAnimationFrame((next) => tick(next, nextSession));
        return;
      }
      playing = false;
      effectPlayer.stop();
      updateUi();
      announce("공연 상영이 끝났어요. ‘다시 재생’을 누르면 처음부터 다시 볼 수 있어요.");
      return;
    }
    currentTime = t;
    paint(t);
    if (now - lastUiUpdate >= 80) {
      lastUiUpdate = now;
      updateUi();
    }
    rafId = requestAnimationFrame((next) => tick(next, activeSession));
  }

  function playFrom(time: number): void {
    const start = time >= duration - 0.02 ? 0 : Math.max(0, Math.min(duration, time));
    stopLoop();
    playing = true;
    session += 1;
    const activeSession = session;
    startTime = start;
    currentTime = start;
    startPerf = performance.now();
    lastUiUpdate = 0;
    effectPlayer.start(project.effects, {
      enabled: project.soundEnabled,
      volume: settings.volume,
      fromTimeSec: start,
      speed: 1,
    });
    paint(start);
    updateUi();
    rafId = requestAnimationFrame((now) => tick(now, activeSession));
  }

  function pause(): void {
    if (!playing) return;
    stopLoop();
    session += 1;
    playing = false;
    effectPlayer.stop();
    updateUi();
  }

  function togglePlay(): void {
    if (playing) pause();
    else playFrom(currentTime >= duration - 0.02 ? 0 : currentTime);
  }

  function seek(time: number): void {
    const wasPlaying = playing;
    stopLoop();
    session += 1;
    effectPlayer.stop();
    currentTime = Math.max(0, Math.min(duration, time));
    paint(currentTime);
    updateUi();
    if (wasPlaying) playFrom(currentTime);
  }

  function restart(): void {
    const wasPlaying = playing;
    stopLoop();
    session += 1;
    effectPlayer.stop();
    playing = false;
    currentTime = 0;
    paint(0);
    updateUi();
    if (wasPlaying) playFrom(0);
    announce("공연을 처음부터 다시 시작할 준비를 했어요.");
  }

  function close(): void {
    if (dialog.open) dialog.close();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!dialog.open) return;
    if (event.key === " " || event.code === "Space") {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) togglePlay();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 5 : 1);
      seek(currentTime + delta);
    } else if (event.key === "r" || event.key === "R") {
      event.preventDefault();
      event.stopPropagation();
      restart();
    }
  }

  function cleanup(): void {
    if (disposed) return;
    disposed = true;
    stopLoop();
    session += 1;
    effectPlayer.stop();
    document.documentElement.classList.remove("presentation-open");
    document.removeEventListener("keydown", onKeyDown, true);
    dialog.remove();
  }

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("close", cleanup);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  document.addEventListener("keydown", onKeyDown, true);

  document.documentElement.classList.add("presentation-open");
  dialog.showModal();
  playFrom(0);
  queueMicrotask(() => {
    if (dialog.open) playBtn.focus({ preventScroll: true });
  });
}
