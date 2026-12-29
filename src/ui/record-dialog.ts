import {
  createEffectCompressor,
  planEffectSchedule,
  scheduleEffect,
} from "../audio/effects";
import { scheduleBgm } from "../audio/bgm";
import { scheduleNarration, type NarrationPlaybackItem } from "../audio/narration";
import { formatClock } from "../domain/math";
import {
  EXPORT_H,
  EXPORT_W,
  RECORDING_BITRATES,
  RECORDING_QUALITY_LABELS,
  type ExportAspect,
  type Project,
  type RecordingQuality,
  type Settings,
} from "../domain/types";
import { buildRecordingFilename, downloadBlob } from "../export/download";
import { EXPORT_SIZES, composeFramedStage } from "../export/frame-compose";
import { isPreciseRenderSupported, renderPreciseVideo } from "../export/precise-render";
import { extensionForMime, getRecordingSupport } from "../export/video";
import { renderFrame } from "../render/render-frame";
import { h } from "./dom";
import { DialogHandle, openDialog } from "./dialogs";
import { icon } from "./icons";

type Phase = "idle" | "requesting" | "countdown" | "recording" | "rendering" | "finishing" | "done";
type RenderEngine = "precise" | "realtime";
type AudioContextCtor = new () => AudioContext;

export type RecordDialogOptions = {
  project: Project;
  settings: Settings;
  /** 디코딩해 둔 사전 녹음 내레이션 (startSec = 자막 시작 시각) */
  getNarration?: () => NarrationPlaybackItem[];
};

const ASPECT_LABELS: Record<ExportAspect, string> = {
  landscape: "가로 16:9 (1280×720)",
  portrait: "세로 9:16 (720×1280 · 숏폼·전시용)",
};

function getAudioCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function micErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "마이크 권한이 허용되지 않았어요. 주소창의 마이크 권한을 허용하거나 ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "사용할 수 있는 마이크를 찾지 못했어요. 마이크를 연결하거나 선택을 끄고 다시 시도해 주세요.";
    case "NotReadableError":
    case "TrackStartError":
      return "다른 프로그램이 마이크를 쓰고 있어요. 그 프로그램을 닫거나 선택을 끄고 다시 시도해 주세요.";
    case "OverconstrainedError":
      return "마이크 설정을 맞추지 못했어요. 다른 마이크를 쓰거나 선택을 끄고 다시 시도해 주세요.";
    default:
      return "마이크를 켜지 못했어요. 권한과 연결을 확인하거나 ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요.";
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * 공연 영상 녹화 모달.
 * 1) 정밀 렌더(기본, WebCodecs 지원 시): 프레임을 한 장씩 정확히 30fps로 그려 WebM(VP9/VP8+Opus)으로 만든다.
 *    탭을 바꾸거나 기기가 느려도 프레임이 빠지지 않는다. 효과음·BGM·사전 녹음 내레이션을 자동으로 섞는다.
 * 2) 실시간 녹화(폴백): 3·2·1 카운트다운 뒤 30fps 스케줄러로 캔버스를 그려 MediaRecorder로 녹화한다.
 *    선택적 마이크 내레이션을 함께 담을 수 있다.
 */
export function openRecordDialog(opts: RecordDialogOptions): void {
  const project = opts.project;
  const settings = opts.settings;
  const duration = project.durationSec;
  const support = getRecordingSupport();
  const preciseSupported = isPreciseRenderSupported();
  const narrationItems = opts.getNarration ? opts.getNarration() : [];
  const narrationCount = narrationItems.length;

  let handle: DialogHandle | null = null;
  let disposed = false;
  let phase: Phase = "idle";
  let aspect: ExportAspect = "landscape";
  let engine: RenderEngine = preciseSupported ? "precise" : "realtime";

  // DOM 참조
  const recCanvas = h("canvas", {
    id: "record-canvas",
    class: "record-canvas",
    width: String(EXPORT_W),
    height: String(EXPORT_H),
    role: "img",
    "aria-label": `‘${project.title}’ 공연 녹화 미리보기. 전체 ${duration}초.`,
  }) as HTMLCanvasElement;
  const recCtx = recCanvas.getContext("2d");
  // 실시간 녹화에서도 항상 1280×720 무대에 먼저 그린 뒤 출력 비율에 맞춰 합성한다.
  const stageCanvas = document.createElement("canvas");
  stageCanvas.width = EXPORT_W;
  stageCanvas.height = EXPORT_H;
  const stageCtx = stageCanvas.getContext("2d");

  const countdownEl = h("div", { class: "record-countdown", id: "record-countdown", hidden: true, "aria-hidden": "true" }, "3");
  const badgeText = h("span", { class: "record-badge-text", id: "record-badge-text" }, "녹화 중");
  const badgeEl = h("div", { class: "record-badge", id: "record-badge", hidden: true }, h("span", { class: "rec-dot", "aria-hidden": "true" }), badgeText);
  const timerEl = h("p", { class: "record-timer", id: "record-timer", role: "timer", "aria-label": "녹화 경과 시간" }, `${formatClock(0, 0)} / ${formatClock(duration, 0)}`);
  const progressEl = h("progress", {
    id: "record-progress",
    class: "record-progress",
    max: String(duration),
    value: "0",
    "aria-label": "녹화 진행률",
  }) as HTMLProgressElement;
  const liveEl = h("p", { class: "sr-only", id: "record-live", "aria-live": "assertive", "aria-atomic": "true" });
  const errorEl = h("p", { class: "field-error record-error", id: "record-error", role: "alert", hidden: true });
  const resultEl = h("p", { class: "record-result", id: "record-result", role: "status", hidden: true });
  const perfNote = h(
    "p",
    { class: "record-perf-note", id: "record-perf-note", role: "status", hidden: true },
    "화면이 복잡해 녹화 프레임이 줄고 있어요. ‘표준’ 화질을 선택하거나 ‘정밀 렌더’로 다시 녹화하면 더 안정적이에요.",
  );

  /* 옵션 */
  const audioSupported = getAudioCtor() !== null;
  const fxAvailable = audioSupported && (project.effects.length > 0 || project.bgm !== "none" || narrationCount > 0);
  const fxCheckbox = h("input", {
    type: "checkbox",
    id: "record-fx",
    checked: fxAvailable && project.soundEnabled,
    disabled: !fxAvailable,
  }) as HTMLInputElement;
  const audioParts: string[] = [];
  if (project.effects.length > 0) audioParts.push(`효과음 ${project.effects.length}개`);
  if (project.bgm !== "none") audioParts.push("배경 음악");
  if (narrationCount > 0) audioParts.push(`사전 녹음 내레이션 ${narrationCount}개`);
  const fxHint =
    audioParts.length === 0
      ? "이 공연에는 합성 소리가 없어요. 인형과 자막만 담깁니다."
      : !audioSupported
        ? "이 브라우저에서는 합성 소리를 녹화에 담을 수 없어요."
        : project.soundEnabled
          ? `${audioParts.join(" · ")}를 함께 담아요.`
          : "공연은 무음으로 설정되어 있지만, 여기서 켜면 소리를 함께 담아요.";
  const micCheckbox = h("input", {
    type: "checkbox",
    id: "record-mic",
    checked: false,
    disabled: !audioSupported,
  }) as HTMLInputElement;
  const qualitySelect = h(
    "select",
    {
      id: "record-quality",
      class: "select",
      "aria-describedby": "record-quality-hint",
    },
    ...(["high", "standard"] as RecordingQuality[]).map((quality) =>
      h(
        "option",
        { value: quality, selected: settings.recordingQuality === quality },
        RECORDING_QUALITY_LABELS[quality],
      ),
    ),
  ) as HTMLSelectElement;
  const aspectSelect = h(
    "select",
    {
      id: "record-aspect",
      class: "select",
    },
    ...(["landscape", "portrait"] as ExportAspect[]).map((key) =>
      h("option", { value: key, selected: key === aspect }, ASPECT_LABELS[key]),
    ),
  ) as HTMLSelectElement;
  const engineSelect = h(
    "select",
    {
      id: "record-engine",
      class: "select",
      "aria-describedby": "record-engine-hint",
    },
    h(
      "option",
      { value: "precise", selected: engine === "precise", disabled: !preciseSupported },
      preciseSupported ? "정밀 렌더 (권장 · 정확한 30fps)" : "정밀 렌더 (이 브라우저 미지원)",
    ),
    h("option", { value: "realtime", selected: engine === "realtime" }, "실시간 녹화 (마이크 사용 가능)"),
  ) as HTMLSelectElement;
  const engineHint = h("p", { class: "field-hint", id: "record-engine-hint" });
  const micHint = h("p", { class: "field-hint" });
  const fxHintEl = h("p", { class: "field-hint" }, fxHint);

  const optionsFieldset = h(
    "fieldset",
    { class: "record-options", id: "record-options" },
    h("legend", {}, "녹화 옵션"),
    h(
      "div",
      { class: "field-grid two" },
      h(
        "div",
        { class: "field-col" },
        h("label", { class: "field-label small", for: "record-aspect" }, "화면 비율"),
        aspectSelect,
      ),
      h(
        "div",
        { class: "field-col" },
        h("label", { class: "field-label small", for: "record-quality" }, "녹화 화질"),
        qualitySelect,
      ),
    ),
    h(
      "div",
      { class: "field-col record-engine-field" },
      h("label", { class: "field-label small", for: "record-engine" }, "녹화 방식"),
      engineSelect,
      engineHint,
    ),
    h(
      "p",
      { class: "field-hint", id: "record-quality-hint" },
      "30fps로 만들어요. 고화질은 더 선명하지만 파일이 커지고 인코딩 시간이 길어져요.",
    ),
    h(
      "div",
      { class: "field-check compact" },
      fxCheckbox,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "record-fx" }, "합성 소리 포함 (효과음·BGM·사전 내레이션)"),
        fxHintEl,
      ),
    ),
    h(
      "div",
      { class: "field-check compact" },
      micCheckbox,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "record-mic" }, "내레이션 마이크 사용 (실시간 녹화에서 선택)"),
        micHint,
      ),
    ),
  ) as HTMLFieldSetElement;

  /* 버튼 */
  const startBtn = h(
    "button",
    { type: "button", id: "record-start", class: "btn btn-primary", "data-testid": "record-start", onclick: () => void startFlow() },
    icon("record", 17),
    h("span", { class: "record-start-label" }, "녹화 시작"),
  ) as HTMLButtonElement;
  const cancelCountdownBtn = h(
    "button",
    { type: "button", id: "record-cancel-countdown", class: "btn btn-ghost", hidden: true, onclick: () => cancelCountdown(false) },
    "카운트다운 취소",
  ) as HTMLButtonElement;
  const stopBtn = h(
    "button",
    { type: "button", id: "record-stop", class: "btn btn-danger", hidden: true, "data-testid": "record-stop", onclick: () => handleStopClick() },
    icon("stop", 16),
    "녹화 중지",
  ) as HTMLButtonElement;
  const redownloadBtn = h(
    "button",
    {
      type: "button",
      id: "record-redownload",
      class: "btn btn-ghost",
      hidden: true,
      onclick: () => {
        if (finalBlob) downloadBlob(finalBlob, finalFilename);
      },
    },
    icon("download", 17),
    "다시 다운로드",
  ) as HTMLButtonElement;
  const closeBtn = h(
    "button",
    {
      type: "button",
      id: "record-close",
      class: "btn btn-ghost",
      onclick: () => tryDialogClose(),
    },
    "닫기",
  ) as HTMLButtonElement;

  const content = h(
    "div",
    { class: "record-dialog-body" },
    h(
      "div",
      { class: "record-preview-wrap" },
      recCanvas,
      countdownEl,
      badgeEl,
    ),
    h("div", { class: "record-status-row" }, timerEl, progressEl),
    liveEl,
    optionsFieldset,
    h(
      "p",
      { class: "record-note", id: "record-note" },
      "녹화 영상은 이 기기에만 저장되며 서버로 전송되지 않아요.",
    ),
    perfNote,
    resultEl,
    errorEl,
  );

  /* ───────────────────────── 상태·리소스 ───────────────────────── */

  let micStream: MediaStream | null = null;
  let videoStream: MediaStream | null = null;
  let recorderStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let recDest: MediaStreamAudioDestinationNode | null = null;
  let recComp: DynamicsCompressorNode | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let activeNodes = new Set<AudioScheduledSourceNode>();
  let rafId = 0;
  let countdownTimer: number | null = null;
  let countdownResolve: ((ok: boolean) => void) | null = null;
  let countdownCancelled = false;
  let countdownValue = 3;
  let startedAt = 0;
  let timerLastUpdate = 0;
  let lastElapsed = 0;
  let nextDrawAt = 0;
  let framesDrawn = 0;
  let lastPerfCheck = 0;
  let perfWarned = false;
  let finalBlob: Blob | null = null;
  let finalFilename = "";
  let finalMime = support.mimeType ?? "video/webm";
  let finalExtension: "webm" | "mp4" = support.extension ?? extensionForMime(finalMime);
  let interruptedNotice: string | null = null;
  let recordingFailed = false;
  let renderAbort: AbortController | null = null;

  function announce(message: string): void {
    if (!liveEl) return;
    liveEl.textContent = "";
    window.setTimeout(() => {
      if (!disposed) liveEl.textContent = message;
    }, 30);
  }

  function setError(message: string): void {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function clearError(): void {
    errorEl.hidden = true;
    errorEl.textContent = "";
  }

  function setResult(message: string | null): void {
    if (!message) {
      resultEl.hidden = true;
      resultEl.textContent = "";
      return;
    }
    resultEl.textContent = message;
    resultEl.hidden = false;
  }

  const exportOpts = () => ({
    edit: false,
    subtitleStyle: settings.subtitleStyle,
    subtitleBgOpacity: settings.subtitleBgOpacity,
    subtitleOutline: settings.subtitleOutline,
  });

  /** 1280×720 무대에 한 프레임을 그린 뒤 출력 비율(가로/세로)에 맞춰 미리보기 캔버스에 합성한다. */
  function renderAt(t: number): void {
    if (!stageCtx || !recCtx) return;
    const time = Math.max(0, Math.min(duration, t));
    renderFrame(project, time, stageCtx, exportOpts());
    const size = EXPORT_SIZES[aspect];
    if (recCanvas.width !== size.width || recCanvas.height !== size.height) {
      recCanvas.width = size.width;
      recCanvas.height = size.height;
      recCanvas.setAttribute("aria-label", `‘${project.title}’ 공연 녹화 미리보기. ${aspect === "portrait" ? "세로 9:16" : "가로 16:9"}, 전체 ${duration}초.`);
    }
    composeFramedStage(recCtx, stageCanvas, size.width, size.height, aspect, EXPORT_W, EXPORT_H);
  }

  function updateSubtitleText(): void {
    if (!handle) return;
    const sub = handle.dialog.querySelector<HTMLElement>(".modal-subtitle");
    const size = EXPORT_SIZES[aspect];
    if (sub) {
      sub.textContent = `${duration}초 공연 · ${size.width}×${size.height} · 30fps · ${engine === "precise" ? "정밀 렌더" : "실시간 녹화"}`;
    }
    const note = content.querySelector<HTMLElement>("#record-note");
    if (note) {
      note.textContent =
        engine === "precise"
          ? "정밀 렌더는 프레임을 한 장씩 정확히 30fps로 그려 WebM으로 만들어요. 탭을 바꿔도 계속되며, 효과음·BGM·사전 녹음 내레이션이 자동으로 섞여요."
          : "실시간 녹화는 3·2·1 카운트다운 뒤 1배속으로 그 화면을 그대로 녹화해요. 녹화 중에는 탭을 바꾸지 마세요.";
    }
  }

  function syncOptionAvailability(): void {
    const precise = engine === "precise";
    const busy = isBusyPhase();
    if (!busy) {
      qualitySelect.disabled = false;
      aspectSelect.disabled = false;
      engineSelect.disabled = !preciseSupported;
    }
    fxCheckbox.disabled = !fxAvailable || precise || !support.supported;
    if (precise) fxCheckbox.checked = fxAvailable && project.soundEnabled;
    micCheckbox.disabled = !audioSupported || precise;
    if (precise) micCheckbox.checked = false;
    engineHint.textContent = preciseSupported
      ? precise
        ? "프레임을 한 장씩 정확히 30fps로 그려 WebM(VP9/VP8+Opus)으로 만들어요. 탭 전환이나 기기 속도에 영향받지 않고, 프레임이 빠지지 않아요."
        : "3·2·1 카운트다운 뒤 화면을 실시간으로 녹화해요. 정밀 렌더를 쓸 수 없는 브라우저의 대체 방식이며, 마이크 내레이션을 함께 담을 수 있어요."
      : "이 브라우저는 정밀 렌더(WebCodecs)를 지원하지 않아 실시간 녹화만 사용할 수 있어요.";
    micHint.textContent = precise
      ? "정밀 렌더는 자막(장면)마다 미리 녹음한 내레이션을 자동으로 섞어요. 실시간 마이크는 ‘실시간 녹화’를 고르면 켤 수 있어요."
      : audioSupported
        ? "켜면 녹화 시작 때 브라우저가 마이크 권한을 요청합니다. 녹화가 끝나면 마이크는 바로 꺼지며 녹음 파일을 따로 저장하지 않아요."
        : "이 브라우저에서는 마이크를 사용할 수 없어요.";
    fxHintEl.textContent = precise && audioParts.length > 0 ? `${fxHint} 정밀 렌더는 공연의 소리 설정을 그대로 따릅니다.` : fxHint;
    void busy;
  }

  function updateTimerDom(elapsed: number, total = duration): void {
    const safe = Math.max(0, Math.min(total, elapsed));
    timerEl.textContent = `${formatClock(Math.floor(safe + 0.0001), 0)} / ${formatClock(Math.floor(total + 0.0001), 0)}`;
    progressEl.value = safe;
  }

  function isBusyPhase(): boolean {
    return phase === "requesting" || phase === "countdown" || phase === "recording" || phase === "rendering" || phase === "finishing";
  }

  function updateUi(): void {
    const busy = isBusyPhase();
    optionsFieldset.disabled = busy;
    syncOptionAvailability();
    countdownEl.hidden = phase !== "countdown";
    countdownEl.textContent = String(countdownValue);
    badgeEl.hidden = phase !== "recording" && phase !== "rendering";
    badgeText.textContent = phase === "rendering" ? "정밀 렌더 중" : "녹화 중";
    startBtn.hidden = busy;
    cancelCountdownBtn.hidden = phase !== "countdown";
    stopBtn.hidden = phase !== "recording" && phase !== "rendering";
    const stopLabel = stopBtn.lastChild;
    if (stopLabel && stopLabel.nodeType === Node.TEXT_NODE) {
      stopLabel.textContent = phase === "rendering" ? "렌더 취소" : "녹화 중지";
    }
    stopBtn.setAttribute("aria-label", phase === "rendering" ? "정밀 렌더 취소" : "녹화 중지");
    redownloadBtn.hidden = !(phase === "done" && finalBlob !== null);
    closeBtn.hidden = busy;
    const labelEl = startBtn.querySelector<HTMLElement>(".record-start-label");
    if (labelEl) labelEl.textContent = phase === "done" ? "다시 만들기" : "녹화 시작";
    startBtn.setAttribute("aria-label", phase === "done" ? "다시 만들기" : "녹화 시작");
    if (handle) {
      const topClose = handle.dialog.querySelector<HTMLElement>(".modal-close");
      if (topClose) topClose.hidden = busy;
    }
    recCanvas.classList.toggle("is-recording", phase === "recording" || phase === "rendering");
    updateSubtitleText();
  }

  function stopSources(): void {
    for (const source of activeNodes) {
      try {
        source.stop();
      } catch {
        // 이미 끝난 소스
      }
    }
    activeNodes = new Set();
  }

  function stopStream(stream: MediaStream | null): void {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // 이미 멈춘 트랙
      }
    }
  }

  function stopMic(): void {
    stopStream(micStream);
    micStream = null;
  }

  function closeAudioGraph(): void {
    recComp = null;
    recDest = null;
    if (audioCtx) {
      const ctx = audioCtx;
      audioCtx = null;
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        // 이미 닫힘
      }
    }
  }

  /**
   * AudioContext는 사용자 클릭 직후(전환 활성화가 살아 있을 때) 미리 만들고 재개한다.
   * Safari처럼 카운트다운 뒤의 비동기 시점에는 AudioContext 재개를 막는 브라우저에서도 소리가 녹음되게 한다.
   */
  function ensureAudioContext(): AudioContext | null {
    if (audioCtx) return audioCtx;
    const Ctor = getAudioCtor();
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
      if (audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => undefined);
      }
      return audioCtx;
    } catch {
      audioCtx = null;
      return null;
    }
  }

  function cleanupRecordingResources(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    stopSources();
    stopStream(recorderStream);
    stopStream(videoStream);
    stopStream(micStream);
    recorderStream = null;
    videoStream = null;
    micStream = null;
    mediaRecorder = null;
    closeAudioGraph();
  }

  function cleanupAll(): void {
    disposed = true;
    if (countdownTimer !== null) {
      clearTimeout(countdownTimer);
      countdownTimer = null;
    }
    const resolve = countdownResolve;
    countdownResolve = null;
    resolve?.(false);
    renderAbort?.abort();
    renderAbort = null;
    cleanupRecordingResources();
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("beforeunload", onBeforeUnload);
  }

  /* ───────────────────────── 카운트다운 ───────────────────────── */

  function waitCountdown(ms: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      countdownResolve = resolve;
      countdownTimer = window.setTimeout(() => {
        countdownTimer = null;
        countdownResolve = null;
        resolve(true);
      }, ms);
    });
  }

  function cancelCountdown(closeAfter: boolean): void {
    countdownCancelled = true;
    if (countdownTimer !== null) {
      clearTimeout(countdownTimer);
      countdownTimer = null;
    }
    const resolve = countdownResolve;
    countdownResolve = null;
    resolve?.(false);
    stopMic();
    closeAudioGraph();
    perfNote.hidden = true;
    if (closeAfter || disposed) return;
    if (phase === "countdown") {
      phase = "idle";
      clearError();
      updateTimerDom(0);
      updateUi();
      renderAt(0);
      announce("카운트다운을 취소했어요.");
    }
  }

  function handleStopClick(): void {
    if (phase === "rendering") {
      renderAbort?.abort();
      return;
    }
    stopRecording();
  }

  function resetForRetry(): void {
    perfNote.hidden = true;
    perfWarned = false;
    finalBlob = null;
    finalFilename = "";
    interruptedNotice = null;
    recordingFailed = false;
    countdownCancelled = false;
    clearError();
    setResult(null);
  }

  async function startFlow(): Promise<void> {
    if (isBusyPhase()) return;
    resetForRetry();
    if (engine === "precise") {
      if (!preciseSupported) {
        engine = "realtime";
        engineSelect.value = "realtime";
        setError("이 브라우저에서는 정밀 렌더를 쓸 수 없어 실시간 녹화로 바꿨어요.");
      } else {
        await startPreciseRender();
        return;
      }
    }
    await startRealtimeFlow();
  }

  /* ───────────────────────── 정밀 렌더 ───────────────────────── */

  async function startPreciseRender(): Promise<void> {
    phase = "rendering";
    renderAbort = new AbortController();
    progressEl.max = duration;
    progressEl.value = 0;
    timerEl.textContent = `0 / ${Math.round(duration * 30)} 프레임`;
    updateUi();
    announce("정밀 렌더를 시작합니다. 프레임을 한 장씩 30fps로 그려요.");
    let lastShown = 0;
    try {
      const result = await renderPreciseVideo({
        project,
        settings,
        aspect,
        quality: qualitySelect.value === "standard" ? "standard" : "high",
        narration: narrationItems,
        signal: renderAbort.signal,
        onProgress: (done, total) => {
          if (disposed) return;
          progressEl.value = Math.min(duration, done / 30);
          const now = performance.now();
          if (done >= total || now - lastShown > 80) {
            lastShown = now;
            const percent = Math.round((done / total) * 100);
            timerEl.textContent = `${done} / ${total} 프레임 (${percent}%)`;
          }
        },
      });
      if (disposed) return;
      renderAbort = null;
      finalBlob = result.blob;
      finalExtension = "webm";
      finalMime = "video/webm";
      finalFilename = buildRecordingFilename(new Date(), "webm");
      phase = "done";
      updateTimerDom(duration, duration);
      updateUi();
      let autoDownloadOk = true;
      try {
        downloadBlob(result.blob, finalFilename);
      } catch {
        autoDownloadOk = false;
      }
      const sizeText = formatBytes(result.blob.size);
      const message = `정밀 렌더 완료! ${finalFilename} (${sizeText}) · ${result.width}×${result.height} · 30fps · ${result.hasAudio ? "소리 포함" : "무음"} 파일을 내려받았어요.`;
      clearError();
      setResult(message);
      if (!autoDownloadOk) setError("자동 다운로드가 차단됐어요. ‘다시 다운로드’를 눌러 저장해 주세요.");
      announce("정밀 렌더를 마치고 파일을 내려받았어요.");
      renderAt(0);
    } catch (error) {
      renderAbort = null;
      if (disposed) return;
      if (error instanceof DOMException && error.name === "AbortError") {
        phase = "idle";
        updateUi();
        updateTimerDom(0);
        renderAt(0);
        clearError();
        announce("정밀 렌더를 취소했어요.");
        return;
      }
      phase = "idle";
      updateUi();
      updateTimerDom(0);
      renderAt(0);
      const message = error instanceof Error && error.message ? `정밀 렌더를 마치지 못했어요: ${error.message}` : "정밀 렌더를 마치지 못했어요. ‘실시간 녹화’로 다시 시도해 주세요.";
      setError(message);
      announce(message);
    }
  }

  /* ───────────────────────── 실시간 녹화 ───────────────────────── */

  async function startRealtimeFlow(): Promise<void> {
    if (!support.supported || !support.mimeType) {
      setError("영상 저장을 지원하지 않는 브라우저예요. 최신 Chrome·Edge·Firefox에서 다시 시도해 주세요.");
      announce(errorEl.textContent ?? "");
      return;
    }
    const wantMic = micCheckbox.checked;
    const wantFxEarly = fxCheckbox.checked && fxAvailable;
    if (wantMic || wantFxEarly || narrationCount > 0) {
      if (!getAudioCtor()) {
        const message = wantMic
          ? "이 브라우저에서는 마이크와 함께 녹화할 수 없어요. ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요."
          : "이 브라우저에서는 합성 소리와 함께 녹화할 수 없어요. ‘합성 소리 포함’을 끄고 다시 시도해 주세요.";
        setError(message);
        announce(message);
        return;
      }
      // 클릭 직후의 사용자 활성화 안에서 오디오 그래프를 깨워 둔다.
      ensureAudioContext();
    }
    if (wantMic) {
      phase = "requesting";
      updateUi();
      announce("마이크 권한을 확인하는 중입니다.");
      try {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
          const err = new Error("unsupported");
          err.name = "SecurityError";
          throw err;
        }
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        stopMic();
        closeAudioGraph();
        phase = "idle";
        updateUi();
        const message = micErrorMessage(error);
        setError(message);
        announce(message);
        micCheckbox.focus();
        return;
      }
    }

    if (disposed) {
      stopMic();
      return;
    }

    // 카운트다운 3 → 2 → 1 (각 1초)
    phase = "countdown";
    countdownValue = 3;
    updateTimerDom(0);
    progressEl.max = duration;
    updateUi();
    renderAt(0);
    progressEl.value = 0;
    for (const n of [3, 2, 1]) {
      if (countdownCancelled || disposed) return;
      countdownValue = n;
      countdownEl.textContent = String(n);
      announce(`${n}`);
      const completed = await waitCountdown(1000);
      if (!completed || countdownCancelled || disposed) return;
    }
    if (phase !== "countdown") return;
    phase = "requesting";
    updateUi();
    await beginRecording(wantMic, fxCheckbox.checked && fxAvailable);
  }

  async function beginRecording(wantMic: boolean, wantFx: boolean): Promise<void> {
    const AudioCtor = getAudioCtor();
    try {
      if (!support.supported || !support.mimeType) {
        throw new Error("영상 저장을 지원하지 않는 브라우저예요.");
      }
      const wantNarration = narrationCount > 0;
      const needSynth = wantFx || wantNarration;
      if (!AudioCtor && (wantMic || needSynth)) {
        throw new Error(
          wantMic
            ? "이 브라우저에서는 마이크와 함께 녹화할 수 없어요. ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요."
            : "이 브라우저에서는 소리와 함께 녹화할 수 없어요. ‘합성 소리 포함’을 끄고 다시 시도해 주세요.",
        );
      }
      const useAudio = Boolean(AudioCtor) && (wantMic || needSynth);
      const size = EXPORT_SIZES[aspect];
      finalMime = support.mimeType;
      finalExtension = support.extension ?? extensionForMime(support.mimeType);
      const tracks: MediaStreamTrack[] = [];

      videoStream = recCanvas.captureStream(30);
      tracks.push(...videoStream.getVideoTracks());

      if (useAudio && AudioCtor) {
        const ctx = ensureAudioContext();
        if (!ctx) {
          throw new Error("오디오를 준비하지 못했어요. 브라우저의 소리 권한과 설정을 확인한 뒤 다시 시도해 주세요.");
        }
        if (ctx.state === "suspended") {
          try {
            await ctx.resume();
          } catch {
            // 재개에 실패해도 영상 녹화는 계속 시도한다.
          }
        }
        recDest = ctx.createMediaStreamDestination();
        recComp = createEffectCompressor(ctx, recDest);
        // 마이크를 쓰지 않을 때만 스피커로도 들려준다. (마이크 사용 시 하울링 방지)
        if (!wantMic && wantFx) {
          try {
            recComp.connect(ctx.destination);
          } catch {
            // 모니터 연결 실패는 무시
          }
        }
        if (wantMic && micStream) {
          const micSource = ctx.createMediaStreamSource(micStream);
          const micGain = ctx.createGain();
          micGain.gain.value = 0.95;
          micSource.connect(micGain);
          micGain.connect(recDest);
        }
        tracks.push(...recDest.stream.getAudioTracks());
      }

      recorderStream = new MediaStream(tracks);
      const quality: RecordingQuality = qualitySelect.value === "standard" ? "standard" : "high";
      const recorder = new MediaRecorder(recorderStream, {
        mimeType: finalMime,
        videoBitsPerSecond: RECORDING_BITRATES[quality],
        audioBitsPerSecond: 128_000,
      });
      mediaRecorder = recorder;
      chunks = [];
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        recordingFailed = true;
        handleRecordingFailure("녹화 중 문제가 생겨 영상을 마무리하지 못했어요. 화면을 켜 둔 채 다시 시도해 주세요.");
      };
      recorder.onstop = () => {
        if (recordingFailed) return;
        finalizeRecording();
      };
      recorder.start(200);

      phase = "recording";
      clearError();
      setResult(null);
      interruptedNotice = null;
      startedAt = performance.now();
      timerLastUpdate = 0;
      lastElapsed = 0;
      // 고정 30fps 스케줄: rAF는 시간만 확인하고 실제 캔버스 렌더는 33.3ms마다 한 번만 한다.
      nextDrawAt = startedAt + 1000 / 30;
      framesDrawn = 1;
      lastPerfCheck = startedAt + 2500;
      perfWarned = false;
      perfNote.hidden = true;
      progressEl.max = duration;
      updateTimerDom(0);
      updateUi();
      announce("녹화를 시작합니다.");
      renderAt(0);

      // 오디오는 영상 시작 시각과 맞춰 Web Audio 시계에 예약한다.
      if (audioCtx && recComp && useAudio) {
        const base = audioCtx.currentTime + 0.04;
        if (wantFx) {
          const plan = planEffectSchedule(project.effects, { enabled: true, volume: settings.volume });
          for (const item of plan) {
            scheduleEffect(item.kind, audioCtx, recComp, base + item.delaySec, settings.volume, activeNodes);
          }
          if (project.bgm !== "none") {
            scheduleBgm(audioCtx, recComp, project.bgm, base, 0, duration, { volume: settings.volume, active: activeNodes });
          }
        }
        if (narrationCount > 0) {
          scheduleNarration(audioCtx, recComp, narrationItems, base, 0, duration, {
            volume: settings.volume,
            active: activeNodes,
          });
        }
      }

      rafId = requestAnimationFrame(tickRecording);
      void size;
    } catch (error) {
      cleanupRecordingResources();
      phase = "idle";
      updateUi();
      const message =
        error instanceof Error && error.message
          ? error.message
          : "녹화를 시작하지 못했어요. 브라우저가 이 형식의 영상 녹화를 지원하는지 확인한 뒤 다시 시도해 주세요.";
      setError(message);
      announce(message);
      renderAt(0);
    }
  }

  function tickRecording(now: number): void {
    if (disposed || phase !== "recording") return;
    const elapsed = (now - startedAt) / 1000;
    lastElapsed = Math.min(duration, Math.max(0, elapsed));
    if (elapsed >= duration) {
      renderAt(duration);
      updateTimerDom(duration);
      stopRecording();
      return;
    }
    if (now >= nextDrawAt) {
      renderAt(elapsed);
      framesDrawn += 1;
      nextDrawAt += 1000 / 30;
      // 기기가 잠깐 느려진 경우 밀린 프레임을 한꺼번에 그리지 않고 다음 30fps 박자로 맞춘다.
      if (nextDrawAt < now - 1000 / 30) nextDrawAt = now + 1000 / 30;
    }
    if (now - timerLastUpdate >= 100) {
      timerLastUpdate = now;
      updateTimerDom(elapsed);
    }
    if (!perfWarned && now >= lastPerfCheck && elapsed > 2.5) {
      const fps = framesDrawn / elapsed;
      if (fps < 22) {
        perfWarned = true;
        perfNote.hidden = false;
        announce("녹화 프레임이 줄고 있어요. 표준 화질이나 정밀 렌더를 사용하면 더 안정적으로 녹화할 수 있어요.");
      }
      lastPerfCheck = now + 1500;
    }
    rafId = requestAnimationFrame(tickRecording);
  }

  function stopRecording(): void {
    if (phase !== "recording") return;
    const elapsed = lastElapsed;
    phase = "finishing";
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    updateTimerDom(elapsed);
    updateUi();
    announce("녹화를 마무리하는 중입니다.");
    try {
      if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.stop();
      } else {
        finalizeRecording();
      }
    } catch {
      handleRecordingFailure("녹화를 멈추지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  function finalizeRecording(): void {
    const mime = mediaRecorder?.mimeType || finalMime;
    const blob = new Blob(chunks, { type: mime });
    const secondsRecorded = phase === "finishing" ? lastElapsed : duration;
    const notice = interruptedNotice;
    perfNote.hidden = true;
    cleanupRecordingResources();
    if (disposed) return;

    if (blob.size === 0) {
      phase = "idle";
      updateUi();
      updateTimerDom(0);
      const message = "녹화 파일을 만들지 못했어요. 화면을 켜 둔 채 다시 시도해 주세요.";
      setError(message);
      announce(message);
      renderAt(0);
      return;
    }

    finalBlob = blob;
    finalExtension = extensionForMime(mime);
    finalFilename = buildRecordingFilename(new Date(), finalExtension);
    phase = "done";
    updateTimerDom(duration, duration);
    updateUi();
    countdownEl.hidden = true;
    let autoDownloadOk = true;
    try {
      downloadBlob(blob, finalFilename);
    } catch {
      autoDownloadOk = false;
    }
    const sizeText = formatBytes(blob.size);
    if (notice) {
      setError(notice);
      setResult(
        `중지 전까지 녹화한 ${formatClock(Math.floor(secondsRecorded + 0.0001), 0)}분량을 ${finalFilename} (${sizeText}) 파일로 내려받았어요.`,
      );
      announce(notice);
    } else {
      clearError();
      const message = `녹화 완료! ${finalFilename} (${sizeText}) 파일을 내려받았어요.`;
      setResult(message);
      if (!autoDownloadOk) {
        setError("자동 다운로드가 차단됐어요. ‘다시 다운로드’를 눌러 저장해 주세요.");
      }
      announce(message);
    }
  }

  function handleRecordingFailure(message: string): void {
    perfNote.hidden = true;
    cleanupRecordingResources();
    if (disposed) return;
    phase = "idle";
    updateUi();
    updateTimerDom(0);
    setError(message);
    announce(message);
    renderAt(0);
  }

  /* ───────────────────────── 닫기·탭 전환·이탈 ───────────────────────── */

  function tryDialogClose(): void {
    if (isBusyPhase()) {
      const message =
        phase === "rendering"
          ? "정밀 렌더 중에는 닫을 수 없어요. ‘렌더 취소’를 누른 뒤 닫아 주세요."
          : phase === "recording" || phase === "finishing"
            ? "녹화 중에는 닫을 수 없어요. ‘녹화 중지’를 누른 뒤 닫아 주세요."
            : "녹화를 준비하는 중에는 닫을 수 없어요. 잠시만 기다려 주세요.";
      setError(message);
      announce(message);
      return;
    }
    if (phase === "countdown") {
      cancelCountdown(false);
    }
    handle?.close();
  }

  function onVisibilityChange(): void {
    if (!document.hidden || disposed) return;
    // 정밀 렌더는 프레임을 하나씩 그리므로 탭이 숨겨져도 계속 진행한다.
    if (phase === "rendering") return;
    if (phase === "recording") {
      interruptedNotice = "탭이 전환되어 실시간 녹화를 중지했어요. ‘정밀 렌더’라면 탭을 바꿔도 계속할 수 있어요.";
      stopRecording();
    } else if (phase === "countdown") {
      cancelCountdown(false);
      const message = "탭이 전환되어 카운트다운을 취소했어요. 화면을 켜 둔 채 다시 시작해 주세요.";
      setError(message);
      announce(message);
    }
  }

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (isBusyPhase()) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  aspectSelect.addEventListener("change", () => {
    aspect = aspectSelect.value === "portrait" ? "portrait" : "landscape";
    updateSubtitleText();
    renderAt(0);
  });
  engineSelect.addEventListener("change", () => {
    engine = engineSelect.value === "realtime" ? "realtime" : "precise";
    clearError();
    syncOptionAvailability();
    updateSubtitleText();
  });

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("beforeunload", onBeforeUnload);

  handle = openDialog({
    title: "공연 영상 녹화",
    subtitle: `${duration}초 공연 · 1280×720 · 30fps`,
    size: "lg",
    content,
    footer: [closeBtn, redownloadBtn, cancelCountdownBtn, stopBtn, startBtn],
    className: "record-dialog",
    onRequestClose: () => {
      if (isBusyPhase()) {
        const message =
          phase === "rendering"
            ? "정밀 렌더 중에는 닫을 수 없어요. ‘렌더 취소’를 누른 뒤 닫아 주세요."
            : phase === "requesting"
              ? "녹화를 준비하는 중에는 닫을 수 없어요. 잠시만 기다려 주세요."
              : "녹화 중에는 닫을 수 없어요. ‘녹화 중지’를 누른 뒤 닫아 주세요.";
        setError(message);
        announce(message);
        return false;
      }
      if (phase === "countdown") {
        cancelCountdown(true);
      }
      return true;
    },
    onClose: () => {
      cleanupAll();
    },
  });

  updateUi();
  updateTimerDom(0);
  renderAt(0);
}
