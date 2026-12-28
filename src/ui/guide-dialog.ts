import { CLASS_GUIDE, LESSON_PACKS, OBSERVATION_CHECKLIST, RUBRIC } from "../data/guide";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";

export type GuideDialogOptions = {
  onPrintPatterns: () => void;
  onPrintStoryboard: () => void;
  onPrintRubric: () => void;
  onPrintEnglish: () => void;
};

/** 교사용 40분 수업 가이드 + 학년·교과별 수업 팩 + 루브릭·관찰표 + 인쇄 버튼 모달 */
export function openGuideDialog(opts: GuideDialogOptions): void {
  let handle: DialogHandle | null = null;

  const flowTable = h(
    "table",
    { class: "guide-table" },
    h("caption", { class: "sr-only" }, "40분 수업 흐름"),
    h(
      "thead",
      {},
      h("tr", {}, h("th", { scope: "col" }, "시간"), h("th", { scope: "col" }, "단계"), h("th", { scope: "col" }, "활동"), h("th", { scope: "col" }, "교사 팁")),
    ),
    h(
      "tbody",
      {},
      ...CLASS_GUIDE.flow.map((step) =>
        h(
          "tr",
          {},
          h("td", { class: "guide-minutes" }, `${step.minutes}분`),
          h("th", { scope: "row" }, step.stage),
          h("td", {}, step.activity),
          h("td", {}, step.tip),
        ),
      ),
    ),
    h(
      "tfoot",
      {},
      h(
        "tr",
        {},
        h("td", { class: "guide-minutes" }, `${CLASS_GUIDE.totalMinutes}분`),
        h("th", { scope: "row" }, "합계"),
        h("td", { colspan: "2" }, "스토리보드 → 인형 조립 → 포즈 연습 → 자막·효과음·녹화 → 감상"),
      ),
    ),
  );

  /* ── 학년·교과별 수업 팩 ── */
  const packDetail = h("div", { class: "pack-detail", id: "pack-detail", role: "region", "aria-live": "polite" });
  const packButtons = new Map<string, HTMLButtonElement>();

  function renderPack(packId: string): void {
    const pack = LESSON_PACKS.find((p) => p.id === packId) ?? LESSON_PACKS[0];
    for (const [id, button] of packButtons) {
      const active = id === pack.id;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
    packDetail.replaceChildren(
      h("h4", { class: "pack-title" }, `${pack.subject} · ${pack.grade} — ${pack.title}`),
      h("p", { class: "pack-summary" }, pack.summary),
      h(
        "div",
        { class: "pack-columns" },
        h(
          "section",
          {},
          h("h5", {}, "학습 목표"),
          h("ul", { class: "plain-list" }, ...pack.objectives.map((o) => h("li", {}, o))),
        ),
        h(
          "section",
          {},
          h("h5", {}, "평가 연결"),
          h("p", { class: "pack-assessment" }, pack.assessment),
        ),
      ),
      h(
        "table",
        { class: "guide-table pack-flow-table" },
        h(
          "thead",
          {},
          h("tr", {}, h("th", { scope: "col" }, "시간"), h("th", { scope: "col" }, "단계"), h("th", { scope: "col" }, "활동"), h("th", { scope: "col" }, "팁")),
        ),
        h(
          "tbody",
          {},
          ...pack.flow.map((step) =>
            h(
              "tr",
              {},
              h("td", { class: "guide-minutes" }, `${step.minutes}분`),
              h("th", { scope: "row" }, step.stage),
              h("td", {}, step.activity),
              h("td", {}, step.tip),
            ),
          ),
        ),
      ),
    );
  }

  const packTabs = h(
    "div",
    { class: "pack-tabs", role: "group", "aria-label": "학년·교과별 수업 팩 선택" },
    ...LESSON_PACKS.map((pack) => {
      const button = h(
        "button",
        {
          type: "button",
          class: "pack-tab",
          "data-pack-id": pack.id,
          "aria-pressed": "false",
          onclick: () => renderPack(pack.id),
        },
        h("strong", {}, pack.subject),
        h("small", {}, pack.grade),
      ) as HTMLButtonElement;
      packButtons.set(pack.id, button);
      return button;
    }),
  );

  const packSection = h(
    "section",
    { class: "guide-pack-section", "aria-labelledby": "guide-packs-title" },
    h("h3", { id: "guide-packs-title" }, "학년·교과별 40분 수업 팩"),
    h("p", { class: "field-hint" }, "기본 40분 흐름을 바탕으로 국어·미술·음악·연극·창체 수업에 맞춰 활동과 평가를 바꾼 4가지 수업안이에요."),
    packTabs,
    packDetail,
  );

  /* ── 루브릭 미리보기 ── */
  const rubricPreview = h(
    "section",
    { class: "guide-rubric-section", "aria-labelledby": "guide-rubric-title" },
    h("h3", { id: "guide-rubric-title" }, "평가 루브릭 · 모둠 관찰표"),
    h(
      "p",
      { class: "field-hint" },
      "루브릭은 4단계 5개 기준이에요. 인쇄 버튼으로 A4 루브릭 표와 모둠 관찰표를 만들 수 있어요. 관찰표 항목:",
    ),
    h("ul", { class: "plain-list compact-list" }, ...OBSERVATION_CHECKLIST.slice(0, 3).map((item) => h("li", {}, item)), h("li", {}, "…나머지 항목은 인쇄 자료에 모두 들어 있어요.")),
    h(
      "div",
      { class: "rubric-preview-wrap" },
      h(
        "table",
        { class: "guide-table rubric-preview-table" },
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "기준"), ...RUBRIC.scale.map((label) => h("th", { scope: "col" }, label)))),
        h(
          "tbody",
          {},
          ...RUBRIC.criteria.map((criterion) =>
            h("tr", {}, h("th", { scope: "row" }, criterion.name), ...criterion.levels.map((desc) => h("td", {}, desc))),
          ),
        ),
      ),
    ),
  );

  const content = h(
    "div",
    { class: "guide" },
    h("p", { class: "guide-lead" }, CLASS_GUIDE.lead),
    h(
      "div",
      { class: "guide-columns" },
      h(
        "section",
        { "aria-labelledby": "guide-objectives" },
        h("h3", { id: "guide-objectives" }, "수업 목표"),
        h("ul", { class: "plain-list" }, ...CLASS_GUIDE.objectives.map((item) => h("li", {}, item))),
      ),
      h(
        "section",
        { "aria-labelledby": "guide-materials" },
        h("h3", { id: "guide-materials" }, "준비물"),
        h("ul", { class: "plain-list" }, ...CLASS_GUIDE.materials.map((item) => h("li", {}, item))),
      ),
    ),
    h("section", { "aria-labelledby": "guide-flow" }, h("h3", { id: "guide-flow" }, "40분 수업 흐름"), flowTable),
    packSection,
    h(
      "div",
      { class: "guide-columns" },
      h(
        "section",
        { "aria-labelledby": "guide-questions" },
        h("h3", { id: "guide-questions" }, "감상하며 나눌 질문"),
        h("ul", { class: "plain-list" }, ...CLASS_GUIDE.questions.map((q) => h("li", {}, q))),
      ),
      h(
        "section",
        { "aria-labelledby": "guide-safety" },
        h("h3", { id: "guide-safety" }, "개인정보·안전 안내"),
        h("ul", { class: "plain-list" }, ...CLASS_GUIDE.safety.map((s) => h("li", {}, s))),
      ),
    ),
    rubricPreview,
    h(
      "p",
      { class: "guide-print-note" },
      "인쇄 창에서 ‘PDF로 저장’을 고르면 PDF 파일로도 남길 수 있어요. 종이 도안(기본 인형 8종), 스토리보드 4칸, 루브릭·관찰표, English Quick Start & Storyboard를 인쇄할 수 있습니다.",
    ),
  );

  const patternBtn = h(
    "button",
    { type: "button", id: "guide-print-patterns", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintPatterns() },
    icon("printer", 16),
    "종이 도안",
  );
  const storyboardBtn = h(
    "button",
    { type: "button", id: "guide-print-storyboard", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintStoryboard() },
    icon("note", 16),
    "스토리보드 4칸",
  );
  const rubricBtn = h(
    "button",
    { type: "button", id: "guide-print-rubric", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintRubric() },
    icon("star", 16),
    "루브릭·관찰표",
  );
  const englishBtn = h(
    "button",
    { type: "button", id: "guide-print-english", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintEnglish() },
    icon("book", 16),
    "English Kit",
  );
  const closeBtn = h("button", { type: "button", class: "btn btn-primary btn-sm", onclick: () => handle?.close() }, "닫기");

  handle = openDialog({
    title: "교사용 수업 가이드",
    subtitle: "40분 한 차시 · 수업 팩 4종 · 루브릭 · 인쇄 자료",
    size: "xl",
    content,
    footer: [storyboardBtn, patternBtn, rubricBtn, englishBtn, closeBtn],
    className: "guide-dialog",
  });
  void handle;

  // 처음에는 국어 수업 팩을 펼쳐 둔다.
  renderPack(LESSON_PACKS[0].id);
}
