import { CLASS_GUIDE, LESSON_PACKS, OBSERVATION_CHECKLIST, RUBRIC } from "../data/guide";
import {
  OBSERVATION_RATINGS,
  OBSERVATION_RATING_LABELS,
  emptyObservation,
  loadObservation,
  saveObservation,
  type ObservationEntry,
  type ObservationRating,
} from "../data/assessment";
import { TEMPLATE_DEFS, type TemplateId } from "../data/templates";
import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";
import { icon } from "./icons";

export type GuideDialogOptions = {
  onPrintPatterns: () => void;
  onPrintStoryboard: () => void;
  onPrintRubric: (assessment?: ObservationEntry) => void;
  onPrintEnglish: () => void;
  onPrintFeedback?: () => void;
  /** 수업 팩의 추천 템플릿으로 새 공연을 만들어 편집기로 이동. 성공하면 true */
  onStartTemplate?: (id: TemplateId) => Promise<boolean> | boolean;
  /** 교사용 5분 둘러보기 열기 */
  onOpenTour?: () => void;
};

/** 교사용 40분 수업 가이드 + 학년·교과별 수업 팩 + 관찰표 작성·저장 + 루브릭 + 인쇄 버튼 모달 */
export function openGuideDialog(opts: GuideDialogOptions): void {
  let handle: DialogHandle | null = null;
  let templateError: HTMLElement | null = null;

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
    const templateDef = TEMPLATE_DEFS.find((t) => t.id === pack.templateId);
    const standardList = pack.standards.length > 0
      ? h(
          "ul",
          { class: "plain-list compact-list pack-standards" },
          ...pack.standards.map((std) =>
            h("li", {}, h("strong", { class: "standard-code" }, `[${std.code}]`), ` ${std.text}`),
          ),
        )
      : h("p", { class: "pack-assessment" }, pack.standardsNote ?? "학교 교육과정에 맞춰 평가 기준을 정해요.");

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
        "section",
        { class: "pack-standards-block", "aria-label": "2022 개정 교육과정 연계" },
        h("h5", {}, "2022 개정 교육과정 연계 (교육부 고시, NCIC)"),
        standardList,
      ),
      pack.templateId && templateDef && opts.onStartTemplate
        ? h(
            "div",
            { class: "pack-follow" },
            h("p", { class: "pack-follow-text" }, h("strong", {}, "따라 만들기: "), pack.followAlong),
            h(
              "button",
              {
                type: "button",
                id: "pack-start-template",
                class: "btn btn-primary btn-sm",
                "data-template-id": pack.templateId,
                onclick: async () => {
                  if (!opts.onStartTemplate) return;
                  try {
                    const ok = await opts.onStartTemplate(pack.templateId);
                    if (ok) handle?.close();
                  } catch {
                    if (templateError) {
                      templateError.textContent = "템플릿 공연을 만들지 못했어요. 홈 화면의 안내를 확인해 주세요.";
                      templateError.hidden = false;
                    }
                  }
                },
              },
              icon("play", 15),
              `‘${templateDef.title}’ 템플릿으로 시작`,
            ),
          )
        : "",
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

  templateError = h("p", { class: "field-error", role: "alert", hidden: true });

  const packSection = h(
    "section",
    { class: "guide-pack-section", "aria-labelledby": "guide-packs-title" },
    h("h3", { id: "guide-packs-title" }, "학년·교과별 40분 수업 팩"),
    h("p", { class: "field-hint" }, "기본 40분 흐름을 바탕으로 국어·미술·음악·연극 수업에 맞춰 활동과 평가를 바꾼 4가지 수업안이에요. 수업에 맞는 템플릿으로 바로 따라 만들 수도 있어요."),
    packTabs,
    packDetail,
    templateError,
  );

  /* ── 모둠 관찰표 작성 (로컬 저장) ── */
  let entry: ObservationEntry = loadObservation();
  const obsStatus = h("p", { class: "obs-status", id: "obs-status", role: "status", "aria-live": "polite" }, "작성 내용은 이 기기에만 저장돼요.");
  const obsFormHost = h("div", { class: "obs-form-host" });

  function persistObservation(): void {
    entry = saveObservation(entry);
    obsStatus.textContent = `저장됨 · ${new Date(entry.updatedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} · 이 기기에만 저장돼요.`;
  }

  function renderObservationForm(): void {
    const textInput = (id: string, label: string, key: "groupName" | "date" | "observer", placeholder: string) => {
      const input = h("input", {
        type: "text",
        id,
        class: "text-input",
        value: entry[key],
        placeholder,
        maxlength: "30",
        autocomplete: "off",
        oninput: (event: Event) => {
          entry[key] = (event.target as HTMLInputElement).value;
          persistObservation();
        },
      });
      return h("div", { class: "field-col" }, h("label", { class: "field-label small", for: id }, label), input);
    };
    const rows = OBSERVATION_CHECKLIST.map((item, index) => {
      const radios = OBSERVATION_RATINGS.map((rating) =>
        h(
          "label",
          { class: "obs-radio" },
          h("input", {
            type: "radio",
            name: `obs-rate-${index}`,
            value: rating,
            checked: entry.ratings[index] === rating,
            "aria-label": `${index + 1}번 항목 ${OBSERVATION_RATING_LABELS[rating]}`,
            onchange: () => {
              entry.ratings[index] = rating as ObservationRating;
              persistObservation();
            },
          }),
          h("span", {}, OBSERVATION_RATING_LABELS[rating]),
        ),
      );
      const memo = h("input", {
        type: "text",
        class: "text-input obs-memo-input",
        value: entry.memo[index] ?? "",
        maxlength: "80",
        placeholder: "한 줄 메모 (선택)",
        "aria-label": `${index + 1}번 항목 메모`,
        oninput: (event: Event) => {
          const value = (event.target as HTMLInputElement).value;
          if (value.trim().length > 0) entry.memo[index] = value;
          else delete entry.memo[index];
          persistObservation();
        },
      });
      return h(
        "div",
        { class: "obs-row" },
        h("span", { class: "obs-item" }, item),
        h("div", { class: "obs-radios", role: "radiogroup", "aria-label": `${index + 1}번 항목 평가` }, ...radios),
        memo,
      );
    });
    obsFormHost.replaceChildren(
      h(
        "div",
        { class: "obs-meta-grid" },
        textInput("obs-group", "모둠 이름", "groupName", "예: 달빛 모둠"),
        textInput("obs-date", "관찰 날짜", "date", "예: 12월 29일"),
        textInput("obs-observer", "관찰자", "observer", "예: 선생님"),
      ),
      h("div", { class: "obs-rows" }, ...rows),
      h(
        "div",
        { class: "obs-actions" },
        h(
          "button",
          {
            type: "button",
            id: "obs-print-btn",
            class: "btn btn-ghost btn-xs",
            onclick: () => {
              persistObservation();
              opts.onPrintRubric(entry);
            },
          },
          icon("printer", 14),
          "작성 내용으로 관찰표 인쇄",
        ),
        h(
          "button",
          {
            type: "button",
            id: "obs-reset-btn",
            class: "btn btn-ghost btn-xs",
            onclick: () => {
              entry = saveObservation(emptyObservation());
              obsStatus.textContent = "관찰표를 비웠어요. 새 모둠을 관찰할 준비가 됐어요.";
              renderObservationForm();
            },
          },
          icon("undo", 14),
          "관찰표 비우기",
        ),
      ),
    );
  }

  const observationSection = h(
    "section",
    { class: "guide-observe-section", "aria-labelledby": "guide-observe-title" },
    h("h3", { id: "guide-observe-title" }, "모둠 활동 관찰표 작성"),
    h(
      "p",
      { class: "field-hint" },
      "활동 중에 관찰한 내용을 여기서 바로 체크해 두면 이 기기에 저장되고, ‘작성 내용으로 관찰표 인쇄’로 그대로 인쇄할 수 있어요. 항목:",
    ),
    obsStatus,
    obsFormHost,
  );
  renderObservationForm();

  /* ── 루브릭 미리보기 ── */
  const rubricPreview = h(
    "section",
    { class: "guide-rubric-section", "aria-labelledby": "guide-rubric-title" },
    h("h3", { id: "guide-rubric-title" }, "평가 루브릭 (4단계 · 5개 기준)"),
    h("p", { class: "field-hint" }, "기준마다 ‘아직 / 보통 / 잘함 / 탁월’ 중 가장 잘 설명하는 칸을 골라 피드백해요. 아래 표는 인쇄 자료와 같은 내용이에요."),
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

  const tourBtn = opts.onOpenTour
    ? h(
        "button",
        {
          type: "button",
          id: "guide-teacher-tour",
          class: "btn btn-ghost btn-sm guide-tour-btn",
          onclick: () => {
            handle?.close();
            opts.onOpenTour?.();
          },
        },
        icon("spark", 16),
        "교사용 5분 둘러보기",
      )
    : null;

  const content = h(
    "div",
    { class: "guide" },
    h(
      "div",
      { class: "guide-topline" },
      h("p", { class: "guide-lead" }, CLASS_GUIDE.lead),
      tourBtn,
    ),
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
    observationSection,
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
      "인쇄 창에서 ‘PDF로 저장’을 고르면 PDF 파일로도 남길 수 있어요. 종이 도안(기본 인형 8종), 스토리보드 4칸, 루브릭·관찰표, 피드백 슬립, English Kit(Quick Start·Storyboard·Sentence Frames)를 인쇄할 수 있습니다.",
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
    { type: "button", id: "guide-print-rubric", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintRubric(entry) },
    icon("star", 16),
    "루브릭·관찰표",
  );
  const feedbackBtn = opts.onPrintFeedback
    ? h(
        "button",
        { type: "button", id: "guide-print-feedback", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintFeedback?.() },
        icon("note", 16),
        "피드백 슬립",
      )
    : null;
  const englishBtn = h(
    "button",
    { type: "button", id: "guide-print-english", class: "btn btn-ghost btn-sm", onclick: () => opts.onPrintEnglish() },
    icon("book", 16),
    "English Kit",
  );
  const closeBtn = h("button", { type: "button", class: "btn btn-primary btn-sm", onclick: () => handle?.close() }, "닫기");

  handle = openDialog({
    title: "교사용 수업 가이드",
    subtitle: "40분 한 차시 · 수업 팩 4종 · 관찰표 작성 · 루브릭 · 인쇄 자료",
    size: "xl",
    content,
    footer: [storyboardBtn, patternBtn, rubricBtn, feedbackBtn, englishBtn, closeBtn].filter(Boolean) as HTMLElement[],
    className: "guide-dialog",
  });
  void handle;

  // 처음에는 국어 수업 팩을 펼쳐 둔다.
  renderPack(LESSON_PACKS[0].id);
}
