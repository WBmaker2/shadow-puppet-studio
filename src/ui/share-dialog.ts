import qrcode from "qrcode-generator";
import { buildShareUrl, encodeProjectForShare, MAX_SHARE_ENCODED_CHARS } from "../domain/share";
import type { Project } from "../domain/types";
import { downloadBlob } from "../export/download";
import { projectJsonFilename, serializeProjectJson } from "../export/project-json";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";

function drawQrCode(url: string): HTMLCanvasElement {
  const qr = qrcode(0, "L");
  qr.addData(url, "Byte");
  qr.make();
  const count = qr.getModuleCount();
  const margin = 4;
  const cell = Math.max(2, Math.floor(300 / (count + margin * 2)));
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

/** 공연을 오프라인 공유 링크(압축 JSON + QR 코드)로 만들어 주는 모달 */
export function openShareDialog(project: Project): void {
  const jsonDownload = () =>
    h(
      "button",
      {
        type: "button",
        class: "btn btn-ghost btn-sm",
        onclick: () => {
          downloadBlob(new Blob([serializeProjectJson(project)], { type: "application/json" }), projectJsonFilename(project));
          setNote("프로젝트 JSON 파일을 내려받았어요.");
        },
      },
      icon("download", 16),
      "프로젝트 JSON 내려받기",
    );

  const noteEl = h("p", { class: "share-note", role: "status", "aria-live": "polite" });
  const setNote = (message: string) => {
    noteEl.textContent = message;
  };

  const loading = h(
    "div",
    { class: "share-loading", role: "status" },
    h("span", { class: "save-spinner dark", "aria-hidden": "true" }),
    h("p", {}, "공유 링크를 만드는 중…"),
  );

  const body = h("div", { class: "share-dialog-body" }, loading);
  let disposed = false;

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
    body.replaceChildren(
      h(
        "p",
        { class: "share-lead" },
        "링크를 받은 사람이 앱을 열면 공연이 ‘내 공연’ 목록에 새 공연으로 추가돼요. 링크에는 공연 내용만 담기며 서버에 저장되지 않아요.",
      ),
      h(
        "div",
        { class: "share-grid" },
        h("div", { class: "share-qr-wrap" }, qrCanvas, h("span", { class: "share-qr-caption" }, "휴대폰 카메라로 스캔")),
        h(
          "div",
          { class: "share-link-col" },
          h("label", { class: "field-label small", for: "share-link-input" }, "공유 링크"),
          linkInput,
          h("div", { class: "share-actions" }, copyBtn, jsonDownload()),
          h(
            "p",
            { class: "panel-note compact" },
            `링크 길이 ${encoded.length}자(최대 ${MAX_SHARE_ENCODED_CHARS}자). 인형·키프레임이 아주 많으면 링크가 길어져 QR을 읽기 어려울 수 있어요. 그때는 JSON 파일을 보내 주세요.`,
          ),
        ),
      ),
      noteEl,
    );
    queueMicrotask(() => linkInput.focus({ preventScroll: true }));
  }

  function renderTooLong(reason: string): void {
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
          "‘프로젝트 JSON 내려받기’로 파일을 저장한 뒤 메신저·메일·USB로 보내면 받는 사람이 홈의 ‘프로젝트 JSON 가져오기’로 열 수 있어요.",
        ),
        h("div", { class: "share-actions" }, jsonDownload()),
      ),
    );
  }

  void (async () => {
    try {
      const result = await encodeProjectForShare(project);
      if (disposed) return;
      if (!result.ok) {
        renderTooLong(result.reason);
        return;
      }
      const url = buildShareUrl(result.encoded, location.origin, location.pathname);
      await renderReady(result.encoded, url);
    } catch {
      if (!disposed) renderTooLong("공유 링크를 만들지 못했어요. 프로젝트 JSON 파일로 보내 주세요.");
    }
  })();

  void handle;
}
