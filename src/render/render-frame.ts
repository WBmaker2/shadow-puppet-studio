import { clamp } from "../domain/math";
import { normalizePose, poseAt } from "../domain/pose";
import { propCornerHandles, propWorldBounds } from "../domain/prop-geometry";
import {
  type Bounds,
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
  type CameraSetting,
  type PoseValue,
  type Project,
  type Prop,
  type Puppet,
  type RenderOptions,
} from "../domain/types";
import { drawBackdrop, drawProps } from "./backdrop";
import { drawDirectionOverlay } from "./direction";
import { drawPuppet } from "./puppet-draw";
import { drawPosterTitle, drawSubtitles } from "./subtitles";

const DEFAULT_CAMERA: CameraSetting = { zoom: 1, x: STAGE_W / 2, y: STAGE_H / 2 };

function cameraOf(project: Project): CameraSetting {
  const cam = project.camera;
  if (!cam || !Number.isFinite(cam.zoom) || !Number.isFinite(cam.x) || !Number.isFinite(cam.y)) return DEFAULT_CAMERA;
  return { zoom: clamp(cam.zoom, 1, 1.8), x: clamp(cam.x, 0, STAGE_W), y: clamp(cam.y, 0, STAGE_H) };
}

/** 카메라가 적용된 무대에서 화면(설계 960×540) 좌표 → 무대(세계) 좌표 */
export function stageScreenToWorld(project: Project, screenX: number, screenY: number): { x: number; y: number } {
  const cam = cameraOf(project);
  return {
    x: cam.x + (screenX - STAGE_W / 2) / cam.zoom,
    y: cam.y + (screenY - STAGE_H / 2) / cam.zoom,
  };
}

/** 무대(세계) 좌표 → 카메라가 적용된 화면(설계 960×540) 좌표 — 테스트·돌보기용 */
export function stageWorldToScreen(project: Project, worldX: number, worldY: number): { x: number; y: number } {
  const cam = cameraOf(project);
  return {
    x: (worldX - cam.x) * cam.zoom + STAGE_W / 2,
    y: (worldY - cam.y) * cam.zoom + STAGE_H / 2,
  };
}

const layerCache = new Map<string, HTMLCanvasElement>();
const backdropCache = new Map<string, HTMLCanvasElement>();
type PropsCacheEntry = { signature: string; canvas: HTMLCanvasElement };
const propsCache = new Map<string, PropsCacheEntry>();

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

/** 소품 레이어도 (캔버스 크기 × 소품 목록)별로 캐시해 매 프레임 다시 그리지 않는다. */
function getPropsCanvas(props: Prop[], width: number, height: number): HTMLCanvasElement | null {
  const key = `${width}x${height}`;
  const signature = JSON.stringify(props);
  const cached = propsCache.get(key);
  if (cached && cached.signature === signature) return cached.canvas;
  const canvas = cached?.canvas ?? document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pctx = canvas.getContext("2d");
  if (!pctx) return null;
  pctx.setTransform(1, 0, 0, 1, 0, 0);
  pctx.globalAlpha = 1;
  pctx.globalCompositeOperation = "source-over";
  pctx.clearRect(0, 0, width, height);
  if (props.length > 0) {
    pctx.setTransform(width / STAGE_W, 0, 0, height / STAGE_H, 0, 0);
    drawProps(pctx, props);
  }
  propsCache.set(key, { signature, canvas });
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
 * 무대 한 프레임을 그린다. (편집 미리보기·재생·녹화·포스터·상영 모드 공용)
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
  const cam = cameraOf(project);

  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (supportsFilter(ctx)) ctx.filter = "none";
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);
  ctx.restore();

  // ── 카메라 공간: 무대(960×540 설계 좌표)를 줌·이동해 그리고 무대 밖은 자른다 ──
  ctx.save();
  ctx.setTransform(
    scaleX * cam.zoom,
    0,
    0,
    scaleY * cam.zoom,
    scaleX * (STAGE_W / 2 - cam.x * cam.zoom),
    scaleY * (STAGE_H / 2 - cam.y * cam.zoom),
  );
  ctx.beginPath();
  ctx.rect(0, 0, STAGE_W, STAGE_H);
  ctx.clip();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (supportsFilter(ctx)) ctx.filter = "none";

  // 1. 막·배경 (정적 레이어 캐시를 한 번에 합성)
  const backdrop = getBackdropCanvas(project.background, canvas.width, canvas.height);
  ctx.drawImage(backdrop, 0, 0, STAGE_W, STAGE_H);

  // 2. 소품 (뒤 → 앞, 캐시된 레이어 합성)
  const propsCanvas = getPropsCanvas(project.props, canvas.width, canvas.height);
  if (propsCanvas) {
    ctx.drawImage(propsCanvas, 0, 0, STAGE_W, STAGE_H);
  }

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

      // 3a. 온전 스킨(이전·다음 키프레임 포즈)을 먼저 반투명 실루엣으로 그린다.
      for (const skin of opts.onionSkins ?? []) {
        const puppet = project.puppets.find((p) => p.id === skin.puppetId);
        if (!puppet) continue;
        const pose = normalizePose(skin.pose, basePose(puppet));
        lctx.save();
        lctx.globalAlpha = clamp(skin.alpha * pose.opacity, 0, 1);
        drawPuppet(lctx, puppet, pose);
        lctx.restore();
      }

      // 3b. 현재 포즈
      for (const puppet of project.puppets) {
        const pose = resolvePose(project, puppet, timeSec, opts.livePoses);
        lctx.save();
        lctx.globalAlpha = clamp(pose.opacity, 0, 1);
        drawPuppet(lctx, puppet, pose);
        lctx.restore();
      }
      ctx.save();
      ctx.globalAlpha = 1;
      if (supportsFilter(ctx)) {
        ctx.filter = `blur(${(1.2 * scaleX * cam.zoom).toFixed(2)}px)`;
      }
      ctx.drawImage(layer, 0, 0, STAGE_W, STAGE_H);
      ctx.restore();
    }
  }

  // 4. 편집 보조선·관절 핸들·소품 핸들 (미리보기·녹화·포스터·상영에서는 그리지 않음) — 카메라 공간에서 무대에 정렬
  if (opts.edit) {
    drawEditOverlay(ctx, project, timeSec, opts);
  }
  ctx.restore();

  // ── 스크린 공간(카메라 영향 없음) ──
  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  if (supportsFilter(ctx)) ctx.filter = "none";

  // 5. 오프닝·엔딩·페이드 연출
  if (!opts.hideDirection) {
    drawDirectionOverlay(ctx, project, timeSec);
  }

  // 6. 자막 (영상에 굽는다 — 카메라 줌과 무관하게 화면 기준 크기 유지)
  if (!opts.hideSubtitles) {
    drawSubtitles(ctx, project.subtitles, timeSec, {
      style: opts.subtitleStyle ?? "basic",
      bgOpacity: opts.subtitleBgOpacity ?? 0.84,
      outline: opts.subtitleOutline ?? "normal",
      topOffset: opts.showTitle ? 72 : 24,
    });
  }

  // 7. 포스터 제목 배지
  if (opts.showTitle) {
    drawPosterTitle(ctx, project.title);
  }
  ctx.restore();
}

function strokeDashedBox(
  ctx: CanvasRenderingContext2D,
  b: Bounds,
  pad: number,
  radius: number,
  color: string,
  halo = true,
): void {
  ctx.save();
  ctx.setLineDash([9, 6]);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.roundRect(b.minX - pad, b.minY - pad, b.maxX - b.minX + pad * 2, b.maxY - b.minY + pad * 2, radius);
  if (halo) {
    ctx.strokeStyle = "rgba(23, 18, 31, 0.72)";
    ctx.lineWidth = 4.6;
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.restore();
}

function drawGuides(ctx: CanvasRenderingContext2D, opts: RenderOptions): void {
  const guides = opts.guides;
  if (!guides) return;
  const drawLine = (x1: number, y1: number, x2: number, y2: number, label: string, labelX: number, labelY: number) => {
    ctx.save();
    ctx.setLineDash([7, 6]);
    ctx.lineCap = "butt";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = "rgba(18, 12, 24, 0.65)";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = "#7ce7ff";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '700 13px "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
    const width = ctx.measureText(label).width + 14;
    ctx.beginPath();
    ctx.roundRect(labelX - width / 2, labelY - 12, width, 22, 5);
    ctx.fillStyle = "rgba(18, 12, 24, 0.82)";
    ctx.fill();
    ctx.fillStyle = "#c9f5ff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, labelX, labelY);
    ctx.restore();
  };
  if (typeof guides.vertical === "number") {
    drawLine(guides.vertical, 0, guides.vertical, STAGE_H, "중앙", guides.vertical, 26);
  }
  if (typeof guides.horizontal === "number") {
    drawLine(0, guides.horizontal, STAGE_W, guides.horizontal, "바닥", STAGE_W - 52, guides.horizontal - 18);
  }
}

function drawPuppetOutline(
  ctx: CanvasRenderingContext2D,
  puppet: Puppet,
  pose: PoseValue,
  color: string,
  pad: number,
): void {
  const bounds = computePuppetBounds(puppet, pose);
  strokeDashedBox(ctx, bounds, pad, 12, color);
}

function drawEditOverlay(
  ctx: CanvasRenderingContext2D,
  project: Project,
  timeSec: number,
  opts: RenderOptions,
): void {
  drawGuides(ctx, opts);

  // 함께 선택한 인형(Shift+클릭) 외곽선
  const primaryId = opts.selectedPuppetId;
  const groupIds = (opts.selectedPuppetIds ?? []).filter((id) => id !== primaryId);
  for (const id of groupIds) {
    const extra = project.puppets.find((p) => p.id === id);
    if (!extra) continue;
    drawPuppetOutline(ctx, extra, resolvePose(project, extra, timeSec, opts.livePoses), "#7ce7ff", 10);
  }

  const puppet = primaryId ? project.puppets.find((p) => p.id === primaryId) : undefined;
  if (puppet) {
    const pose = resolvePose(project, puppet, timeSec, opts.livePoses);

    // 뿌리 이동 궤적: 키프레임의 뿌리 위치를 점선으로 잇는다. (움직임 설계 보조)
    const rootTrack = trackFor(project, puppet.id);
    if (rootTrack && rootTrack.keyframes.length >= 2) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const drawPath = () => {
        ctx.beginPath();
        rootTrack.keyframes.forEach((kf, index) => {
          const x = kf.pose.root.x;
          const y = kf.pose.root.y;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
      };
      ctx.setLineDash([6, 7]);
      drawPath();
      ctx.strokeStyle = "rgba(18, 12, 24, 0.55)";
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.setLineDash([]);
      for (const kf of rootTrack.keyframes) {
        ctx.beginPath();
        ctx.arc(kf.pose.root.x, kf.pose.root.y, 4.4, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(18, 12, 24, 0.75)";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(kf.pose.root.x, kf.pose.root.y, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = "#ffe08a";
        ctx.fill();
      }
      // 현재 뿌리 위치 강조
      ctx.beginPath();
      ctx.arc(pose.root.x, pose.root.y, 7.5, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(18, 12, 24, 0.65)";
      ctx.lineWidth = 4.5;
      ctx.stroke();
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();
    }

    // 대표로 선택한 인형 외곽 점선
    drawPuppetOutline(ctx, puppet, pose, "#ff922b", 12);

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
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = selected ? "#3a1800" : "#1d1521";
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // 선택한 소품 외곽선과 모서리 크기 조절 핸들
  const prop = opts.selectedPropId ? project.props.find((p) => p.id === opts.selectedPropId) : undefined;
  if (prop) {
    const b = propWorldBounds(prop);
    strokeDashedBox(ctx, b, 8, 10, "#ff922b");
    for (const handle of propCornerHandles(prop)) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(handle.x - 8, handle.y - 8, 16, 16, 4);
      ctx.fillStyle = "rgba(23, 18, 31, 0.62)";
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(handle.x - 6.5, handle.y - 6.5, 13, 13, 3);
      ctx.fillStyle = "#fffdf5";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#1d1521";
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(handle.x - 2.5, handle.y - 2.5, 5, 5, 1);
      ctx.fillStyle = "#ff922b";
      ctx.fill();
      ctx.restore();
    }
  }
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
