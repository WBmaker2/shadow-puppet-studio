import {
  createEffectCompressor,
  planEffectSchedule,
  scheduleEffect,
} from "../audio/effects";
import { formatClock } from "../domain/math";
import {
  EXPORT_H,
  EXPORT_W,
  RECORDING_BITRATES,
  RECORDING_QUALITY_LABELS,
  type Project,
  type RecordingQuality,
  type Settings,
} from "../domain/types";
import { buildRecordingFilename, downloadBlob } from "../export/download";
import { extensionForMime, getRecordingSupport } from "../export/video";
import { renderFrame } from "../render/render-frame";
import { h } from "./dom";
import { DialogHandle, openDialog } from "./dialogs";
import { icon } from "./icons";

type Phase = "idle" | "requesting" | "countdown" | "recording" | "finishing" | "done";

type AudioContextCtor = new () => AudioContext;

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
 * 3·2·1 카운트다운 → 1280×720 전용 캔버스 30fps 렌더 + Web Audio(효과음·선택적 마이크) → MediaRecorder → 다운로드.
 * 마이크는 ‘녹화 시작’을 눌렀을 때만 요청하고 모든 종료 경로에서 트랙을 정지한다.
 */
export function openRecordDialog(opts: { project: Project; settings: Settings }): void {
  const project = opts.project;
  const settings = opts.settings;
  const duration = project.durationSec;
  const support = getRecordingSupport();

  let handle: DialogHandle | null = null;
  let disposed = false;
  let phase: Phase = "idle";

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
    "화면이 복잡해 녹화 프레임이 줄고 있어요. ‘표준’ 화질을 선택하면 더 안정적으로 녹화할 수 있어요.",
  );

  /* 옵션 */
  const audioSupported = getAudioCtor() !== null;
  const fxAvailable = project.effects.length > 0 && audioSupported;
  const fxCheckbox = h("input", {
    type: "checkbox",
    id: "record-fx",
    checked: fxAvailable && project.soundEnabled,
    disabled: !fxAvailable,
  }) as HTMLInputElement;
  const fxHint =
    project.effects.length === 0
      ? "이 공연에는 효과음이 없어요. 인형과 자막만 녹화됩니다."
      : !audioSupported
        ? "이 브라우저에서는 합성 효과음을 녹화에 담을 수 없어요."
        : project.soundEnabled
          ? `공연에 넣은 합성 효과음 ${project.effects.length}개를 함께 담습니다.`
          : "공연은 무음으로 설정되어 있지만, 여기서 켜면 효과음이 함께 녹화됩니다.";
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
  const optionsFieldset = h(
    "fieldset",
    { class: "record-options", id: "record-options" },
    h("legend", {}, "녹화 옵션"),
    h(
      "div",
      { class: "field-col record-quality-field" },
      h("label", { class: "field-label small", for: "record-quality" }, "녹화 화질"),
      qualitySelect,
      h(
        "p",
        { class: "field-hint", id: "record-quality-hint" },
        "1280×720·30fps로 녹화해요. 고화질은 더 선명하지만 파일이 커지고 기기 부담이 커요.",
      ),
    ),
    h(
      "div",
      { class: "field-check compact" },
      micCheckbox,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "record-mic" }, "내레이션 마이크 사용 (선택)"),
        h(
          "p",
          { class: "field-hint" },
          "켜면 녹화 시작 때 브라우저가 마이크 권한을 요청합니다. 녹화가 끝나면 마이크는 바로 꺼지며 녹음 파일을 따로 저장하지 않아요.",
        ),
      ),
    ),
    h(
      "div",
      { class: "field-check compact" },
      fxCheckbox,
      h(
        "div",
        {},
        h("label", { class: "field-label inline", for: "record-fx" }, "효과음 포함"),
        h("p", { class: "field-hint" }, fxHint),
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
    { type: "button", id: "record-stop", class: "btn btn-danger", hidden: true, "data-testid": "record-stop", onclick: () => stopRecording() },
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
      { class: "record-note" },
      "녹화 영상은 이 기기에만 저장되며 서버로 전송되지 않아요. 3·2·1 카운트다운 뒤 처음부터 끝까지 1배속으로 녹화합니다. 녹화 중에는 탭을 바꾸지 마세요.",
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
  });

  function renderAt(t: number): void {
    if (!recCtx) return;
    renderFrame(project, Math.max(0, Math.min(duration, t)), recCtx, exportOpts());
  }

  function updateTimerDom(elapsed: number, total = duration): void {
    const safe = Math.max(0, Math.min(total, elapsed));
    timerEl.textContent = `${formatClock(Math.floor(safe + 0.0001), 0)} / ${formatClock(Math.floor(total + 0.0001), 0)}`;
    progressEl.value = safe;
  }

  function isBusyPhase(): boolean {
    return phase === "requesting" || phase === "countdown" || phase === "recording" || phase === "finishing";
  }

  function updateUi(): void {
    const busy = isBusyPhase();
    optionsFieldset.disabled = busy;
    if (micCheckbox.disabled) micCheckbox.disabled = true;
    countdownEl.hidden = phase !== "countdown";
    countdownEl.textContent = String(countdownValue);
    badgeEl.hidden = phase !== "recording";
    badgeText.textContent = "녹화 중";
    startBtn.hidden = phase === "requesting" || phase === "countdown" || phase === "recording" || phase === "finishing";
    cancelCountdownBtn.hidden = phase !== "countdown";
    stopBtn.hidden = phase !== "recording";
    redownloadBtn.hidden = !(phase === "done" && finalBlob !== null);
    closeBtn.hidden = busy;
    const closeLabel = (phase === "done" ? "다시 녹화" : phase === "idle" && errorEl.hidden ? "녹화 시작" : "다시 시도");
    const labelEl = startBtn.querySelector<HTMLElement>(".record-start-label");
    if (labelEl) labelEl.textContent = phase === "done" ? "다시 녹화" : "녹화 시작";
    startBtn.setAttribute("aria-label", phase === "done" ? "다시 녹화" : "녹화 시작");
    void closeLabel;
    if (handle) {
      const topClose = handle.dialog.querySelector<HTMLElement>(".modal-close");
      if (topClose) topClose.hidden = busy;
    }
    recCanvas.classList.toggle("is-recording", phase === "recording");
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

  async function startFlow(): Promise<void> {
    if (phase === "requesting" || phase === "countdown" || phase === "recording" || phase === "finishing") return;
    if (!support.supported || !support.mimeType) {
      setError("영상 저장을 지원하지 않는 브라우저예요. 최신 Chrome·Edge·Firefox에서 다시 시도해 주세요.");
      announce(errorEl.textContent ?? "");
      return;
    }
    clearError();
    setResult(null);
    perfNote.hidden = true;
    perfWarned = false;
    finalBlob = null;
    finalFilename = "";
    interruptedNotice = null;
    recordingFailed = false;
    countdownCancelled = false;

    const wantMic = micCheckbox.checked;
    const wantFxEarly = fxCheckbox.checked && fxAvailable;
    if (wantMic || wantFxEarly) {
      if (!getAudioCtor()) {
        const message = wantMic
          ? "이 브라우저에서는 마이크와 함께 녹화할 수 없어요. ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요."
          : "이 브라우저에서는 효과음과 함께 녹화할 수 없어요. ‘효과음 포함’을 끄고 다시 시도해 주세요.";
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
      if (!AudioCtor && (wantMic || wantFx)) {
        throw new Error(
          wantMic
            ? "이 브라우저에서는 마이크와 함께 녹화할 수 없어요. ‘내레이션 마이크 사용’을 끄고 다시 시도해 주세요."
            : "이 브라우저에서는 효과음과 함께 녹화할 수 없어요. ‘효과음 포함’을 끄고 다시 시도해 주세요.",
        );
      }
      const useAudio = Boolean(AudioCtor) && (wantMic || wantFx);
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
        if (wantFx) {
          recComp = createEffectCompressor(ctx, recDest);
          // 마이크를 쓰지 않을 때만 스피커로도 들려준다. (마이크 사용 시 하울링 방지)
          if (!wantMic) {
            try {
              recComp.connect(ctx.destination);
            } catch {
              // 모니터 연결 실패는 무시
            }
          }
        }
        if (wantMic && micStream) {
          const micSource = ctx.createMediaStreamSource(micStream);
          const micGain = ctx.createGain();
          micGain.gain.value = 0.95;
          micSource.connect(micGain);
          micGain.connect(recDest);
        }
        if (wantFx || wantMic) {
          tracks.push(...recDest.stream.getAudioTracks());
        }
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
      updateUi();
      announce("녹화를 시작합니다.");
      renderAt(0);
      updateTimerDom(0);

      // 오디오는 영상 시작 시각과 맞춰 Web Audio 시계에 예약한다.
      if (audioCtx && recComp && wantFx) {
        const plan = planEffectSchedule(project.effects, { enabled: true, volume: settings.volume });
        const base = audioCtx.currentTime + 0.04;
        for (const item of plan) {
          scheduleEffect(item.kind, audioCtx, recComp, base + item.delaySec, settings.volume, activeNodes);
        }
      }

      rafId = requestAnimationFrame(tickRecording);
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
        announce("녹화 프레임이 줄고 있어요. 표준 화질을 선택하면 더 안정적으로 녹화할 수 있어요.");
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
      setResult(`중지 전까지 녹화한 ${formatClock(Math.floor(secondsRecorded + 0.0001), 0)}분량을 ${finalFilename} (${sizeText}) 파일로 내려받았어요.`);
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
    if (phase === "recording" || phase === "finishing" || phase === "requesting") {
      const message =
        phase === "recording" || phase === "finishing"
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
    if (phase === "recording") {
      interruptedNotice = "탭이 전환되어 녹화를 중지했어요. 화면을 켜 둔 채 다시 녹화해 주세요.";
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
      if (phase === "recording" || phase === "finishing" || phase === "requesting") {
        const message =
          phase === "requesting"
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
