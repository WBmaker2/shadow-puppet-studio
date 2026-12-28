import { clamp } from "../domain/math";
import { poseAt } from "../domain/pose";
import {
  basePose,
  computePuppetBounds,
  getJointHandles,
  getPart,
  getRootPart,
  shapeBounds,
  solvePose,
  trackFor,
} from "../domain/puppet";
import {
  STAGE_H,
  STAGE_W,
  type PoseValue,
  type Project,
  type Puppet,
  type RenderOptions,
} from "../domain/types";
import { drawBackdrop, drawProps } from "./backdrop";
import { drawPuppet } from "./puppet-draw";
import { drawPosterTitle, drawSubtitles } from "./subtitles";

const layerCache = new Map<string, HTMLCanvasElement>();
const backdropCache = new Map<string, HTMLCanvasElement>();

/**
 * 막·천·무대 바닥은 프레임마다 바뀌지 않으므로 (배경 톤 × 캔버스 크기)별로 한 번만 그려 캐시한다.
 * 1280×720 녹화에서 큰 비용을 차지하던 그라데이션·패턴 래스터화를 없애 30fps 여유를 확보한다.
 */
function getBackdropCanvas(tone: Project["background"], width: number, height: number): HTMLCanvasElement {
  const key = `${tone}:${width}x${height}`;
  let canvas = backdropCache.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const bctx = canvas.getContext("2d");
    if (bctx) {
      bctx.setTransform(width / STAGE_W, 0, 0, height / STAGE_H, 0, 0);
      drawBackdrop(bctx, tone);
    }
    backdropCache.set(key, canvas);
  }
  return canvas;
}

function getLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const key = `${width}x${height}`;
  let canvas = layerCache.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    layerCache.set(key, canvas);
  }
  return canvas;
}

function supportsFilter(ctx: CanvasRenderingContext2D): boolean {
  return typeof (ctx as CanvasRenderingContext2D & { filter?: unknown }).filter === "string";
}

export function resolvePose(
  project: Project,
  puppet: Puppet,
  timeSec: number,
  livePoses?: Record<string, PoseValue>,
): PoseValue {
  return livePoses?.[puppet.id] ?? poseAt(trackFor(project, puppet.id), timeSec, basePose(puppet));
}

/**
 * 무대 한 프레임을 그린다. (편집 미리보기·재생·녹화·포스터 공용)
 * ctx.canvas 크기에 맞춰 960×540 설계 좌표를 자동 스케일한다.
 */
export function renderFrame(
  project: Project,
  timeSec: number,
  ctx: CanvasRenderingContext2D,
  opts: RenderOptions,
): void {
  const canvas = ctx.canvas;
  const scaleX = canvas.width / STAGE_W;
  const scaleY = canvas.height / STAGE_H;

  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (supportsFilter(ctx)) ctx.filter = "none";
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);

  // 1. 막·배경 (정적 레이어 캐시를 한 번에 합성)
  const backdrop = getBackdropCanvas(project.background, canvas.width, canvas.height);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.drawImage(backdrop, 0, 0);
  ctx.restore();

  // 2. 소품 (뒤 → 앞)
  drawProps(ctx, project.props);

  // 3. 인형 실루엣: 오프스크린에 모아 그린 뒤 한 번만 블러 합성한다.
  if (project.puppets.length > 0) {
    const layer = getLayerCanvas(canvas.width, canvas.height);
    const lctx = layer.getContext("2d");
    if (lctx) {
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.globalAlpha = 1;
      lctx.globalCompositeOperation = "source-over";
      if (supportsFilter(lctx)) lctx.filter = "none";
      lctx.clearRect(0, 0, layer.width, layer.height);
      lctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
      for (const puppet of project.puppets) {
        const pose = resolvePose(project, puppet, timeSec, opts.livePoses);
        lctx.save();
        lctx.globalAlpha = clamp(pose.opacity, 0, 1);
        drawPuppet(lctx, puppet, pose);
        lctx.restore();
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      if (supportsFilter(ctx)) {
        ctx.filter = `blur(${(1.2 * scaleX).toFixed(2)}px)`;
      }
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }
  }

  // 4. 자막 (영상에 굽는다)
  if (!opts.hideSubtitles) {
    drawSubtitles(ctx, project.subtitles, timeSec, {
      style: opts.subtitleStyle ?? "basic",
      bgOpacity: opts.subtitleBgOpacity ?? 0.84,
      topOffset: opts.showTitle ? 72 : 24,
    });
  }

  // 5. 포스터 제목 배지
  if (opts.showTitle) {
    drawPosterTitle(ctx, project.title);
  }

  // 6. 편집 보조선·관절 핸들 (미리보기·녹화·포스터에서는 그리지 않음)
  if (opts.edit && opts.selectedPuppetId) {
    drawEditOverlay(ctx, project, timeSec, opts);
  }

  ctx.restore();
}

function drawEditOverlay(
  ctx: CanvasRenderingContext2D,
  project: Project,
  timeSec: number,
  opts: RenderOptions,
): void {
  const puppet = project.puppets.find((p) => p.id === opts.selectedPuppetId);
  if (!puppet) return;
  const pose = resolvePose(project, puppet, timeSec, opts.livePoses);

  // 선택한 인형 외곽 점선
  const bounds = computePuppetBounds(puppet, pose);
  const pad = 12;
  ctx.save();
  ctx.setLineDash([9, 6]);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.roundRect(bounds.minX - pad, bounds.minY - pad, bounds.maxX - bounds.minX + pad * 2, bounds.maxY - bounds.minY + pad * 2, 12);
  ctx.strokeStyle = "rgba(23, 18, 31, 0.72)";
  ctx.lineWidth = 4.6;
  ctx.stroke();
  ctx.strokeStyle = "#ff922b";
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();

  // 선택한 파츠 외곽 점선 (파츠 로컬 좌표계로 변환해 그린다)
  if (opts.selectedPartId) {
    const part = getPart(puppet, opts.selectedPartId);
    const transforms = solvePose(puppet, pose);
    const world = transforms.get(part?.id ?? "");
    if (part && world) {
      const b = shapeBounds(part.shape);
      const sx = Math.hypot(world.a, world.b);
      const sy = Math.hypot(world.c, world.d);
      const s = Math.max(0.15, (sx + sy) / 2);
      ctx.save();
      ctx.transform(world.a, world.b, world.c, world.d, world.e, world.f);
      ctx.setLineDash([5 / s, 4 / s]);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.roundRect(b.minX - 5, b.minY - 5, b.maxX - b.minX + 10, b.maxY - b.minY + 10, 6 / s);
      ctx.strokeStyle = "rgba(23, 18, 31, 0.65)";
      ctx.lineWidth = 4 / s;
      ctx.stroke();
      ctx.strokeStyle = "#ff922b";
      ctx.lineWidth = 2 / s;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 관절 핸들: 선택 파츠를 마지막에 그린다.
  const handles = getJointHandles(puppet, pose);
  const root = getRootPart(puppet);
  const ordered = [
    ...handles.filter((h) => h.partId !== opts.selectedPartId),
    ...handles.filter((h) => h.partId === opts.selectedPartId),
  ];
  ctx.save();
  for (const handle of ordered) {
    const selected = handle.partId === opts.selectedPartId;
    const isRoot = handle.partId === root?.id;
    const x = handle.point.x;
    const y = handle.point.y;
    const r = selected ? 8.2 : 6.6;

    ctx.beginPath();
    ctx.arc(x, y, r + 2.4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(23, 18, 31, 0.6)";
    ctx.fill();

    ctx.beginPath();
    if (isRoot) {
      ctx.roundRect(x - r, y - r, r * 2, r * 2, 3);
    } else {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fillStyle = selected ? "#ff922b" : "#fffdf5";
    ctx.fill();
    ctx.lineWidth = selected ? 2.4 : 1.8;
    ctx.strokeStyle = selected ? "#fffdf5" : "#1d1521";
    ctx.stroke();

    if (isRoot) {
      // 루트 핀은 가운데 점으로 다른 관절과 구분한다.
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = selected ? "#3a1800" : "#1d1521";
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 1280×720 등 원하는 크기의 새 캔버스에 한 프레임을 그린다. */
export function renderToNewCanvas(
  project: Project,
  timeSec: number,
  width: number,
  height: number,
  opts: RenderOptions,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) renderFrame(project, timeSec, ctx, opts);
  return canvas;
}
