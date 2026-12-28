import { puppetDrawOrder, solvePose } from "../domain/puppet";
import {
  SILHOUETTE_TONES,
  type MotifKind,
  type PartShape,
  type PoseValue,
  type Puppet,
} from "../domain/types";

function fillColor(ctx: CanvasRenderingContext2D): string {
  return typeof ctx.fillStyle === "string" ? ctx.fillStyle : "#17121f";
}

function cutRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.restore();
}

function cutStroke(ctx: CanvasRenderingContext2D, width: number, draw: () => void): void {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.strokeStyle = "rgba(0,0,0,1)";
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  draw();
  ctx.stroke();
  ctx.restore();
}

function cutCircle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 소품 부품 8종을 관절 원점 기준으로 그린다. */
export function drawMotif(ctx: CanvasRenderingContext2D, motif: MotifKind, size: number): void {
  const s = size;
  const color = fillColor(ctx);
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (motif) {
    case "hat": {
      // 챙
      ctx.beginPath();
      ctx.roundRect(-0.84 * s, -0.14 * s, 1.68 * s, 0.19 * s, 0.095 * s);
      ctx.fill();
      // 모자 몸통
      ctx.beginPath();
      ctx.roundRect(-0.48 * s, -1.02 * s, 0.96 * s, 0.94 * s, 0.1 * s);
      ctx.fill();
      // 모자 띠 홈
      cutRoundRect(ctx, -0.48 * s, -0.32 * s, 0.96 * s, 0.075 * s, 0.03 * s);
      break;
    }
    case "ear": {
      ctx.beginPath();
      ctx.moveTo(0, 0.06 * s);
      ctx.bezierCurveTo(-0.34 * s, -0.12 * s, -0.28 * s, -0.88 * s, 0.02 * s, -1.06 * s);
      ctx.bezierCurveTo(0.3 * s, -0.9 * s, 0.32 * s, -0.14 * s, 0, 0.06 * s);
      ctx.closePath();
      ctx.fill();
      cutStroke(ctx, 0.06 * s, () => {
        ctx.moveTo(0.01 * s, -0.16 * s);
        ctx.quadraticCurveTo(-0.11 * s, -0.52 * s, 0.01 * s, -0.86 * s);
      });
      break;
    }
    case "wing": {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(0.18 * s, -0.56 * s, 0.82 * s, -0.84 * s);
      ctx.quadraticCurveTo(1.16 * s, -0.93 * s, 1.12 * s, -0.62 * s);
      ctx.quadraticCurveTo(1.0 * s, -0.36 * s, 0.9 * s, -0.24 * s);
      ctx.quadraticCurveTo(1.06 * s, -0.17 * s, 0.9 * s, 0.01 * s);
      ctx.quadraticCurveTo(0.78 * s, 0.07 * s, 0.68 * s, 0.12 * s);
      ctx.quadraticCurveTo(0.74 * s, 0.28 * s, 0.5 * s, 0.25 * s);
      ctx.quadraticCurveTo(0.3 * s, 0.32 * s, 0, 0.12 * s);
      ctx.closePath();
      ctx.fill();
      // 깃털 홈
      cutStroke(ctx, 0.04 * s, () => {
        ctx.moveTo(0.16 * s, -0.08 * s);
        ctx.quadraticCurveTo(0.48 * s, -0.36 * s, 0.9 * s, -0.58 * s);
        ctx.moveTo(0.2 * s, 0.02 * s);
        ctx.quadraticCurveTo(0.46 * s, -0.08 * s, 0.72 * s, -0.08 * s);
      });
      break;
    }
    case "tail": {
      ctx.beginPath();
      ctx.moveTo(0, -0.08 * s);
      ctx.bezierCurveTo(-0.3 * s, -0.55 * s, -0.95 * s, -0.62 * s, -1.06 * s, -0.3 * s);
      ctx.bezierCurveTo(-0.96 * s, -0.12 * s, -0.45 * s, -0.04 * s, 0, 0.04 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-0.25 * s, 0.42 * s, -0.88 * s, 0.55 * s, -1.02 * s, 0.24 * s);
      ctx.bezierCurveTo(-0.95 * s, 0.08 * s, -0.45 * s, 0.03 * s, 0, 0.02 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-0.16 * s, 0, 0.22 * s, 0, Math.PI * 2);
      ctx.fill();
      cutStroke(ctx, 0.045 * s, () => {
        ctx.moveTo(-0.2 * s, -0.02 * s);
        ctx.lineTo(-0.88 * s, -0.28 * s);
        ctx.moveTo(-0.2 * s, 0.04 * s);
        ctx.lineTo(-0.86 * s, 0.24 * s);
      });
      break;
    }
    case "crown": {
      ctx.beginPath();
      ctx.moveTo(-0.68 * s, -0.22 * s);
      ctx.lineTo(-0.74 * s, -0.88 * s);
      ctx.lineTo(-0.32 * s, -0.5 * s);
      ctx.lineTo(0, -1.0 * s);
      ctx.lineTo(0.32 * s, -0.5 * s);
      ctx.lineTo(0.74 * s, -0.88 * s);
      ctx.lineTo(0.68 * s, -0.22 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-0.7 * s, -0.28 * s, 1.4 * s, 0.34 * s, 0.08 * s);
      ctx.fill();
      cutCircle(ctx, -0.34 * s, -0.11 * s, 0.055 * s);
      cutCircle(ctx, 0, -0.11 * s, 0.055 * s);
      cutCircle(ctx, 0.34 * s, -0.11 * s, 0.055 * s);
      break;
    }
    case "sword": {
      ctx.beginPath();
      ctx.moveTo(0, -1.18 * s);
      ctx.lineTo(0.17 * s, -0.94 * s);
      ctx.lineTo(0.14 * s, -0.16 * s);
      ctx.lineTo(-0.14 * s, -0.16 * s);
      ctx.lineTo(-0.17 * s, -0.94 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-0.42 * s, -0.17 * s, 0.84 * s, 0.16 * s, 0.08 * s);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-0.085 * s, -0.02 * s, 0.17 * s, 0.38 * s, 0.06 * s);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0.4 * s, 0.11 * s, 0, Math.PI * 2);
      ctx.fill();
      cutStroke(ctx, 0.035 * s, () => {
        ctx.moveTo(0, -0.92 * s);
        ctx.lineTo(0, -0.28 * s);
      });
      break;
    }
    case "staff": {
      ctx.lineWidth = 0.11 * s;
      ctx.beginPath();
      ctx.moveTo(0, 0.94 * s);
      ctx.lineTo(0, -0.78 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0.14 * s, -0.94 * s, 0.2 * s, Math.PI * 0.72, Math.PI * 2.28, false);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0.14 * s, -0.94 * s, 0.085 * s, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "boat": {
      // 돛
      ctx.beginPath();
      ctx.moveTo(0.05 * s, -0.86 * s);
      ctx.lineTo(0.64 * s, -0.24 * s);
      ctx.lineTo(0.05 * s, -0.24 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-0.06 * s, -0.72 * s);
      ctx.lineTo(-0.48 * s, -0.26 * s);
      ctx.lineTo(-0.06 * s, -0.26 * s);
      ctx.closePath();
      ctx.fill();
      // 돛대
      ctx.lineWidth = 0.075 * s;
      ctx.beginPath();
      ctx.moveTo(0, -0.92 * s);
      ctx.lineTo(0, -0.02 * s);
      ctx.stroke();
      // 선체
      ctx.beginPath();
      ctx.moveTo(-0.9 * s, -0.06 * s);
      ctx.lineTo(0.9 * s, -0.06 * s);
      ctx.quadraticCurveTo(0.68 * s, 0.42 * s, 0, 0.5 * s);
      ctx.quadraticCurveTo(-0.68 * s, 0.42 * s, -0.9 * s, -0.06 * s);
      ctx.closePath();
      ctx.fill();
      cutCircle(ctx, -0.42 * s, 0.13 * s, 0.065 * s);
      cutCircle(ctx, 0, 0.17 * s, 0.065 * s);
      cutCircle(ctx, 0.42 * s, 0.13 * s, 0.065 * s);
      break;
    }
  }
  ctx.restore();
}

/** 파츠 도형 하나를 로컬 좌표(관절 원점)에 그린다. 현재 fillStyle 색을 사용한다. */
export function drawPartShape(ctx: CanvasRenderingContext2D, shape: PartShape): void {
  const color = fillColor(ctx);
  switch (shape.kind) {
    case "circle":
      ctx.beginPath();
      ctx.arc(0, 0, shape.radius, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(0, 0, shape.rx, shape.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    case "rect":
      ctx.beginPath();
      ctx.roundRect(-shape.w / 2, -shape.h / 2, shape.w, shape.h, Math.min(shape.radius, shape.w / 2, shape.h / 2));
      ctx.fill();
      break;
    case "capsule":
      ctx.beginPath();
      ctx.roundRect(-shape.w / 2, -shape.h / 2, shape.w, shape.h, Math.min(shape.w, shape.h) / 2);
      ctx.fill();
      break;
    case "triangle":
      ctx.beginPath();
      ctx.moveTo(0, -shape.h / 2);
      ctx.lineTo(shape.w / 2, shape.h / 2);
      ctx.lineTo(-shape.w / 2, shape.h / 2);
      ctx.closePath();
      ctx.fill();
      break;
    case "line":
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = shape.thickness;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.stroke();
      ctx.restore();
      break;
    case "motif":
      drawMotif(ctx, shape.motif, shape.size);
      break;
  }
}

/** 인형 하나를 현재 컨텍스트에 실루엣으로 그린다. (호출자가 오프스크린 레이어를 준비한다) */
export function drawPuppet(ctx: CanvasRenderingContext2D, puppet: Puppet, pose: PoseValue): void {
  const transforms = solvePose(puppet, pose);
  const order = puppetDrawOrder(puppet.parts);
  for (const part of order) {
    const world = transforms.get(part.id);
    if (!world) continue;
    ctx.save();
    ctx.transform(world.a, world.b, world.c, world.d, world.e, world.f);
    ctx.fillStyle = SILHOUETTE_TONES[part.tone] ?? SILHOUETTE_TONES.ink;
    drawPartShape(ctx, part.shape);
    ctx.restore();
  }
}
