import { CLASS_GUIDE } from "../data/guide";
import { h } from "./dom";
import { openDialog } from "./dialogs";
import { icon } from "./icons";

export type GuideDialogOptions = {
  onPrintPatterns: () => void;
  onPrintStoryboard: () => void;
};

/** 교사용 40분 수업 가이드 + 인쇄 버튼 모달 */
export function openGuideDialog(opts: GuideDialogOptions): void {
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
      h("tr", {}, h("td", { class: "guide-minutes" }, `${CLASS_GUIDE.totalMinutes}분`), h("th", { scope: "row" }, "합계"), h("td", { colspan: "2" }, "스토리보드 → 인형 조립 → 포즈 연습 → 자막·효과음·녹화 → 감상")),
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
    h(
      "p",
      { class: "guide-print-note" },
      "인쇄 창에서 ‘PDF로 저장’을 고르면 PDF 파일로도 남길 수 있어요. 종이 도안은 기본 인형 4종(사람·토끼·새·나무)이고, 스토리보드는 네 칸으로 된 A4 한 장입니다.",
    ),
  );

  const patternBtn = h(
    "button",
    { type: "button", class: "btn btn-primary", onclick: () => opts.onPrintPatterns() },
    icon("printer", 18),
    "종이 도안 인쇄·PDF 저장",
  );
  const storyboardBtn = h(
    "button",
    { type: "button", class: "btn btn-ghost", onclick: () => opts.onPrintStoryboard() },
    icon("note", 18),
    "스토리보드 4칸 인쇄",
  );
  const closeBtn = h("button", { type: "button", class: "btn btn-ghost", onclick: () => handle.close() }, "닫기");

  const handle = openDialog({
    title: "교사용 수업 가이드",
    subtitle: "40분 한 차시 · 그림자 인형극 한 편 완성",
    size: "xl",
    content,
    footer: [storyboardBtn, patternBtn, closeBtn],
    className: "guide-dialog",
  });
  void handle;
}
