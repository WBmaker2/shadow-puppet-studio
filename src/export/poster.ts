import { renderFrame, renderToNewCanvas } from "../render/render-frame";
import {
  EXPORT_H,
  EXPORT_W,
  type PoseValue,
  type Project,
  type SubtitleStyle,
} from "../domain/types";
import { buildPosterFilename, downloadBlob } from "./download";
import { composeFramedStage } from "./frame-compose";

/** 포스터·썸네일 종류: 가로 포스터(16:9), 세로 포스터(9:16), 정사각 썸네일(1:1) */
export type PosterFormat = "landscape" | "portrait" | "square";

export const POSTER_FORMATS: Record<PosterFormat, { label: string; hint: string; width: number; height: number }> = {
  landscape: { label: "가로 포스터", hint: "1280×720 · 16:9 · 인쇄·게시용", width: 1280, height: 720 },
  portrait: { label: "세로 포스터", hint: "720×1280 · 9:16 · 전시·숏폼용", width: 720, height: 1280 },
  square: { label: "정사각 썸네일", hint: "720×720 · 1:1 · 목록·안내용", width: 720, height: 720 },
};

export type PosterOptions = {
  livePoses?: Record<string, PoseValue>;
  subtitleStyle?: SubtitleStyle;
  subtitleBgOpacity?: number;
  subtitleOutline?: "normal" | "strong";
  format?: PosterFormat;
  showTitle?: boolean;
};

/**
 * 포스터 캔버스를 만든다. (제목·자막 포함, 편집 핸들·연출 오버레이 제외)
 * 가로 외 비율은 16:9 무대를 흐린 배경 위에 가운데로 얹어 만든다.
 */
export function createPosterCanvas(project: Project, timeSec: number, opts: PosterOptions = {}): HTMLCanvasElement {
  const format = opts.format ?? "landscape";
  const base = renderToNewCanvas(project, timeSec, EXPORT_W, EXPORT_H, {
    edit: false,
    livePoses: opts.livePoses,
    showTitle: opts.showTitle ?? true,
    subtitleStyle: opts.subtitleStyle,
    subtitleBgOpacity: opts.subtitleBgOpacity,
    subtitleOutline: opts.subtitleOutline,
    hideDirection: true,
  });
  if (format === "landscape") return base;
  const size = POSTER_FORMATS[format];
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (ctx) composeFramedStage(ctx, base, size.width, size.height, format, EXPORT_W, EXPORT_H);
  return canvas;
}

/** 현재 시각의 포스터를 PNG로 저장한다. (기본: 가로 1280×720) */
export async function exportPosterPng(
  project: Project,
  timeSec: number,
  opts: PosterOptions = {},
): Promise<{ filename: string; bytes: number }> {
  const format = opts.format ?? "landscape";
  const canvas = createPosterCanvas(project, timeSec, opts);
  let blob: Blob | null = null;
  try {
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  } catch {
    throw new Error("포스터 이미지를 만들지 못했어요. 브라우저의 다운로드·저장 권한을 확인한 뒤 다시 시도해 주세요.");
  }
  if (!blob) {
    throw new Error("포스터 이미지를 만들지 못했어요. 브라우저의 다운로드 설정을 확인한 뒤 다시 시도해 주세요.");
  }
  const baseName = buildPosterFilename();
  const filename =
    format === "landscape" ? baseName : baseName.replace(/\.png$/i, format === "portrait" ? "_vertical.png" : "_square.png");
  downloadBlob(blob, filename);
  return { filename, bytes: blob.size };
}

/** 저장 없이 포스터 캔버스만 다시 그린다. (테스트·미리보기용) */
export function renderPosterInto(
  project: Project,
  timeSec: number,
  ctx: CanvasRenderingContext2D,
  opts: PosterOptions = {},
): void {
  renderFrame(project, timeSec, ctx, {
    edit: false,
    livePoses: opts.livePoses,
    showTitle: opts.showTitle ?? true,
    subtitleStyle: opts.subtitleStyle,
    subtitleBgOpacity: opts.subtitleBgOpacity,
    subtitleOutline: opts.subtitleOutline,
    hideDirection: true,
  });
}
