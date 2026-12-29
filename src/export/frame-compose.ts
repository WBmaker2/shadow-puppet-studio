import type { ExportAspect } from "../domain/types";

/** 출력 캔버스(픽셀) 크기: 가로 16:9 = 1280×720, 세로 9:16 = 720×1280 */
export const EXPORT_SIZES: Record<ExportAspect, { width: number; height: number }> = {
  landscape: { width: 1280, height: 720 },
  portrait: { width: 720, height: 1280 },
};

type FilterCtx = CanvasRenderingContext2D & { filter?: string };

/**
 * 16:9 무대 캔버스(source)를 원하는 비율의 출력 캔버스에 맞춰 그린다.
 * - landscape: 그대로 채운다.
 * - portrait: 무대를 흐릿하게 확대한 배경 위에 16:9 무대를 가운데에 또렷하게 얹는다.
 */
export function composeFramedStage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
  aspect: ExportAspect | "square",
  srcW = 1280,
  srcH = 720,
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (aspect === "landscape") {
    if ("filter" in ctx) (ctx as FilterCtx).filter = "none";
    ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, targetW, targetH);
    ctx.restore();
    return;
  }

  // 세로형: 1) 무대를 화면에 꽉 차게(cover) 잘라 흐리게 깐다.
  const coverScale = Math.max(targetW / srcW, targetH / srcH);
  const cw = srcW * coverScale;
  const ch = srcH * coverScale;
  const cx = (targetW - cw) / 2;
  const cy = (targetH - ch) / 2;
  ctx.fillStyle = "#0b0710";
  ctx.fillRect(0, 0, targetW, targetH);
  const filterCtx = ctx as FilterCtx;
  const canFilter = typeof filterCtx.filter === "string";
  if (canFilter) filterCtx.filter = `blur(${Math.round(targetW * 0.045)}px) brightness(0.62) saturate(1.08)`;
  // blur 가장자리 여백을 위해 조금 크게 그린다.
  const pad = Math.round(targetW * 0.08);
  ctx.drawImage(source, cx - pad, cy - pad, cw + pad * 2, ch + pad * 2);
  if (canFilter) filterCtx.filter = "none";

  // 2) 위아래 어둠 그라데이션으로 무대가 떠 보이게
  const shade = ctx.createLinearGradient(0, 0, 0, targetH);
  shade.addColorStop(0, "rgba(8, 5, 12, 0.55)");
  shade.addColorStop(0.32, "rgba(8, 5, 12, 0.12)");
  shade.addColorStop(0.68, "rgba(8, 5, 12, 0.12)");
  shade.addColorStop(1, "rgba(8, 5, 12, 0.62)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, targetW, targetH);

  // 3) 16:9 무대를 가운데에 선명하게
  const stageW = targetW;
  const stageH = Math.round((stageW * 9) / 16);
  const stageY = Math.round((targetH - stageH) / 2);
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = "#07050a";
  ctx.fillRect(0, stageY, stageW, stageH);
  ctx.restore();
  ctx.drawImage(source, 0, 0, srcW, srcH, 0, stageY, stageW, stageH);
  // 금색 얇은 테두리
  ctx.strokeStyle = "rgba(240, 182, 79, 0.75)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, stageY + 1, stageW - 2, stageH - 2);
  ctx.strokeStyle = "rgba(12, 8, 16, 0.9)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, stageY, stageW, stageH);
  ctx.restore();
}
