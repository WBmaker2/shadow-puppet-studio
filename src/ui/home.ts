import { FEATURED_TEMPLATES, TEMPLATE_DEFS, type TemplateDef, type TemplateId, createTemplateProject } from "../data/templates";
import { formatClock } from "../domain/math";
import { uid } from "../domain/ids";
import {
  createEmptyProject,
  duplicateProject,
  normalizeTitle,
  uniqueTitle,
} from "../domain/project";
import {
  MAX_JSON_BYTES,
  MAX_PROJECTS,
  MAX_SAVED_PUPPETS,
  type Project,
  type Settings,
} from "../domain/types";
import {
  MAX_BACKUP_BYTES,
  backupFilename,
  createBackupPayload,
  decodeBackupNarration,
  encodeBackupNarration,
  parseBackupJson,
  planBackupRestore,
  serializeBackup,
  type BackupPayload,
} from "../export/backup";
import { downloadBlob } from "../export/download";
import { parseProjectJson, validateProjectPayload } from "../export/project-json";
import { renderFrame } from "../render/render-frame";
import {
  deleteProjectNarration,
  deleteTrashEntry,
  getAllNarration,
  getStorageEstimate,
  listNarration,
  listProjects,
  listRevisions,
  listTrash,
  moveProjectToTrash,
  purgeExpiredTrash,
  putNarration,
  putProject,
  replaceAllNarration,
  replaceAllProjects,
  restoreRevision,
  restoreTrashProject,
  type ProjectRevision,
  type StorageEstimate,
  type TrashEntry,
} from "../storage/idb";
import {
  loadSavedPuppets,
  loadSettings,
  replaceSavedPuppets,
  saveSettings,
} from "../storage/local";
import { announceGlobal, clear, errorMessage, formatUpdatedKo, h, prefersReducedMotion, showBanner } from "./dom";
import { openConfirmDialog, openDialog, openPromptDialog, type DialogHandle } from "./dialogs";
import { openGuideDialog } from "./guide-dialog";
import { openSettingsDialog } from "./settings";
import {
  printEnglishKit,
  printFeedbackSlips,
  printPuppetPatterns,
  printRubricAndChecklist,
  printStoryboard,
} from "./print-sheet";
import { openTemplateGallery } from "./template-gallery";
import { openStoryboardDialog } from "./storyboard-dialog";
import { openTeacherTour } from "./teacher-tour";
import { openPresentationDialog } from "./presentation";
import { effectPlayer } from "../audio/effects";
import { icon, stampMark } from "./icons";

export type HomeContext = {
  navigate: (hash: string) => void;
};

type TemplateCardPreview = {
  def: TemplateDef;
  preview: Project;
};

export async function mountHome(root: HTMLElement, ctx: HomeContext): Promise<() => void> {
  let disposed = false;
  let projects: Project[] = [];
  let settings: Settings = loadSettings();
  let heroRaf = 0;
  let heroProject: Project | null = null;
  let pendingFlash: { kind: "success" | "error"; message: string } | null = null;
  let busy = false;
  let savedPuppets: ReturnType<typeof loadSavedPuppets> = [];
  let storageInfo: StorageEstimate = { usageBytes: null, quotaBytes: null };
  let trashEntries: TrashEntry[] = [];

  // 대표 템플릿 3종만 홈에 크게 보여 주고, 나머지는 ‘템플릿 갤러리’에서 보여 준다.
  const templateCards: TemplateCardPreview[] = FEATURED_TEMPLATES.map((def) => ({
    def,
    preview: def.create(),
  }));

  function formatBytes(bytes: number | null): string {
    if (bytes === null || !Number.isFinite(bytes)) return "";
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }

  function enLabel(text: string): HTMLElement {
    return h("span", { class: "en-label", lang: "en", "aria-hidden": "true" }, ` ${text}`);
  }

  function openGuide(): void {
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

  function openSettings(): void {
    settings = loadSettings();
    openSettingsDialog({
      settings,
      onChange: (patch) => {
        settings = saveSettings(patch);
      },
    });
  }

  async function reloadProjects(): Promise<void> {
    try {
      try {
        await purgeExpiredTrash();
      } catch {
        // 휴지통 정리는 실패해도 목록을 계속 불러온다.
      }
      projects = (await listProjects()).map((project) => {
        try {
          return validateProjectPayload({ format: "shadow-puppet", ...project });
        } catch {
          return project;
        }
      });
      savedPuppets = loadSavedPuppets();
      storageInfo = await getStorageEstimate();
      trashEntries = await listTrash();
    } catch (error) {
      projects = [];
      pendingFlash = { kind: "error", message: errorMessage(error) };
    }
  }

  function paintCanvas(
    canvas: HTMLCanvasElement,
    project: Project,
    timeSec: number,
    opts: { subtitleStyle: Settings["subtitleStyle"]; subtitleBgOpacity: number },
  ): void {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    renderFrame(project, timeSec, ctx, {
      edit: false,
      subtitleStyle: opts.subtitleStyle,
      subtitleBgOpacity: opts.subtitleBgOpacity,
    });
  }

  function createThumbCanvas(project: Project, className: string): HTMLCanvasElement {
    const canvas = h("canvas", {
      class: className,
      width: "640",
      height: "360",
      role: "img",
      "aria-label": `‘${project.title}’ 공연 미리보기`,
    });
    const sampleTime = Math.min(Math.max(1.8, project.durationSec * 0.38), project.durationSec - 0.2);
    paintCanvas(canvas, project, sampleTime, {
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
    });
    return canvas;
  }

  function stopHero(): void {
    if (heroRaf) {
      cancelAnimationFrame(heroRaf);
      heroRaf = 0;
    }
  }

  function startHero(canvas: HTMLCanvasElement): void {
    stopHero();
    if (!heroProject) heroProject = createTemplateProject("sun-moon");
    const project = heroProject;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const paint = (t: number) => {
      renderFrame(project, t, ctx, {
        edit: false,
        subtitleStyle: settings.subtitleStyle,
        subtitleBgOpacity: settings.subtitleBgOpacity,
      });
    };
    const reduce = prefersReducedMotion();
    const previewTime = TEMPLATE_DEFS[0].previewTimeSec;
    paint(previewTime);
    if (reduce) return;

    let lastPaint = 0;
    const startedAt = performance.now();
    const loop = (now: number) => {
      if (disposed) return;
      // 24fps 정도로만 다시 그려 홈 화면의 CPU 사용을 낮춘다.
      if (now - lastPaint >= 40) {
        lastPaint = now;
        const t = ((now - startedAt) / 1000) % project.durationSec;
        paint(t);
      }
      heroRaf = requestAnimationFrame(loop);
    };
    heroRaf = requestAnimationFrame(loop);
  }

  function showError(error: unknown): void {
    const message = errorMessage(error);
    const banner = document.getElementById("home-banner");
    if (banner) showBanner(banner, message, { kind: "error" });
    else pendingFlash = { kind: "error", message };
    announceGlobal(message);
  }

  async function refreshAndFocus(focusSelector?: string, flash?: { kind: "success" | "error"; message: string }): Promise<void> {
    if (flash) pendingFlash = flash;
    await reloadProjects();
    if (disposed) return;
    renderHome();
    if (focusSelector) {
      try {
        document.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: false });
      } catch {
        // 선택자를 찾지 못하면 무시
      }
    }
  }

  /* ───────────────────────── actions ───────────────────────── */

  async function startProject(project: Project, opts: { replaceSoundDefault?: boolean } = {}): Promise<boolean> {
    if (busy) return false;
    if (projects.length >= MAX_PROJECTS) {
      const message = "공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 다시 만들어 주세요.";
      showError(new Error(message));
      return false;
    }
    busy = true;
    try {
      if (opts.replaceSoundDefault) project.soundEnabled = settings.defaultSoundEnabled;
      await putProject(project);
      ctx.navigate(`#/edit/${project.id}`);
      return true;
    } catch (error) {
      busy = false;
      showError(error);
      return false;
    }
  }

  async function handleNewProject(): Promise<void> {
    const project = createEmptyProject();
    await startProject(project, { replaceSoundDefault: true });
  }

  async function handleTemplateStart(card: TemplateCardPreview): Promise<boolean> {
    // 템플릿은 효과음이 미리 구성되어 있으므로 ‘새 공연 기본 무음’ 설정으로 덮어쓰지 않는다.
    const project = card.def.create();
    return startProject(project);
  }

  async function handleStartTutorial(): Promise<void> {
    if (busy) return;
    if (projects.length >= MAX_PROJECTS) {
      showError(
        new Error("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 튜토리얼을 시작해 주세요."),
      );
      return;
    }
    busy = true;
    try {
      const project = createEmptyProject({ title: "3분 튜토리얼" });
      project.soundEnabled = settings.defaultSoundEnabled;
      await putProject(project);
      settings = saveSettings({ onboardingSeen: true, lastProjectId: project.id });
      try {
        sessionStorage.setItem("shadow-puppet-tour", "1");
      } catch {
        // 저장소를 못 쓰면 튜토리얼 코치만 뜨지 않는다.
      }
      ctx.navigate(`#/edit/${project.id}`);
    } catch (error) {
      busy = false;
      showError(error);
    }
  }

  async function handleDismissOnboarding(): Promise<void> {
    settings = saveSettings({ onboardingSeen: true });
    await refreshAndFocus("#new-project");
  }

  function handleOpenGallery(): void {
    openTemplateGallery({
      settings,
      onStart: (project) => startProject(project),
    });
  }

  function handleOpenStoryboard(): void {
    openStoryboardDialog({
      onStart: async (project) => {
        project.soundEnabled = settings.defaultSoundEnabled;
        return startProject(project);
      },
    });
  }

  function backupQuestionMessage(backup: BackupPayload): string {
    const narrationText = backup.narration.length > 0 ? ` · 내레이션 ${backup.narration.length}개` : "";
    return `공연 ${backup.projects.length}개, 내 인형 ${backup.puppets.length}개, 설정${narrationText}이 담긴 백업이에요.`;
  }

  /** 공연 목록(+인형·설정·내레이션)을 백업 JSON 텍스트로 만든다. */
  async function buildBackupText(selected: Project[]): Promise<{ text: string; backup: BackupPayload; projects: Project[] }> {
    const allowed = new Set(selected.map((p) => p.id));
    const allClips = await getAllNarration();
    const narration = await encodeBackupNarration(
      allClips.filter((clip) => allowed.has(clip.projectId)),
      allowed,
    );
    const backup = createBackupPayload(selected, loadSavedPuppets(), loadSettings(), narration);
    const text = serializeBackup(backup);
    return { text, backup, projects: selected };
  }

  function markBackupDone(): void {
    settings = saveSettings({ lastBackupAt: Date.now() });
  }

  async function exportBackupProjects(selected: Project[], label: string, pickFolder = false): Promise<void> {
    try {
      const { text, backup } = await buildBackupText(selected);
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_BACKUP_BYTES) {
        showBackupError("백업 파일이 5MB를 넘어 만들 수 없어요. 사용하지 않는 공연이나 내레이션을 정리한 뒤 다시 시도해 주세요.");
        return;
      }
      let savedToFolder = false;
      const picker = (window as unknown as { showSaveFilePicker?: (opts: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }> }> }).showSaveFilePicker;
      if (pickFolder && typeof picker === "function") {
        try {
          const fileHandle = await picker({
            suggestedName: backupFilename(),
            types: [{ description: "그림자 인형극 스튜디오 백업", accept: { "application/json": [".json"] } }],
          });
          const writable = await fileHandle.createWritable();
          await writable.write(text);
          await writable.close();
          savedToFolder = true;
        } catch (error) {
          if ((error as { name?: string } | null)?.name === "AbortError") return;
          throw error;
        }
      }
      if (!savedToFolder) downloadBlob(new Blob([text], { type: "application/json" }), backupFilename());
      markBackupDone();
      const narrationText = backup.narration.length > 0 ? ` · 내레이션 ${backup.narration.length}개` : "";
      // 받침 유무에 맞춰 목적격 조사를 고른다. (전체 백업 → 을, 선택 백업(1개) → 를)
      const lastCode = label.trim().slice(-1).charCodeAt(0);
      const hasBatchim = lastCode >= 0xac00 && lastCode <= 0xd7a3 && (lastCode - 0xac00) % 28 !== 0;
      const objectParticle = hasBatchim ? "을" : "를";
      const message = savedToFolder
        ? `${label}${objectParticle} 선택한 폴더에 저장했어요. 공연 ${selected.length}개 · 내 인형 ${backup.puppets.length}개${narrationText} · 설정 포함`
        : `${label}${objectParticle} 내려받았어요. 공연 ${selected.length}개 · 내 인형 ${backup.puppets.length}개${narrationText} · 설정 포함`;
      announceGlobal(message);
      await refreshAndFocus("#data-title", { kind: "success", message });
    } catch (error) {
      showBackupError(errorMessage(error, "백업을 저장하지 못했어요. 저장 공간을 확인한 뒤 다시 시도해 주세요."));
    }
  }

  async function handleExportBackup(): Promise<void> {
    try {
      const allProjects = await listProjects();
      await exportBackupProjects(allProjects, "전체 백업");
    } catch (error) {
      showError(error);
    }
  }

  /** 지원 브라우저: 폴더를 골라 전체 백업을 바로 저장 */
  async function handleSaveBackupToFolder(): Promise<void> {
    try {
      const allProjects = await listProjects();
      await exportBackupProjects(allProjects, "전체 백업", true);
    } catch (error) {
      showError(error);
    }
  }

  function openSelectedBackupDialog(): void {
    if (projects.length === 0) {
      showBackupError("내보낼 공연이 없어요. 먼저 공연을 만들어 주세요.");
      return;
    }
    let dialog: DialogHandle | null = null;
    const checked = new Set<string>(projects.map((p) => p.id));
    const errorEl = h("p", { class: "field-error", role: "alert", hidden: true });
    let busy = false;
    const list = h("div", { class: "selected-backup-list" });
    const countText = h("p", { class: "panel-note compact" });
    function refreshList(): void {
      list.replaceChildren(
        ...[...projects].map((project) =>
          h(
            "label",
            { class: "selected-backup-row" },
            h("input", {
              type: "checkbox",
              checked: checked.has(project.id),
              "data-backup-project": project.id,
              onchange: (event: Event) => {
                if ((event.target as HTMLInputElement).checked) checked.add(project.id);
                else checked.delete(project.id);
                countText.textContent = `${checked.size}개 공연을 선택했어요. 내 인형 보관함과 설정도 함께 담겨요.`;
              },
            }),
            h("span", { class: "selected-backup-title" }, project.title),
            h("span", { class: "selected-backup-meta" }, `${formatClock(project.durationSec, 0)} · ${formatUpdatedKo(project.updatedAt)} 수정`),
          ),
        ),
      );
      countText.textContent = `${checked.size}개 공연을 선택했어요. 내 인형 보관함과 설정도 함께 담겨요.`;
    }
    refreshList();
    const content = h(
      "div",
      { class: "selected-backup-form" },
      h("p", { class: "field-hint" }, "백업 파일에 담을 공연만 골라요. 선택한 공연의 사전 녹음 내레이션도 함께 담기고, 내레이션까지 5MB를 넘으면 안내를 드려요."),
      list,
      countText,
      errorEl,
    );
    const run = async () => {
      if (busy) return;
      const chosen = projects.filter((p) => checked.has(p.id));
      if (chosen.length === 0) {
        errorEl.textContent = "한 개 이상의 공연을 선택해 주세요.";
        errorEl.hidden = false;
        return;
      }
      busy = true;
      dialog?.close();
      await exportBackupProjects(chosen, `선택 백업(${chosen.length}개)`);
    };
    dialog = openDialog({
      title: "선택한 공연만 백업",
      subtitle: "공연을 골라 하나의 백업 파일로 저장해요",
      size: "md",
      content,
      footer: [
        h("button", { type: "button", class: "btn btn-ghost", onclick: () => dialog?.close() }, "취소"),
        h("button", { type: "button", id: "selected-backup-download", class: "btn btn-primary", onclick: () => void run() }, icon("download", 16), "선택한 공연 백업"),
      ],
      className: "selected-backup-dialog",
    });
  }

  function fmtDateTime(ts: number): string {
    try {
      return new Date(ts).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch {
      return new Date(ts).toLocaleDateString("ko-KR");
    }
  }

  function showBackupError(message: string): void {
    const target = document.getElementById("backup-error");
    if (target) {
      target.textContent = message;
      target.hidden = false;
      target.focus();
    } else {
      showError(new Error(message));
    }
    announceGlobal(message);
  }

  async function applyBackupRestore(backup: BackupPayload, mode: "merge" | "replace"): Promise<void> {
    const existingProjects = await listProjects();
    const existingPuppets = loadSavedPuppets();
    const plan = planBackupRestore(backup, existingProjects, existingPuppets, mode);
    const existingIds = new Set(existingProjects.map((p) => p.id));
    const restoredClips = decodeBackupNarration(backup.narration, plan.idMap);
    if (mode === "replace") {
      await replaceAllProjects(plan.projects);
      replaceSavedPuppets(plan.puppets);
      await replaceAllNarration(restoredClips);
    } else {
      for (const project of plan.projects) {
        if (!existingIds.has(project.id)) await putProject(project);
      }
      replaceSavedPuppets(plan.puppets);
      for (const clip of restoredClips) await putNarration(clip);
    }
    settings = saveSettings({ ...settings, ...backup.settings });
    const narrationText = restoredClips.length > 0 ? ` · 내레이션 ${restoredClips.length}개` : "";
    const message =
      mode === "replace"
        ? `백업으로 복원했어요. 공연 ${plan.projects.length}개 · 내 인형 ${plan.puppets.length}개${narrationText}`
        : `백업을 합쳤어요. 공연 ${plan.addedProjects}개 추가${plan.skippedProjects ? ` (정원 초과로 ${plan.skippedProjects}개 건너뜀)` : ""} · 내 인형 ${plan.addedPuppets}개 추가${plan.skippedPuppets ? ` (${plan.skippedPuppets}개 건너뜀)` : ""}${narrationText}`;
    announceGlobal(message);
    await refreshAndFocus("#shows-title", { kind: "success", message });
  }

  async function handleBackupFile(file: File): Promise<void> {
    const backupError = document.getElementById("backup-error");
    if (backupError) backupError.hidden = true;
    if (file.size > MAX_BACKUP_BYTES) {
      showBackupError("백업 파일이 5MB를 넘어 복원할 수 없어요. 공연 수를 줄여 다시 백업해 주세요.");
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      showBackupError("백업 파일을 읽지 못했어요. 파일이 손상되지 않았는지 확인한 뒤 다시 선택해 주세요.");
      return;
    }
    const parsed = parseBackupJson(text);
    if (!parsed.ok) {
      showBackupError(parsed.error);
      return;
    }
    const backup = parsed.backup;
    let choiceHandle: DialogHandle | null = null;
    let restoring = false;
    let dialogError = "";
    const errorLine = h("p", { class: "field-error", role: "alert", hidden: true });
    const run = async (mode: "merge" | "replace") => {
      if (restoring) return;
      restoring = true;
      try {
        choiceHandle?.close();
        await applyBackupRestore(backup, mode);
      } catch (error) {
        restoring = false;
        dialogError = errorMessage(error, "백업을 복원하지 못했어요. 저장 공간을 확인한 뒤 다시 시도해 주세요.");
        if (backupError) {
          backupError.textContent = dialogError;
          backupError.hidden = false;
          backupError.focus();
        }
      }
    };
    const content = h(
      "div",
      { class: "confirm-content backup-confirm" },
      h("p", { class: "confirm-message" }, backupQuestionMessage(backup)),
      h("p", { class: "confirm-detail" }, "어떻게 복원할까요? 지금 이 기기에 저장된 공연과 내 인형은 복원 방식에 따라 달라져요."),
      h(
        "ul",
        { class: "plain-list backup-options-list" },
        h("li", {}, h("strong", {}, "기존 데이터에 합치기"), " — 지금 공연은 그대로 두고 백업의 공연·인형·내레이션을 정원(공연 10개·인형 20개)까지 추가해요. id가 겹치면 새 id와 이름을 붙여요."),
        h("li", {}, h("strong", {}, "기존 데이터를 백업으로 바꾸기"), " — 이 기기의 모든 공연과 내 인형 보관함을 백업 내용으로 완전히 바꿔요. 되돌릴 수 없어요."),
      ),
      h("p", { class: "panel-note compact" }, "프로젝트 JSON과 달리 전체 백업에는 사전 녹음한 내레이션도 함께 담겨요. (5MB 이하)"),
      errorLine,
    );
    void dialogError;
    choiceHandle = openDialog({
      title: "백업을 복원할까요?",
      size: "md",
      content,
      footer: [
        h("button", { type: "button", class: "btn btn-ghost", "data-autofocus": "", onclick: () => choiceHandle?.close() }, "취소"),
        h("button", { type: "button", id: "backup-merge-btn", class: "btn btn-ghost", onclick: () => void run("merge") }, "기존 데이터에 합치기"),
        h("button", { type: "button", id: "backup-replace-btn", class: "btn btn-danger", onclick: () => void run("replace") }, "백업으로 바꾸기"),
      ],
    });
  }

  /** 이전 버전(스냅샷) 목록을 보여 주고 되돌린다. */
  async function openRevisionsDialog(project: Project): Promise<void> {
    let revisions: ProjectRevision[] = [];
    let loadError = "";
    try {
      revisions = await listRevisions(project.id);
    } catch (error) {
      loadError = errorMessage(error, "이전 버전을 불러오지 못했어요.");
    }
    let dialog: DialogHandle | null = null;
    let busy = false;
    const errorEl = h("p", { class: "field-error", role: "alert", hidden: true });
    const content = h(
      "div",
      { class: "revisions-dialog" },
      h(
        "p",
        { class: "field-hint" },
        `‘${project.title}’ 공연은 고칠 때마다 이전 모습을 최근 5개까지 이 기기에 남겨요(약 45초 간격). 되돌리기 전 지금 모습도 먼저 저장되니 안심하고 눌러도 돼요.`,
      ),
      loadError
        ? h("p", { class: "field-error", role: "alert" }, loadError)
        : revisions.length === 0
          ? h("p", { class: "panel-note" }, "아직 남아 있는 이전 버전이 없어요. 공연을 고치고 저장하면 다음부터 이전 버전이 쌓여요.")
          : h(
              "ul",
              { class: "revision-list" },
              ...revisions.map((rev, index) =>
                h(
                  "li",
                  { class: "revision-row" },
                  h(
                    "div",
                    { class: "revision-info" },
                    h("strong", {}, `${fmtDateTime(rev.savedAt)}${index === 0 ? " · 가장 최근" : ""}`),
                    h(
                      "span",
                      {},
                      `${formatClock(rev.project.durationSec, 0)} · 인형 ${rev.project.puppets.length}개 · 자막 ${rev.project.subtitles.length}개 · 키프레임 ${rev.project.tracks.reduce((n, t) => n + t.keyframes.length, 0)}개`,
                    ),
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      class: "btn btn-ghost btn-xs revision-restore-btn",
                      "data-revision-id": rev.id,
                      "aria-label": `${fmtDateTime(rev.savedAt)} 버전으로 되돌리기`,
                      disabled: busy,
                      onclick: async () => {
                        if (busy) return;
                        busy = true;
                        try {
                          const restored = await restoreRevision(rev.id);
                          if (!restored) {
                            errorEl.textContent = "이전 버전을 찾지 못했어요.";
                            errorEl.hidden = false;
                            busy = false;
                            return;
                          }
                          dialog?.close();
                          const message = `‘${project.title}’ 공연을 ${fmtDateTime(rev.savedAt)} 버전으로 되돌렸어요.`;
                          announceGlobal(message);
                          await refreshAndFocus(`[data-project-id="${project.id}"] [data-action="open"]`, {
                            kind: "success",
                            message,
                          });
                        } catch (error) {
                          busy = false;
                          errorEl.textContent = errorMessage(error, "이전 버전으로 되돌리지 못했어요.");
                          errorEl.hidden = false;
                        }
                      },
                    },
                    icon("undo", 14),
                    "이 버전으로 되돌리기",
                  ),
                ),
              ),
            ),
      errorEl,
    );
    dialog = openDialog({
      title: "이전 버전으로 되돌리기",
      subtitle: "이 기기에 자동으로 저장된 지난 모습",
      size: "md",
      content,
      footer: [h("button", { type: "button", class: "btn btn-primary", onclick: () => dialog?.close() }, "닫기")],
      className: "revisions-dialog-shell",
    });
  }

  /** 휴지통: 30일 동안 보관한 삭제 공연 복원·완전 삭제 */
  async function openTrashDialog(): Promise<void> {
    let entries: TrashEntry[] = [];
    try {
      await purgeExpiredTrash();
      entries = await listTrash();
    } catch (error) {
      showBackupError(errorMessage(error, "휴지통을 불러오지 못했어요."));
      return;
    }
    let dialog: DialogHandle | null = null;
    let armedId: string | null = null;
    let busy = false;
    let closeFlash: { kind: "success"; message: string } | null = null;
    const statusEl = h("p", { class: "field-error", role: "alert", hidden: true });
    const content = h("div", { class: "trash-dialog" });
    const render = () => {
      content.replaceChildren(
        h(
          "p",
          { class: "field-hint" },
          "삭제한 공연은 30일 동안 여기에 보관돼요. 복원하면 공연 목록(최대 10개)으로 돌아오고, ‘완전 삭제’하면 내레이션 녹음까지 지워져 되돌릴 수 없어요.",
        ),
        entries.length === 0
          ? h("p", { class: "panel-note" }, "휴지통이 비어 있어요.")
          : h(
              "ul",
              { class: "trash-list" },
              ...entries.map((entry) => {
                const daysLeft = Math.max(0, Math.ceil((entry.deletedAt + 30 * 24 * 3600 * 1000 - Date.now()) / (24 * 3600 * 1000)));
                return h(
                  "li",
                  { class: "trash-row", "data-trash-id": entry.id },
                  h("div", { class: "trash-info" }, h("strong", {}, entry.project.title), h("span", {}, `${fmtDateTime(entry.deletedAt)} 삭제 · ${daysLeft}일 뒤 완전 삭제`)),
                  h(
                    "div",
                    { class: "trash-actions" },
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn btn-primary btn-xs trash-restore-btn",
                        disabled: busy,
                        "aria-label": `‘${entry.project.title}’ 공연 복원`,
                        onclick: async () => {
                          if (busy) return;
                          busy = true;
                          statusEl.hidden = true;
                          try {
                            await restoreTrashProject(entry.id);
                            busy = false;
                            const message = `‘${entry.project.title}’ 공연을 휴지통에서 복원했어요.`;
                            closeFlash = { kind: "success", message };
                            announceGlobal(message);
                            dialog?.close();
                          } catch (error) {
                            busy = false;
                            statusEl.textContent = errorMessage(error, "공연을 복원하지 못했어요.");
                            statusEl.hidden = false;
                          }
                        },
                      },
                      icon("undo", 13),
                      "복원",
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        class: "btn btn-ghost btn-xs trash-delete-btn",
                        disabled: busy,
                        "aria-label": armedId === entry.id ? `‘${entry.project.title}’ 정말 완전 삭제` : `‘${entry.project.title}’ 완전 삭제`,
                        onclick: async () => {
                          if (busy) return;
                          if (armedId !== entry.id) {
                            armedId = entry.id;
                            statusEl.textContent = "한 번 더 누르면 완전히 삭제돼요. 되돌릴 수 없어요.";
                            statusEl.className = "field-error trash-confirm-note";
                            statusEl.hidden = false;
                            render();
                            return;
                          }
                          busy = true;
                          try {
                            await deleteTrashEntry(entry.id);
                            await deleteProjectNarration(entry.project.id).catch(() => undefined);
                            entries = entries.filter((e) => e.id !== entry.id);
                            armedId = null;
                            busy = false;
                            statusEl.className = "field-error";
                            statusEl.hidden = true;
                            render();
                            await refreshProjectsAfterTrashChange();
                          } catch (error) {
                            busy = false;
                            statusEl.textContent = errorMessage(error, "완전 삭제하지 못했어요.");
                            statusEl.hidden = false;
                          }
                        },
                      },
                      icon("trash", 13),
                      armedId === entry.id ? "정말 삭제할까요?" : "완전 삭제",
                    ),
                  ),
                );
              }),
            ),
        statusEl,
      );
    };
    async function refreshProjectsAfterTrashChange(): Promise<void> {
      try {
        trashEntries = await listTrash();
        projects = await listProjects();
        storageInfo = await getStorageEstimate();
      } catch {
        // 목록 새로고침 실패는 무시
      }
    }
    render();
    dialog = openDialog({
      title: "휴지통",
      subtitle: "삭제한 공연을 30일 동안 보관해요",
      size: "md",
      content,
      footer: [h("button", { type: "button", class: "btn btn-primary", onclick: () => dialog?.close() }, "닫기")],
      className: "trash-dialog-shell",
      onClose: () => {
        // 다이얼로그를 닫을 때 홈 카드·휴지통 개수를 최신으로 맞춘다.
        if (closeFlash) pendingFlash = closeFlash;
        if (!disposed) void refreshProjectsAfterTrashChange().then(() => { if (!disposed) renderHome(); });
      },
    });
  }

  /** 상영 플레이리스트: 고른 순서대로 여러 공연을 이어서 상영 */
  function openPlaylistDialog(): void {
    if (projects.length === 0) {
      showError(new Error("상영할 공연이 없어요. 먼저 공연을 만들어 주세요."));
      return;
    }
    let dialog: DialogHandle | null = null;
    const selected: string[] = [];
    const orderList = h("ol", { class: "playlist-order", "aria-live": "polite" });
    const errorEl = h("p", { class: "field-error", role: "alert", hidden: true });
    const renderOrder = () => {
      if (selected.length === 0) {
        orderList.replaceChildren(h("li", { class: "playlist-empty" }, "왼쪽에서 공연을 눌러 상영 순서에 추가하세요."));
      } else {
        orderList.replaceChildren(
          ...selected.map((id, index) => {
            const p = projects.find((item) => item.id === id);
            return h(
              "li",
              { class: "playlist-order-row" },
              h("span", { class: "playlist-order-num" }, String(index + 1)),
              h("span", { class: "playlist-order-title" }, p?.title ?? "공연"),
              h(
                "button",
                {
                  type: "button",
                  class: "icon-btn small",
                  "aria-label": `${p?.title ?? "공연"} 위로`,
                  disabled: index === 0,
                  onclick: () => {
                    [selected[index - 1], selected[index]] = [selected[index], selected[index - 1]];
                    renderOrder();
                  },
                },
                icon("stepBack", 13),
              ),
              h(
                "button",
                {
                  type: "button",
                  class: "icon-btn small danger-icon",
                  "aria-label": `${p?.title ?? "공연"} 상영 목록에서 빼기`,
                  onclick: () => {
                    selected.splice(index, 1);
                    renderOrder();
                  },
                },
                icon("close", 13),
              ),
            );
          }),
        );
      }
    };
    const candidates = h(
      "ul",
      { class: "playlist-candidates" },
      ...projects.map((p) => {
        const button = h(
          "button",
          {
            type: "button",
            class: "btn btn-ghost btn-sm playlist-add-btn",
            "data-playlist-add": p.id,
            "aria-label": `‘${p.title}’ 공연을 상영 순서에 추가`,
            onclick: () => {
              if (selected.includes(p.id)) return;
              selected.push(p.id);
              renderOrder();
              errorEl.hidden = true;
            },
          },
          icon("plus", 14),
          p.title,
        );
        return h("li", {}, button);
      }),
    );
    renderOrder();
    const content = h(
      "div",
      { class: "playlist-dialog" },
      h("p", { class: "field-hint" }, "감상 시간에 발표할 공연을 누른 순서대로 이어서 상영해요. 상영 화면에서 이전·다음 공연으로 건너뛸 수 있고, 박수 버튼도 있어요."),
      h("div", { class: "playlist-columns" }, h("section", { class: "playlist-col" }, h("h3", {}, "내 공연"), candidates), h("section", { class: "playlist-col" }, h("h3", {}, "상영 순서"), orderList)),
      errorEl,
    );
    dialog = openDialog({
      title: "상영 플레이리스트",
      subtitle: "여러 공연을 순서대로 이어서 상영해요",
      size: "md",
      content,
      footer: [
        h("button", { type: "button", class: "btn btn-ghost", onclick: () => dialog?.close() }, "취소"),
        h(
          "button",
          {
            type: "button",
            id: "playlist-start",
            class: "btn btn-primary",
            onclick: () => {
              if (selected.length === 0) {
                errorEl.textContent = "먼저 상영할 공연을 한 개 이상 골라 주세요.";
                errorEl.hidden = false;
                return;
              }
              const chosen = selected
                .map((id) => projects.find((p) => p.id === id))
                .filter((p): p is Project => Boolean(p));
              dialog?.close();
              void (async () => {
                const items = await Promise.all(
                  chosen.map(async (project) => ({
                    project,
                    narration: await loadNarrationItemsForProject(project),
                  })),
                );
                openPresentationDialog({ project: items[0].project, settings, items, startIndex: 0 });
              })();
            },
          },
          icon("eye", 17),
          "선택한 순서로 상영 시작",
        ),
      ],
    });
  }

  async function loadNarrationItemsForProject(project: Project) {
    try {
      const clips = await listNarration(project.id);
      const items = [];
      for (const clip of clips) {
        const cue = project.subtitles.find((c) => c.id === clip.cueId);
        if (!cue) continue;
        const buffer = await effectPlayer.decodeAudioBlob(clip.blob);
        if (buffer) items.push({ startSec: cue.startSec, buffer });
      }
      return items;
    } catch {
      return [];
    }
  }

  async function startTemplateProject(id: TemplateId): Promise<boolean> {
    if (projects.length >= MAX_PROJECTS) {
      throw new Error("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 정리한 뒤 다시 시작해 주세요.");
    }
    const project = createTemplateProject(id);
    try {
      await putProject(project);
    } catch (error) {
      showError(error);
      throw error;
    }
    ctx.navigate(`#/edit/${project.id}`);
    return true;
  }

  async function handleDelete(project: Project): Promise<void> {
    const ok = await openConfirmDialog({
      title: "공연을 휴지통으로 옮길까요?",
      message: `‘${project.title}’ 공연을 휴지통으로 옮길까요?`,
      detail: "휴지통에서 30일 동안 보관된 뒤 완전히 삭제돼요. 그동안 데이터 관리의 ‘휴지통’에서 되돌릴 수 있어요.",
      confirmLabel: "휴지통으로 이동",
      danger: true,
    });
    if (!ok) return;
    try {
      await moveProjectToTrash(project.id);
      const message = `‘${project.title}’ 공연을 휴지통으로 옮겼어요. 30일 동안 복원할 수 있어요.`;
      announceGlobal(message);
      await refreshAndFocus("#shows-title", { kind: "success", message });
    } catch (error) {
      showError(error);
    }
  }

  async function handleRename(project: Project): Promise<void> {
    const value = await openPromptDialog({
      title: "공연 이름 바꾸기",
      label: "공연 이름",
      initial: project.title,
      maxLength: 30,
      confirmLabel: "이름 바꾸기",
      hint: "30자까지 입력할 수 있어요. 이름·학교 같은 개인정보는 적지 마세요.",
    });
    if (value === null) return;
    const title = normalizeTitle(value);
    if (!title || title === project.title) return;
    try {
      await putProject({ ...project, title, updatedAt: Date.now() });
      announceGlobal(`공연 이름을 ‘${title}’(으)로 바꿨어요.`);
      await refreshAndFocus(`[data-project-id="${project.id}"] [data-action="open"]`);
    } catch (error) {
      showError(error);
    }
  }

  async function handleDuplicate(project: Project): Promise<void> {
    if (projects.length >= MAX_PROJECTS) {
      showError(
        new Error("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 다시 복제해 주세요."),
      );
      return;
    }
    try {
      const copy = duplicateProject(project);
      await putProject(copy);
      announceGlobal(`‘${project.title}’ 공연을 복제했어요.`);
      await refreshAndFocus(`[data-project-id="${copy.id}"] [data-action="open"]`);
    } catch (error) {
      showError(error);
    }
  }

  async function handleImportFile(file: File): Promise<void> {
    const importError = document.getElementById("import-error");
    const showImportError = (message: string) => {
      if (importError) {
        importError.textContent = message;
        importError.hidden = false;
        importError.focus();
      } else {
        showError(new Error(message));
      }
      announceGlobal(message);
    };
    if (file.size > MAX_JSON_BYTES) {
      showImportError("프로젝트 파일이 1MB를 넘어 불러올 수 없어요. 더 작은 파일을 선택해 주세요.");
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      showImportError("파일을 읽지 못했어요. 파일이 손상되지 않았는지 확인한 뒤 다시 선택해 주세요.");
      return;
    }
    const result = parseProjectJson(text);
    if (!result.ok) {
      showImportError(result.error);
      return;
    }
    let imported = result.project;
    const collision = projects.some((p) => p.id === imported.id);
    if (collision) {
      imported = {
        ...imported,
        id: uid("project"),
        title: normalizeTitle(uniqueTitle(imported.title, " (가져옴)")),
        updatedAt: Date.now(),
      };
    }
    if (projects.length >= MAX_PROJECTS) {
      showImportError("공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 다시 가져와 주세요.");
      return;
    }
    try {
      await putProject(imported);
      settings = saveSettings({ lastProjectId: imported.id });
      if (importError) {
        importError.hidden = true;
        importError.textContent = "";
      }
      announceGlobal(`‘${imported.title}’ 프로젝트를 가져왔어요.`);
      await refreshAndFocus(`[data-project-id="${imported.id}"] [data-action="open"]`, {
        kind: "success",
        message: `‘${imported.title}’ 프로젝트를 가져왔어요.`,
      });
    } catch (error) {
      showImportError(errorMessage(error));
    }
  }

  /* ───────────────────────── render ───────────────────────── */

  function buildTemplateCard(card: TemplateCardPreview, index: number): HTMLElement {
    const { def, preview } = card;
    const canvas = h("canvas", {
      class: "template-canvas",
      width: "640",
      height: "360",
      role: "img",
      "aria-label": `‘${def.title}’ 템플릿 장면 미리보기`,
    });
    paintCanvas(canvas, preview, def.previewTimeSec, {
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
    });
    const startBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-ink template-start",
        "data-testid": `template-start-${def.id}`,
        onclick: () => void handleTemplateStart(card),
      },
      icon("play", 17),
      "이 템플릿으로 시작",
    );
    return h(
      "article",
      { class: `template-card template-card-${index + 1}`, "data-template-id": def.id },
      h(
        "div",
        { class: "template-thumb" },
        h("span", { class: "tape tape-a", "aria-hidden": "true" }),
        h("span", { class: "tape tape-b", "aria-hidden": "true" }),
        canvas,
      ),
      h(
        "div",
        { class: "template-body" },
        h(
          "div",
          { class: "template-title-row" },
          h("h3", { class: "template-title" }, def.title),
          h("span", { class: "duration-tag" }, `${def.durationSec}초`),
        ),
        h("p", { class: "template-tagline" }, def.tagline),
        h(
          "p",
          { class: "template-meta" },
          `인형 ${preview.puppets.length}개 · 자막 ${preview.subtitles.length}개 · 효과음 ${preview.effects.length}개 · 키프레임 ${preview.tracks.reduce((n, t) => n + t.keyframes.length, 0)}개`,
        ),
        startBtn,
      ),
    );
  }

  function buildProjectCard(project: Project): HTMLElement {
    const canvas = createThumbCanvas(project, "show-thumb-canvas");
    const openBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-primary btn-sm",
        "data-action": "open",
        "aria-label": `‘${project.title}’ 공연 열기`,
        onclick: () => ctx.navigate(`#/edit/${project.id}`),
      },
      icon("edit", 16),
      "열기",
    );
    const duplicateBtn = h(
      "button",
      {
        type: "button",
        class: "icon-btn card-icon-btn",
        "data-action": "duplicate",
        "aria-label": `‘${project.title}’ 공연 복제`,
        title: "복제",
        onclick: () => void handleDuplicate(project),
      },
      icon("copy", 18),
    );
    const renameBtn = h(
      "button",
      {
        type: "button",
        class: "icon-btn card-icon-btn",
        "data-action": "rename",
        "aria-label": `‘${project.title}’ 공연 이름 바꾸기`,
        title: "이름 바꾸기",
        onclick: () => void handleRename(project),
      },
      icon("edit", 18),
    );
    const revisionsBtn = h(
      "button",
      {
        type: "button",
        class: "icon-btn card-icon-btn",
        "data-action": "revisions",
        "aria-label": `‘${project.title}’ 공연 이전 버전 보기`,
        title: "이전 버전",
        onclick: () => void openRevisionsDialog(project),
      },
      icon("clock", 18),
    );
    const deleteBtn = h(
      "button",
      {
        type: "button",
        class: "icon-btn card-icon-btn card-icon-danger",
        "data-action": "delete",
        "aria-label": `‘${project.title}’ 공연 삭제`,
        title: "삭제",
        onclick: () => void handleDelete(project),
      },
      icon("trash", 18),
    );
    const keyframes = project.tracks.reduce((n, t) => n + t.keyframes.length, 0);
    return h(
      "article",
      { class: "show-card", "data-project-id": project.id, "data-testid": "project-card" },
      h("div", { class: "show-thumb" }, canvas),
      h(
        "div",
        { class: "show-body" },
        h("h3", { class: "show-title" }, project.title),
        h(
          "p",
          { class: "show-meta" },
          `${formatClock(project.durationSec, 0)} · 인형 ${project.puppets.length}개 · 키프레임 ${keyframes}개`,
        ),
        h("p", { class: "show-updated" }, `${formatUpdatedKo(project.updatedAt)} 수정`),
        h(
          "div",
          { class: "show-actions" },
          openBtn,
          h(
            "div",
            { class: "show-icon-actions" },
            duplicateBtn,
            renameBtn,
            revisionsBtn,
            deleteBtn,
          ),
        ),
      ),
    );
  }

  function renderHome(): void {
    stopHero();
    const scrollY = window.scrollY;
    const activeBefore = document.activeElement as HTMLElement | null;
    const activeId = activeBefore?.id ?? null;

    clear(root);

    const bannerHost = h("div", { id: "home-banner", class: "banner-stack home-banner-stack", "aria-live": "assertive" });
    const importError = h("p", {
      id: "import-error",
      class: "import-error field-error",
      role: "alert",
      tabindex: "-1",
      hidden: true,
    });
    const importInput = h("input", {
      type: "file",
      id: "import-json-input",
      class: "sr-only",
      accept: ".json,application/json",
      tabindex: "-1",
      "aria-label": "프로젝트 JSON 파일 선택",
    });
    importInput.addEventListener("change", () => {
      const file = importInput.files?.[0];
      if (!file) return;
      void handleImportFile(file).finally(() => {
        importInput.value = "";
      });
    });
    const backupInput = h("input", {
      type: "file",
      id: "import-backup-input",
      class: "sr-only",
      accept: ".json,application/json",
      tabindex: "-1",
      "aria-label": "전체 백업 JSON 파일 선택",
    });
    backupInput.addEventListener("change", () => {
      const file = backupInput.files?.[0];
      if (!file) return;
      void handleBackupFile(file).finally(() => {
        backupInput.value = "";
      });
    });

    const heroCanvas = h("canvas", {
      id: "hero-canvas",
      class: "hero-canvas",
      width: "720",
      height: "405",
      role: "img",
      "aria-label": "해와 달 템플릿의 그림자 인형극 장면 미리보기. 아기 토끼가 달님에게 손을 흔들고 있어요.",
    });

    const newBtn = h(
      "button",
      {
        type: "button",
        id: "new-project",
        class: "btn btn-primary btn-xl btn-pulse",
        "data-testid": "home-new-project",
        onclick: () => void handleNewProject(),
      },
      icon("plus", 20),
      "새 공연 만들기",
      enLabel("New Show"),
    );

    const templateSection = h(
      "section",
      { class: "home-section templates-section", "aria-labelledby": "templates-title", id: "templates" },
      h(
        "div",
        { class: "section-head" },
        h(
          "div",
          { class: "section-head-title" },
          h("p", { class: "section-index", "aria-hidden": "true" }, "01"),
          h("h2", { id: "templates-title" }, "템플릿으로 바로 시작"),
        ),
        h(
          "div",
          { class: "section-head-tools" },
          h(
            "p",
            { class: "section-desc" },
            `인형·포즈·자막·효과음이 미리 준비된 대표 템플릿 3종이에요. ‘템플릿 갤러리’에서 모두 ${TEMPLATE_DEFS.length}종을 볼 수 있어요.`,
          ),
          h(
            "div",
            { class: "section-tools" },
            h(
              "button",
              {
                type: "button",
                id: "btn-template-gallery",
                class: "btn btn-ghost btn-sm",
                "data-testid": "open-template-gallery",
                onclick: handleOpenGallery,
              },
              icon("layers", 16),
              `템플릿 갤러리 (${TEMPLATE_DEFS.length}종)`,
            ),
            h(
              "button",
              {
                type: "button",
                id: "btn-storyboard",
                class: "btn btn-ghost btn-sm",
                "data-testid": "open-storyboard",
                onclick: handleOpenStoryboard,
              },
              icon("note", 16),
              "스토리보드로 시작",
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "template-grid" },
        ...templateCards.map((card, index) => buildTemplateCard(card, index)),
      ),
    );

    const projectsGrid = h(
      "div",
      { class: "show-grid" },
      ...projects.map((project) => buildProjectCard(project)),
    );
    const emptyState = h(
      "div",
      { class: "empty-shows" },
      h(
        "div",
        { class: "empty-illustration", "aria-hidden": "true" },
        h("span", { class: "empty-moon" }),
        h("span", { class: "empty-puppet" }),
        h("span", { class: "empty-puppet small" }),
      ),
      h("h3", {}, "아직 만든 공연이 없어요"),
      h(
        "p",
        {},
        "새 공연을 만들거나 위의 템플릿으로 시작해 보세요. 공연은 이 기기에 최대 10개까지 저장되고, 1초마다 자동 저장됩니다.",
      ),
      h(
        "button",
        {
          type: "button",
          id: "new-project-empty",
          class: "btn btn-primary btn-pulse",
          onclick: () => void handleNewProject(),
        },
        icon("plus", 18),
        "첫 공연 만들기",
      ),
    );

    const showsSection = h(
      "section",
      { class: "home-section shows-section", "aria-labelledby": "shows-title", id: "shows" },
      h(
        "div",
        { class: "section-head" },
        h(
          "div",
          { class: "section-head-title" },
          h("p", { class: "section-index", "aria-hidden": "true" }, "02"),
          h("h2", { id: "shows-title", tabindex: "-1" }, "내 공연"),
        ),
        h(
          "div",
          { class: "shows-head-tools" },
          h(
            "button",
            {
              type: "button",
              id: "btn-open-playlist",
              class: "btn btn-ghost btn-sm",
              "data-testid": "open-playlist",
              onclick: openPlaylistDialog,
            },
            icon("play", 15),
            "상영 플레이리스트",
          ),
          h("p", { class: "section-count", "aria-label": `저장한 공연 ${projects.length}개, 최대 10개` }, `${projects.length} / ${MAX_PROJECTS}`),
        ),
      ),
      projects.length > 0 ? projectsGrid : emptyState,
    );

    const importSection = h(
      "section",
      { class: "import-zone", "aria-labelledby": "import-title" },
      h(
        "div",
        { class: "import-copy" },
        h("h2", { id: "import-title" }, "다른 기기에서 만든 공연 이어서 하기"),
        h(
          "p",
          {},
          "프로젝트 JSON 파일(1MB 이하)을 고르면 내 공연 목록에 추가됩니다. 형식이 맞지 않으면 기존 공연은 그대로 두고 이유를 알려 드려요.",
        ),
      ),
      h(
        "div",
        { class: "import-actions" },
        h(
          "button",
          {
            type: "button",
            id: "import-json-button",
            class: "btn btn-ghost",
            "data-testid": "import-json-button",
            onclick: () => importInput.click(),
          },
          icon("upload", 18),
          "프로젝트 JSON 가져오기",
        ),
        h("span", { class: "import-formats" }, "JSON · 1MB 이하 · 이미지/오디오 업로드 없음"),
      ),
      importInput,
      importError,
    );

    const backupError = h("p", {
      id: "backup-error",
      class: "field-error import-error data-error",
      role: "alert",
      tabindex: "-1",
      hidden: true,
    });
    const usageText =
      storageInfo.usageBytes !== null
        ? `이 사이트 사용량 약 ${formatBytes(storageInfo.usageBytes)}${storageInfo.quotaBytes !== null ? ` (브라우저가 허용한 공간 약 ${formatBytes(storageInfo.quotaBytes)})` : ""}`
        : "브라우저가 저장 공간 사용량을 알려 주지 않아요.";
    const lastBackupAt = settings.lastBackupAt;
    const daysSinceBackup = lastBackupAt ? Math.floor((Date.now() - lastBackupAt) / (24 * 3600 * 1000)) : null;
    const backupText = lastBackupAt
      ? `마지막 백업: ${fmtDateTime(lastBackupAt)}${daysSinceBackup !== null && daysSinceBackup >= 1 ? ` (${daysSinceBackup}일 전)` : " (오늘)"}`
      : "아직 전체 백업을 하지 않았어요";
    const backupDue = projects.length > 0 && (!lastBackupAt || Date.now() - lastBackupAt > 7 * 24 * 3600 * 1000);
    const backupReminder = backupDue
      ? h(
          "p",
          { class: "backup-reminder", id: "backup-reminder" },
          icon("clock", 15),
          lastBackupAt
            ? "마지막 백업이 7일 넘었어요. 새 공연·내레이션이 있다면 다시 백업해 두세요."
            : "아직 전체 백업이 없어요. 기기를 바꾸거나 브라우저를 정리하기 전에 한 번 내려받아 두세요.",
        )
      : null;
    const folderPickerAvailable = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function";
    const dataSection = h(
      "section",
      { class: "import-zone data-zone", "aria-labelledby": "data-title" },
      h(
        "div",
        { class: "import-copy" },
        h("h2", { id: "data-title", tabindex: "-1" }, "데이터 관리 · 전체 백업"),
        h(
          "p",
          {},
          `공연 ${projects.length} / ${MAX_PROJECTS}개 · 내 인형 ${savedPuppets.length} / ${MAX_SAVED_PUPPETS}개 · ${usageText}. ${backupText}. 전체 백업은 모든 공연·내 인형·설정·사전 녹음 내레이션을 한 파일(5MB 이하)로 담아 다른 기기로 옮길 수 있어요.`,
        ),
        backupReminder,
        h(
          "p",
          { class: "field-hint" },
          "저장 공간이 부족할 때는 사용하지 않는 공연을 삭제하거나 먼저 백업을 내려받아 두세요. 공연 카드의 시계 아이콘을 누르면 최근 5개 이전 버전으로 되돌릴 수 있고, 삭제한 공연은 휴지통에서 30일 동안 복원할 수 있어요.",
        ),
      ),
      h(
        "div",
        { class: "import-actions" },
        h(
          "div",
          { class: "data-actions-row" },
          h(
            "button",
            {
              type: "button",
              id: "btn-export-backup",
              class: "btn btn-ghost",
              "data-testid": "export-backup",
              onclick: () => void handleExportBackup(),
            },
            icon("download", 18),
            "전체 백업 내보내기",
            enLabel("Backup"),
          ),
          folderPickerAvailable
            ? h(
                "button",
                {
                  type: "button",
                  id: "btn-save-backup-folder",
                  class: "btn btn-ghost",
                  "data-testid": "save-backup-folder",
                  onclick: () => void handleSaveBackupToFolder(),
                },
                icon("download", 18),
                "폴더에 바로 저장",
              )
            : null,
          h(
            "button",
            {
              type: "button",
              id: "btn-export-selected",
              class: "btn btn-ghost",
              "data-testid": "export-selected",
              onclick: openSelectedBackupDialog,
            },
            icon("download", 18),
            "선택한 공연만 백업",
          ),
          h(
            "button",
            {
              type: "button",
              id: "btn-import-backup",
              class: "btn btn-ghost",
              "data-testid": "import-backup",
              onclick: () => backupInput.click(),
            },
            icon("upload", 18),
            "전체 백업 가져오기",
          ),
          h(
            "button",
            {
              type: "button",
              id: "btn-open-trash",
              class: "btn btn-ghost",
              "data-testid": "open-trash",
              onclick: () => void openTrashDialog(),
            },
            icon("trash", 18),
            `휴지통 (${trashEntries.length})`,
          ),
        ),
        h("span", { class: "import-formats" }, "JSON · 5MB 이하 · 공연 10개 · 내 인형 20개 · 설정 · 내레이션 포함 · 휴지통 30일 보관"),
      ),
      backupInput,
      backupError,
    );

    const welcomeStrip = settings.onboardingSeen
      ? null
      : h(
          "section",
          { class: "welcome-strip", "aria-labelledby": "welcome-title" },
          h(
            "div",
            { class: "welcome-copy" },
            h("span", { class: "welcome-badge" }, "처음이신가요?"),
            h(
              "p",
              {},
              h("strong", { id: "welcome-title" }, "3분 튜토리얼로 첫 공연을 만들어 보세요."),
              " 인형 선택 → 관절 움직이기 → K 저장 → 재생 → 녹화를 실제 화면에서 차례로 안내해요.",
            ),
          ),
          h(
            "div",
            { class: "welcome-actions" },
            h(
              "button",
              {
                type: "button",
                id: "btn-start-tutorial",
                class: "btn btn-primary btn-sm btn-pulse",
                "data-testid": "start-tutorial",
                onclick: () => void handleStartTutorial(),
              },
              icon("spark", 16),
              "3분 튜토리얼 시작",
              enLabel("Start"),
            ),
            h(
              "button",
              {
                type: "button",
                id: "btn-dismiss-onboarding",
                class: "btn btn-ghost btn-sm",
                onclick: () => void handleDismissOnboarding(),
              },
              "직접 만들어 볼게요",
            ),
          ),
        );

    const shell = h(
      "div",
      { class: "home-shell" },
      h(
        "header",
        { class: "home-top" },
        h(
          "a",
          { class: "brand", href: "#/home" },
          stampMark(46),
          h(
            "span",
            { class: "brand-text" },
            h("span", { class: "brand-title" }, "그림자 인형극 스튜디오"),
            h("span", { class: "brand-sub" }, "도형으로 조립하고 빛으로 움직이는 종이 극장"),
          ),
          h("span", { class: "sr-only" }, " 홈으로 이동"),
        ),
        h(
          "nav",
          { class: "home-nav", "aria-label": "도움말과 설정" },
          h(
            "button",
            { type: "button", class: "btn btn-ghost btn-sm", onclick: openGuide },
            icon("book", 17),
            "수업 가이드",
          ),
          h(
            "button",
            {
              type: "button",
              class: "icon-btn home-settings-btn",
              "aria-label": "설정",
              title: "설정",
              onclick: openSettings,
            },
            icon("settings", 20),
          ),
        ),
      ),
      bannerHost,
      welcomeStrip,
      h(
        "main",
        { id: "main-content", tabindex: "-1", class: "home-main" },
        h(
          "section",
          { class: "hero", "aria-labelledby": "hero-title" },
          h(
            "div",
            { class: "hero-copy" },
            h("p", { class: "ticket-kicker" }, "도형 인형극 제작소 · 설치 없이 브라우저에서"),
            h(
              "h1",
              { id: "hero-title", class: "hero-title", "aria-label": "그림자 인형극 스튜디오" },
              h(
                "span",
                { class: "hero-title-inner", "aria-hidden": "true", "data-text": "그림자 인형극\n스튜디오" },
                "그림자 인형극",
                h("br", {}),
                "스튜디오",
              ),
            ),
            h(
              "p",
              { class: "hero-lead" },
              "도형 인형을 조립해 관절을 움직이고, 빛나는 막 위에서 짧은 그림자 인형극을 완성해 보세요. 영상과 포스터, 프로젝트 파일로 내려받아 이어서 만들 수 있어요.",
            ),
            h(
              "div",
              { class: "hero-actions" },
              newBtn,
              h(
                "button",
                { type: "button", class: "btn btn-ghost btn-xl", onclick: openGuide },
                icon("book", 19),
                "수업 가이드 보기",
                enLabel("Teacher Guide"),
              ),
              h(
                "button",
                {
                  type: "button",
                  id: "btn-hero-tutorial",
                  class: "btn btn-ghost btn-xl",
                  onclick: () => void handleStartTutorial(),
                },
                icon("spark", 19),
                "3분 튜토리얼",
                enLabel("Tutorial"),
              ),
            ),
            h(
              "ul",
              { class: "hero-notes", "aria-label": "주요 특징" },
              h("li", {}, h("span", { class: "note-mark", "aria-hidden": "true" }), "계정 없이 이 기기에만 저장"),
              h("li", {}, h("span", { class: "note-mark", "aria-hidden": "true" }), "포스터 PNG · 프로젝트 JSON · 영상 녹화"),
              h("li", {}, h("span", { class: "note-mark", "aria-hidden": "true" }), "첫 방문 뒤에는 오프라인에서도 편집·재생"),
            ),
          ),
          h(
            "figure",
            { class: "hero-stage-wrap" },
            h("span", { class: "tape tape-a", "aria-hidden": "true" }),
            h("span", { class: "tape tape-b", "aria-hidden": "true" }),
            h(
              "div",
              { class: "hero-stage-frame" },
              h("div", { class: "hero-lamp-bar", "aria-hidden": "true" }, ...Array.from({ length: 7 }, (_, i) => h("span", { class: "lamp-dot", key: String(i) }))),
              heroCanvas,
            ),
            h(
              "figcaption",
              { class: "hero-caption" },
              h("span", { class: "hero-caption-label" }, "템플릿 「해와 달」의 한 장면"),
              h("span", { class: "hero-caption-note" }, "15초 · 인형 2개 · 자막 4개"),
            ),
          ),
        ),
        h("div", { class: "halftone-band", "aria-hidden": "true" }),
        templateSection,
        showsSection,
        importSection,
        dataSection,
      ),
      h(
        "footer",
        { class: "home-foot" },
        h("p", {}, "모든 작업은 이 브라우저 기기 안에서만 처리됩니다. 서버·계정·업로드가 없습니다."),
        h("p", { class: "home-foot-mark", "aria-hidden": "true" }, "SHADOW PUPPET STUDIO · PAPER THEATRE No. 1"),
      ),
    );

    root.appendChild(shell);

    if (pendingFlash) {
      showBanner(bannerHost, pendingFlash.message, { kind: pendingFlash.kind });
      pendingFlash = null;
    }

    startHero(heroCanvas);

    window.scrollTo(0, scrollY);
    // 다시 그린 뒤 이전에 포커스가 있던 주요 버튼을 되찾아 준다.
    if (activeId) {
      const restored = document.getElementById(activeId);
      if (restored && document.activeElement === document.body) {
        restored.focus({ preventScroll: true });
      }
    }
  }

  await reloadProjects();
  // 공유 링크 처리 등 라우터가 남긴 안내 메시지
  try {
    const rawFlash = sessionStorage.getItem("shadow-puppet-flash");
    if (rawFlash) {
      sessionStorage.removeItem("shadow-puppet-flash");
      const flash = JSON.parse(rawFlash) as { kind?: string; message?: string };
      if (typeof flash.message === "string") {
        pendingFlash = { kind: flash.kind === "error" ? "error" : "success", message: flash.message };
      }
    }
  } catch {
    // 안내 메시지를 읽지 못해도 홈은 정상 표시한다.
  }
  if (disposed) return () => undefined;
  renderHome();

  return () => {
    disposed = true;
    stopHero();
  };
}
