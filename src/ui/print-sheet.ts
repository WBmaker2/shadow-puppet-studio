import { basePose, computePuppetBounds, getJointHandles, solvePose } from "../domain/puppet";
import { applyTransform } from "../domain/puppet";
import { drawPuppet } from "../render/puppet-draw";
import { createPreset, type PresetKey } from "../data/presets";
import type { PoseValue } from "../domain/types";
import { h, clear } from "./dom";

function ensurePrintRoot(): HTMLElement {
  let root = document.getElementById("print-root");
  if (!root) {
    root = h("div", { id: "print-root", "aria-hidden": "true" });
    document.body.appendChild(root);
  }
  return root;
}

/** 인형을 캔버스 중앙에 맞춰 그리고 종이 핀 위치(○)를 표시한다. */
function renderPatternCanvas(key: PresetKey, label: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 460;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${label} 인형 종이 도안`);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const puppet = createPreset(key);
  const pose = basePose(puppet);
  pose.root = { x: 0, y: 0, scale: 1, flipX: false };
  const bounds = computePuppetBounds(puppet, pose);
  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const scale = Math.min((canvas.width - 90) / width, (canvas.height - 80) / height, 2.5);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  pose.root = {
    x: canvas.width / 2 - cx * scale,
    y: canvas.height / 2 - cy * scale,
    scale,
    flipX: false,
  };
  ctx.save();
  ctx.fillStyle = "#1d1521";
  // 인쇄용은 종이 위에서 또렷하게 보이도록 블러 없이 그린다.
  drawPuppet(ctx, puppet, pose);
  ctx.restore();

  // 종이 핀 구멍 표시
  const transforms = solvePose(puppet, pose);
  const handles = getJointHandles(puppet, pose);
  for (const handle of handles) {
    const world = transforms.get(handle.partId);
    if (!world) continue;
    const p = applyTransform(world, { x: 0, y: 0 });
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.setLineDash([2.5, 2.5]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "#1d1521";
    ctx.stroke();
    ctx.restore();
  }
  return canvas;
}

const PATTERN_PAGES: { key: PresetKey; label: string; hint: string }[] = [
  { key: "person", label: "사람", hint: "머리·몸통·팔 4개·다리 2개·발 2개" },
  { key: "rabbit", label: "토끼", hint: "머리·몸통·귀 2개·팔 2개·발 2개·꼬리" },
  { key: "bird", label: "새", hint: "머리·몸통·부리·날개·꼬리·다리 2개" },
  { key: "tree", label: "나무", hint: "줄기·수관·가지 2개·잔가지 2개" },
];

/** A4 2쪽: 기본 인형 4종 도안 + 4칸 스토리보드. 브라우저 인쇄 대화상자에서 PDF로 저장할 수 있다. */
export function openPrintSheet(mode: "patterns" | "storyboard"): void {
  const root = ensurePrintRoot();
  clear(root);

  const header = h(
    "header",
    { class: "print-head" },
    h("p", { class: "print-kicker" }, "그림자 인형극 스튜디오 · 수업 자료"),
    h("h1", {}, mode === "patterns" ? "인형 제작 종이 도안" : "이야기 스토리보드 (4칸)"),
    h(
      "p",
      { class: "print-instruction" },
      mode === "patterns"
        ? "실선 실루엣을 따라 오린 뒤, 점선 동그라미(○)에 종이 핀을 끼워 관절을 연결하세요. 빛나는 막 뒤에서 움직이면 그림자 인형이 됩니다."
        : "네 칸에 장면을 나누어 ‘누가 · 무엇을 · 자막’을 적어 보세요. 공연은 15초 안팎, 인형은 1~2개, 대사는 세 문장 이내로 계획합니다.",
    ),
  );

  if (mode === "patterns") {
    const grid = h(
      "div",
      { class: "print-pattern-grid" },
      ...PATTERN_PAGES.map((item, index) =>
        h(
          "article",
          { class: "print-pattern-card" },
          h("div", { class: "print-pattern-number" }, `${index + 1}`),
          renderPatternCanvas(item.key, item.label),
          h("h2", {}, item.label, h("span", { class: "print-part-count" }, ` · ${item.hint}`)),
        ),
      ),
    );
    root.appendChild(
      h(
        "section",
        { class: "print-page print-page-patterns" },
        header,
        grid,
        h(
          "footer",
          { class: "print-foot" },
          h("span", {}, "그림자 인형극 스튜디오 · shadow-puppet-studio"),
          h("span", {}, "인쇄 대화상자에서 ‘PDF로 저장’을 선택하면 PDF 파일이 됩니다."),
        ),
      ),
    );
  } else {
    const panels = ["장면 1 · 시작", "장면 2 · 문제", "장면 3 · 절정", "장면 4 · 마무리"].map((label, index) =>
      h(
        "article",
        { class: "print-story-panel" },
        h("h2", {}, `${index + 1}. ${label}`),
        h("div", { class: "print-story-lines" }),
        h("div", { class: "print-story-fields" }, h("span", {}, "인형:"), h("span", {}, "자막:"), h("span", {}, "효과음:")),
      ),
    );
    root.appendChild(
      h(
        "section",
        { class: "print-page print-page-storyboard" },
        header,
        h("div", { class: "print-story-grid" }, ...panels),
        h(
          "div",
          { class: "print-story-meta" },
          h("p", {}, "공연 제목: ________________________________________     모둠: ____________"),
          h("p", {}, "공연 길이: ________초     등장 인형: ____________________     효과음: ____________________"),
        ),
        h(
          "footer",
          { class: "print-foot" },
          h("span", {}, "그림자 인형극 스튜디오 · shadow-puppet-studio"),
          h("span", {}, "그림은 간단한 실루엣으로 그려도 좋아요."),
        ),
      ),
    );
  }

  window.setTimeout(() => {
    window.print();
  }, 80);
}

export function printPuppetPatterns(): void {
  openPrintSheet("patterns");
}

export function printStoryboard(): void {
  openPrintSheet("storyboard");
}
