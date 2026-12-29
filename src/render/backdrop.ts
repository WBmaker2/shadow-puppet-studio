import type { BackgroundTone, Prop, PropKind } from "../domain/types";
import { STAGE_H, STAGE_W } from "../domain/types";

type Palette = {
  top: string;
  mid: string;
  bottom: string;
  glow: string;
  vignette: string;
  floor: string;
};

export const BACKDROP_PALETTES: Record<BackgroundTone, Palette> = {
  warm: {
    top: "#ffe9b8",
    mid: "#ffdd97",
    bottom: "#e9ae5c",
    glow: "rgba(255, 248, 224, 0.86)",
    vignette: "rgba(70, 34, 18, 0.38)",
    floor: "rgba(18, 10, 20, 0.84)",
  },
  moon: {
    top: "#d8e3ff",
    mid: "#ece9ff",
    bottom: "#9fb0e4",
    glow: "rgba(252, 250, 255, 0.78)",
    vignette: "rgba(19, 24, 64, 0.42)",
    floor: "rgba(9, 12, 35, 0.86)",
  },
  sunset: {
    top: "#ffd9a8",
    mid: "#ffb27d",
    bottom: "#e1755b",
    glow: "rgba(255, 240, 205, 0.8)",
    vignette: "rgba(74, 22, 36, 0.4)",
    floor: "rgba(24, 9, 24, 0.85)",
  },
  forest: {
    top: "#dcf1c8",
    mid: "#c2e3a9",
    bottom: "#78ad6d",
    glow: "rgba(250, 255, 228, 0.82)",
    vignette: "rgba(16, 44, 26, 0.42)",
    floor: "rgba(10, 24, 17, 0.86)",
  },
  snow: {
    top: "#f1f5ff",
    mid: "#e2ebfb",
    bottom: "#adc0e0",
    glow: "rgba(255, 255, 255, 0.88)",
    vignette: "rgba(28, 38, 74, 0.38)",
    floor: "rgba(16, 22, 44, 0.86)",
  },
};

function buildClothCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const image = ctx.createImageData(128, 128);
  let seed = 0x51f15e;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const i = (y * 128 + x) * 4;
      const n = rand();
      const fiber = (x % 4 === 0 ? 1 : 0) + (y % 5 === 0 ? 1 : 0);
      const weave = 0.5 + 0.5 * Math.sin((x + y * 0.35) * 0.5);
      if (n > 0.52) {
        image.data[i] = 255;
        image.data[i + 1] = 244;
        image.data[i + 2] = 214;
        image.data[i + 3] = Math.floor(8 + n * 16 + fiber * 6 + weave * 6);
      } else {
        image.data[i] = 54;
        image.data[i + 1] = 30;
        image.data[i + 2] = 28;
        image.data[i + 3] = Math.floor(8 + (1 - n) * 12 + fiber * 5);
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  // 성긴 세로 실밥
  ctx.strokeStyle = "rgba(255, 245, 218, 0.08)";
  ctx.lineWidth = 1;
  for (let x = 6; x < 128; x += 17) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5 + 2, 128);
    ctx.stroke();
  }
  return canvas;
}

const clothCanvasSingleton = (() => {
  let cached: HTMLCanvasElement | null = null;
  return () => {
    if (!cached && typeof document !== "undefined") cached = buildClothCanvas();
    return cached;
  };
})();

const patternCache = new WeakMap<CanvasRenderingContext2D, CanvasPattern>();

function getClothPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  const cached = patternCache.get(ctx);
  if (cached) return cached;
  const cloth = clothCanvasSingleton();
  if (!cloth) return null;
  const pattern = ctx.createPattern(cloth, "repeat");
  if (pattern) patternCache.set(ctx, pattern);
  return pattern;
}

/** 배경 그라데이션 → 중앙 램프 빛 → 막 접힘 → 천 질감 → 무대 바닥 → 비네트 */
export function drawBackdrop(ctx: CanvasRenderingContext2D, tone: BackgroundTone): void {
  const palette = BACKDROP_PALETTES[tone] ?? BACKDROP_PALETTES.warm;
  ctx.save();

  const base = ctx.createLinearGradient(0, 0, STAGE_W, STAGE_H);
  base.addColorStop(0, palette.top);
  base.addColorStop(0.48, palette.mid);
  base.addColorStop(1, palette.bottom);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // 뒤에서 비치는 램프 빛
  const lamp = ctx.createRadialGradient(STAGE_W * 0.5, STAGE_H * 0.44, 40, STAGE_W * 0.5, STAGE_H * 0.46, 560);
  lamp.addColorStop(0, palette.glow);
  lamp.addColorStop(0.52, "rgba(255,255,255,0.12)");
  lamp.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // 천의 세로 접힘
  const folds: [number, number, number][] = [
    [130, 64, 0.055],
    [290, 48, 0.035],
    [492, 76, 0.06],
    [700, 52, 0.038],
    [846, 66, 0.058],
  ];
  for (const [x, width, alpha] of folds) {
    const fold = ctx.createLinearGradient(x - width, 0, x + width, 0);
    fold.addColorStop(0, "rgba(40, 20, 20, 0)");
    fold.addColorStop(0.45, `rgba(40, 20, 20, ${alpha})`);
    fold.addColorStop(0.56, `rgba(255, 255, 255, ${alpha * 0.9})`);
    fold.addColorStop(1, "rgba(40, 20, 20, 0)");
    ctx.fillStyle = fold;
    ctx.fillRect(x - width, 0, width * 2, STAGE_H);
  }

  // 천 노이즈 패턴
  const pattern = getClothPattern(ctx);
  if (pattern) {
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.restore();
  }

  // 어두운 무대 바닥
  const floor = ctx.createLinearGradient(0, 448, 0, STAGE_H);
  floor.addColorStop(0, "rgba(20, 10, 22, 0)");
  floor.addColorStop(0.35, palette.floor.replace(/0\.\d+\)$/, "0.44)"));
  floor.addColorStop(1, palette.floor);
  ctx.fillStyle = floor;
  ctx.fillRect(0, 448, STAGE_W, STAGE_H - 448);

  // 무대 앞 턱(얇은 어두운 선)
  const lip = ctx.createLinearGradient(0, 456, 0, 480);
  lip.addColorStop(0, "rgba(20, 10, 22, 0)");
  lip.addColorStop(0.55, "rgba(20, 10, 22, 0.32)");
  lip.addColorStop(1, "rgba(20, 10, 22, 0)");
  ctx.fillStyle = lip;
  ctx.fillRect(0, 456, STAGE_W, 24);

  // 가장자리 비네트
  const vignette = ctx.createRadialGradient(STAGE_W / 2, STAGE_H / 2, 250, STAGE_W / 2, STAGE_H / 2, 610);
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(0.72, "rgba(0,0,0,0.06)");
  vignette.addColorStop(1, palette.vignette);
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  ctx.restore();
}

function drawTree(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#2a1f33";
  // 줄기와 뿌리
  ctx.beginPath();
  ctx.moveTo(-22, 0);
  ctx.quadraticCurveTo(-15, -26, -15, -78);
  ctx.lineTo(-13, -128);
  ctx.lineTo(13, -128);
  ctx.lineTo(16, -74);
  ctx.quadraticCurveTo(16, -26, 30, 0);
  ctx.quadraticCurveTo(10, -8, 4, 0);
  ctx.quadraticCurveTo(-8, -10, -22, 0);
  ctx.closePath();
  ctx.fill();
  // 잎 무리
  const blobs: [number, number, number][] = [
    [0, -168, 58],
    [-46, -128, 40],
    [46, -132, 44],
    [-8, -108, 46],
    [20, -178, 36],
    [-28, -180, 32],
  ];
  for (const [x, y, r] of blobs) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#3b2b45";
  ctx.beginPath();
  ctx.arc(16, -150, 18, 0, Math.PI * 2);
  ctx.arc(-22, -120, 14, 0, Math.PI * 2);
  ctx.fill();
}

function drawHouse(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#241a2c";
  // 몸체·지붕·굴뚝
  ctx.beginPath();
  ctx.rect(-68, -98, 136, 98);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-86, -94);
  ctx.lineTo(0, -158);
  ctx.lineTo(86, -94);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(34, -142, 20, 46);
  ctx.fillRect(30, -146, 28, 8);
  // 창문(따뜻한 빛)
  ctx.fillStyle = "#ffe2a0";
  ctx.fillRect(-44, -76, 30, 30);
  ctx.fillStyle = "#241a2c";
  ctx.fillRect(-30, -76, 3, 30);
  ctx.fillRect(-44, -62, 30, 3);
  // 문
  ctx.fillStyle = "#17121f";
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(14, -36);
  ctx.quadraticCurveTo(14, -50, 28, -50);
  ctx.quadraticCurveTo(42, -50, 42, -36);
  ctx.lineTo(42, 0);
  ctx.closePath();
  ctx.fill();
}

function drawMoon(ctx: CanvasRenderingContext2D): void {
  const glow = ctx.createRadialGradient(0, 0, 20, 0, 0, 126);
  glow.addColorStop(0, "rgba(255, 244, 208, 0.5)");
  glow.addColorStop(0.48, "rgba(255, 240, 196, 0.2)");
  glow.addColorStop(1, "rgba(255, 240, 196, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 126, 0, Math.PI * 2);
  ctx.fill();

  // 초승달: 큰 원에서 오른쪽으로 치우친 원을 evenodd로 비운다.
  ctx.beginPath();
  ctx.arc(0, 0, 48, 0, Math.PI * 2);
  ctx.arc(20, -2, 43, 0, Math.PI * 2, true);
  ctx.fillStyle = "#fff4d0";
  ctx.fill("evenodd");
  ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
}

function drawSun(ctx: CanvasRenderingContext2D): void {
  const glow = ctx.createRadialGradient(0, 0, 24, 0, 0, 130);
  glow.addColorStop(0, "rgba(255, 246, 208, 0.7)");
  glow.addColorStop(0.5, "rgba(255, 226, 150, 0.25)");
  glow.addColorStop(1, "rgba(255, 226, 150, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, 130, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 244, 206, 0.92)";
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -52);
    ctx.lineTo(-9, -78);
    ctx.lineTo(9, -78);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "#fff3c9";
  ctx.beginPath();
  ctx.arc(0, 0, 43, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.32)";
  ctx.beginPath();
  ctx.arc(-10, -10, 24, 0, Math.PI * 2);
  ctx.fill();
}

function drawCloud(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.globalAlpha *= 0.8;
  ctx.fillStyle = "#2a1f33";
  const puffs: [number, number, number][] = [
    [-58, 8, 28],
    [-24, -10, 38],
    [20, -6, 34],
    [58, 10, 26],
    [2, 10, 34],
  ];
  for (const [x, y, r] of puffs) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.roundRect(-78, 2, 152, 34, 17);
  ctx.fill();
  ctx.restore();
}

function drawGrass(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#2a1f33";
  const blades: [number, number, number, number][] = [
    [-52, 40, -24, 14],
    [-32, 54, 10, 15],
    [-10, 46, -12, 14],
    [14, 62, 18, 16],
    [40, 44, 14, 15],
    [58, 32, -6, 13],
  ];
  for (const [baseX, height, lean, half] of blades) {
    ctx.beginPath();
    ctx.moveTo(baseX - half, 2);
    ctx.quadraticCurveTo(baseX - half * 0.4 + lean * 0.2, -height * 0.55, baseX + lean, -height);
    ctx.quadraticCurveTo(baseX + half * 0.9 + lean * 0.3, -height * 0.45, baseX + half, 2);
    ctx.closePath();
    ctx.fill();
  }
}

function drawBoat(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = "#1f1727";
  // 돛
  ctx.beginPath();
  ctx.moveTo(8, -150);
  ctx.lineTo(76, -26);
  ctx.lineTo(8, -26);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#2a1f33";
  ctx.beginPath();
  ctx.moveTo(-8, -132);
  ctx.lineTo(-56, -26);
  ctx.lineTo(-8, -26);
  ctx.closePath();
  ctx.fill();
  // 돛대와 깃발
  ctx.fillStyle = "#17121f";
  ctx.fillRect(-3, -158, 6, 146);
  ctx.beginPath();
  ctx.moveTo(3, -158);
  ctx.lineTo(34, -148);
  ctx.lineTo(3, -137);
  ctx.closePath();
  ctx.fill();
  // 선체
  ctx.beginPath();
  ctx.moveTo(-90, -14);
  ctx.lineTo(90, -14);
  ctx.quadraticCurveTo(66, 32, 0, 42);
  ctx.quadraticCurveTo(-66, 32, -90, -14);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#3b2b45";
  ctx.fillRect(-74, -10, 148, 5);
}

function drawMountain(ctx: CanvasRenderingContext2D): void {
  // 뒤쪽 봉우리
  ctx.fillStyle = "#3b2b45";
  ctx.beginPath();
  ctx.moveTo(-156, 0);
  ctx.lineTo(-46, -160);
  ctx.lineTo(-14, -112);
  ctx.lineTo(18, -134);
  ctx.lineTo(94, -64);
  ctx.lineTo(156, 0);
  ctx.closePath();
  ctx.fill();
  // 앞쪽 봉우리
  ctx.fillStyle = "#2a1f33";
  ctx.beginPath();
  ctx.moveTo(-126, 0);
  ctx.lineTo(-12, -104);
  ctx.lineTo(28, -62);
  ctx.lineTo(72, -96);
  ctx.lineTo(132, 0);
  ctx.closePath();
  ctx.fill();
  // 능선의 옅은 결
  ctx.strokeStyle = "rgba(255, 245, 220, 0.16)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-12, -104);
  ctx.lineTo(-22, -54);
  ctx.lineTo(-4, -32);
  ctx.moveTo(18, -134);
  ctx.lineTo(24, -82);
  ctx.lineTo(46, -52);
  ctx.stroke();
}

function drawPropShape(ctx: CanvasRenderingContext2D, kind: PropKind): void {
  switch (kind) {
    case "tree":
      drawTree(ctx);
      break;
    case "house":
      drawHouse(ctx);
      break;
    case "moon":
      drawMoon(ctx);
      break;
    case "sun":
      drawSun(ctx);
      break;
    case "cloud":
      drawCloud(ctx);
      break;
    case "grass":
      drawGrass(ctx);
      break;
    case "boat":
      drawBoat(ctx);
      break;
    case "mountain":
      drawMountain(ctx);
      break;
  }
}

export function drawProps(ctx: CanvasRenderingContext2D, props: Prop[]): void {
  const sorted = props
    .map((prop, index) => ({ prop, index }))
    .sort((a, b) => a.prop.layer - b.prop.layer || a.index - b.index);
  for (const { prop } of sorted) {
    ctx.save();
    ctx.translate(prop.x, prop.y);
    ctx.scale(prop.scale * (prop.flipX ? -1 : 1), prop.scale);
    drawPropShape(ctx, prop.kind);
    ctx.restore();
  }
}
