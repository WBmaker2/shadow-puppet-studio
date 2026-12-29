import { activeSubtitles, wrapTextLines } from "../domain/subtitles";
import { clamp } from "../domain/math";
import { STAGE_H, type SubtitleCue, type SubtitleOutline, type SubtitleStyle } from "../domain/types";

export const SANS_FONT =
  '"Apple SD Gothic Neo", "Pretendard", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';
export const SERIF_FONT =
  '"AppleMyungjo", "Nanum Myeongjo", "Noto Serif KR", Batang, Georgia, serif';

type SubtitleLayoutOptions = {
  style?: SubtitleStyle;
  bgOpacity?: number;
  /** 자막 외곽선 강도: strong이면 배경을 진하게 하고 글자에 어두운 외곽선을 두른다. */
  outline?: SubtitleOutline;
  /** 포스터 제목 배지가 있을 때 위쪽 자막을 아래로 내린다. */
  topOffset?: number;
};

type BoxLayout = {
  cue: SubtitleCue;
  lines: string[];
  fontSize: number;
  lineHeight: number;
  speakerSize: number;
  width: number;
  height: number;
  padX: number;
  padY: number;
};

const PAD_X = 22;
const PAD_Y = 10;
const BOX_GAP = 6;
const BOTTOM_MARGIN = 20;
const MAX_BOX_WIDTH = 884;

type CachedBoxMetrics = Omit<BoxLayout, "cue">;
const layoutCache = new Map<string, CachedBoxMetrics>();

function fitCueBox(ctx: CanvasRenderingContext2D, cue: SubtitleCue, style: SubtitleStyle): BoxLayout {
  // 자막 줄바꿈·글자 크기 계산은 measureText 비용이 크므로 (스타일·id·텍스트·화자)별로 캐시한다.
  const cacheKey = `${style}|${cue.id}|${cue.text}|${cue.speaker ?? ""}`;
  const cached = layoutCache.get(cacheKey);
  if (cached) return { cue, ...cached };

  const baseSize = style === "large" ? 36 : 26;
  const candidates = Array.from(new Set([baseSize, baseSize - 4, baseSize - 8, 26, 24, 22]))
    .filter((size) => size >= 22)
    .sort((a, b) => b - a);
  const maxTextWidth = MAX_BOX_WIDTH - PAD_X * 2;
  const speakerSize = style === "large" ? 18 : 15;
  let fontSize = 22;
  let lines: string[] = [];
  let lineHeight = 29;

  for (const size of candidates) {
    ctx.font = `700 ${size}px ${SANS_FONT}`;
    const wrapped = wrapTextLines((text) => ctx.measureText(text).width, cue.text, maxTextWidth, 2);
    if (wrapped.length <= 2) {
      fontSize = size;
      lines = wrapped;
      lineHeight = Math.round(size * 1.32);
      break;
    }
    fontSize = size;
    lines = wrapped;
    lineHeight = Math.round(size * 1.32);
  }
  if (lines.length === 0) lines = [cue.text];
  if (lines.length > 2) {
    // 글자 폭이 매우 넓은 문자만 남는 예외 상황: 두 줄로 자르고 말줄임 표시
    const rest = lines.slice(1).join(" ");
    const chars = Array.from(rest);
    while (chars.length > 1 && ctx.measureText(`${chars.join("")}…`).width > maxTextWidth) {
      chars.pop();
    }
    lines = [lines[0], `${chars.join("")}…`];
  }

  ctx.font = `700 ${fontSize}px ${SANS_FONT}`;
  let textWidth = 0;
  for (const line of lines) textWidth = Math.max(textWidth, ctx.measureText(line).width);
  let speakerWidth = 0;
  if (cue.speaker) {
    ctx.font = `700 ${speakerSize}px ${SANS_FONT}`;
    speakerWidth = ctx.measureText(cue.speaker).width;
  }
  const width = Math.min(MAX_BOX_WIDTH, Math.max(110, Math.max(textWidth, speakerWidth) + PAD_X * 2));
  const speakerBlock = cue.speaker ? speakerSize + 4 : 0;
  const height = PAD_Y * 2 + speakerBlock + lines.length * lineHeight;
  const metrics: CachedBoxMetrics = {
    lines,
    fontSize,
    lineHeight,
    speakerSize,
    width,
    height,
    padX: PAD_X,
    padY: PAD_Y,
  };
  layoutCache.set(cacheKey, metrics);
  if (layoutCache.size > 120) {
    const oldest = layoutCache.keys().next().value;
    if (oldest !== undefined) layoutCache.delete(oldest);
  }
  return { cue, ...metrics };
}

function drawBox(
  ctx: CanvasRenderingContext2D,
  layout: BoxLayout,
  x: number,
  y: number,
  bgOpacity: number,
  outline: SubtitleOutline,
): void {
  const { cue, lines, fontSize, lineHeight, speakerSize, width, height, padY } = layout;
  const left = x - width / 2;
  const strong = outline === "strong";
  const fillAlpha = strong ? 0.97 : bgOpacity;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.roundRect(left, y, width, height, 12);
  ctx.fillStyle = `rgba(23, 18, 31, ${fillAlpha.toFixed(3)})`;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left + 0.75, y + 0.75, width - 1.5, height - 1.5, 11.5);
  ctx.strokeStyle = strong ? "rgba(255, 246, 223, 0.62)" : "rgba(255, 246, 223, 0.2)";
  ctx.lineWidth = strong ? 2 : 1.5;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  let cursorY = y + padY;

  const drawOutlined = (text: string, atY: number) => {
    if (strong) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3.5, fontSize * 0.14);
      ctx.strokeStyle = "rgba(8, 5, 12, 0.96)";
      ctx.strokeText(text, x, atY);
      ctx.restore();
    }
    ctx.fillText(text, x, atY);
  };

  if (cue.speaker) {
    ctx.font = `700 ${speakerSize}px ${SANS_FONT}`;
    ctx.fillStyle = "#ffd98a";
    drawOutlined(cue.speaker, cursorY);
    cursorY += speakerSize + 4;
  }
  ctx.font = `700 ${fontSize}px ${SANS_FONT}`;
  ctx.fillStyle = "#fffaf0";
  // 흰 글씨가 배경 박스 안에서 또렷하게 보이도록 아주 옅은 그림자를 더한다.
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = strong ? 3 : 1.5;
  ctx.shadowOffsetY = 1;
  for (const line of lines) {
    const lineY = cursorY + (lineHeight - fontSize) / 2;
    if (strong) {
      // 외곽선은 그림자 없이 먼저 긋고, 글자는 외곽선 위에 또렷하게 채운다.
      ctx.save();
      ctx.shadowColor = "transparent";
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3.5, fontSize * 0.14);
      ctx.strokeStyle = "rgba(8, 5, 12, 0.96)";
      ctx.strokeText(line, x, lineY);
      ctx.restore();
    }
    ctx.fillText(line, x, lineY);
    cursorY += lineHeight;
  }
  ctx.restore();
}

/**
 * 현재 시각에 보이는 자막을 그린다. (최대 2개)
 * - 같은 위치에 겹치면 먼저 시작한 자막이 위, 뒤에 시작한 자막이 아래에 온다.
 * - 아래 위치는 무대 바닥 쪽, 위 위치는 topOffset 쪽에 붙는다.
 */
export function drawSubtitles(
  ctx: CanvasRenderingContext2D,
  subtitles: SubtitleCue[],
  timeSec: number,
  options: SubtitleLayoutOptions = {},
): void {
  const active = activeSubtitles(subtitles, timeSec);
  if (active.length === 0) return;
  const style = options.style ?? "basic";
  const bgOpacity = clamp(options.bgOpacity ?? 0.84, 0.8, 1);
  const outline = options.outline ?? "normal";
  const topOffset = options.topOffset ?? 24;
  const layouts = active.map((cue) => fitCueBox(ctx, cue, style));

  const top = layouts.filter((l) => l.cue.position === "top");
  const bottom = layouts.filter((l) => l.cue.position === "bottom");

  let topCursor = topOffset;
  for (const layout of top) {
    drawBox(ctx, layout, 480, topCursor, bgOpacity, outline);
    topCursor += layout.height + BOX_GAP;
  }

  let bottomCursor = STAGE_H - BOTTOM_MARGIN;
  for (let i = bottom.length - 1; i >= 0; i--) {
    const layout = bottom[i];
    const y = bottomCursor - layout.height;
    drawBox(ctx, layout, 480, y, bgOpacity, outline);
    bottomCursor = y - BOX_GAP;
  }
}

/** 포스터 왼쪽 위에 들어가는 제목 배지 */
export function drawPosterTitle(ctx: CanvasRenderingContext2D, title: string): void {
  const sizes = [24, 22, 20, 18];
  let fontSize = 18;
  for (const size of sizes) {
    ctx.font = `700 ${size}px ${SERIF_FONT}`;
    if (ctx.measureText(title).width <= 640) {
      fontSize = size;
      break;
    }
  }
  ctx.save();
  ctx.font = `700 ${fontSize}px ${SERIF_FONT}`;
  const textWidth = ctx.measureText(title).width;
  const boxX = 22;
  const boxY = 18;
  const boxH = 44;
  const boxW = textWidth + 44;

  ctx.shadowColor = "rgba(0,0,0,0.25)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 8);
  ctx.fillStyle = "rgba(23, 18, 31, 0.86)";
  ctx.fill();
  ctx.shadowColor = "transparent";

  ctx.beginPath();
  ctx.roundRect(boxX + 0.75, boxY + 0.75, boxW - 1.5, boxH - 1.5, 7.25);
  ctx.strokeStyle = "rgba(255, 216, 145, 0.62)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#f0b64f";
  ctx.beginPath();
  ctx.roundRect(boxX + 14, boxY + 12, 4, boxH - 24, 2);
  ctx.fill();

  ctx.fillStyle = "#fff6df";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(title, boxX + 28, boxY + boxH / 2 + 1);
  ctx.restore();
}
