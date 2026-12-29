import { errorMessage, h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";
import {
  POSTER_FORMATS,
  createPosterCanvas,
  exportPosterPng,
  type PosterFormat,
} from "../export/poster";
import { formatClock } from "../domain/math";
import type { PoseValue, Project, Settings } from "../domain/types";

export type PosterDialogOptions = {
  project: Project;
  settings: Settings;
  timeSec: number;
  livePoses?: Record<string, PoseValue>;
  onExported: (message: string) => void;
};

/** 포스터·썸네일 내보내기 모달: 가로(16:9)·세로(9:16)·정사각(1:1) 미리보기와 저장 */
export function openPosterDialog(opts: PosterDialogOptions): void {
  let handle: DialogHandle | null = null;
  let format: PosterFormat = "landscape";
  let showTitle = true;
  let busy = false;
  const errorEl = h("p", { id: "poster-error", class: "field-error", role: "alert", hidden: true });
  const previewHost = h("div", { class: "poster-preview" });
  const sizeNote = h("p", { class: "poster-size-note", id: "poster-size-note" });

  const baseOpts = () => ({
    livePoses: opts.livePoses,
    subtitleStyle: opts.settings.subtitleStyle,
    subtitleBgOpacity: opts.settings.subtitleBgOpacity,
    subtitleOutline: opts.settings.subtitleOutline,
  });

  function renderPreview(): void {
    const spec = POSTER_FORMATS[format];
    try {
      const canvas = createPosterCanvas(opts.project, opts.timeSec, {
        ...baseOpts(),
        format,
        showTitle,
      });
      canvas.classList.add("poster-preview-canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `‘${opts.project.title}’ ${spec.label} 미리보기`);
      previewHost.replaceChildren(canvas);
    } catch {
      previewHost.replaceChildren(h("p", { class: "panel-note" }, "미리보기를 그리지 못했어요. 저장은 그대로 시도할 수 있어요."));
    }
    sizeNote.textContent = `${spec.width}×${spec.height} · ${formatClock(opts.timeSec, 1)} 장면`;
  }

  const formatInputs = (Object.keys(POSTER_FORMATS) as PosterFormat[]).map((key) => {
    const spec = POSTER_FORMATS[key];
    const input = h("input", {
      type: "radio",
      name: "poster-format",
      id: `poster-format-${key}`,
      value: key,
      checked: key === format,
      onchange: () => {
        format = key;
        errorEl.hidden = true;
        renderPreview();
      },
    });
    return h(
      "label",
      { class: "poster-format-option", for: `poster-format-${key}` },
      input,
      h("span", { class: "poster-format-text" }, h("strong", {}, spec.label), h("small", {}, spec.hint)),
    );
  });

  const titleCheckbox = h("input", {
    type: "checkbox",
    id: "poster-show-title",
    checked: showTitle,
    onchange: (event: Event) => {
      showTitle = (event.target as HTMLInputElement).checked;
      renderPreview();
    },
  });

  const content = h(
    "div",
    { class: "poster-dialog-body" },
    h(
      "p",
      { class: "poster-lead" },
      `지금 재생 위치(${formatClock(opts.timeSec, 1)})의 무대를 그림으로 저장해요. 포스터에는 연출 오버레이(커튼·타이틀)를 넣지 않아 장면이 또렷하게 보여요.`,
    ),
    h(
      "div",
      { class: "poster-layout" },
      previewHost,
      h(
        "div",
        { class: "poster-options" },
        h("fieldset", { class: "poster-format-fieldset" }, h("legend", { class: "field-label small" }, "종류"), ...formatInputs),
        h(
          "label",
          { class: "field-check compact", for: "poster-show-title" },
          titleCheckbox,
          h("span", { class: "field-label inline" }, "제목 배지 넣기"),
        ),
        sizeNote,
        h("p", { class: "panel-note compact" }, "세로 포스터와 정사각 썸네일은 16:9 무대를 흐린 배경 위에 가운데로 얹어 만들어요. 인쇄 대화상자에서 PDF로 저장할 수도 있어요."),
      ),
    ),
    errorEl,
  );

  async function download(): Promise<void> {
    if (busy) return;
    busy = true;
    errorEl.hidden = true;
    try {
      const result = await exportPosterPng(opts.project, opts.timeSec, {
        ...baseOpts(),
        format,
        showTitle,
      });
      const spec = POSTER_FORMATS[format];
      opts.onExported(`${spec.label}(${result.filename})를 ${spec.width}×${spec.height}으로 내려받았어요.`);
      handle?.close();
    } catch (error) {
      errorEl.textContent = errorMessage(error, "포스터 이미지를 저장하지 못했어요. 다시 시도해 주세요.");
      errorEl.hidden = false;
    } finally {
      busy = false;
    }
  }

  const downloadBtn = h(
    "button",
    {
      type: "button",
      id: "poster-download",
      class: "btn btn-primary",
      "data-testid": "poster-download",
      onclick: () => void download(),
    },
    icon("download", 17),
    "PNG로 내려받기",
  );
  const closeBtn = h("button", { type: "button", class: "btn btn-ghost", onclick: () => handle?.close() }, "닫기");

  handle = openDialog({
    title: "포스터·썸네일 저장",
    subtitle: "가로 포스터 · 세로 포스터 · 정사각 썸네일",
    size: "lg",
    content,
    footer: [closeBtn, downloadBtn],
    className: "poster-dialog",
    onClose: () => {
      previewHost.replaceChildren();
    },
  });
  renderPreview();
}
