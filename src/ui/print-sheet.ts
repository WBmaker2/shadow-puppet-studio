import { basePose, computePuppetBounds, getJointHandles, solvePose } from "../domain/puppet";
import { applyTransform } from "../domain/puppet";
import { drawPuppet } from "../render/puppet-draw";
import { createPreset, type PresetKey } from "../data/presets";
import { ENGLISH_KIT, OBSERVATION_CHECKLIST, RUBRIC } from "../data/guide";
import { OBSERVATION_RATINGS, loadObservation, type ObservationEntry, type ObservationRating } from "../data/assessment";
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
  { key: "cat", label: "고양이", hint: "머리·몸통·귀 2개·다리 4개·발 2개·꼬리" },
  { key: "dragon", label: "용", hint: "머리·목·뿔 2개·날개 2개·다리 2개·꼬리" },
  { key: "soldier", label: "병사", hint: "모자·머리·망토·검·방패·팔 4개·다리 2개" },
  { key: "princess", label: "공주", hint: "왕관·머리·드레스·팔 2개·쪽머리" },
];

function underlineOrValue(value: string, fallback: string): string {
  return value.trim().length > 0 ? value.trim() : fallback;
}

function buildRubricSheet(root: HTMLElement, assessment?: ObservationEntry): void {
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-rubric" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "그림자 인형극 스튜디오 · 수업 평가 자료"),
        h("h1", {}, RUBRIC.title),
        h(
          "p",
          { class: "print-instruction" },
          "공연을 완성한 뒤 모둠별로 네 단계 중 가장 잘 설명하는 칸에 표시합니다. 잘된 점 한 가지와 다음에 키울 점 한 가지를 함께 적어 주세요.",
        ),
      ),
      h(
        "table",
        { class: "print-rubric-table" },
        h(
          "thead",
          {},
          h("tr", {}, h("th", { scope: "col" }, "기준"), ...RUBRIC.scale.map((label) => h("th", { scope: "col" }, label))),
        ),
        h(
          "tbody",
          {},
          ...RUBRIC.criteria.map((criterion) =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, criterion.name),
              ...criterion.levels.map((desc) => h("td", {}, desc)),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "print-feedback-row" },
        h("div", {}, h("strong", {}, "잘된 점"), h("span", { class: "print-write-line" })),
        h("div", {}, h("strong", {}, "다음에 키울 점"), h("span", { class: "print-write-line" })),
      ),
      h(
        "footer",
        { class: "print-foot" },
        h("span", {}, "그림자 인형극 스튜디오 · 수업 평가 자료"),
        h("span", {}, "루브릭 1쪽 · 관찰표는 다음 쪽"),
      ),
    ),
  );
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-observe" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "그림자 인형극 스튜디오 · 모둠 관찰표"),
        h("h1", {}, "모둠 활동 관찰표"),
        h(
          "p",
          { class: "print-instruction" },
          "활동 중에 관찰한 정도에 따라 ‘잘함 / 보통 / 더 연습’ 중 하나에 동그라미하거나 메모해 주세요. 한 줄 피드백은 구체적인 행동으로 적습니다.",
        ),
      ),
      h(
        "div",
        { class: "print-observe-meta" },
        h("span", {}, `모둠: ${underlineOrValue(assessment?.groupName ?? "", "______________________")}`),
        h("span", {}, `관찰 날짜: ${underlineOrValue(assessment?.date ?? "", "________년 ____월 ____일")}`),
        h("span", {}, `관찰자: ${underlineOrValue(assessment?.observer ?? "", "____________________")}`),
      ),
      h(
        "table",
        { class: "print-observe-table" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", { scope: "col" }, "관찰 항목"),
            h("th", { scope: "col" }, "잘함"),
            h("th", { scope: "col" }, "보통"),
            h("th", { scope: "col" }, "더 연습"),
            h("th", { scope: "col" }, "메모"),
          ),
        ),
        h(
          "tbody",
          {},
          ...OBSERVATION_CHECKLIST.map((item, index) => {
            const chosen: ObservationRating | undefined = assessment?.ratings[index];
            return h(
              "tr",
              {},
              h("td", {}, item),
              ...OBSERVATION_RATINGS.map((rating) =>
                h(
                  "td",
                  { class: `print-circle${chosen === rating ? " is-marked" : ""}` },
                  chosen === rating ? "●" : "○",
                ),
              ),
              h("td", { class: "print-observe-memo" }, assessment?.memo[index] ?? ""),
            );
          }),
        ),
      ),
      h(
        "footer",
        { class: "print-foot" },
        h("span", {}, "그림자 인형극 스튜디오 · 모둠 활동 관찰표"),
        h("span", {}, "관찰 결과는 학생의 성장을 돕는 피드백으로 활용합니다."),
      ),
    ),
  );
}

function buildEnglishSheet(root: HTMLElement): void {
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-english" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "SHADOW PUPPET STUDIO · ENGLISH CLASSROOM KIT"),
        h("h1", {}, ENGLISH_KIT.title),
        h("p", { class: "print-instruction" }, ENGLISH_KIT.subtitle),
      ),
      h(
        "div",
        { class: "print-english-steps" },
        ...ENGLISH_KIT.steps.map((step) =>
          h(
            "article",
            { class: "print-english-step" },
            h("span", { class: "print-english-time" }, step.time),
            h("h2", {}, step.name),
            h("p", {}, step.text),
          ),
        ),
      ),
      h(
        "div",
        { class: "print-english-columns" },
        h(
          "section",
          {},
          h("h3", {}, "Materials"),
          h("ul", {}, ...ENGLISH_KIT.materials.map((item) => h("li", {}, item))),
        ),
        h(
          "section",
          {},
          h("h3", {}, "Privacy & safety"),
          h("ul", {}, ...ENGLISH_KIT.safety.map((item) => h("li", {}, item))),
        ),
      ),
      h(
        "footer",
        { class: "print-foot" },
        h("span", {}, "Shadow Puppet Studio · Quick Start"),
        h("span", {}, "Print or save as PDF from the browser print dialog."),
      ),
    ),
  );
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-english-story" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "SHADOW PUPPET STUDIO · STORYBOARD"),
        h("h1", {}, "Storyboard · 4 Panels"),
        h(
          "p",
          { class: "print-instruction" },
          "Plan four scenes. For each panel, write the puppets, one short subtitle (60 characters max) and a sound effect. Keep the whole show around 15 seconds.",
        ),
      ),
      h(
        "div",
        { class: "print-story-grid" },
        ...ENGLISH_KIT.panels.map((panel) =>
          h(
            "article",
            { class: "print-story-panel" },
            h("h2", {}, panel.title),
            h("div", { class: "print-story-lines" }),
            h("div", { class: "print-story-fields" }, ...panel.fields.map((field) => h("span", {}, field))),
          ),
        ),
      ),
      h(
        "div",
        { class: "print-story-meta" },
        h("p", {}, "Show title: ________________________________________     Group: ________________"),
        h("p", {}, "Length: ________ seconds     Puppets: ______________________     Sounds: ______________________"),
      ),
      h(
        "footer",
        { class: "print-foot" },
        h("span", {}, "Shadow Puppet Studio · Storyboard"),
        h("span", {}, "Simple silhouettes are enough."),
      ),
    ),
  );
}


/** 자기평가·동료 피드백 슬립: A4 한 장에 2장(자르는 선 포함) */
function buildFeedbackSheet(root: HTMLElement): void {
  const slip = () =>
    h(
      "article",
      { class: "print-feedback-slip" },
      h("p", { class: "print-kicker" }, "그림자 인형극 스튜디오 · 피드백 슬립"),
      h("h2", {}, "좋은 점 2가지와 바랄 점 1가지"),
      h("p", { class: "print-slip-meta" }, "발표한 모둠: ______________________     듣는 사람: ______________________"),
      h("div", { class: "print-slip-lines" },
        h("span", {}, "1. 좋은 점 (구체적으로) "),
        h("span", {}, "2. 좋은 점 (구체적으로) "),
        h("span", {}, "3. 다음에 바랄 점 (한 가지) "),
      ),
      h("p", { class: "print-slip-foot" }, "공연을 본 뒤 1분 안에 적어 발표 모둠에게 건네 주세요."),
    );
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-feedback" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "그림자 인형극 스튜디오 · 동료 피드백"),
        h("h1", {}, "공연 피드백 슬립"),
        h("p", { class: "print-instruction" }, "가운데 점선을 따라 잘라 두 사람이 나눠 쓸 수 있어요. ‘좋은 점’은 본 장면을 떠올리며 구체적으로 적어요."),
      ),
      slip(),
      h("div", { class: "print-cut-line", "aria-hidden": "true" }, "✂ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -"),
      slip(),
    ),
  );
}

/** English Kit의 문장 틀·낱말 카드 페이지 (인쇄용) */
function buildEnglishCardsPage(root: HTMLElement): void {
  root.appendChild(
    h(
      "section",
      { class: "print-page print-page-english-cards" },
      h(
        "header",
        { class: "print-head" },
        h("p", { class: "print-kicker" }, "SHADOW PUPPET STUDIO · ENGLISH KIT"),
        h("h1", {}, "Sentence Frames & Word Cards"),
        h("p", { class: "print-instruction" }, "Use the sentence frames to write subtitles or narration. Cut out the word cards for a matching game or a word wall."),
      ),
      h(
        "table",
        { class: "print-english-frames" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Scene"), h("th", { scope: "col" }, "Sentence frame"))),
        h(
          "tbody",
          {},
          ...ENGLISH_KIT.sentenceFrames.map((frame) =>
            h("tr", {}, h("th", { scope: "row" }, frame.scene), h("td", {}, frame.frame)),
          ),
        ),
      ),
      h(
        "div",
        { class: "print-word-cards" },
        ...ENGLISH_KIT.wordCards.map((card) =>
          h(
            "div",
            { class: "print-word-card" },
            h("strong", {}, card.word),
            h("span", {}, card.meaning),
          ),
        ),
      ),
      h(
        "footer",
        { class: "print-foot" },
        h("span", {}, "Shadow Puppet Studio · English Kit"),
        h("span", {}, "Print or save as PDF from the browser print dialog."),
      ),
    ),
  );
}

/** A4 인쇄 자료. 브라우저 인쇄 대화상자에서 PDF로 저장할 수 있다. */
export function openPrintSheet(mode: "patterns" | "storyboard" | "rubric" | "english" | "feedback", assessment?: ObservationEntry): void {
  const root = ensurePrintRoot();
  clear(root);

  if (mode === "rubric") {
    buildRubricSheet(root, assessment ?? loadObservation());
    window.setTimeout(() => window.print(), 80);
    return;
  }
  if (mode === "english") {
    buildEnglishSheet(root);
    buildEnglishCardsPage(root);
    window.setTimeout(() => window.print(), 80);
    return;
  }
  if (mode === "feedback") {
    buildFeedbackSheet(root);
    window.setTimeout(() => window.print(), 80);
    return;
  }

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

export function printRubricAndChecklist(assessment?: ObservationEntry): void {
  openPrintSheet("rubric", assessment);
}

export function printEnglishKit(): void {
  openPrintSheet("english");
}

export function printFeedbackSlips(): void {
  openPrintSheet("feedback");
}
