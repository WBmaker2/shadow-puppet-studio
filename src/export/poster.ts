import { renderFrame, renderToNewCanvas } from "../render/render-frame";
import {
  EXPORT_H,
  EXPORT_W,
  type PoseValue,
  type Project,
  type SubtitleStyle,
} from "../domain/types";
import { buildPosterFilename, downloadBlob } from "./download";

export type PosterOptions = {
  livePoses?: Record<string, PoseValue>;
  subtitleStyle?: SubtitleStyle;
  subtitleBgOpacity?: number;
};

/** 1280×720 포스터 캔버스를 만든다. (제목·자막 포함, 편집 핸들 제외) */
export function createPosterCanvas(project: Project, timeSec: number, opts: PosterOptions = {}): HTMLCanvasElement {
  return renderToNewCanvas(project, timeSec, EXPORT_W, EXPORT_H, {
    edit: false,
    livePoses: opts.livePoses,
    showTitle: true,
    subtitleStyle: opts.subtitleStyle,
    subtitleBgOpacity: opts.subtitleBgOpacity,
  });
}

/** 현재 시각의 포스터를 1280×720 PNG로 저장한다. */
export async function exportPosterPng(
  project: Project,
  timeSec: number,
  opts: PosterOptions = {},
): Promise<{ filename: string; bytes: number }> {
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
  const filename = buildPosterFilename();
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
    showTitle: true,
    subtitleStyle: opts.subtitleStyle,
    subtitleBgOpacity: opts.subtitleBgOpacity,
  });
}
