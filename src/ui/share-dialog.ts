import qrcode from "qrcode-generator";
import { buildShareUrl, encodeProjectForShare, MAX_SHARE_ENCODED_CHARS } from "../domain/share";
import type { Project, Puppet } from "../domain/types";
import { downloadBlob } from "../export/download";
import { projectJsonFilename, serializeProjectJson } from "../export/project-json";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";

export type ShareDialogOptions = {
  project: Project;
  /** ‘내 인형 보관함도 함께’ 옵션에 쓸 저장된 인형 목록 */
  puppets?: Puppet[];
};

function drawQrCode(url: string, scale = 6): HTMLCanvasElement {
  const qr = qrcode(0, "L");
  qr.addData(url, "Byte");
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const cell = Math.max(2, scale);
  const size = (count + margin * 2) * cell;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  canvas.className = "share-qr-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "공연 공유 링크 QR 코드. 스캔하면 이 공연을 내 공연 목록으로 가져올 수 있어요.");
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#1d1521";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + margin) * cell, (row + margin) * cell, cell, cell);
      }
    }
  }
  return canvas;
}

/** QR 캔버스를 제목·안내 문구가 있는 PNG로 저장한다. */
async function downloadQrPng(qrCanvas: HTMLCanvasElement, project: Project): Promise<void> {
  const pad = 36;
  const width = Math.max(560, qrCanvas.width + pad * 2);
  const height = qrCanvas.height + pad * 2 + 96;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("QR 이미지를 만들지 못했어요.");
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#1d1521";
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, width - 16, height - 16);
  ctx.drawImage(qrCanvas, Math.round((width - qrCanvas.width) / 2), pad - 10);
  ctx.fillStyle = "#1d1521";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = '700 26px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
  const title = project.title.length > 22 ? `${project.title.slice(0, 21)}…` : project.title;
  ctx.fillText(`‘${title}’ 공연 공유`, width / 2, height - 74);
  ctx.font = '600 15px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
  ctx.fillStyle = "#5e4d59";
  ctx.fillText("휴대폰 카메라로 QR을 찍으면 ‘내 공연’에 추가돼요", width / 2, height - 40);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("QR 이미지를 만들지 못했어요.");
  const safe = project.title.replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 30) || "show";
  downloadBlob(blob, `${safe}_qr.png`);
}

/** 공연을 오프라인 공유 링크(압축 JSON + QR 코드)로 만들어 주는 모달 */
export function openShareDialog(opts: ShareDialogOptions): void {
  const project = opts.project;
  const savedPuppets = opts.puppets ?? [];
  let includePuppets = false;
  let disposed = false;
  let renderSession = 0;

  const setNote = (message: string) => {
    noteEl.textContent = message;
  };

  const noteEl = h("p", { class: "share-note", role: "status", "aria-live": "polite" });
  const body = h("div", { class: "share-dialog-body" });
  const puppetsCheckbox = h("input", {
    type: "checkbox",
    id: "share-include-puppets",
    checked: false,
    disabled: savedPuppets.length === 0,
    onchange: (event: Event) => {
      includePuppets = (event.target as HTMLInputElement).checked;
      void renderShare();
    },
  }) as HTMLInputElement;

  const loading = () =>
    h(
      "div",
      { class: "share-loading", role: "status" },
      h("span", { class: "save-spinner dark", "aria-hidden": "true" }),
      h("p", {}, "공유 링크를 만드는 중…"),
    );

  const jsonDownloadBtn = () =>
    h(
      "button",
      {
        type: "button",
        class: "btn btn-ghost btn-sm",
        onclick: () => {
          downloadBlob(new Blob([serializeProjectJson(project)], { type: "application/json" }), projectJsonFilename(project));
          setNote("프로젝트 JSON 파일을 내려받았어요. (내레이션 녹음은 JSON에 담기지 않아요)");
        },
      },
      icon("download", 16),
      "프로젝트 JSON 내려받기",
    );

  function optionsRow(): HTMLElement {
    return h(
      "div",
      { class: "share-options" },
      h(
        "label",
        { class: "field-check compact share-puppets-check", for: "share-include-puppets" },
        puppetsCheckbox,
        h(
          "span",
          {},
          h("span", { class: "field-label inline" }, `내 인형 보관함도 함께 (${savedPuppets.length}개)`),
          h("span", { class: "field-hint" }, savedPuppets.length > 0 ? "링크를 받는 사람의 ‘내 인형’ 보관함에 추가돼요. 링크가 길어지면 QR을 읽기 어려울 수 있어요." : "저장한 내 인형이 없어요."),
        ),
      ),
      h(
        "p",
        { class: "panel-note compact" },
        "공유 링크에는 공연 내용과 자막·효과음 설정만 담겨요. 사전 녹음한 내레이션은 담기지 않아 받는 기기에서 다시 녹음해야 해요. (전체 백업에는 포함)",
      ),
    );
  }

  async function renderShare(): Promise<void> {
    const session = ++renderSession;
    body.replaceChildren(loading());
    try {
      const result = await encodeProjectForShare(project, includePuppets ? { puppets: savedPuppets } : {});
      if (disposed || session !== renderSession) return;
      if (!result.ok) {
        renderFallback(result.reason);
        return;
      }
      const url = buildShareUrl(result.encoded, location.origin, location.pathname);
      await renderReady(result.encoded, url);
    } catch {
      if (!disposed && session === renderSession) {
        renderFallback("공유 링크를 만들지 못했어요. 프로젝트 JSON 파일로 보내 주세요.");
      }
    }
  }

  async function renderReady(encoded: string, url: string): Promise<void> {
    if (disposed) return;
    const linkInput = h("input", {
      type: "text",
      id: "share-link-input",
      class: "text-input share-link-input",
      value: url,
      readonly: true,
      "aria-label": "공연 공유 링크",
      onfocus: (event: Event) => (event.target as HTMLInputElement).select(),
    }) as HTMLInputElement;

    const copyBtn = h(
      "button",
      {
        type: "button",
        id: "share-copy-btn",
        class: "btn btn-primary btn-sm",
        onclick: async () => {
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(url);
            } else {
              linkInput.focus();
              linkInput.select();
              document.execCommand("copy");
            }
            setNote("공유 링크를 복사했어요. 친구에게 붙여넣어 보내 보세요.");
          } catch {
            linkInput.focus();
            linkInput.select();
            setNote("자동 복사가 막혔어요. 링크 칸을 길게 눌러 직접 복사해 주세요.");
          }
        },
      },
      icon("copy", 16),
      "링크 복사",
    );

    const qrCanvas = drawQrCode(url);
    const qrSaveBtn = h(
      "button",
      {
        type: "button",
        id: "share-qr-save",
        class: "btn btn-ghost btn-sm",
        title: "QR 코드를 PNG 이미지로 저장해 인쇄물·게시물에 붙이기",
        onclick: async () => {
          try {
            const hi = drawQrCode(url, 10);
            await downloadQrPng(hi, project);
            setNote("QR 코드 이미지(PNG)를 내려받았어요.");
          } catch {
            setNote("QR 이미지를 저장하지 못했어요. 다시 시도해 주세요.");
          }
        },
      },
      icon("download", 16),
      "QR 이미지 저장",
    );

    body.replaceChildren(
      h(
        "p",
        { class: "share-lead" },
        "링크를 받은 사람이 앱을 열면 공연이 ‘내 공연’ 목록에 새 공연으로 추가돼요. 링크에는 공연 내용만 담기며 서버에 저장되지 않아요.",
      ),
      h(
        "div",
        { class: "share-grid" },
        h(
          "div",
          { class: "share-qr-wrap" },
          qrCanvas,
          h("span", { class: "share-qr-caption" }, "휴대폰 카메라로 스캔"),
        ),
        h(
          "div",
          { class: "share-link-col" },
          h("label", { class: "field-label small", for: "share-link-input" }, "공유 링크"),
          linkInput,
          h("div", { class: "share-actions" }, copyBtn, qrSaveBtn, jsonDownloadBtn()),
          h(
            "p",
            { class: "panel-note compact" },
            `링크 길이 ${encoded.length}자(최대 ${MAX_SHARE_ENCODED_CHARS}자)${includePuppets ? " · 내 인형 포함" : ""}. 인형·키프레임이 아주 많으면 링크가 길어져 QR을 읽기 어려울 수 있어요. 그때는 JSON 파일을 보내 주세요.`,
          ),
        ),
      ),
      optionsRow(),
      noteEl,
    );
    queueMicrotask(() => linkInput.focus({ preventScroll: true }));
  }

  function renderFallback(reason: string): void {
    if (disposed) return;
    body.replaceChildren(
      h(
        "div",
        { class: "share-fallback" },
        h("p", { class: "share-fallback-title" }, "링크 대신 파일로 보내 주세요"),
        h("p", {}, reason),
        h(
          "p",
          { class: "panel-note compact" },
          includePuppets
            ? "‘내 인형 보관함도 함께’를 끄면 링크가 짧아질 수 있어요. 그래도 길면 ‘프로젝트 JSON 내려받기’로 파일을 보내 주세요."
            : "‘프로젝트 JSON 내려받기’로 파일을 저장한 뒤 메신저·메일·USB로 보내면 받는 사람이 홈의 ‘프로젝트 JSON 가져오기’로 열 수 있어요.",
        ),
        h("div", { class: "share-actions" }, jsonDownloadBtn()),
        optionsRow(),
      ),
    );
  }

  const handle: DialogHandle = openDialog({
    title: "공연 공유",
    subtitle: "서버 없이 링크와 QR 코드로 공연을 주고받아요",
    size: "md",
    content: body,
    className: "share-dialog",
    onClose: () => {
      disposed = true;
    },
  });

  void handle;
  void renderShare();
}
