import { effectPlayer } from "../audio/effects";
import type { NarrationPlaybackItem } from "../audio/narration";
import { clamp } from "../domain/math";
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

export type PresentationItem = { project: Project; label?: string; narration?: NarrationPlaybackItem[] };

export type PresentationOptions = {
  project: Project;
  settings: Settings;
  /** 여러 공연을 이어서 상영하는 플레이리스트 (없으면 단일 공연) */
  items?: PresentationItem[];
  startIndex?: number;
};

/**
 * 상영 모드: 편집 도구를 모두 숨기고 16:9 무대만 크게 보여 주는 전체 화면 다이얼로그.
 * 클릭 직후 자동 재생하며 일시정지·처음으로·반복·진행 막대·키보드 조작을 지원한다.
 * 플레이리스트가 있으면 이전/다음 공연과 자동 다음 공연 안내, 박수 소리를 제공한다.
 */
export function openPresentationDialog(opts: PresentationOptions): void {
  const settings = opts.settings;
  const playlist: PresentationItem[] = opts.items && opts.items.length > 0 ? opts.items : [{ project: opts.project }];
  let index = clamp(Math.round(opts.startIndex ?? 0), 0, playlist.length - 1);
  let project: Project = playlist[index].project;
  let duration = project.durationSec;
  const isPlaylist = playlist.length > 1;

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
  const prevBtn = isPlaylist
    ? h(
        "button",
        {
          type: "button",
          id: "presentation-prev",
          class: "btn presentation-ghost-btn",
          "aria-label": "이전 공연",
          onclick: () => {
            if (index > 0) loadItem(index - 1);
          },
        },
        icon("back", 17),
        "이전",
      )
    : null;
  const nextBtn = isPlaylist
    ? h(
        "button",
        {
          type: "button",
          id: "presentation-next",
          class: "btn presentation-ghost-btn",
          "aria-label": "다음 공연",
          onclick: () => {
            if (index < playlist.length - 1) loadItem(index + 1);
          },
        },
        "다음",
        icon("stepForward", 17),
      )
    : null;
  const applauseBtn = h(
    "button",
    {
      type: "button",
      id: "presentation-applause",
      class: "btn presentation-ghost-btn",
      "aria-label": "박수 소리 내기",
      title: "관객 박수 소리를 냅니다",
      onclick: () => {
        if (!effectPlayer.applause(settings.volume)) announce("이 브라우저에서는 박수 소리를 낼 수 없어요.");
      },
    },
    "박수",
  );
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
  const titleEl = h("h1", { id: "presentation-title" }, project.title);
  const indexEl = h("span", { class: "presentation-index", id: "presentation-index", hidden: !isPlaylist });
  const metaEl = h("span", { class: "presentation-meta", id: "presentation-meta" }, `${duration}초 · 그림자 인형극 스튜디오`);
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
        indexEl,
        titleEl,
      ),
      metaEl,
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
      prevBtn,
      nextBtn,
      applauseBtn,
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
  let nextItemTimer = 0;

  function announce(message: string): void {
    liveEl.textContent = "";
    window.setTimeout(() => {
      if (!disposed) liveEl.textContent = message;
    }, 30);
  }

  function clearNextTimer(): void {
    if (nextItemTimer) {
      window.clearTimeout(nextItemTimer);
      nextItemTimer = 0;
    }
  }

  function updateHeader(): void {
    titleEl.textContent = project.title;
    metaEl.textContent = `${duration}초 · 그림자 인형극 스튜디오`;
    indexEl.textContent = isPlaylist ? `${index + 1} / ${playlist.length}` : "";
    indexEl.hidden = !isPlaylist;
    canvas.setAttribute("aria-label", `‘${project.title}’ 공연 상영 화면. 전체 ${duration}초.`);
    if (prevBtn) prevBtn.toggleAttribute("disabled", index <= 0);
    if (nextBtn) nextBtn.toggleAttribute("disabled", index >= playlist.length - 1);
  }

  function paint(time: number): void {
    if (!ctx) return;
    renderFrame(project, Math.max(0, Math.min(duration, time)), ctx, {
      edit: false,
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
      subtitleOutline: settings.subtitleOutline,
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
          untilTimeSec: duration,
          speed: 1,
          bgm: project.bgm,
          narration: playlist[index].narration ?? [],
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
      if (index < playlist.length - 1) {
        announce(`‘${project.title}’ 상영이 끝났어요. 잠시 뒤 다음 공연을 시작합니다.`);
        nextItemTimer = window.setTimeout(() => {
          nextItemTimer = 0;
          if (!disposed && dialog.open && index < playlist.length - 1) loadItem(index + 1);
        }, 1600);
      } else {
        announce("공연 상영이 끝났어요. ‘다시 재생’을 누르면 처음부터 다시 볼 수 있어요.");
      }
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
    clearNextTimer();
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
      untilTimeSec: duration,
      speed: 1,
      bgm: project.bgm,
      narration: playlist[index].narration ?? [],
    });
    paint(start);
    updateUi();
    rafId = requestAnimationFrame((now) => tick(now, activeSession));
  }

  function pause(): void {
    if (!playing) return;
    clearNextTimer();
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
    clearNextTimer();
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
    clearNextTimer();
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

  /** 플레이리스트의 다른 공연으로 전환한다. */
  function loadItem(newIndex: number): void {
    if (newIndex < 0 || newIndex >= playlist.length) return;
    clearNextTimer();
    stopLoop();
    session += 1;
    effectPlayer.stop();
    playing = false;
    index = newIndex;
    project = playlist[index].project;
    duration = project.durationSec;
    currentTime = 0;
    scrubber.max = String(duration);
    updateHeader();
    updateUi();
    paint(0);
    playFrom(0);
    announce(`${project.title} 상영을 시작합니다. (${index + 1} / ${playlist.length})`);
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
    } else if (isPlaylist && (event.key === "n" || event.key === "N")) {
      event.preventDefault();
      event.stopPropagation();
      if (index < playlist.length - 1) loadItem(index + 1);
    } else if (isPlaylist && (event.key === "p" || event.key === "P")) {
      event.preventDefault();
      event.stopPropagation();
      if (index > 0) loadItem(index - 1);
    }
  }

  function cleanup(): void {
    if (disposed) return;
    disposed = true;
    clearNextTimer();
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
  updateHeader();
  playFrom(0);
  queueMicrotask(() => {
    if (dialog.open) playBtn.focus({ preventScroll: true });
  });
}
