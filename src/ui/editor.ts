import {
  EditorEvent,
  EditorStore,
  KeyframeExistsError,
  KeyframeLimitError,
} from "../app/store";
import { effectPlayer } from "../audio/effects";
import type { NarrationPlaybackItem } from "../audio/narration";
import { PRESET_LABELS, createPreset, type PresetKey } from "../data/presets";
import { createTemplateProject, type TemplateId } from "../data/templates";
import { uid } from "../domain/ids";
import { clamp, deepClone, formatClock, roundTime } from "../domain/math";
import { clonePuppet, defaultStageRoot, descendantIds, getPart, partTreeOrder, trackFor } from "../domain/puppet";
import { keyframeAt, neighborKeyframes, poseAt } from "../domain/pose";
import { countContentBeyondDuration, normalizeTitle } from "../domain/project";
import { activeSubtitles } from "../domain/subtitles";
import { clampTime, stepTime } from "../domain/timeline";
import {
  MAX_JSON_BYTES,
  BGM_LABELS,
  MAX_SAVED_PUPPETS,
  MAX_PROJECTS,
  PROP_LABELS,
  type Easing,
  type OnionSkin,
  type Project,
  type Puppet,
  type Settings,
  type SnapGuides,
} from "../domain/types";
import { downloadBlob } from "../export/download";
import { openPosterDialog } from "./poster-dialog";
import { projectJsonFilename, serializeProjectJson, validateProjectPayload } from "../export/project-json";
import { srtFilename, toSrt } from "../export/srt";
import { getRecordingSupport } from "../export/video";
import { renderFrame } from "../render/render-frame";
import { getProject, listProjects, putProject } from "../storage/idb";
import {
  deleteSavedPuppet as deleteSavedPuppetLocal,
  loadSavedPuppets,
  loadSettings,
  saveSavedPuppet,
  saveSettings,
} from "../storage/local";
import {
  announceGlobal,
  clear,
  errorMessage,
  h,
  isTypingTarget,
  showBanner,
} from "./dom";
import {
  isAnyDialogOpen,
  openConfirmDialog,
} from "./dialogs";
import { DirectionPanel } from "./direction-panel";
import { EffectPanel } from "./effect-panel";
import { icon, stampMark } from "./icons";
import { openGuideDialog } from "./guide-dialog";
import { startTutorialCoach } from "./onboarding";
import { NarrationManager } from "./narration-manager";
import { openPresentationDialog } from "./presentation";
import { openPuppetBuilder } from "./puppet-builder";
import { PuppetPanel, type PuppetPanelActions } from "./puppet-panel";
import {
  printEnglishKit,
  printFeedbackSlips,
  printPuppetPatterns,
  printRubricAndChecklist,
  printStoryboard,
} from "./print-sheet";
import { PropPanel } from "./prop-panel";
import { openRecordDialog } from "./record-dialog";
import { openSettingsDialog } from "./settings";
import { openShareDialog } from "./share-dialog";
import { openShortcutsDialog } from "./shortcuts-dialog";
import { StageView } from "./stage-view";
import { SubtitlePanel } from "./subtitle-panel";
import { openTeacherTour } from "./teacher-tour";
import { TimelineView, type LoopInfo } from "./timeline";

export type EditorContext = {
  navigate: (hash: string) => void;
};

type TabName = "puppet" | "prop" | "subtitle" | "effect" | "direction";
type SaveStatus = "saved" | "saving" | "error";

const TABS: { name: TabName; label: string; en: string; count?: "props" | "subtitles" | "effects" }[] = [
  { name: "puppet", label: "인형", en: "Puppet" },
  { name: "prop", label: "소품", en: "Props", count: "props" },
  { name: "subtitle", label: "자막", en: "Subtitles", count: "subtitles" },
  { name: "effect", label: "효과", en: "Sound", count: "effects" },
  { name: "direction", label: "연출", en: "Show" },
];


function contentKey(project: Project): string {
  return JSON.stringify({ ...project, updatedAt: 0 });
}

/** 설정에서 ‘핵심 라벨 한·영 병기’를 켰을 때만 보이는 영어 라벨 */
function enLabel(text: string): HTMLElement {
  return h("span", { class: "en-label", lang: "en", "aria-hidden": "true" }, ` ${text}`);
}

export async function mountEditor(
  root: HTMLElement,
  projectId: string,
  ctx: EditorContext,
): Promise<() => Promise<void>> {
  let loaded: Project | undefined;
  try {
    loaded = await getProject(projectId);
  } catch (error) {
    renderMissing(root, "공연을 불러오지 못했어요", errorMessage(error), ctx);
    return async () => undefined;
  }
  if (!loaded) {
    renderMissing(
      root,
      "공연을 찾지 못했어요",
      "삭제된 공연이거나 다른 기기에서만 저장된 공연이에요. 홈에서 저장된 공연을 골라 주세요.",
      ctx,
    );
    return async () => undefined;
  }
  // 이전 버전(v1)으로 저장된 공연도 최신 스키마(연출 필드 포함)로 맞춰 연다.
  try {
    loaded = validateProjectPayload({ format: "shadow-puppet", ...loaded });
  } catch {
    // 저장소의 값이 손상돼 검증을 통과하지 못해도 편집기는 열어 본다. (방어적 기본값 사용)
  }

  const store = new EditorStore(loaded);
  if (store.project.puppets[0]) store.selectPuppet(store.project.puppets[0].id);
  let settings = loadSettings();
  let savedPuppets: Puppet[] = loadSavedPuppets();
  const recordSupport = getRecordingSupport();

  let isCleanedUp = false;
  let saveTimer: number | null = null;
  let savingPromise: Promise<boolean> | null = null;
  let lastSavedKey = contentKey(store.project);
  let hiddenPaused = false;

  // 재생 상태
  let rafId = 0;
  let playSession = 0;
  let playStartPerf = 0;
  let playStartTime = 0;
  let lastPlayUiKey = "";
  let activeGuides: SnapGuides | null = null;
  let currentTab: TabName = "puppet";
  let tutorialCleanup: (() => void) | null = null;
  let stageFocusMode = false;
  // eslint-disable-next-line prefer-const
  let speed05Btn!: HTMLButtonElement;
  // eslint-disable-next-line prefer-const
  let speed1Btn!: HTMLButtonElement;
  // eslint-disable-next-line prefer-const
  let onionBtn!: HTMLButtonElement;
  // eslint-disable-next-line prefer-const
  let stageFocusBtn!: HTMLButtonElement;
  // eslint-disable-next-line prefer-const
  let editorShellEl!: HTMLElement;
  let directionPanel!: DirectionPanel;
  let loopRange: LoopInfo | null = null;
  let moreMenuOpen = false;
  const narrationManager = new NarrationManager(loaded.id);
  void narrationManager.init();

  // 하위 컴포넌트
  let stageView!: StageView;
  // eslint-disable-next-line prefer-const
  let timeline!: TimelineView;
  // eslint-disable-next-line prefer-const
  let puppetPanel!: PuppetPanel;
  let propPanel!: PropPanel;
  // eslint-disable-next-line prefer-const
  let subtitlePanel!: SubtitlePanel;
  // eslint-disable-next-line prefer-const
  let effectPanel!: EffectPanel;

  /* ───────────────────────── 라이브·배너 ───────────────────────── */

  let liveTimer = 0;
  function announce(message: string): void {
    const region = document.getElementById("editor-live-region");
    if (!region) return;
    region.textContent = "";
    window.clearTimeout(liveTimer);
    liveTimer = window.setTimeout(() => {
      if (!isCleanedUp) region.textContent = message;
    }, 30);
  }

  function showEditorError(message: string): void {
    showBanner(bannerHost, message, { kind: "error" });
    announce(message);
  }

  function showEditorInfo(message: string, kind: "info" | "success" = "success", timeoutMs = 3200): void {
    showBanner(bannerHost, message, { kind, timeoutMs });
    announce(message);
  }

  /* ───────────────────────── 저장 ───────────────────────── */

  function setSaveStatus(status: SaveStatus, errorText?: string): void {
    saveStatusEl.dataset.status = status;
    saveStatusEl.title = errorText ?? "";
    clear(saveStatusEl);
    if (status === "saved") {
      saveStatusEl.appendChild(icon("check", 14));
      saveStatusEl.appendChild(h("span", { class: "save-status-text" }, "저장됨"));
    } else if (status === "saving") {
      saveStatusEl.appendChild(h("span", { class: "save-spinner", "aria-hidden": "true" }));
      saveStatusEl.appendChild(h("span", { class: "save-status-text" }, "저장 중…"));
    } else {
      saveStatusEl.appendChild(icon("help", 14));
      saveStatusEl.appendChild(h("span", { class: "save-status-text" }, "저장 실패"));
    }
  }

  function scheduleSave(): void {
    setSaveStatus("saving");
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      void saveNow();
    }, 1000);
  }

  async function saveNow(): Promise<boolean> {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (savingPromise) {
      await savingPromise.catch(() => false);
    }
    const target = store.project;
    const key = contentKey(target);
    if (lastSavedKey === key) {
      if (!isCleanedUp) setSaveStatus("saved");
      return true;
    }
    if (!isCleanedUp) setSaveStatus("saving");
    const current = (async (): Promise<boolean> => {
      try {
        await putProject(target);
        lastSavedKey = key;
        settings = saveSettings({ lastProjectId: target.id });
        if (!isCleanedUp) {
          if (contentKey(store.project) === key) setSaveStatus("saved");
          else setSaveStatus("saving");
        }
        return true;
      } catch (error) {
        const message = errorMessage(
          error,
          "저장하지 못했어요. 이 기기의 저장 공간을 확인한 뒤 다시 시도해 주세요.",
        );
        if (!isCleanedUp) {
          setSaveStatus("error", message);
          showEditorError(message);
        }
        return false;
      } finally {
        savingPromise = null;
      }
    })();
    savingPromise = current;
    return current;
  }

  /* ───────────────────────── 재생 ───────────────────────── */

  function updatePlayButton(): void {
    const playing = store.playing;
    const dur = store.project.durationSec;
    const mid = !playing && store.currentTime > 0.005 && store.currentTime < dur - 0.005;
    const label = playing ? "일시정지" : mid ? "계속 재생" : "공연 재생";
    const key = `${playing}|${label}`;
    if (key === lastPlayUiKey) return;
    lastPlayUiKey = key;
    clear(playIconHost);
    playIconHost.appendChild(icon(playing ? "pause" : "play", 20));
    playLabelEl.textContent = label;
    playBtnBig.classList.toggle("is-playing", playing);
    playBtnBig.setAttribute("aria-label", playing ? "공연 일시정지" : mid ? "이어서 공연 재생" : "공연 재생");
  }

  function updateTimeReadout(): void {
    const dur = store.project.durationSec;
    timeReadout.textContent = `${formatClock(store.currentTime, 1)} / ${formatClock(dur, 1)}`;
    updateKfButtonLabel();
    updateDraftHint();
    updatePlayButton();
  }

  function updateKfButtonLabel(): void {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    const existing = puppet
      ? keyframeAt(trackFor(store.project, puppet.id), roundTime(store.currentTime))
      : undefined;
    const labelEl = saveKfBtn.querySelector<HTMLElement>(".save-kf-label");
    if (labelEl) labelEl.textContent = existing ? "현재 포즈 덮어쓰기" : "현재 포즈 저장";
    saveKfBtn.title = existing
      ? "현재 시각의 키프레임을 지금 포즈로 덮어쓰기 (K)"
      : "현재 포즈를 키프레임으로 저장 (K)";
    saveKfBtn.classList.toggle("is-overwrite", Boolean(existing));
  }

  function updateDraftHint(): void {
    const puppetId = store.selectedPuppetId;
    const unsaved = Boolean(!store.playing && puppetId && store.hasUnsavedPose(puppetId));
    draftHintEl.hidden = !unsaved;
  }

  function updateHistoryButtons(): void {
    const canUndo = store.canUndo;
    const canRedo = store.canRedo;
    undoBtn.setAttribute("aria-disabled", canUndo ? "false" : "true");
    redoBtn.setAttribute("aria-disabled", canRedo ? "false" : "true");
    undoBtn.classList.toggle("is-disabled", !canUndo);
    redoBtn.classList.toggle("is-disabled", !canRedo);
  }

  /** 온전 스킨: 선택한 인형의 이전·다음 키프레임 포즈를 반투명 실루엣으로 만든다. */
  function buildOnionSkins(): OnionSkin[] {
    if (store.playing || !settings.showOnionSkin || !store.selectedPuppetId) return [];
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!puppet) return [];
    const { prev, next } = neighborKeyframes(trackFor(store.project, puppet.id), store.currentTime);
    const skins: OnionSkin[] = [];
    if (prev) skins.push({ puppetId: puppet.id, pose: prev.pose, alpha: 0.24 });
    if (next) skins.push({ puppetId: puppet.id, pose: next.pose, alpha: 0.16 });
    return skins;
  }

  function paintStage(): void {
    if (!stageCtx) return;
    const playing = store.playing;
    renderFrame(store.project, store.currentTime, stageCtx, {
      edit: !playing,
      livePoses: playing ? undefined : store.livePoses,
      selectedPuppetId: playing ? null : store.selectedPuppetId,
      selectedPartId: playing ? null : store.selectedPartId,
      selectedPuppetIds: playing ? undefined : store.selectedGroupIds,
      selectedPropId: playing ? null : store.selectedPropId,
      onionSkins: playing ? undefined : buildOnionSkins(),
      guides: playing ? null : activeGuides,
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
      subtitleOutline: settings.subtitleOutline,
      // 오프닝·엔딩 연출은 재생 중에만 그려 편집 중 장면이 가려지지 않게 한다.
      hideDirection: !playing,
    });
  }

  /** 효과음·BGM·사전 녹음 내레이션을 한 번에 예약한다. (미리보기 재생 공용) */
  function scheduleShowAudio(fromTime: number): void {
    const project = store.project;
    const narration: NarrationPlaybackItem[] = narrationManager.playbackItems(project.subtitles);
    effectPlayer.start(project.effects, {
      enabled: project.soundEnabled,
      volume: settings.volume,
      fromTimeSec: fromTime,
      untilTimeSec: project.durationSec,
      speed: settings.playbackRate,
      bgm: project.bgm,
      narration,
    });
  }

  /** 반복 구간이 켜져 있으면 반복 시작 시각, 아니면 현재 시각(끝이면 0)에서 재생을 시작한다. */
  function playbackStartTime(): number {
    const duration = store.project.durationSec;
    if (loopRange?.enabled) {
      if (loopRange.endSec > loopRange.startSec && loopRange.endSec <= duration + 0.001) return loopRange.startSec;
    }
    if (store.currentTime >= duration - 0.005) return 0;
    return store.currentTime;
  }

  function updateStageSelectionLabel(): void {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (puppet) {
      const pose = store.livePoses[puppet.id] ?? poseAt(trackFor(store.project, puppet.id), store.currentTime, {
        angles: Object.fromEntries(puppet.parts.map((p) => [p.id, p.angleDeg])),
        root: { ...puppet.root },
        opacity: 1,
      });
      const part = store.selectedPartId ? getPart(puppet, store.selectedPartId) : null;
      const groupCount = store.selectedGroupIds.length;
      const groupSuffix = groupCount > 1 ? ` · 함께 선택 ${groupCount}개` : "";
      if (part) {
        stageSelectionEl.textContent = `선택: ${puppet.name} · ${part.name} ${Math.round(pose.angles[part.id] ?? part.angleDeg)}°${groupSuffix}`;
      } else {
        stageSelectionEl.textContent = `선택: ${puppet.name}${groupCount > 1 ? ` 외 ${groupCount - 1}개 함께 선택` : " · 파츠를 고르면 관절이 강조돼요"}`;
      }
      return;
    }
    const prop = store.project.props.find((p) => p.id === store.selectedPropId);
    if (prop) {
      stageSelectionEl.textContent = `선택한 소품: ${PROP_LABELS[prop.kind]} (레이어 ${prop.layer})`;
      return;
    }
    stageSelectionEl.textContent = "선택 없음";
  }

  function updateStageAria(): void {
    const project = store.project;
    const t = store.currentTime;
    const sel = project.puppets.find((p) => p.id === store.selectedPuppetId);
    let poseText = "선택한 인형 없음";
    if (sel) {
      const pose = store.playing
        ? poseAt(trackFor(project, sel.id), t, {
            angles: Object.fromEntries(sel.parts.map((p) => [p.id, p.angleDeg])),
            root: { ...sel.root },
            opacity: 1,
          })
        : store.livePoses[sel.id] ?? poseAt(trackFor(project, sel.id), t, {
            angles: Object.fromEntries(sel.parts.map((p) => [p.id, p.angleDeg])),
            root: { ...sel.root },
            opacity: 1,
          });
      const angles = partTreeOrder(sel.parts)
        .map(({ part }) => `${part.name} ${Math.round(pose.angles[part.id] ?? part.angleDeg)}도`)
        .join(", ");
      const groupNames = store.groupPuppetIds
        .map((id) => project.puppets.find((p) => p.id === id)?.name)
        .filter(Boolean);
      const groupText = groupNames.length > 0 ? ` 함께 선택한 인형: ${groupNames.join(", ")}.` : "";
      poseText = `선택한 인형 ${sel.name}, 위치 ${Math.round(pose.root.x)}, ${Math.round(pose.root.y)}, 크기 ${Math.round(pose.root.scale * 100)}%, 투명도 ${Math.round(pose.opacity * 100)}%${pose.root.flipX ? ", 좌우 반전" : ""}.${groupText} 포즈 요약: ${angles}`;
    }
    const active = activeSubtitles(project.subtitles, t);
    const subtitleText = active.length > 0
      ? `표시 중인 자막: ${active.map((c) => `${c.speaker ? `${c.speaker}: ` : ""}${c.text}`).join(" / ")}.`
      : "표시 중인 자막 없음.";
    stageCanvas.setAttribute(
      "aria-label",
      `그림자 인형극 무대. ${t.toFixed(1)}초, 전체 ${project.durationSec}초. ${poseText}. ${subtitleText}${store.playing ? " 재생 중." : ""}`,
    );
  }

  let renderScheduled = 0;
  function scheduleStageRender(): void {
    if (renderScheduled) return;
    renderScheduled = requestAnimationFrame(() => {
      renderScheduled = 0;
      paintStage();
      updateStageAria();
      updateStageSelectionLabel();
    });
  }

  function tickPlayback(now: number, session: number): void {
    if (!store.playing || session !== playSession) return;
    const duration = store.project.durationSec;
    const elapsed = ((now - playStartPerf) / 1000) * settings.playbackRate;
    const t = playStartTime + elapsed;
    if (loopRange?.enabled && loopRange.endSec - loopRange.startSec >= 0.2 && loopRange.endSec <= duration + 0.001) {
      if (t >= loopRange.endSec) {
        // A–B 반복: 시작 시각으로 돌아가 효과음·BGM·내레이션도 다시 예약한다.
        const restartAt = loopRange.startSec;
        store.setTime(restartAt, { source: "play" });
        playStartPerf = now;
        playStartTime = restartAt;
        scheduleShowAudio(restartAt);
        paintStage();
        rafId = requestAnimationFrame((next) => tickPlayback(next, session));
        return;
      }
    }
    if (t >= duration) {
      store.setTime(duration, { source: "play" });
      finishPlayback();
      return;
    }
    const prevSec = Math.floor(store.currentTime);
    store.setTime(t, { source: "play" });
    paintStage();
    if (Math.floor(t) !== prevSec) {
      updateStageAria();
      updateStageSelectionLabel();
    }
    rafId = requestAnimationFrame((next) => tickPlayback(next, session));
  }

  function startPlayback(fromTime: number): void {
    if (store.playing) return;
    const duration = store.project.durationSec;
    let start = clamp(fromTime, 0, duration);
    if (start >= duration - 0.005) start = 0;
    store.setTime(start, { source: "seek", sync: false });
    store.setPlaying(true);
    playSession += 1;
    const session = playSession;
    playStartPerf = performance.now();
    playStartTime = start;
    scheduleShowAudio(start);
    updatePlayButton();
    updateDraftHint();
    updateStageSelectionLabel();
    updateStageAria();
    paintStage();
    announce(
      settings.playbackRate === 0.5
        ? "공연을 0.5배속으로 재생합니다. 녹화는 항상 1배속이에요."
        : "공연을 재생합니다.",
    );
    rafId = requestAnimationFrame((now) => tickPlayback(now, session));
  }

  function pausePlayback(announceIt = true): void {
    if (!store.playing) return;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    playSession += 1;
    effectPlayer.stop();
    store.setPlaying(false);
    store.syncLivePoses(store.currentTime);
    updatePlayButton();
    updateDraftHint();
    if (announceIt) announce("공연을 일시정지했어요. 계속 재생을 누르면 이어서 볼 수 있어요.");
  }

  function finishPlayback(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    playSession += 1;
    effectPlayer.stop();
    store.setPlaying(false);
    store.syncLivePoses(store.currentTime);
    updatePlayButton();
    updateDraftHint();
    updateStageAria();
    updateStageSelectionLabel();
    paintStage();
    announce("공연 재생이 끝났어요. ‘처음으로’를 누르면 처음으로 돌아가요.");
  }

  function togglePlayPause(): void {
    if (store.playing) {
      pausePlayback();
      return;
    }
    startPlayback(playbackStartTime());
  }

  function handlePlayBig(): void {
    if (store.playing) {
      pausePlayback();
      return;
    }
    startPlayback(playbackStartTime());
  }

  function seekTo(timeSec: number): void {
    if (store.playing) pausePlayback(false);
    const next = clampTime(timeSec, store.project.durationSec, true);
    store.setTime(next, { source: "seek" });
    updateTimeReadout();
  }

  function stepBy(deltaSec: number): void {
    if (store.playing) pausePlayback(false);
    const next = stepTime(store.currentTime, deltaSec, store.project.durationSec);
    store.setTime(next, { source: "seek" });
    updateTimeReadout();
    announce(`${next.toFixed(1)}초로 이동했어요.`);
  }

  function handleRestart(): void {
    if (store.playing) pausePlayback(false);
    store.setTime(0, { source: "seek" });
    updateTimeReadout();
    announce("처음으로 이동했어요.");
  }

  async function requestSaveKeyframe(): Promise<void> {
    if (store.playing) pausePlayback(false);
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!puppet) {
      showEditorError("먼저 무대에서 인형을 선택해 주세요.");
      return;
    }
    const duration = store.project.durationSec;
    const timeSec = roundTime(clampTime(store.currentTime, duration, true));
    const easing: Easing = easingSelect.value === "linear" ? "linear" : "easeInOut";
    const existing = keyframeAt(trackFor(store.project, puppet.id), timeSec);
    if (existing) {
      const ok = await openConfirmDialog({
        title: "키프레임을 덮어쓸까요?",
        message: `‘${puppet.name}’ 인형의 ${timeSec.toFixed(2)}초 키프레임이 이미 있어요. 지금 포즈로 덮어쓸까요?`,
        detail: "덮어쓴 키프레임은 실행 취소(Ctrl/Cmd+Z)로 되돌릴 수 있어요.",
        confirmLabel: "덮어쓰기",
        focusConfirm: true,
      });
      if (!ok) return;
    }
    try {
      const result = store.saveSelectedKeyframe(easing, { overwrite: Boolean(existing) });
      announce(
        `${puppet.name} 인형 ${result.timeSec.toFixed(2)}초에 키프레임을 ${result.overwritten ? "덮어썼" : "저장했"}어요. (${result.count}/12)`,
      );
      updateTimeReadout();
    } catch (error) {
      const message =
        error instanceof KeyframeLimitError
          ? error.message
          : error instanceof KeyframeExistsError
            ? error.message
            : errorMessage(error);
      showEditorError(message);
      if (error instanceof KeyframeLimitError) {
        // 키프레임이 가득 찬 경우 저장 버튼 근처(타임라인/키프레임 목록)로 포커스를 옮겨 해결 지점을 알려 준다.
        saveKfBtn.focus({ preventScroll: false });
      }
    }
  }

  async function requestDeletePart(): Promise<void> {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    const part = puppet && store.selectedPartId ? getPart(puppet, store.selectedPartId) : null;
    if (!puppet || !part) return;
    if (part.parentId === null) {
      showEditorError("루트 파츠는 삭제할 수 없어요. 인형 전체는 ‘무대에서 빼기’로 삭제해 주세요.");
      return;
    }
    const descendants = descendantIds(puppet.parts, part.id);
    const ok = await openConfirmDialog({
      title: "파츠를 삭제할까요?",
      message:
        descendants.length > 0
          ? `‘${part.name}’ 파츠와 자식 파츠 ${descendants.length}개를 함께 삭제할까요?`
          : `‘${part.name}’ 파츠를 삭제할까요?`,
      detail: "자식 파츠도 함께 사라지고, 이 인형의 키프레임 각도에서도 삭제됩니다. 실행 취소로 되돌릴 수 있어요.",
      confirmLabel: "함께 삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      if (store.deletePart(puppet.id, part.id)) {
        announce(`${part.name} 파츠${descendants.length > 0 ? `와 자식 ${descendants.length}개` : ""}를 삭제했어요.`);
      }
    } catch (error) {
      showEditorError(errorMessage(error));
    }
  }

  async function handleUndoRedo(kind: "undo" | "redo"): Promise<void> {
    if (store.playing) pausePlayback(false);
    if (kind === "undo") {
      if (!store.undo()) {
        announce("되돌릴 작업이 없어요.");
        return;
      }
      announce("실행 취소했어요.");
    } else {
      if (!store.redo()) {
        announce("다시 실행할 작업이 없어요.");
        return;
      }
      announce("다시 실행했어요.");
    }
    updateTimeReadout();
    updateTabCounts();
    updateHistoryButtons();
  }

  /* ───────────────────────── 길이·설정 ───────────────────────── */

  async function requestDurationChange(newDuration: number): Promise<boolean> {
    const current = store.project.durationSec;
    if (newDuration === current) return false;
    if (newDuration < current) {
      const counts = countContentBeyondDuration(store.project, newDuration);
      if (counts.total > 0) {
        const parts: string[] = [];
        if (counts.keyframes > 0) parts.push(`키프레임 ${counts.keyframes}개`);
        if (counts.subtitles > 0) parts.push(`자막 ${counts.subtitles}개`);
        if (counts.effects > 0) parts.push(`효과음 ${counts.effects}개`);
        const ok = await openConfirmDialog({
          title: "공연 길이를 줄일까요?",
          message: `공연을 ${newDuration}초로 줄이면 끝부분의 ${parts.join(", ")}가 정리돼요.`,
          detail:
            "끝을 조금 넘는 자막은 끝 시각이 새 공연 길이에 맞춰 잘리고, 시작 시각이 넘는 자막·키프레임·효과음은 삭제됩니다. 실행 취소로 되돌릴 수 있어요.",
          confirmLabel: "줄이기",
        });
        if (!ok) return false;
      }
    }
    if (store.playing) pausePlayback(false);
    try {
      const changed = store.setDuration(newDuration);
      if (changed) {
        updateTimeReadout();
        if (loopRange) {
          loopRange =
            loopRange.startSec >= newDuration - 0.2
              ? null
              : { ...loopRange, endSec: Math.min(loopRange.endSec, newDuration) };
          timeline?.renderAll();
        }
        announce(`공연 길이를 ${newDuration}초로 바꿨어요.`);
      }
      return changed;
    } catch (error) {
      showEditorError(errorMessage(error));
      return false;
    }
  }

  function updateSettings(patch: Partial<Settings>): void {
    settings = saveSettings({ ...settings, ...patch });
    subtitlePanel?.refresh();
    effectPanel?.refresh();
    if (typeof speed05Btn !== "undefined") syncPlaybackOptionButtons();
    scheduleStageRender();
  }

  function syncPlaybackOptionButtons(): void {
    if (speed05Btn) {
      const active = settings.playbackRate === 0.5;
      speed05Btn.setAttribute("aria-pressed", active ? "true" : "false");
      speed05Btn.classList.toggle("is-pressed", active);
    }
    if (speed1Btn) {
      const active = settings.playbackRate === 1;
      speed1Btn.setAttribute("aria-pressed", active ? "true" : "false");
      speed1Btn.classList.toggle("is-pressed", active);
    }
    if (onionBtn) {
      onionBtn.setAttribute("aria-pressed", settings.showOnionSkin ? "true" : "false");
      onionBtn.classList.toggle("is-pressed", settings.showOnionSkin);
    }
  }

  function setPlaybackRate(rate: 0.5 | 1): void {
    if (settings.playbackRate === rate) return;
    const wasPlaying = store.playing;
    const at = store.currentTime;
    if (wasPlaying) pausePlayback(false);
    updateSettings({ playbackRate: rate });
    if (wasPlaying) startPlayback(at);
    announce(
      rate === 0.5
        ? "재생 속도를 0.5배속으로 바꿨어요. 천천히 확인할 수 있고, 녹화는 항상 1배속이에요."
        : "재생 속도를 1배속으로 바꿨어요.",
    );
  }

  function toggleOnionSkin(): void {
    const next = !settings.showOnionSkin;
    updateSettings({ showOnionSkin: next });
    announce(
      next
        ? "온전 스킨을 켰어요. 선택한 인형의 이전·다음 키프레임 포즈가 반투명 실루엣으로 보여요."
        : "온전 스킨을 껐어요.",
    );
  }

  function updateTabCounts(): void {
    const counts = {
      props: store.project.props.length,
      subtitles: store.project.subtitles.length,
      effects: store.project.effects.length,
    };
    for (const tab of TABS) {
      if (!tab.count) continue;
      const el = document.getElementById(`tab-count-${tab.name}`);
      if (el) el.textContent = String(counts[tab.count]);
    }
  }

  /* ───────────────────────── 소품·인형·보관함 동작 ───────────────────────── */

  function buildLibraryCopy(puppet: Puppet): Puppet {
    return clonePuppet(puppet, {
      newIds: true,
      id: uid("lib"),
      root: defaultStageRoot(puppet, { scale: 1, centerX: 480, floorY: 462 }),
    });
  }

  function persistLibraryPuppet(puppet: Puppet): number {
    const list = saveSavedPuppet(puppet);
    savedPuppets = list;
    puppetPanel?.refresh();
    return list.length;
  }

  function handleOpenBuilder(): void {
    const sel = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!sel) {
      showEditorError("먼저 무대에서 인형을 선택해 주세요.");
      return;
    }
    if (store.playing) pausePlayback(false);
    openPuppetBuilder({
      puppet: sel,
      onSave: (working) => {
        const changed = store.replacePuppetFromBuilder(sel.id, working, `${working.name} 인형 편집`);
        announce(`‘${working.name}’ 인형을 저장했어요.`);
        if (changed) showEditorInfo("인형 편집 내용을 무대와 키프레임에 반영했어요.", "success", 3000);
      },
      onSaveToLibrary: (working) => {
        const copy = buildLibraryCopy(working);
        copy.name = working.name;
        return persistLibraryPuppet(copy);
      },
    });
  }

  function handleSaveToLibrary(): void {
    const sel = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!sel) {
      showEditorError("먼저 무대에서 인형을 선택해 주세요.");
      return;
    }
    try {
      const count = persistLibraryPuppet(buildLibraryCopy(sel));
      announce(`‘${sel.name}’을(를) 내 인형에 저장했어요. (${count}/${MAX_SAVED_PUPPETS})`);
    } catch (error) {
      showEditorError(errorMessage(error));
    }
  }

  async function handleDeleteSelectedPuppet(): Promise<void> {
    const sel = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!sel) {
      showEditorError("먼저 무대에서 인형을 선택해 주세요.");
      return;
    }
    const ok = await openConfirmDialog({
      title: "무대에서 인형을 뺄까요?",
      message: `‘${sel.name}’ 인형을 무대에서 뺄까요?`,
      detail: "이 인형에 저장한 키프레임도 함께 사라져요. 실행 취소로 되돌릴 수 있어요.",
      confirmLabel: "무대에서 빼기",
      danger: true,
    });
    if (!ok) return;
    const removed = store.removePuppet(sel.id);
    if (removed) {
      announce(`‘${removed}’ 인형을 무대에서 뺐어요.`);
    }
  }

  function handleAddPreset(key: PresetKey): void {
    try {
      const created = store.addPuppet(createPreset(key));
      announce(`${PRESET_LABELS[key]} 인형 ‘${created.name}’을(를) 무대에 추가했어요.`);
    } catch (error) {
      showEditorError(errorMessage(error));
    }
  }

  function handleAddSavedPuppet(id: string): void {
    const source = savedPuppets.find((p) => p.id === id);
    if (!source) {
      showEditorError("보관함에서 인형을 찾지 못했어요. 목록을 새로 불러와 주세요.");
      savedPuppets = loadSavedPuppets();
      puppetPanel.refresh();
      return;
    }
    try {
      const created = store.addPuppet(deepClone(source));
      announce(`보관함의 ‘${source.name}’ 인형을 무대에 추가했어요.`);
      void created;
    } catch (error) {
      showEditorError(errorMessage(error));
    }
  }

  async function handleDeleteSavedPuppet(id: string): Promise<void> {
    const target = savedPuppets.find((p) => p.id === id);
    if (!target) return;
    const ok = await openConfirmDialog({
      title: "보관함에서 인형을 삭제할까요?",
      message: `‘${target.name}’ 인형을 내 인형 보관함에서 삭제할까요?`,
      detail: "무대에 이미 놓인 인형과 공연은 그대로 남아요.",
      confirmLabel: "보관함에서 삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      savedPuppets = deleteSavedPuppetLocal(id);
      puppetPanel.refresh();
      announce(`‘${target.name}’을(를) 보관함에서 삭제했어요.`);
    } catch (error) {
      showEditorError(errorMessage(error));
    }
  }

  /* ───────────────────────── 내보내기·녹화 ───────────────────────── */

  function commitTitle(): boolean {
    const value = normalizeTitle(titleInput.value);
    if (!value) {
      showEditorError("공연 이름은 한 글자 이상이어야 해요. (30자 이내)");
      titleInput.value = store.project.title;
      titleInput.focus();
      return false;
    }
    if (value === store.project.title) {
      titleInput.value = value;
      return true;
    }
    store.setTitle(value);
    titleInput.value = store.project.title;
    document.title = `${store.project.title} · 그림자 인형극 스튜디오`;
    announce(`공연 이름을 ‘${store.project.title}’(으)로 바꿨어요.`);
    return true;
  }

  function handleExportJson(): void {
    if (store.playing) pausePlayback(false);
    try {
      const text = serializeProjectJson(store.project);
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_JSON_BYTES) {
        showEditorError("프로젝트가 1MB를 넘어 JSON 파일로 저장할 수 없어요. 인형·키프레임·자막을 조금 줄여 주세요.");
        return;
      }
      const blob = new Blob([text], { type: "application/json" });
      const filename = projectJsonFilename(store.project);
      downloadBlob(blob, filename);
      showEditorInfo(`프로젝트 JSON 파일(${filename})을 내려받았어요.`, "success", 3500);
    } catch (error) {
      showEditorError(errorMessage(error, "프로젝트 JSON을 만들지 못했어요. 다시 시도해 주세요."));
    }
  }

  function handlePosterClick(): void {
    if (store.playing) pausePlayback(false);
    openPosterDialog({
      project: store.project,
      settings,
      timeSec: store.currentTime,
      livePoses: store.livePoses,
      onExported: (message) => showEditorInfo(message, "success", 3500),
    });
  }

  async function handleRecordClick(): Promise<void> {
    if (!recordSupport.supported) return;
    if (store.playing) pausePlayback(false);
    const draftPuppets = store.project.puppets.filter((p) => store.hasUnsavedPose(p.id));
    if (draftPuppets.length > 0) {
      const names = draftPuppets.map((p) => `‘${p.name}’`).join(", ");
      const ok = await openConfirmDialog({
        title: "저장하지 않은 포즈가 있어요",
        message: `${names} 인형의 포즈가 아직 키프레임으로 저장되지 않았어요.`,
        detail:
          "영상에는 키프레임으로 저장한 포즈만 담깁니다. ‘녹화 열기’를 누르면 지금 저장된 공연으로 녹화하고, ‘돌아가서 저장’을 누르면 녹화를 열지 않아요.",
        confirmLabel: "녹화 열기",
        cancelLabel: "돌아가서 저장",
      });
      if (!ok) {
        announce("녹화를 열지 않았어요. K를 눌러 포즈를 저장한 뒤 다시 시도해 주세요.");
        return;
      }
    }
    openRecordDialog({
      project: store.project,
      settings,
      getNarration: () => narrationManager.playbackItems(store.project.subtitles),
    });
  }

  function handleExportSrt(): void {
    const subtitles = store.project.subtitles;
    if (subtitles.length === 0) {
      showEditorError("내보낼 자막이 없어요. 먼저 자막을 추가해 주세요.");
      return;
    }
    downloadBlob(new Blob([toSrt(subtitles)], { type: "application/x-subrip;charset=utf-8" }), srtFilename(store.project.title));
    announce(`자막 ${subtitles.length}개를 SRT 파일로 내려받았어요.`);
  }

  async function requestDeleteProp(): Promise<void> {
    const prop = store.project.props.find((p) => p.id === store.selectedPropId);
    if (!prop) return;
    const label = PROP_LABELS[prop.kind];
    const ok = await openConfirmDialog({
      title: "소품을 삭제할까요?",
      message: `선택한 소품 ‘${label}’을(를) 무대에서 삭제할까요?`,
      detail: "실행 취소(Ctrl/Cmd+Z)로 되돌릴 수 있어요.",
      confirmLabel: "소품 삭제",
      danger: true,
    });
    if (!ok) return;
    if (store.deleteProp(prop.id)) announce(`${label} 소품을 삭제했어요.`);
  }

  /** [ / ] : 선택한 소품의 앞뒤 레이어, 선택한 인형의 그리기 순서를 한 칸 옮긴다. */
  function handleLayerShortcut(dir: 1 | -1): void {
    if (store.playing) return;
    if (store.selectedPropId) {
      const prop = store.project.props.find((p) => p.id === store.selectedPropId);
      if (!prop) return;
      const label = PROP_LABELS[prop.kind];
      if (store.shiftPropLayer(prop.id, dir)) {
        const next = store.project.props.find((p) => p.id === prop.id);
        announce(`${label} 소품을 ${dir === 1 ? "앞" : "뒤"}으로 옮겼어요. (레이어 ${next?.layer ?? prop.layer})`);
      } else {
        announce(dir === 1 ? "이미 가장 앞 레이어예요." : "이미 가장 뒤 레이어예요.");
      }
      return;
    }
    if (store.selectedPuppetId) {
      const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
      if (!puppet) return;
      if (store.movePuppetOrder(puppet.id, dir)) {
        announce(`${puppet.name} 인형을 ${dir === 1 ? "앞" : "뒤"} 순서로 옮겼어요.`);
      } else {
        announce(dir === 1 ? "이미 가장 앞에 그려지는 인형이에요." : "이미 가장 뒤에 그려지는 인형이에요.");
      }
    }
  }

  function handleOpenSettings(): void {
    if (store.playing) pausePlayback(false);
    openSettingsDialog({
      settings,
      soundEnabled: store.project.soundEnabled,
      onSoundEnabledChange: (enabled) => {
        store.setSoundEnabled(enabled);
        announce(enabled ? "이 공연의 효과음을 켰어요." : "이 공연을 무음으로 바꿨어요.");
      },
      onChange: (patch) => {
        updateSettings(patch);
      },
    });
  }

  function handleCopyPose(): void {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!puppet) {
      showEditorError("먼저 무대에서 포즈를 복사할 인형을 선택해 주세요.");
      return;
    }
    if (store.copySelectedPose()) {
      announce(`${puppet.name}의 현재 포즈를 복사했어요. V로 다른 인형이나 시각에 붙여넣을 수 있어요.`);
    }
  }

  function handlePastePose(): void {
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (!puppet) {
      showEditorError("먼저 무대에서 포즈를 붙여넣을 인형을 선택해 주세요.");
      return;
    }
    if (!store.poseClipboard) {
      announce("복사한 포즈가 없어요. 먼저 C를 눌러 포즈를 복사해 주세요.");
      return;
    }
    if (store.pastePoseToSelected()) {
      const unsaved = store.hasUnsavedPose(puppet.id);
      announce(`복사한 포즈를 ‘${puppet.name}’에게 붙여넣었어요.${unsaved ? " K를 눌러 키프레임으로 저장하세요." : ""}`);
    }
  }

  function setMoreMenu(open: boolean): void {
    moreMenuOpen = open;
    const menu = document.getElementById("top-secondary");
    menu?.classList.toggle("is-open", open);
    moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function onDocumentPointerDown(event: Event): void {
    if (!moreMenuOpen) return;
    const target = event.target as Node | null;
    const menu = document.getElementById("top-secondary");
    if (menu && target && (menu.contains(target) || moreBtn.contains(target))) return;
    setMoreMenu(false);
  }

  function onDocumentKeyDownExtra(event: KeyboardEvent): void {
    if (event.key === "Escape" && moreMenuOpen) {
      setMoreMenu(false);
      moreBtn.focus({ preventScroll: true });
    }
  }

  function handleOpenPresentation(): void {
    if (store.playing) pausePlayback(false);
    if (stageFocusMode) setStageFocus(false, false);
    openPresentationDialog({
      project: store.project,
      settings,
      items: [{ project: store.project, narration: narrationManager.playbackItems(store.project.subtitles) }],
    });
  }

  function handleOpenShare(): void {
    if (store.playing) pausePlayback(false);
    openShareDialog({ project: store.project, puppets: savedPuppets });
  }

  async function startTemplateProject(id: TemplateId): Promise<boolean> {
    if (store.playing) pausePlayback(false);
    const existing = await listProjects();
    if (existing.length >= MAX_PROJECTS) {
      throw new Error("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 정리한 뒤 다시 시작해 주세요.");
    }
    const project = createTemplateProject(id);
    await putProject(project);
    await saveNow();
    ctx.navigate(`#/edit/${project.id}`);
    return true;
  }

  function openGuideFromEditor(): void {
    if (store.playing) pausePlayback(false);
    openGuideDialog({
      onPrintPatterns: () => printPuppetPatterns(),
      onPrintStoryboard: () => printStoryboard(),
      onPrintRubric: (assessment) => printRubricAndChecklist(assessment),
      onPrintEnglish: () => printEnglishKit(),
      onPrintFeedback: () => printFeedbackSlips(),
      onStartTemplate: (id) => startTemplateProject(id),
      onOpenTour: () => openTeacherTour(),
    });
  }

  function setStageFocus(on: boolean, announceIt = true): void {
    stageFocusMode = on;
    editorShellEl.classList.toggle("is-stage-focus", on);
    if (typeof stageFocusBtn !== "undefined" && stageFocusBtn) {
      stageFocusBtn.setAttribute("aria-pressed", on ? "true" : "false");
      stageFocusBtn.classList.toggle("is-pressed", on);
      stageFocusBtn.textContent = on ? "기본 화면" : "무대 크게";
      stageFocusBtn.setAttribute("aria-label", on ? "기본 편집 화면으로 돌아가기" : "무대 크게 보기");
    }
    scheduleStageRender();
    if (announceIt) {
      announce(
        on
          ? "무대를 크게 보여요. 인스펙터와 타임라인을 숨겼어요. ‘기본 화면’을 누르면 돌아와요."
          : "기본 편집 화면으로 돌아왔어요.",
      );
    }
  }

  async function handleBack(): Promise<void> {
    if (!commitTitle()) return;
    if (store.playing) pausePlayback(false);
    const ok = await saveNow();
    if (!ok) return;
    ctx.navigate("#/home");
  }

  /* ───────────────────────── 전역 키보드·탭·이탈 ───────────────────────── */

  function onGlobalKeyDown(event: KeyboardEvent): void {
    if (isAnyDialogOpen()) return;
    const target = event.target as HTMLElement | null;
    const typing = isTypingTarget(target);
    const interactive = target instanceof HTMLElement
      ? target.closest('input, select, textarea, button, a, summary, [role="tab"], [contenteditable="true"]')
      : null;
    const key = event.key;
    const mod = event.ctrlKey || event.metaKey;

    if (mod && (key === "z" || key === "Z")) {
      if (typing) return;
      event.preventDefault();
      if (event.repeat) return;
      void handleUndoRedo(event.shiftKey ? "redo" : "undo");
      return;
    }
    if (mod && (key === "y" || key === "Y")) {
      if (typing) return;
      event.preventDefault();
      if (event.repeat) return;
      void handleUndoRedo("redo");
      return;
    }
    if (typing) return;
    if (mod || event.altKey) return;

    if (key === "?") {
      event.preventDefault();
      if (event.repeat) return;
      openShortcutsDialog();
      return;
    }
    if (key === "[" || key === "]") {
      if (interactive && target !== stageCanvas) return;
      event.preventDefault();
      if (event.repeat) return;
      handleLayerShortcut(key === "]" ? 1 : -1);
      return;
    }
    if (key === "c" || key === "C") {
      event.preventDefault();
      if (event.repeat) return;
      handleCopyPose();
      return;
    }
    if (key === "v" || key === "V") {
      event.preventDefault();
      if (event.repeat) return;
      handlePastePose();
      return;
    }

    const isSpace = key === " " || event.code === "Space";
    if (isSpace) {
      if (interactive) return;
      event.preventDefault();
      if (event.repeat) return;
      togglePlayPause();
      return;
    }
    if (key === "k" || key === "K") {
      event.preventDefault();
      if (event.repeat) return;
      void requestSaveKeyframe();
      return;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      if (interactive && target !== stageCanvas) return;
      event.preventDefault();
      const delta = (key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 1 : 0.1);
      stepBy(delta);
      return;
    }
    if (key === "Delete") {
      const active = document.activeElement;
      const allowed = active === stageCanvas || active === document.body || active === null;
      if (!allowed) return;
      if (store.selectedPuppetId && store.selectedPartId) {
        event.preventDefault();
        if (event.repeat) return;
        void requestDeletePart();
      } else if (store.selectedPropId) {
        event.preventDefault();
        if (event.repeat) return;
        void requestDeleteProp();
      }
    }
  }

  function onVisibilityChange(): void {
    if (isCleanedUp) return;
    if (document.hidden) {
      if (store.playing) {
        pausePlayback(false);
        hiddenPaused = true;
      }
      void saveNow();
    } else if (hiddenPaused) {
      hiddenPaused = false;
      showBanner(
        bannerHost,
        "탭이 숨겨져 재생을 일시정지했어요. ‘계속 재생’을 누르면 이어서 볼 수 있어요.",
        { kind: "info", timeoutMs: 5000 },
      );
      announce("탭이 숨겨져 재생을 일시정지했어요.");
    }
  }

  function onPageHide(): void {
    void saveNow();
  }

  /* ───────────────────────── DOM 골격 ───────────────────────── */

  clear(root);

  const bannerHost = h("div", {
    id: "editor-banners",
    class: "banner-stack editor-banner-stack",
    "aria-live": "assertive",
  });

  const titleInput = h("input", {
    type: "text",
    id: "project-title",
    class: "title-input",
    value: store.project.title,
    maxlength: "30",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "공연 이름 (30자 이내)",
    onchange: () => commitTitle(),
    onkeydown: (event: KeyboardEvent) => {
      if (event.key === "Enter") {
        event.preventDefault();
        titleInput.blur();
      } else if (event.key === "Escape") {
        titleInput.value = store.project.title;
        titleInput.blur();
      }
    },
  }) as HTMLInputElement;

  const saveStatusEl = h("span", {
    id: "save-status",
    class: "save-status",
    role: "status",
    "aria-live": "polite",
  });

  const undoBtn = h(
    "button",
    {
      type: "button",
      id: "btn-undo",
      class: "icon-btn top-icon",
      "aria-label": "실행 취소",
      title: "실행 취소 (Ctrl/Cmd+Z)",
      onclick: () => void handleUndoRedo("undo"),
    },
    icon("undo", 19),
  );
  const redoBtn = h(
    "button",
    {
      type: "button",
      id: "btn-redo",
      class: "icon-btn top-icon",
      "aria-label": "다시 실행",
      title: "다시 실행 (Shift+Ctrl/Cmd+Z)",
      onclick: () => void handleUndoRedo("redo"),
    },
    icon("redo", 19),
  );

  const backBtn = h(
    "button",
    {
      type: "button",
      id: "btn-back",
      class: "btn btn-top btn-back",
      "aria-label": "홈으로 돌아가기",
      onclick: () => void handleBack(),
    },
    icon("back", 18),
    h("span", { class: "top-action-label" }, "홈"),
  );

  const exportBtn = h(
    "button",
    {
      type: "button",
      id: "btn-export-json",
      class: "btn btn-top",
      "aria-label": "프로젝트 JSON 내보내기",
      title: "프로젝트 JSON 내보내기",
      "data-testid": "export-json",
      onclick: () => handleExportJson(),
    },
    icon("download", 17),
    h("span", { class: "top-action-label" }, "JSON 내보내기", enLabel("Export JSON")),
  );
  const posterBtn = h(
    "button",
    {
      type: "button",
      id: "btn-poster",
      class: "btn btn-top",
      "aria-label": "포스터 PNG 저장",
      title: "현재 시각의 무대를 포스터 PNG로 저장",
      "data-testid": "export-poster",
      onclick: () => void handlePosterClick(),
    },
    icon("image", 17),
    h("span", { class: "top-action-label" }, "포스터 PNG", enLabel("Poster")),
  );
  const recordBtn = recordSupport.supported
    ? h(
        "button",
        {
          type: "button",
          id: "btn-record",
          class: "btn btn-record",
          "aria-label": "공연 영상 녹화",
          title: "공연 영상을 WebM으로 녹화",
          "data-testid": "open-record",
          onclick: () => void handleRecordClick(),
        },
        icon("record", 16),
        h("span", { class: "top-action-label" }, "영상 녹화", enLabel("Record")),
      )
    : null;
  const recordUnsupported = recordSupport.supported
    ? null
    : h(
        "span",
        { class: "record-unsupported", id: "record-unsupported", role: "note" },
        "영상 저장을 지원하지 않는 브라우저예요",
      );
  const shareBtn = h(
    "button",
    {
      type: "button",
      id: "btn-share",
      class: "icon-btn top-icon",
      "aria-label": "공연 공유",
      title: "공연 공유 링크와 QR 코드",
      onclick: handleOpenShare,
    },
    icon("share", 19),
  );
  const presentBtn = h(
    "button",
    {
      type: "button",
      id: "btn-present",
      class: "btn btn-top",
      "aria-label": "상영 모드",
      title: "편집 도구 없이 전체 화면으로 공연 상영",
      onclick: handleOpenPresentation,
    },
    icon("eye", 17),
    h("span", { class: "top-action-label" }, "상영", enLabel("Present")),
  );
  const guideBtn = h(
    "button",
    {
      type: "button",
      id: "btn-guide",
      class: "icon-btn top-icon",
      "aria-label": "수업 가이드",
      title: "교사용 수업 가이드와 인쇄 도안",
      onclick: openGuideFromEditor,
    },
    icon("book", 19),
  );
  const settingsBtn = h(
    "button",
    {
      type: "button",
      id: "btn-settings",
      class: "icon-btn top-icon",
      "aria-label": "설정",
      title: "설정",
      onclick: handleOpenSettings,
    },
    icon("settings", 19),
  );

  const moreBtn = h(
    "button",
    {
      type: "button",
      id: "btn-top-more",
      class: "icon-btn top-icon top-more-btn",
      "aria-label": "더보기 메뉴",
      "aria-expanded": "false",
      "aria-controls": "top-secondary",
      title: "더보기 (내보내기·상영·공유·가이드·설정)",
      onclick: (event: MouseEvent) => {
        event.stopPropagation();
        setMoreMenu(!moreMenuOpen);
      },
    },
    icon("more", 20),
  ) as HTMLButtonElement;

  const topbar = h(
    "header",
    { class: "editor-top", role: "banner" },
    h(
      "div",
      { class: "editor-top-left" },
      backBtn,
      h(
        "div",
        { class: "editor-title-group" },
        h("span", { class: "editor-mark", "aria-hidden": "true" }, stampMark(34)),
        titleInput,
      ),
    ),
    h(
      "div",
      { class: "editor-top-mid" },
      saveStatusEl,
      undoBtn,
      redoBtn,
    ),
    h(
      "div",
      { class: "editor-top-actions" },
      recordBtn,
      recordUnsupported,
      moreBtn,
      h(
        "div",
        { class: "top-secondary", id: "top-secondary" },
        exportBtn,
        posterBtn,
        presentBtn,
        shareBtn,
        guideBtn,
        settingsBtn,
      ),
    ),
  );

  /* ── 무대 ── */
  const stageCanvas = h("canvas", {
    id: "stage-canvas",
    class: "stage-canvas",
    width: "960",
    height: "540",
    tabindex: "0",
    role: "img",
    "aria-label": "그림자 인형극 무대",
    "aria-describedby": "stage-help",
  }) as HTMLCanvasElement;
  const stageCtx = stageCanvas.getContext("2d");
  const stageSelectionEl = h("span", { class: "stage-selection-label", id: "stage-selection-label" }, "선택 없음");

  const playIconHost = h("span", { class: "play-icon-host", "aria-hidden": "true" }, icon("play", 20));
  const playLabelEl = h("span", { class: "play-label" }, "공연 재생");
  const playBtnBig = h(
    "button",
    {
      type: "button",
      id: "btn-play-big",
      class: "btn btn-accent big-play",
      "data-testid": "play-big",
      "aria-label": "공연 재생",
      onclick: handlePlayBig,
    },
    playIconHost,
    playLabelEl,
  );
  const restartBtn = h(
    "button",
    {
      type: "button",
      id: "btn-restart",
      class: "icon-btn deck-icon",
      "aria-label": "처음으로",
      title: "처음으로 (0초)",
      "data-testid": "restart",
      onclick: handleRestart,
    },
    icon("skipStart", 19),
  );
  const stepBackBtn = h(
    "button",
    {
      type: "button",
      id: "btn-step-back",
      class: "btn btn-deck-step",
      "aria-label": "0.1초 뒤로",
      title: "0.1초 뒤로 (←, Shift는 1초)",
      onclick: () => stepBy(-0.1),
    },
    icon("chevronLeft", 16),
    h("span", {}, "0.1초"),
  );
  const stepFwdBtn = h(
    "button",
    {
      type: "button",
      id: "btn-step-fwd",
      class: "btn btn-deck-step",
      "aria-label": "0.1초 앞으로",
      title: "0.1초 앞으로 (→, Shift는 1초)",
      onclick: () => stepBy(0.1),
    },
    h("span", {}, "0.1초"),
    icon("chevronRight", 16),
  );
  const timeReadout = h("span", { class: "time-readout", id: "transport-time" }, `${formatClock(0, 1)} / ${formatClock(store.project.durationSec, 1)}`);
  const easingSelect = h(
    "select",
    { id: "easing-select", class: "select compact easing-select", "aria-label": "저장할 키프레임 보간 방식", title: "저장할 키프레임의 보간 방식" },
    h("option", { value: "easeInOut", selected: true }, "부드럽게"),
    h("option", { value: "linear" }, "일정하게"),
  ) as HTMLSelectElement;
  const saveKfBtn = h(
    "button",
    {
      type: "button",
      id: "btn-save-kf",
      class: "btn btn-key",
      "data-testid": "save-keyframe",
      title: "현재 포즈를 키프레임으로 저장 (K)",
      onclick: () => void requestSaveKeyframe(),
    },
    icon("diamond", 14),
    h("span", { class: "save-kf-label" }, "현재 포즈 저장", enLabel("Save Pose")),
    h("kbd", { class: "kbd", "aria-hidden": "true" }, "K"),
  );
  speed05Btn = h(
    "button",
    {
      type: "button",
      id: "btn-speed-05",
      class: `btn btn-speed toggle-btn${settings.playbackRate === 0.5 ? " is-pressed" : ""}`,
      "aria-pressed": settings.playbackRate === 0.5 ? "true" : "false",
      "aria-label": "0.5× 속도로 재생",
      title: "0.5배속으로 천천히 확인 (녹화는 항상 1배속)",
      onclick: () => setPlaybackRate(0.5),
    },
    "0.5×",
  );
  speed1Btn = h(
    "button",
    {
      type: "button",
      id: "btn-speed-1",
      class: `btn btn-speed toggle-btn${settings.playbackRate === 1 ? " is-pressed" : ""}`,
      "aria-pressed": settings.playbackRate === 1 ? "true" : "false",
      "aria-label": "1× 속도로 재생",
      title: "1배속으로 재생",
      onclick: () => setPlaybackRate(1),
    },
    "1×",
  );
  onionBtn = h(
    "button",
    {
      type: "button",
      id: "btn-onion",
      class: `btn btn-deck-step toggle-btn onion-btn${settings.showOnionSkin ? " is-pressed" : ""}`,
      "aria-pressed": settings.showOnionSkin ? "true" : "false",
      "aria-label": "온전 스킨",
      title: "선택한 인형의 이전·다음 키프레임 포즈를 반투명 실루엣으로 보기",
      onclick: () => toggleOnionSkin(),
    },
    icon("layers", 15),
    "온전 스킨",
  );

  const stageHelpId = "stage-help";
  const draftHintEl = h(
    "div",
    { class: "draft-hint", id: "draft-hint", role: "status", hidden: true },
    h("span", { class: "draft-dot", "aria-hidden": "true" }),
    h(
      "span",
      { class: "draft-hint-text" },
      "저장되지 않은 포즈가 있어요. ",
      h("kbd", { class: "kbd", "aria-hidden": "true" }, "K"),
      "를 눌러 키프레임으로 저장하세요.",
    ),
    h(
      "button",
      {
        type: "button",
        class: "draft-discard",
        id: "btn-discard-draft",
        onclick: () => {
          if (store.playing) return;
          const id = store.selectedPuppetId;
          if (id && store.discardDraft(id)) {
            updateDraftHint();
            announce("저장하지 않은 포즈를 버리고 저장된 포즈로 되돌렸어요.");
          }
        },
      },
      "초안 되돌리기",
    ),
  );
  const timelineRoot = h("div", { id: "timeline-root", class: "timeline-wrap" });
  const shortcutsBtn = h(
    "button",
    {
      type: "button",
      id: "btn-shortcuts",
      class: "stage-meta-btn",
      "aria-label": "키보드 단축키 보기",
      title: "키보드 단축키 (?)",
      onclick: () => openShortcutsDialog(),
    },
    "단축키",
  );
  stageFocusBtn = h(
    "button",
    {
      type: "button",
      id: "btn-stage-focus",
      class: "stage-meta-btn",
      "aria-pressed": "false",
      "aria-label": "무대 크게 보기",
      title: "인스펙터와 타임라인을 숨기고 무대를 크게 보기",
      onclick: () => setStageFocus(!stageFocusMode),
    },
    "무대 크게",
  ) as HTMLButtonElement;

  const stageDeck = h(
    "section",
    { class: "stage-deck", "aria-label": "무대와 재생" },
    h(
      "div",
      { class: "stage-frame-wrap" },
      h(
        "div",
        { class: "stage-frame" },
        h("span", { class: "stage-tape stage-tape-a", "aria-hidden": "true" }),
        h("span", { class: "stage-tape stage-tape-b", "aria-hidden": "true" }),
        stageCanvas,
        h("span", { class: "stage-lamp", "aria-hidden": "true" }),
      ),
      h(
        "div",
        { class: "stage-meta-row" },
        h("span", { class: "stage-meta-tag" }, "무대 · 16:9 · 960×540"),
        h("div", { class: "stage-meta-actions" }, shortcutsBtn, stageFocusBtn),
        stageSelectionEl,
      ),
    ),
    h(
      "p",
      { class: "stage-help", id: stageHelpId },
      "무대에서 인형·소품을 끌어 옮기고 흰 관절 핀·소품 모서리 핸들을 끌어 조절하세요. Shift+클릭으로 여러 인형을 함께 선택하고, 드래그 중 중앙선·바닥선에 가까우면 자동으로 맞춰져요(Alt로 끄기). 캔버스 포커스 후 ←/→(1°, Shift 5°, 소품은 1px 이동) · [ / ] 순서 이동 · Delete(선택 파츠·소품 삭제) · K 현재 포즈 저장 · C/V 포즈 복사·붙여넣기 · ? 단축키 · Space 재생/일시정지.",
    ),
    h(
      "div",
      { class: "transport-row", role: "group", "aria-label": "재생과 포즈 저장" },
      h(
        "div",
        { class: "transport-main" },
        playBtnBig,
        restartBtn,
        stepBackBtn,
        stepFwdBtn,
        timeReadout,
      ),
      h(
        "div",
        { class: "transport-key" },
        h(
          "div",
          { class: "speed-group", role: "group", "aria-label": "재생 속도" },
          h("span", { class: "easing-label" }, "속도"),
          speed05Btn,
          speed1Btn,
        ),
        onionBtn,
        h("label", { class: "easing-label", for: "easing-select" }, "보간"),
        easingSelect,
        saveKfBtn,
      ),
    ),
    draftHintEl,
    timelineRoot,
  );

  /* ── 인스펙터 ── */
  const tabButtons = new Map<TabName, HTMLButtonElement>();
  const tabPanels = new Map<TabName, HTMLElement>();
  const tablist = h("div", {
    class: "inspector-tabs",
    role: "tablist",
    "aria-label": "편집 종류",
  });

  for (const tab of TABS) {
    const countSpan = tab.count
      ? h("span", { class: "tab-count", id: `tab-count-${tab.name}`, "aria-hidden": "true" }, "0")
      : null;
    const btn = h(
      "button",
      {
        type: "button",
        role: "tab",
        id: `tab-${tab.name}`,
        class: `inspector-tab${tab.name === "puppet" ? " is-active" : ""}`,
        "aria-selected": tab.name === "puppet" ? "true" : "false",
        "aria-controls": `panel-${tab.name}`,
        tabindex: tab.name === "puppet" ? "0" : "-1",
        onclick: () => activateTab(tab.name),
        onkeydown: (event: KeyboardEvent) => onTabKeyDown(event, tab.name),
      },
      tab.label,
      enLabel(tab.en),
      countSpan,
    ) as HTMLButtonElement;
    tabButtons.set(tab.name, btn);
    tablist.appendChild(btn);
  }

  function onTabKeyDown(event: KeyboardEvent, current: TabName): void {
    const order = TABS.map((t) => t.name);
    const index = order.indexOf(current);
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % order.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + order.length) % order.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = order.length - 1;
    else return;
    event.preventDefault();
    const next = order[nextIndex];
    activateTab(next, true);
  }

  function activateTab(name: TabName, focusTab = false): void {
    currentTab = name;
    for (const tab of TABS) {
      const btn = tabButtons.get(tab.name)!;
      const panel = tabPanels.get(tab.name)!;
      const active = tab.name === name;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
      if (active && focusTab) btn.focus({ preventScroll: true });
    }
  }

  const inspector = h("aside", { class: "inspector", "aria-label": "편집 패널" }, tablist);
  for (const tab of TABS) {
    const panel = h("div", {
      class: "tab-panel",
      id: `panel-${tab.name}`,
      role: "tabpanel",
      "aria-labelledby": `tab-${tab.name}`,
      tabindex: "0",
      hidden: tab.name !== "puppet",
    });
    tabPanels.set(tab.name, panel);
    inspector.appendChild(panel);
  }

  const liveRegion = h("div", { id: "editor-live-region", class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  const editorShell = h(
    "div",
    { class: "editor-shell", "data-editor": "true" },
    topbar,
    bannerHost,
    h(
      "div",
      { class: "editor-grid" },
      h("main", { class: "stage-column", id: "main-content", tabindex: "-1" }, stageDeck),
      inspector,
    ),
    liveRegion,
  );
  root.appendChild(editorShell);
  editorShellEl = editorShell;
  editorShell.querySelector<HTMLElement>("#top-secondary")?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button")) setMoreMenu(false);
  });

  /* ───────────────────────── 하위 컴포넌트 초기화 ───────────────────────── */

  // eslint-disable-next-line prefer-const
  stageView = new StageView({
    canvas: stageCanvas,
    store,
    announce,
    onGuidesChange: (guides) => {
      activeGuides = guides;
      scheduleStageRender();
    },
  });

  const puppetActions: PuppetPanelActions = {
    getSavedPuppets: () => savedPuppets,
    openBuilder: handleOpenBuilder,
    saveSelectedToLibrary: handleSaveToLibrary,
    deleteSelectedPuppet: () => void handleDeleteSelectedPuppet(),
    addPreset: handleAddPreset,
    addSavedPuppet: handleAddSavedPuppet,
    deleteSavedPuppet: (id) => void handleDeleteSavedPuppet(id),
    seek: seekTo,
    announce,
    onError: showEditorError,
  };
  puppetPanel = new PuppetPanel(tabPanels.get("puppet")!, store, puppetActions);
  // eslint-disable-next-line prefer-const
  propPanel = new PropPanel(tabPanels.get("prop")!, store, {
    announce,
    onError: showEditorError,
  });
  subtitlePanel = new SubtitlePanel(tabPanels.get("subtitle")!, store, {
    getSettings: () => settings,
    updateSettings,
    announce,
    narration: narrationManager,
    exportSrt: handleExportSrt,
  });
  // eslint-disable-next-line prefer-const
  directionPanel = new DirectionPanel(tabPanels.get("direction")!, store, {
    announce,
    previewBgm: (kind) => {
      if (!effectPlayer.previewBgm(kind, settings.volume, 6)) {
        announce("이 브라우저에서는 소리를 재생할 수 없어요.");
      } else {
        announce(`배경 음악 ‘${BGM_LABELS[kind] ?? kind}’을 6초 미리듣기해요.`);
      }
    },
    playFromStart: () => {
      if (store.playing) pausePlayback(false);
      startPlayback(0);
    },
  });
  effectPanel = new EffectPanel(tabPanels.get("effect")!, store, {
    getSettings: () => settings,
    updateSettings,
    announce,
    onError: showEditorError,
  });
  timeline = new TimelineView(timelineRoot, store, {
    seek: seekTo,
    announce,
    onError: showEditorError,
    requestDurationChange,
    getLoop: () => loopRange,
    onLoopChange: (loop) => {
      loopRange = loop;
    },
  });

  const unsubscribeStore = store.subscribe(onStoreEvent);

  function onStoreEvent(event: EditorEvent): void {
    if (event.type === "project") {
      scheduleSave();
      updateTabCounts();
      updateHistoryButtons();
      updateKfButtonLabel();
      updateDraftHint();
      if (store.project.title !== titleInput.value && document.activeElement !== titleInput) {
        titleInput.value = store.project.title;
      }
      document.title = `${store.project.title} · 그림자 인형극 스튜디오`;
      scheduleStageRender();
    } else if (event.type === "poses") {
      updateDraftHint();
      updateKfButtonLabel();
      scheduleStageRender();
    } else if (event.type === "selection") {
      // 무대에서 소품을 고르면 소품 탭을, 소품 탭에서 인형을 고르면 인형 탭을 보여 준다.
      if (event.propId && currentTab !== "prop") activateTab("prop");
      else if (event.puppetId && currentTab === "prop") activateTab("puppet");
      updateKfButtonLabel();
      updateDraftHint();
      scheduleStageRender();
    } else if (event.type === "time") {
      updateTimeReadout();
    } else if (event.type === "playback") {
      updatePlayButton();
      updateDraftHint();
    } else if (event.type === "history") {
      updateHistoryButtons();
      updateKfButtonLabel();
      updateDraftHint();
    }
  }

  window.addEventListener("keydown", onGlobalKeyDown);
  document.addEventListener("keydown", onDocumentKeyDownExtra);
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);

  document.title = `${store.project.title} · 그림자 인형극 스튜디오`;
  setSaveStatus("saved");
  updateHistoryButtons();
  updateTabCounts();
  updatePlayButton();
  syncPlaybackOptionButtons();
  updateTimeReadout();
  updateKfButtonLabel();
  updateDraftHint();
  // 첫 프레임은 즉시 그린다.
  paintStage();
  updateStageAria();
  updateStageSelectionLabel();

  // 홈에서 ‘3분 튜토리얼 시작’으로 들어온 경우에만 편집기 위에 단계별 코치를 띄운다.
  try {
    if (sessionStorage.getItem("shadow-puppet-tour") === "1") {
      sessionStorage.removeItem("shadow-puppet-tour");
      tutorialCleanup = startTutorialCoach({
        store,
        recordingSupported: recordSupport.supported,
        onSaveKeyframe: () => void requestSaveKeyframe(),
        onPlay: () => {
          if (store.playing) pausePlayback(false);
          store.setTime(0, { source: "seek" });
          startPlayback(0);
        },
        onOpenRecord: () => {
          if (recordSupport.supported) void handleRecordClick();
          else announce("이 브라우저에서는 영상 녹화를 지원하지 않아요. 포스터 PNG로 장면을 남겨 보세요.");
        },
        onFinish: () => {
          tutorialCleanup = null;
          updateSettings({ onboardingSeen: true });
        },
      });
    }
  } catch {
    // sessionStorage를 사용할 수 없으면 튜토리얼 코치 없이 편집기만 연다.
  }

  /* ───────────────────────── 정리 ───────────────────────── */

  async function cleanupEditor(): Promise<void> {
    if (isCleanedUp) return;
    isCleanedUp = true;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    effectPlayer.stop();
    store.setPlaying(false);
    tutorialCleanup?.();
    tutorialCleanup = null;
    activeGuides = null;
    window.removeEventListener("keydown", onGlobalKeyDown);
    document.removeEventListener("keydown", onDocumentKeyDownExtra);
    document.removeEventListener("pointerdown", onDocumentPointerDown);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
    narrationManager.destroy();
    unsubscribeStore();
    stageView.destroy();
    timeline.destroy();
    puppetPanel.destroy();
    propPanel.destroy();
    subtitlePanel.destroy();
    effectPanel.destroy();
    directionPanel.destroy();
    // 열린 모달(빌더·녹화·확인)을 닫아 마이크·녹화 스트림을 정리한다.
    document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((dialog) => {
      try {
        dialog.close();
      } catch {
        // 이미 닫힘
      }
    });
    document.title = "그림자 인형극 스튜디오";
    await saveNow();
  }

  return cleanupEditor;
}

function renderMissing(root: HTMLElement, title: string, message: string, ctx: EditorContext): void {
  clear(root);
  const card = h(
    "div",
    { class: "editor-missing" },
    h("span", { class: "editor-missing-mark", "aria-hidden": "true" }, stampMark(56)),
    h("h1", {}, title),
    h("p", {}, message),
    h(
      "button",
      {
        type: "button",
        class: "btn btn-primary btn-lg btn-pulse",
        onclick: () => ctx.navigate("#/home"),
      },
      icon("home", 18),
      "홈으로 돌아가기",
    ),
  );
  root.appendChild(card);
  announceGlobal(title);
}
