import { EditorStore, type EditorEvent } from "../app/store";
import {
  BACKGROUND_LABELS,
  BACKGROUND_TONES,
  BGM_KINDS,
  BGM_LABELS,
  CAMERA_MAX_ZOOM,
  CAMERA_MIN_ZOOM,
  INTRO_KINDS,
  INTRO_LABELS,
  OUTRO_KINDS,
  OUTRO_LABELS,
  STAGE_H,
  STAGE_W,
  type BackgroundTone,
  type BgmKind,
  type IntroKind,
  type OutroKind,
} from "../domain/types";
import { clear, h, makeSectionsCollapsible, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type DirectionPanelActions = {
  announce: (message: string) => void;
  /** 합성 BGM 미리듣기 */
  previewBgm: (kind: BgmKind) => void;
  /** 0초부터 공연 재생 (연출 미리보기) */
  playFromStart: () => void;
};

/**
 * 연출 인스펙터: 배경 톤, 오프닝·엔딩·페이드, 합성 BGM, 카메라 프레이밍.
 * 모든 변경은 실행 취소 한 단계로 되돌릴 수 있다.
 */
export class DirectionPanel {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: DirectionPanelActions;
  private unsubscribe: () => void;

  constructor(container: HTMLElement, store: EditorStore, actions: DirectionPanelActions) {
    this.container = container;
    this.store = store;
    this.actions = actions;
    this.unsubscribe = store.subscribe(this.onStoreEvent);
    this.refresh();
  }

  destroy(): void {
    this.unsubscribe();
    clear(this.container);
  }

  private onStoreEvent = (event: EditorEvent): void => {
    if (event.type === "project" && (event.reason === "settings" || event.reason === "history" || event.reason === "props")) {
      this.refresh();
    }
  };

  refresh(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      this.container.appendChild(this.build());
      makeSectionsCollapsible(this.container);
    });
  }

  private build(): HTMLElement {
    const store = this.store;
    const project = store.project;

    /* ── 1. 배경 톤 ── */
    const backgroundSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "direction-bg-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "direction-bg-title" }, "배경 톤"),
        h("span", { class: "count-badge" }, `${BACKGROUND_TONES.length}종`),
      ),
      h(
        "div",
        { class: "pill-grid direction-bg-grid", role: "group", "aria-label": "배경 톤 고르기" },
        ...BACKGROUND_TONES.map((tone: BackgroundTone) =>
          h(
            "button",
            {
              type: "button",
              class: `pill-btn direction-bg-btn${project.background === tone ? " is-pressed" : ""}`,
              "data-bg-tone": tone,
              "aria-pressed": project.background === tone ? "true" : "false",
              onclick: () => {
                if (store.setBackground(tone)) {
                  this.actions.announce(`배경을 ‘${BACKGROUND_LABELS[tone]}’(으)로 바꿨어요.`);
                }
              },
            },
            h("span", { class: `tone-dot bg-swatch bg-${tone}`, "aria-hidden": "true" }),
            BACKGROUND_LABELS[tone],
          ),
        ),
      ),
    );

    /* ── 2. 오프닝·엔딩·페이드 ── */
    const introSelect = h(
      "select",
      {
        id: "direction-intro-select",
        class: "select",
        onchange: (event: Event) => {
          const value = (event.target as HTMLSelectElement).value as IntroKind;
          if (store.setShowOption({ intro: value })) {
            this.actions.announce(`오프닝을 ‘${INTRO_LABELS[value]}’(으)로 바꿨어요.`);
          }
        },
      },
      ...INTRO_KINDS.map((kind) => h("option", { value: kind, selected: project.intro === kind }, INTRO_LABELS[kind])),
    );
    const outroSelect = h(
      "select",
      {
        id: "direction-outro-select",
        class: "select",
        onchange: (event: Event) => {
          const value = (event.target as HTMLSelectElement).value as OutroKind;
          if (store.setShowOption({ outro: value })) {
            this.actions.announce(`엔딩을 ‘${OUTRO_LABELS[value]}’(으)로 바꿨어요.`);
          }
        },
      },
      ...OUTRO_KINDS.map((kind) => h("option", { value: kind, selected: project.outro === kind }, OUTRO_LABELS[kind])),
    );
    const fadeCheckbox = h("input", {
      type: "checkbox",
      id: "direction-fade",
      checked: project.fadeEdges,
      onchange: (event: Event) => {
        const checked = (event.target as HTMLInputElement).checked;
        store.setShowOption({ fadeEdges: checked });
        this.actions.announce(checked ? "앞뒤에 암전 페이드를 넣었어요." : "암전 페이드를 뺐어요.");
      },
    });

    const showSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "direction-show-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "direction-show-title" }, "오프닝·엔딩"),
        h("span", { class: "count-badge" }, "장면 연출"),
      ),
      h(
        "div",
        { class: "field-grid two" },
        h(
          "div",
          { class: "field-col" },
          h("label", { class: "field-label small", for: "direction-intro-select" }, "오프닝"),
          introSelect,
        ),
        h(
          "div",
          { class: "field-col" },
          h("label", { class: "field-label small", for: "direction-outro-select" }, "엔딩"),
          outroSelect,
        ),
      ),
      h(
        "label",
        { class: "field-check compact direction-check", for: "direction-fade" },
        fadeCheckbox,
        h("span", { class: "field-label inline" }, "가장자리 페이드 (암전 전환)"),
      ),
      h(
        "button",
        {
          type: "button",
          id: "btn-direction-play",
          class: "btn btn-ghost btn-sm",
          title: "0초부터 재생해 오프닝·엔딩 연출을 확인합니다",
          onclick: () => this.actions.playFromStart(),
        },
        icon("play", 15),
        "0초부터 연출 미리보기",
      ),
      h(
        "p",
        { class: "panel-note compact" },
        "오프닝·엔딩은 공연 길이의 15% 안팎(최대 1.8초)을 덮어요. 편집 중에는 장면이 가려지지 않도록 숨기고, ‘0초부터 연출 미리보기’·상영·녹화에서 실제 모습을 보여 줘요.",
      ),
    );

    /* ── 3. 합성 BGM ── */
    const bgmSelect = h(
      "select",
      {
        id: "direction-bgm-select",
        class: "select",
        onchange: (event: Event) => {
          const value = (event.target as HTMLSelectElement).value as BgmKind;
          if (store.setShowOption({ bgm: value })) {
            this.actions.announce(value === "none" ? "배경 음악을 껐어요." : `배경 음악을 ‘${BGM_LABELS[value]}’(으)로 바꿨어요.`);
          }
        },
      },
      ...BGM_KINDS.map((kind) => h("option", { value: kind, selected: project.bgm === kind }, BGM_LABELS[kind])),
    );
    const bgmSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "direction-bgm-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "direction-bgm-title" }, "배경 음악 (BGM)"),
        h("span", { class: "count-badge" }, "직접 합성"),
      ),
      h(
        "div",
        { class: "direction-row" },
        h("label", { class: "sr-only", for: "direction-bgm-select" }, "배경 음악 고르기"),
        bgmSelect,
        h(
          "button",
          {
            type: "button",
            id: "btn-bgm-preview",
            class: `btn btn-ghost btn-xs${project.bgm !== "none" ? "" : " is-muted"}`,
            title: "배경 음악을 6초 미리듣기",
            "aria-label": "배경 음악 6초 미리듣기",
            onclick: () => {
              if (project.bgm === "none") {
                this.actions.announce("먼저 배경 음악을 고르세요.");
                return;
              }
              this.actions.previewBgm(project.bgm);
            },
          },
          icon("play", 13),
          "미리듣기",
        ),
      ),
      h(
        "p",
        { class: "panel-note compact" },
        "외부 음원 없이 브라우저에서 가락을 합성해요. ‘무음’ 공연에서는 재생되지 않고, 공연 재생·녹화·정밀 렌더에 효과음·내레이션과 함께 섞여요.",
      ),
    );

    /* ── 4. 카메라 ── */
    const cam = project.camera ?? { zoom: 1, x: STAGE_W / 2, y: STAGE_H / 2 };
    const zoomValue = h("output", { class: "range-value", id: "camera-zoom-value", for: "camera-zoom" }, `${Math.round(cam.zoom * 100)}%`);
    const zoomRange = h("input", {
      type: "range",
      id: "camera-zoom",
      class: "range-input",
      min: String(Math.round(CAMERA_MIN_ZOOM * 100)),
      max: String(Math.round(CAMERA_MAX_ZOOM * 100)),
      step: "5",
      value: String(Math.round(cam.zoom * 100)),
      "aria-label": "카메라 줌 (%)",
      oninput: (event: Event) => {
        zoomValue.textContent = `${(event.target as HTMLInputElement).value}%`;
      },
      onchange: (event: Event) => {
        const zoom = Number((event.target as HTMLInputElement).value) / 100;
        if (store.setCamera({ zoom })) this.actions.announce(`카메라 줌 ${Math.round(zoom * 100)}%`);
      },
    });
    const camXValue = h("output", { class: "range-value", id: "camera-x-value", for: "camera-x" }, `${Math.round(cam.x)}`);
    const camXRange = h("input", {
      type: "range",
      id: "camera-x",
      class: "range-input",
      min: "0",
      max: String(STAGE_W),
      step: "10",
      value: String(Math.round(cam.x)),
      "aria-label": "카메라 가로 중심",
      oninput: (event: Event) => {
        camXValue.textContent = `${(event.target as HTMLInputElement).value}`;
      },
      onchange: (event: Event) => {
        const x = Number((event.target as HTMLInputElement).value);
        if (store.setCamera({ x })) this.actions.announce(`카메라 가로 중심 ${Math.round(x)}`);
      },
    });
    const camYValue = h("output", { class: "range-value", id: "camera-y-value", for: "camera-y" }, `${Math.round(cam.y)}`);
    const camYRange = h("input", {
      type: "range",
      id: "camera-y",
      class: "range-input",
      min: "0",
      max: String(STAGE_H),
      step: "10",
      value: String(Math.round(cam.y)),
      "aria-label": "카메라 세로 중심",
      oninput: (event: Event) => {
        camYValue.textContent = `${(event.target as HTMLInputElement).value}`;
      },
      onchange: (event: Event) => {
        const y = Number((event.target as HTMLInputElement).value);
        if (store.setCamera({ y })) this.actions.announce(`카메라 세로 중심 ${Math.round(y)}`);
      },
    });
    const cameraSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "direction-camera-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "direction-camera-title" }, "카메라 프레이밍"),
        h("span", { class: "count-badge" }, `${Math.round(cam.zoom * 100)}%`),
      ),
      h(
        "div",
        { class: "field-group" },
        h("label", { class: "field-label small", for: "camera-zoom" }, "줌 (100~180%)"),
        h("div", { class: "range-row" }, zoomRange, zoomValue),
      ),
      h(
        "div",
        { class: "field-grid two" },
        h(
          "div",
          { class: "field-col" },
          h("label", { class: "field-label small", for: "camera-x" }, "가로 중심 (X)"),
          h("div", { class: "range-row" }, camXRange, camXValue),
        ),
        h(
          "div",
          { class: "field-col" },
          h("label", { class: "field-label small", for: "camera-y" }, "세로 중심 (Y)"),
          h("div", { class: "range-row" }, camYRange, camYValue),
        ),
      ),
      h(
        "button",
        {
          type: "button",
          id: "btn-camera-reset",
          class: "btn btn-ghost btn-sm",
          onclick: () => {
            if (store.setCamera({ zoom: 1, x: STAGE_W / 2, y: STAGE_H / 2 })) {
              this.actions.announce("카메라를 가운데·100%로 되돌렸어요.");
            }
          },
        },
        icon("undo", 15),
        "카메라 되돌리기 (100% · 가운데)",
      ),
      h(
        "p",
        { class: "panel-note compact" },
        "무대 전체를 확대하고 보여 줄 부분을 정해요. 자막은 화면 크기 그대로 유지되고, 편집 화면에서도 카메라가 적용된 모습을 보며 조절할 수 있어요.",
      ),
    );

    return h("div", { class: "panel-stack" }, backgroundSection, showSection, bgmSection, cameraSection);
  }
}
