import { clamp } from "../domain/math";
import { STAGE_H, STAGE_W, type Project } from "../domain/types";
import { SANS_FONT, SERIF_FONT } from "./subtitles";

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 오프닝·엔딩 연출 길이(초) */
export function introDuration(durationSec: number): number {
  return Math.min(1.8, Math.max(0.9, durationSec * 0.16));
}

export function outroDuration(durationSec: number): number {
  return Math.min(1.6, Math.max(0.8, durationSec * 0.14));
}

export function isIntroActive(project: Project, timeSec: number): boolean {
  return project.intro !== "none" && timeSec < introDuration(project.durationSec);
}

function drawVelvetBackground(ctx: CanvasRenderingContext2D): void {
  const bg = ctx.createLinearGradient(0, 0, STAGE_W, STAGE_H);
  bg.addColorStop(0, "#241528");
  bg.addColorStop(0.5, "#170e1e");
  bg.addColorStop(1, "#0c0712");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);
  // 가운데 따뜻한 램프 빛
  const glow = ctx.createRadialGradient(STAGE_W / 2, STAGE_H * 0.46, 30, STAGE_W / 2, STAGE_H * 0.46, 470);
  glow.addColorStop(0, "rgba(240, 182, 79, 0.22)");
  glow.addColorStop(0.6, "rgba(240, 182, 79, 0.05)");
  glow.addColorStop(1, "rgba(240, 182, 79, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);
}

function drawTitleCard(ctx: CanvasRenderingContext2D, title: string): void {
  drawVelvetBackground(ctx);
  // 액자 테두리
  ctx.save();
  ctx.strokeStyle = "rgba(240, 182, 79, 0.85)";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(26, 26, STAGE_W - 52, STAGE_H - 52);
  ctx.strokeStyle = "rgba(240, 182, 79, 0.35)";
  ctx.lineWidth = 1;
  ctx.strokeRect(36, 36, STAGE_W - 72, STAGE_H - 72);
  ctx.restore();

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f0b64f";
  ctx.font = `700 16px ${SANS_FONT}`;
  ctx.fillText("그 림 자   인 형 극", STAGE_W / 2, 176);

  // 제목이 길면 줄여서 한 줄에 맞춘다.
  const clean = title.trim() || "그림자 인형극";
  let fontSize = 60;
  while (fontSize > 30) {
    ctx.font = `700 ${fontSize}px ${SERIF_FONT}`;
    if (ctx.measureText(clean).width <= 780) break;
    fontSize -= 4;
  }
  ctx.font = `700 ${fontSize}px ${SERIF_FONT}`;
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 5;
  ctx.fillStyle = "#fff3d8";
  ctx.fillText(clean, STAGE_W / 2, STAGE_H / 2 - 8);
  ctx.shadowColor = "transparent";

  // 아래 장식선
  ctx.strokeStyle = "rgba(240, 182, 79, 0.7)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(STAGE_W / 2 - 120, STAGE_H / 2 + 70);
  ctx.lineTo(STAGE_W / 2 - 18, STAGE_H / 2 + 70);
  ctx.moveTo(STAGE_W / 2 + 18, STAGE_H / 2 + 70);
  ctx.lineTo(STAGE_W / 2 + 120, STAGE_H / 2 + 70);
  ctx.stroke();
  ctx.fillStyle = "#f0b64f";
  ctx.beginPath();
  ctx.moveTo(STAGE_W / 2, STAGE_H / 2 + 60);
  ctx.lineTo(STAGE_W / 2 + 10, STAGE_H / 2 + 70);
  ctx.lineTo(STAGE_W / 2, STAGE_H / 2 + 80);
  ctx.lineTo(STAGE_W / 2 - 10, STAGE_H / 2 + 70);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 커튼 한쪽(왼쪽 또는 오른쪽)을 너비 width만큼 그린다. */
function drawCurtainPanel(
  ctx: CanvasRenderingContext2D,
  side: "left" | "right",
  width: number,
  alpha = 1,
): void {
  if (width <= 0.5) return;
  const w = Math.min(STAGE_W / 2 + 40, width);
  ctx.save();
  ctx.globalAlpha = alpha;
  const x0 = side === "left" ? 0 : STAGE_W - w;
  const grad = ctx.createLinearGradient(x0, 0, x0 + w, 0);
  if (side === "left") {
    grad.addColorStop(0, "#3d0c17");
    grad.addColorStop(0.55, "#6a1524");
    grad.addColorStop(1, "#8f2131");
  } else {
    grad.addColorStop(0, "#8f2131");
    grad.addColorStop(0.45, "#6a1524");
    grad.addColorStop(1, "#3d0c17");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(x0, 0, w, STAGE_H);

  // 세로 주름
  const foldStep = 46;
  const foldOffset = (side === "left" ? 0 : foldStep / 2) + w * 0.08;
  for (let fx = foldOffset; fx < w; fx += foldStep) {
    const fxAbs = x0 + fx;
    const fold = ctx.createLinearGradient(fxAbs - 16, 0, fxAbs + 16, 0);
    fold.addColorStop(0, "rgba(0, 0, 0, 0)");
    fold.addColorStop(0.5, "rgba(0, 0, 0, 0.34)");
    fold.addColorStop(0.62, "rgba(255, 214, 188, 0.12)");
    fold.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = fold;
    ctx.fillRect(fxAbs - 16, 0, 32, STAGE_H);
  }

  // 안쪽 금색 테두리
  const trimX = side === "left" ? x0 + w - 7 : x0;
  const trim = ctx.createLinearGradient(0, 0, 0, STAGE_H);
  trim.addColorStop(0, "#ffdc8f");
  trim.addColorStop(0.5, "#b98534");
  trim.addColorStop(1, "#ffdc8f");
  ctx.fillStyle = trim;
  ctx.fillRect(trimX, 0, 7, STAGE_H);
  ctx.restore();
}

/** 위쪽 발란스(짧은 커튼 장식) — 커튼이 조금이라도 보이면 항상 그린다. */
function drawValance(ctx: CanvasRenderingContext2D, alpha: number): void {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const height = 46;
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, "#5d1220");
  grad.addColorStop(1, "#3a0b15");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, STAGE_W, height - 10);
  // 둥근 스캘럽 장식
  const count = 8;
  const step = STAGE_W / count;
  for (let i = 0; i < count; i++) {
    const cx = step * (i + 0.5);
    ctx.beginPath();
    ctx.arc(cx, height - 10, step / 2, 0, Math.PI);
    ctx.fillStyle = "#4a0e1a";
    ctx.fill();
    ctx.strokeStyle = "rgba(240, 182, 79, 0.6)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(240, 182, 79, 0.85)";
  ctx.fillRect(0, height - 13, STAGE_W, 3);
  ctx.restore();
}

function drawCurtainOpen(ctx: CanvasRenderingContext2D, progress: number): void {
  // progress 0 = 닫힘, 1 = 열림
  const p = smoothstep(progress);
  drawVelvetBackground(ctx);
  const panelWidth = (STAGE_W / 2 + 24) * (1 - p);
  if (panelWidth > 1) {
    drawCurtainPanel(ctx, "left", panelWidth);
    drawCurtainPanel(ctx, "right", panelWidth);
  }
  drawValance(ctx, 1 - p * 0.9);
}

function drawCurtainClose(ctx: CanvasRenderingContext2D, progress: number): void {
  // progress 0 = 열림, 1 = 닫힘
  const p = smoothstep(progress);
  const panelWidth = (STAGE_W / 2 + 24) * p;
  // 커튼이 덮는 만큼 배경을 어둡게 만든다.
  if (p > 0.05) {
    ctx.save();
    ctx.fillStyle = `rgba(8, 5, 12, ${(0.55 * p).toFixed(3)})`;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.restore();
  }
  drawCurtainPanel(ctx, "left", panelWidth);
  drawCurtainPanel(ctx, "right", panelWidth);
  drawValance(ctx, Math.min(1, p * 1.2));
  if (p >= 0.999) {
    // 다 닫힌 뒤 가운데 이음선
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.fillRect(STAGE_W / 2 - 2, 0, 4, STAGE_H);
    ctx.restore();
  }
}

/**
 * 오프닝(타이틀 카드·커튼)·엔딩 커튼·가장자리 페이드를 그린다.
 * 카메라 변환이 끝난 뒤 960×540 설계 좌표(스크린 고정)에서 호출한다.
 */
export function drawDirectionOverlay(ctx: CanvasRenderingContext2D, project: Project, timeSec: number): void {
  const duration = project.durationSec;
  const t = clamp(timeSec, 0, duration);
  const inDur = introDuration(duration);
  const outDur = outroDuration(duration);

  // 1. 오프닝
  if (project.intro === "title" && t < inDur) {
    const fadeIn = smoothstep(t / 0.25);
    const fadeOut = 1 - smoothstep((t - (inDur - 0.35)) / 0.35);
    ctx.save();
    ctx.globalAlpha = clamp(fadeIn * fadeOut, 0, 1);
    drawTitleCard(ctx, project.title);
    ctx.restore();
  } else if (project.intro === "curtain" && t < inDur) {
    drawCurtainOpen(ctx, t / inDur);
  }

  // 2. 엔딩 커튼
  const outroStart = duration - outDur;
  if (project.outro === "curtain" && t >= outroStart) {
    drawCurtainClose(ctx, (t - outroStart) / outDur);
  }

  // 3. 가장자리 페이드 (암전 전환)
  if (project.fadeEdges) {
    const edge = 0.6;
    let dark = 0;
    if (t < edge) dark = Math.max(dark, 1 - smoothstep(t / edge));
    if (t > duration - edge) dark = Math.max(dark, smoothstep((t - (duration - edge)) / edge));
    if (dark > 0.001) {
      ctx.save();
      ctx.fillStyle = `rgba(6, 4, 9, ${clamp(dark, 0, 1).toFixed(3)})`;
      ctx.fillRect(0, 0, STAGE_W, STAGE_H);
      ctx.restore();
    }
  }
}
