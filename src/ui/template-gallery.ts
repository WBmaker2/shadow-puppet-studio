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
    });
  }
  return canvas;
}

/** 템플릿 갤러리: 대표 3종을 포함한 모든 템플릿을 미리보기와 함께 보여 준다. */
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

  const grid = h(
    "div",
    { class: "gallery-grid" },
    ...TEMPLATE_DEFS.map((def) => {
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
          h("p", { class: "gallery-meta" }, meta),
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
    }),
  );

  const content = h(
    "div",
    { class: "gallery" },
    h(
      "p",
      { class: "gallery-lead" },
      `모두 ${TEMPLATE_DEFS.length}종의 템플릿이에요. 인형·키프레임·자막·효과음이 준비되어 있어 누르면 내 공연으로 복사됩니다. 대사를 읽고 내 이야기로 고쳐 보세요.`,
    ),
    grid,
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
}
