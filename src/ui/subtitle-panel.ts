import { EditorStore, EditorEvent } from "../app/store";
import { charLength, roundTime } from "../domain/math";
import {
  validateSubtitleCue,
  type SubtitleCueDraft,
  type SubtitleField,
} from "../domain/subtitles";
import {
  MAX_SPEAKER_CHARS,
  MAX_SUBTITLES,
  MAX_SUBTITLE_CHARS,
  type Settings,
  type SubtitleCue,
  type SubtitleStyle,
} from "../domain/types";
import { clear, errorMessage, h, makeSectionsCollapsible, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type SubtitlePanelActions = {
  getSettings: () => Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  announce: (message: string) => void;
};

type ErrorTargets = {
  startSec: HTMLInputElement;
  endSec: HTMLInputElement;
  text: HTMLInputElement;
  speaker: HTMLInputElement;
  position: HTMLSelectElement;
};

function padTimeLabel(sec: number): string {
  return sec.toFixed(1);
}

function setFieldError(
  errorEl: HTMLElement | null,
  message: string,
  targets?: Partial<ErrorTargets>,
  field?: SubtitleField,
) {
  if (errorEl) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }
  if (targets) {
    for (const el of Object.values(targets)) {
      if (el) el.removeAttribute("aria-invalid");
    }
  }
  const target = field && targets ? targets[field as keyof ErrorTargets] : undefined;
  if (target) {
    target.setAttribute("aria-invalid", "true");
    target.focus();
  }
  return target ?? null;
}

function clearFieldError(errorEl: HTMLElement | null, targets?: Partial<ErrorTargets>) {
  if (errorEl && !errorEl.hidden) {
    errorEl.hidden = true;
    errorEl.textContent = "";
  }
  if (targets) {
    for (const el of Object.values(targets)) el?.removeAttribute("aria-invalid");
  }
}

/**
 * 자막 인스펙터: 스타일·배경 농도, 추가 폼, 목록(전체 대사)·인라인 수정·삭제.
 * 재생 중에는 목록을 다시 그리지 않고 ‘지금 재생 중’ 표시만 갱신한다.
 */
export class SubtitlePanel {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: SubtitlePanelActions;
  private unsubscribe: () => void;

  constructor(container: HTMLElement, store: EditorStore, actions: SubtitlePanelActions) {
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
    if (event.type === "time") {
      this.updateActive(event.timeSec);
    } else if (event.type === "project") {
      if (event.reason === "subtitles" || event.reason === "settings" || event.reason === "history") {
        this.refresh();
      }
    }
  };

  refresh(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      this.container.appendChild(this.build());
      makeSectionsCollapsible(this.container);
    });
    this.updateActive(this.store.currentTime);
  }

  private updateActive(timeSec: number): void {
    for (const item of this.container.querySelectorAll<HTMLElement>(".cue-item")) {
      const id = item.dataset.cueId;
      const cue = this.store.project.subtitles.find((c) => c.id === id);
      const active = Boolean(cue && timeSec >= cue.startSec && timeSec < cue.endSec);
      item.classList.toggle("is-active", active);
      if (active) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
      const nowTag = item.querySelector<HTMLElement>(".cue-now");
      if (nowTag) nowTag.hidden = !active;
    }
  }

  private build(): HTMLElement {
    const store = this.store;
    const project = store.project;
    const settings = this.actions.getSettings();
    const duration = project.durationSec;
    const subtitles = project.subtitles;

    /* ── 스타일 설정 ── */
    const styleRadio = (value: SubtitleStyle, label: string, id: string, checked: boolean) =>
      h(
        "label",
        { class: `seg-option${checked ? " is-checked" : ""}` },
        h("input", {
          type: "radio",
          id,
          name: "subtitle-style",
          value,
          checked,
          onchange: () => {
            this.actions.updateSettings({ subtitleStyle: value });
            this.actions.announce(`자막 스타일을 ${label}(으)로 바꿨어요.`);
          },
        }),
        h("span", {}, label),
      );

    const opacityValue = Math.round(settings.subtitleBgOpacity * 100);
    const opacityOutput = h("output", { class: "range-value", id: "subtitle-bg-value", for: "subtitle-bg-opacity" }, `${opacityValue}%`);
    const opacityRange = h("input", {
      type: "range",
      id: "subtitle-bg-opacity",
      class: "range-input",
      min: "80",
      max: "100",
      step: "2",
      value: String(opacityValue),
      "aria-describedby": "subtitle-bg-hint",
      oninput: (event: Event) => {
        opacityOutput.textContent = `${(event.target as HTMLInputElement).value}%`;
      },
      onchange: (event: Event) => {
        const percent = Number((event.target as HTMLInputElement).value);
        this.actions.updateSettings({ subtitleBgOpacity: Math.min(1, Math.max(0.8, percent / 100)) });
        this.actions.announce(`자막 배경 농도를 ${percent}%로 바꿨어요.`);
      },
    });

    const styleSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "subtitle-style-title" },
      h("div", { class: "panel-section-head" }, h("h3", { id: "subtitle-style-title" }, "자막 스타일")),
      h(
        "fieldset",
        { class: "style-fieldset" },
        h("legend", { class: "sr-only" }, "자막 글씨 크기"),
        styleRadio("basic", "기본 (26px)", "subtitle-style-basic", settings.subtitleStyle === "basic"),
        styleRadio("large", "큰 글씨 (36px)", "subtitle-style-large", settings.subtitleStyle === "large"),
      ),
      h(
        "div",
        { class: "range-field" },
        h("label", { class: "field-label small", for: "subtitle-bg-opacity" }, "자막 배경 농도"),
        h("div", { class: "range-row" }, opacityRange, opacityOutput),
      ),
      h(
        "p",
        { class: "field-hint", id: "subtitle-bg-hint" },
        "흰 글씨가 잘 읽히도록 배경 농도는 80~100%에서 조절해요. 스타일과 농도는 포스터·영상 녹화에도 적용됩니다.",
      ),
    );

    /* ── 추가 폼 ── */
    const defaultStart = Math.min(Math.max(0, Math.floor(store.currentTime * 10) / 10), Math.max(0, duration - 0.1));
    const defaultEnd = Math.min(duration, Math.round((defaultStart + 3) * 10) / 10);
    const addError = h("p", { id: "subtitle-form-error", class: "field-error", role: "alert", hidden: true });
    let addTargets: ErrorTargets | null = null;

    let addSection: HTMLElement;
    if (subtitles.length >= MAX_SUBTITLES) {
      addSection = h(
        "section",
        { class: "panel-section", "aria-labelledby": "subtitle-add-title" },
        h(
          "div",
          { class: "panel-section-head" },
          h("h3", { id: "subtitle-add-title" }, "자막 추가"),
          h("span", { class: "count-badge" }, `${subtitles.length} / ${MAX_SUBTITLES}`),
        ),
        h(
          "p",
          { class: "panel-note" },
          "자막은 최대 6개까지 넣을 수 있어요. 아래 목록에서 하나를 삭제한 뒤 다시 추가해 주세요.",
        ),
      );
    } else {
      const startInput = h("input", {
        type: "number",
        id: "subtitle-start",
        class: "num-input",
        min: "0",
        max: String(duration),
        step: "0.1",
        value: String(defaultStart),
        "aria-describedby": "subtitle-form-error",
      });
      const endInput = h("input", {
        type: "number",
        id: "subtitle-end",
        class: "num-input",
        min: "0",
        max: String(duration),
        step: "0.1",
        value: String(defaultEnd),
        "aria-describedby": "subtitle-form-error",
      });
      const textInput = h("input", {
        type: "text",
        id: "subtitle-text",
        class: "text-input",
        placeholder: "대사를 입력하세요 (60자 이내, 줄바꿈 없이)",
        autocomplete: "off",
        "aria-describedby": "subtitle-text-count subtitle-form-error",
      }) as HTMLInputElement;
      const speakerInput = h("input", {
        type: "text",
        id: "subtitle-speaker",
        class: "text-input",
        placeholder: "선택 · 예: 나레이션",
        autocomplete: "off",
        "aria-describedby": "subtitle-form-error",
      }) as HTMLInputElement;
      const positionSelect = h(
        "select",
        { id: "subtitle-position", class: "select", "aria-describedby": "subtitle-form-error" },
        h("option", { value: "bottom", selected: true }, "아래"),
        h("option", { value: "top" }, "위"),
      ) as HTMLSelectElement;
      const countEl = h("span", { class: "char-count", id: "subtitle-text-count" }, `0 / ${MAX_SUBTITLE_CHARS}자`);
      addTargets = {
        startSec: startInput,
        endSec: endInput,
        text: textInput,
        speaker: speakerInput,
        position: positionSelect,
      };
      const targets = addTargets;
      textInput.addEventListener("input", () => {
        const len = charLength(textInput.value);
        countEl.textContent = `${len} / ${MAX_SUBTITLE_CHARS}자`;
        countEl.classList.toggle("is-over", len > MAX_SUBTITLE_CHARS);
        clearFieldError(addError, targets);
      });
      for (const el of [startInput, endInput, speakerInput, positionSelect]) {
        el.addEventListener("input", () => clearFieldError(addError, targets));
        el.addEventListener("change", () => clearFieldError(addError, targets));
      }
      textInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          form.requestSubmit();
        }
      });

      const form = h(
        "form",
        {
          class: "subtitle-form",
          id: "subtitle-add-form",
          novalidate: true,
          "aria-label": "자막 추가",
          onsubmit: (event: Event) => {
            event.preventDefault();
            clearFieldError(addError, targets);
            const draft: SubtitleCueDraft = {
              startSec: Number(startInput.value),
              endSec: Number(endInput.value),
              text: textInput.value,
              position: positionSelect.value === "top" ? "top" : "bottom",
              speaker: speakerInput.value,
            };
            if (startInput.value.trim() === "" || endInput.value.trim() === "") {
              const field = startInput.value.trim() === "" ? "startSec" : "endSec";
              setFieldError(
                addError,
                field === "startSec"
                  ? "자막 시작 시각을 입력해 주세요. 예: 0.5"
                  : "자막 끝 시각을 입력해 주세요. 예: 3.5",
                targets,
                field,
              );
              this.actions.announce(addError.textContent ?? "");
              return;
            }
            const result = validateSubtitleCue(draft, duration);
            if (!result.ok) {
              setFieldError(addError, result.message, targets, result.field);
              this.actions.announce(result.message);
              return;
            }
            try {
              const cue = store.addSubtitle(result.cue);
              this.actions.announce(
                `자막을 추가했어요. ${cue.startSec.toFixed(1)}초부터 ${cue.endSec.toFixed(1)}초까지 보여요.`,
              );
              // 폼은 다시 그려지므로 다음 입력을 위해 텍스트 칸으로 포커스를 옮긴다.
              window.setTimeout(() => {
                this.container.querySelector<HTMLInputElement>("#subtitle-text")?.focus({ preventScroll: true });
              }, 0);
            } catch (error) {
              const message = errorMessage(error);
              setFieldError(addError, message, targets);
              this.actions.announce(message);
            }
          },
        },
        h(
          "div",
          { class: "field-grid two" },
          h(
            "div",
            { class: "field-col" },
            h("label", { class: "field-label small", for: "subtitle-start" }, "시작 (초)"),
            startInput,
          ),
          h(
            "div",
            { class: "field-col" },
            h("label", { class: "field-label small", for: "subtitle-end" }, "끝 (초)"),
            endInput,
          ),
        ),
        h(
          "div",
          { class: "field-col" },
          h(
            "div",
            { class: "label-row" },
            h("label", { class: "field-label small", for: "subtitle-text" }, "자막 내용"),
            countEl,
          ),
          textInput,
        ),
        h(
          "div",
          { class: "field-grid two" },
          h(
            "div",
            { class: "field-col" },
            h("label", { class: "field-label small", for: "subtitle-position" }, "위치"),
            positionSelect,
          ),
          h(
            "div",
            { class: "field-col" },
            h("label", { class: "field-label small", for: "subtitle-speaker" }, `화자 (선택, ${MAX_SPEAKER_CHARS}자)`),
            speakerInput,
          ),
        ),
        addError,
        h(
          "button",
          { type: "submit", id: "subtitle-add-btn", class: "btn btn-primary btn-sm btn-block" },
          icon("plus", 16),
          "자막 추가",
        ),
      );

      addSection = h(
        "section",
        { class: "panel-section", "aria-labelledby": "subtitle-add-title" },
        h(
          "div",
          { class: "panel-section-head" },
          h("h3", { id: "subtitle-add-title" }, "자막 추가"),
          h("span", { class: "count-badge" }, `${subtitles.length} / ${MAX_SUBTITLES}`),
        ),
        h(
          "p",
          { class: "panel-note compact" },
          `현재 시각 ${store.currentTime.toFixed(1)}초를 시작으로 채워 두었어요. 자막은 재생 중 해당 구간에만 무대 아래·위에 나타납니다.`,
        ),
        form,
      );
    }

    /* ── 자막 목록 ── */
    const cueList = subtitles.length === 0
      ? h("p", { class: "panel-note" }, "아직 자막이 없어요. 위 폼에서 첫 대사를 추가해 보세요. 자막 없이도 공연은 완성됩니다.")
      : h(
          "ol",
          { class: "cue-list", "aria-label": "자막 트랙 목록" },
          ...subtitles.map((cue, index) => this.buildCueItem(cue, index, duration)),
        );

    const listSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "subtitle-list-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "subtitle-list-title" }, "자막 트랙"),
        h("span", { class: "count-badge" }, `${subtitles.length} / ${MAX_SUBTITLES}`),
      ),
      cueList,
      h(
        "p",
        { class: "panel-note compact" },
        "자막은 영상에 그대로 굽히고, 이 목록의 전체 대사는 스크린리더에서도 순서대로 읽을 수 있어요. 겹치는 자막은 최대 2개까지 함께 표시됩니다.",
      ),
    );

    return h("div", { class: "panel-stack" }, styleSection, addSection, listSection);
  }

  private buildCueItem(cue: SubtitleCue, index: number, duration: number): HTMLElement {
    const store = this.store;
    const editError = h("p", { id: `cue-edit-error-${cue.id}`, class: "field-error", role: "alert", hidden: true });
    const startInput = h("input", {
      type: "number",
      id: `cue-edit-start-${cue.id}`,
      class: "num-input",
      min: "0",
      max: String(duration),
      step: "0.1",
      value: String(cue.startSec),
      "aria-describedby": `cue-edit-error-${cue.id}`,
    }) as HTMLInputElement;
    const endInput = h("input", {
      type: "number",
      id: `cue-edit-end-${cue.id}`,
      class: "num-input",
      min: "0",
      max: String(duration),
      step: "0.1",
      value: String(cue.endSec),
      "aria-describedby": `cue-edit-error-${cue.id}`,
    }) as HTMLInputElement;
    const textInput = h("input", {
      type: "text",
      id: `cue-edit-text-${cue.id}`,
      class: "text-input",
      value: cue.text,
      autocomplete: "off",
      "aria-describedby": `cue-edit-error-${cue.id}`,
    }) as HTMLInputElement;
    const speakerInput = h("input", {
      type: "text",
      id: `cue-edit-speaker-${cue.id}`,
      class: "text-input",
      value: cue.speaker ?? "",
      placeholder: "선택",
      autocomplete: "off",
      "aria-describedby": `cue-edit-error-${cue.id}`,
    }) as HTMLInputElement;
    const positionSelect = h(
      "select",
      { id: `cue-edit-position-${cue.id}`, class: "select", "aria-describedby": `cue-edit-error-${cue.id}` },
      h("option", { value: "bottom", selected: cue.position === "bottom" }, "아래"),
      h("option", { value: "top", selected: cue.position === "top" }, "위"),
    ) as HTMLSelectElement;
    const targets: ErrorTargets = {
      startSec: startInput,
      endSec: endInput,
      text: textInput,
      speaker: speakerInput,
      position: positionSelect,
    };
    for (const el of Object.values(targets)) {
      el.addEventListener("input", () => clearFieldError(editError, targets));
      el.addEventListener("change", () => clearFieldError(editError, targets));
    }

    const form = h(
      "form",
      {
        class: "cue-edit-form",
        novalidate: true,
        "aria-label": `${index + 1}번째 자막 수정`,
        onsubmit: (event: Event) => {
          event.preventDefault();
          clearFieldError(editError, targets);
          if (startInput.value.trim() === "" || endInput.value.trim() === "") {
            const field = startInput.value.trim() === "" ? "startSec" : "endSec";
            setFieldError(editError, "자막 시각을 숫자로 입력해 주세요. 예: 0.5", targets, field);
            this.actions.announce(editError.textContent ?? "");
            return;
          }
          const result = validateSubtitleCue(
            {
              startSec: Number(startInput.value),
              endSec: Number(endInput.value),
              text: textInput.value,
              speaker: speakerInput.value,
              position: positionSelect.value === "top" ? "top" : "bottom",
            },
            duration,
          );
          if (!result.ok) {
            setFieldError(editError, result.message, targets, result.field);
            this.actions.announce(result.message);
            return;
          }
          try {
            store.updateSubtitle(cue.id, result.cue);
            this.actions.announce(`${index + 1}번째 자막을 수정했어요.`);
          } catch (error) {
            setFieldError(editError, errorMessage(error), targets);
            this.actions.announce(errorMessage(error));
          }
        },
      },
      h(
        "div",
        { class: "field-grid two" },
        h("div", { class: "field-col" }, h("label", { class: "field-label small", for: `cue-edit-start-${cue.id}` }, "시작 (초)"), startInput),
        h("div", { class: "field-col" }, h("label", { class: "field-label small", for: `cue-edit-end-${cue.id}` }, "끝 (초)"), endInput),
      ),
      h("div", { class: "field-col" }, h("label", { class: "field-label small", for: `cue-edit-text-${cue.id}` }, "자막 내용"), textInput),
      h(
        "div",
        { class: "field-grid two" },
        h("div", { class: "field-col" }, h("label", { class: "field-label small", for: `cue-edit-position-${cue.id}` }, "위치"), positionSelect),
        h("div", { class: "field-col" }, h("label", { class: "field-label small", for: `cue-edit-speaker-${cue.id}` }, "화자 (선택)"), speakerInput),
      ),
      editError,
      h(
        "button",
        { type: "submit", id: `cue-edit-save-${cue.id}`, class: "btn btn-primary btn-sm" },
        icon("check", 15),
        "수정 저장",
      ),
    );

    const summaryText = Array.from(cue.text).length > 26 ? `${Array.from(cue.text).slice(0, 26).join("")}…` : cue.text;

    return h(
      "li",
      { class: "cue-item", "data-cue-id": cue.id },
      h(
        "div",
        { class: "cue-item-top" },
        h("span", { class: "cue-time" }, `${padTimeLabel(cue.startSec)}–${padTimeLabel(cue.endSec)}초`),
        h("span", { class: "cue-pos" }, cue.position === "top" ? "위" : "아래"),
        cue.speaker ? h("span", { class: "cue-speaker" }, cue.speaker) : null,
        h("span", { class: "cue-now", hidden: true }, icon("play", 11), "지금 재생 중"),
        h(
          "button",
          {
            type: "button",
            class: "icon-btn small danger-icon cue-delete",
            "aria-label": `${index + 1}번째 자막 ‘${summaryText}’ 삭제`,
            title: "자막 삭제",
            onclick: () => {
              if (store.deleteSubtitle(cue.id)) {
                this.actions.announce(`${index + 1}번째 자막을 삭제했어요.`);
              }
            },
          },
          icon("trash", 15),
        ),
      ),
      h("p", { class: "cue-text" }, cue.text),
      h(
        "details",
        { class: "cue-edit" },
        h("summary", {}, "이 자막 수정"),
        form,
      ),
    );
  }
}
