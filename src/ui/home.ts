import { TemplateDef, TEMPLATE_DEFS, createTemplateProject } from "../data/templates";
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
  type Project,
  type Settings,
} from "../domain/types";
import { parseProjectJson } from "../export/project-json";
import { renderFrame } from "../render/render-frame";
import { deleteProject, listProjects, putProject } from "../storage/idb";
import { loadSettings, saveSettings } from "../storage/local";
import { announceGlobal, clear, errorMessage, formatUpdatedKo, h, prefersReducedMotion, showBanner } from "./dom";
import { openConfirmDialog, openPromptDialog } from "./dialogs";
import { openGuideDialog } from "./guide-dialog";
import { openSettingsDialog } from "./settings";
import { printPuppetPatterns, printStoryboard } from "./print-sheet";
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

  const templateCards: TemplateCardPreview[] = TEMPLATE_DEFS.map((def) => ({
    def,
    preview: def.create(),
  }));

  function openGuide(): void {
    openGuideDialog({
      onPrintPatterns: () => printPuppetPatterns(),
      onPrintStoryboard: () => printStoryboard(),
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
      projects = await listProjects();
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

  async function startProject(project: Project, opts: { replaceSoundDefault?: boolean } = {}): Promise<void> {
    if (busy) return;
    if (projects.length >= MAX_PROJECTS) {
      const message = "공연은 최대 10개까지 저장할 수 있어요. 사용하지 않는 공연을 삭제한 뒤 다시 만들어 주세요.";
      showError(new Error(message));
      return;
    }
    busy = true;
    try {
      if (opts.replaceSoundDefault) project.soundEnabled = settings.defaultSoundEnabled;
      await putProject(project);
      ctx.navigate(`#/edit/${project.id}`);
    } catch (error) {
      busy = false;
      showError(error);
    }
  }

  async function handleNewProject(): Promise<void> {
    const project = createEmptyProject();
    await startProject(project, { replaceSoundDefault: true });
  }

  async function handleTemplateStart(card: TemplateCardPreview): Promise<void> {
    // 템플릿은 효과음이 미리 구성되어 있으므로 ‘새 공연 기본 무음’ 설정으로 덮어쓰지 않는다.
    const project = card.def.create();
    await startProject(project);
  }

  async function handleDelete(project: Project): Promise<void> {
    const ok = await openConfirmDialog({
      title: "공연을 삭제할까요?",
      message: `‘${project.title}’ 공연을 이 기기에서 완전히 삭제할까요?`,
      detail: "삭제한 공연의 인형·키프레임·자막·효과음은 되돌릴 수 없어요.",
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteProject(project.id);
      announceGlobal(`‘${project.title}’ 공연을 삭제했어요.`);
      await refreshAndFocus("#shows-title", { kind: "success", message: `‘${project.title}’ 공연을 삭제했어요.` });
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
          "p",
          { class: "section-desc" },
          "인형·포즈·자막·효과음이 미리 준비되어 있어요. 누르면 내 공연으로 복사되어 바로 편집할 수 있습니다.",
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
        h("p", { class: "section-count", "aria-label": `저장한 공연 ${projects.length}개, 최대 10개` }, `${projects.length} / ${MAX_PROJECTS}`),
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

    const shell = h(
      "div",
      { class: "home-shell" },
      h(
        "header",
        { class: "home-top" },
        h(
          "a",
          { class: "brand", href: "#/home", "aria-label": "그림자 인형극 스튜디오 홈" },
          stampMark(46),
          h(
            "span",
            { class: "brand-text" },
            h("span", { class: "brand-title" }, "그림자 인형극 스튜디오"),
            h("span", { class: "brand-sub" }, "도형으로 조립하고 빛으로 움직이는 종이 극장"),
          ),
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
  if (disposed) return () => undefined;
  renderHome();

  return () => {
    disposed = true;
    stopHero();
  };
}
