import { TEMPLATE_DEFS, type TemplateDef } from "../data/templates";
import { formatClock } from "../domain/math";
import type { Project, Settings } from "../domain/types";
import { renderFrame } from "../render/render-frame";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";

export type TemplateGalleryOptions = {
  settings: Settings;
  /** 템플릿 프로젝트를 저장하고 편집기로 이동. 성공하면 true */
  onStart: (project: Project) => Promise<boolean>;
};

function thumbnail(def: TemplateDef, settings: Settings): HTMLCanvasElement {
  const preview = def.create();
  const canvas = h("canvas", {
    class: "gallery-canvas",
    width: "640",
    height: "360",
    role: "img",
    "aria-label": `‘${def.title}’ 템플릿 미리보기`,
  });
  const ctx = canvas.getContext("2d");
  if (ctx) {
    renderFrame(preview, def.previewTimeSec, ctx, {
      edit: false,
      subtitleStyle: settings.subtitleStyle,
      subtitleBgOpacity: settings.subtitleBgOpacity,
      subtitleOutline: settings.subtitleOutline,
    });
  }
  return canvas;
}

/** 템플릿 갤러리: 학년·교과·검색 필터와 미리보기, 연계 성취기준·생각해 볼 질문을 함께 보여 준다. */
export function openTemplateGallery(opts: TemplateGalleryOptions): void {
  let handle: DialogHandle | null = null;
  let busy = false;
  const errorEl = h("p", { class: "field-error", id: "gallery-error", role: "alert", hidden: true });

  async function start(def: TemplateDef): Promise<void> {
    if (busy) return;
    busy = true;
    errorEl.hidden = true;
    try {
      const ok = await opts.onStart(def.create());
      if (ok) handle?.close();
      else {
        errorEl.textContent = "템플릿을 저장하지 못했어요. 홈 화면의 안내를 확인해 주세요.";
        errorEl.hidden = false;
      }
    } finally {
      busy = false;
    }
  }

  function buildCard(def: TemplateDef): HTMLElement {
    const preview = def.create();
    const meta = `${formatClock(def.durationSec, 0)} · 인형 ${preview.puppets.length}개 · 자막 ${preview.subtitles.length}개 · 효과음 ${preview.effects.length}개`;
    return h(
      "article",
      { class: "gallery-card", "data-template-id": def.id },
      h("div", { class: "gallery-thumb" }, thumbnail(def, opts.settings)),
      h(
        "div",
        { class: "gallery-body" },
        h(
          "div",
          { class: "gallery-title-row" },
          h("h3", {}, def.title),
          h("span", { class: "gallery-theme" }, def.theme),
        ),
        h("p", { class: "gallery-tagline" }, def.tagline),
        h(
          "p",
          { class: "gallery-tags" },
          h("span", { class: "gallery-grade" }, def.grades),
          ...def.subjects.map((subject) => h("span", { class: "gallery-subject-tag" }, subject)),
        ),
        h("p", { class: "gallery-meta" }, meta),
        def.standards.length > 0
          ? h(
              "p",
              { class: "gallery-standards" },
              ...def.standards.map((std) =>
                h("span", { class: "gallery-standard-chip", title: std.text }, `[${std.code}]`),
              ),
            )
          : null,
        h("p", { class: "gallery-question" }, h("strong", {}, "생각해 볼 질문 "), def.question),
        h(
          "button",
          {
            type: "button",
            class: "btn btn-ink btn-sm gallery-start",
            "data-testid": `gallery-start-${def.id}`,
            "aria-label": `이 템플릿으로 시작 — ${def.title} 템플릿으로 새 공연 만들기`,
            onclick: () => void start(def),
          },
          icon("play", 16),
          "이 템플릿으로 시작",
        ),
      ),
    );
  }

  const subjects = Array.from(new Set(TEMPLATE_DEFS.flatMap((d) => d.subjects)));
  const grades = Array.from(new Set(TEMPLATE_DEFS.map((d) => d.grades)));
  const searchInput = h("input", {
    type: "search",
    id: "gallery-search",
    class: "text-input",
    placeholder: "이야기·주제·질문 검색",
    "aria-label": "템플릿 검색",
    autocomplete: "off",
  }) as HTMLInputElement;
  const subjectSelect = h(
    "select",
    { id: "gallery-subject", class: "select", "aria-label": "교과로 거르기" },
    h("option", { value: "" }, "모든 교과"),
    ...subjects.map((subject) => h("option", { value: subject }, subject)),
  ) as HTMLSelectElement;
  const gradeSelect = h(
    "select",
    { id: "gallery-grade", class: "select", "aria-label": "학년으로 거르기" },
    h("option", { value: "" }, "모든 학년"),
    ...grades.map((grade) => h("option", { value: grade }, grade)),
  ) as HTMLSelectElement;
  const countEl = h("p", { class: "gallery-count", id: "gallery-count", role: "status", "aria-live": "polite" });
  const grid = h("div", { class: "gallery-grid" });
  const emptyEl = h(
    "p",
    { class: "gallery-empty panel-note", hidden: true },
    "조건에 맞는 템플릿이 없어요. 검색어를 줄이거나 ‘모든 교과·학년’으로 바꿔 보세요.",
  );

  function applyFilter(): void {
    const query = searchInput.value.trim().toLowerCase();
    const subject = subjectSelect.value;
    const grade = gradeSelect.value;
    const filtered = TEMPLATE_DEFS.filter((def) => {
      if (subject && !def.subjects.includes(subject)) return false;
      if (grade && def.grades !== grade) return false;
      if (!query) return true;
      const haystack = [
        def.title,
        def.theme,
        def.tagline,
        def.question,
        def.grades,
        ...def.subjects,
        ...def.standards.map((std) => `${std.code} ${std.text}`),
      ]
        .join(" ")
        .toLowerCase();
      return query.split(/\s+/).every((word) => haystack.includes(word));
    });
    grid.replaceChildren(...filtered.map(buildCard));
    emptyEl.hidden = filtered.length > 0;
    countEl.textContent = `템플릿 ${filtered.length} / ${TEMPLATE_DEFS.length}종`;
  }

  searchInput.addEventListener("input", applyFilter);
  subjectSelect.addEventListener("change", applyFilter);
  gradeSelect.addEventListener("change", applyFilter);

  const content = h(
    "div",
    { class: "gallery" },
    h(
      "p",
      { class: "gallery-lead" },
      `모두 ${TEMPLATE_DEFS.length}종의 템플릿이에요. 인형·키프레임·자막·효과음이 준비되어 있어 누르면 내 공연으로 복사됩니다. 교과·학년으로 걸러 수업에 맞는 이야기를 골라 보세요.`,
    ),
    h(
      "div",
      { class: "gallery-filters", role: "search", "aria-label": "템플릿 거르기" },
      searchInput,
      subjectSelect,
      gradeSelect,
      countEl,
    ),
    grid,
    emptyEl,
    errorEl,
  );

  handle = openDialog({
    title: "템플릿 갤러리",
    subtitle: `${TEMPLATE_DEFS.length}가지 이야기로 바로 시작해 보세요`,
    size: "xl",
    content,
    footer: [
      h("button", { type: "button", class: "btn btn-ghost", onclick: () => handle?.close() }, "닫기"),
    ],
    className: "gallery-dialog",
  });
  void handle;
  applyFilter();
}
