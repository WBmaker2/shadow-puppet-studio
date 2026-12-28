import { EditorStore, EditorEvent } from "../app/store";
import { effectPlayer } from "../audio/effects";
import {
  EFFECT_KINDS,
  EFFECT_LABELS,
  MAX_EFFECTS,
  type EffectKind,
  type Settings,
} from "../domain/types";
import { clear, errorMessage, h, makeSectionsCollapsible, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type EffectPanelActions = {
  getSettings: () => Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  announce: (message: string) => void;
  onError: (message: string) => void;
};

/** 효과음 인스펙터: 무음 토글, 음량, 5종 합성 효과 추가, 목록(시각·미리듣기·삭제) */
export class EffectPanel {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: EffectPanelActions;
  private unsubscribe: () => void;

  constructor(container: HTMLElement, store: EditorStore, actions: EffectPanelActions) {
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
    if (event.type === "project") {
      if (event.reason === "effects" || event.reason === "settings" || event.reason === "history") {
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
  }

  private preview(kind: EffectKind): void {
    const settings = this.actions.getSettings();
    const label = EFFECT_LABELS[kind];
    if (settings.volume <= 0) {
      this.actions.onError("효과음 음량이 0%예요. 음량을 올린 뒤 다시 미리듣기 해 주세요.");
      return;
    }
    const ok = effectPlayer.preview(kind, settings.volume);
    if (!ok) {
      this.actions.onError("이 브라우저에서는 소리를 미리들을 수 없어요. 브라우저의 소리 설정을 확인해 주세요.");
      return;
    }
    this.actions.announce(`${label} 효과음을 미리듣고 있어요.`);
  }

  private build(): HTMLElement {
    const store = this.store;
    const project = store.project;
    const settings = this.actions.getSettings();
    const duration = project.durationSec;
    const soundOn = project.soundEnabled;

    /* ── 소리 설정 ── */
    const muteToggle = h("input", {
      type: "checkbox",
      id: "effect-mute",
      checked: !soundOn,
      onchange: (event: Event) => {
        const muted = (event.target as HTMLInputElement).checked;
        store.setSoundEnabled(!muted);
        this.actions.announce(
          muted
            ? "이 공연을 무음으로 바꿨어요. 자막과 인형은 그대로 재생됩니다."
            : "이 공연의 효과음을 다시 켰어요.",
        );
      },
    });
    const volumeValue = Math.round(settings.volume * 100);
    const volumeOutput = h("output", { class: "range-value", id: "effect-volume-value", for: "effect-volume" }, `${volumeValue}%`);
    const volumeRange = h("input", {
      type: "range",
      id: "effect-volume",
      class: "range-input",
      min: "0",
      max: "100",
      step: "5",
      value: String(volumeValue),
      oninput: (event: Event) => {
        volumeOutput.textContent = `${(event.target as HTMLInputElement).value}%`;
      },
      onchange: (event: Event) => {
        const percent = Number((event.target as HTMLInputElement).value);
        this.actions.updateSettings({ volume: Math.min(1, Math.max(0, percent / 100)) });
        this.actions.announce(`효과음 음량을 ${percent}%로 바꿨어요.`);
      },
    });

    const soundSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "effect-sound-title" },
      h("div", { class: "panel-section-head" }, h("h3", { id: "effect-sound-title" }, "소리 설정")),
      h(
        "div",
        { class: "field-group field-check compact" },
        muteToggle,
        h(
          "div",
          {},
          h("label", { class: "field-label inline", for: "effect-mute" }, "무음으로 재생 (효과음 끄기)"),
          h("p", { class: "field-hint" }, "무음이어도 자막과 인형 움직임은 그대로 재생·녹화됩니다."),
        ),
      ),
      h(
        "div",
        { class: "range-field" },
        h("label", { class: "field-label small", for: "effect-volume" }, "효과음 음량"),
        h("div", { class: "range-row" }, volumeRange, volumeOutput),
      ),
    );

    /* ── 효과 추가 ── */
    const addButtons = EFFECT_KINDS.map((kind) =>
      h(
        "button",
        {
          type: "button",
          class: `pill-btn fx-add-btn fx-add-${kind}`,
          "data-add-effect": kind,
          "aria-label": `${EFFECT_LABELS[kind]} 효과음 추가, 지금 재생 위치`,
          onclick: () => {
            try {
              const event = store.addEffect(kind, store.currentTime);
              this.actions.announce(
                `${EFFECT_LABELS[kind]} 효과음을 ${event.timeSec.toFixed(1)}초에 추가했어요.`,
              );
            } catch (error) {
              this.actions.onError(errorMessage(error));
            }
          },
        },
        icon("plus", 15),
        EFFECT_LABELS[kind],
      ),
    );

    const addSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "effect-add-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "effect-add-title" }, "효과음 추가"),
        h("span", { class: "count-badge" }, `${project.effects.length} / ${MAX_EFFECTS}`),
      ),
      project.effects.length >= MAX_EFFECTS
        ? h("p", { class: "panel-note" }, "효과음은 최대 12개까지 넣을 수 있어요. 아래 목록에서 하나를 삭제한 뒤 다시 추가해 주세요.")
        : h("div", { class: "pill-grid fx-palette" }, ...addButtons),
      h(
        "p",
        { class: "panel-note compact" },
        "버튼을 누르면 지금 재생 위치에 합성 효과음이 놓입니다. 효과음은 외부 음원 없이 브라우저에서 바로 만들어집니다.",
      ),
    );

    /* ── 효과 목록 ── */
    const sorted = project.effects
      .map((effect, index) => ({ effect, index }))
      .sort((a, b) => a.effect.timeSec - b.effect.timeSec || a.index - b.index);

    const listItems = sorted.map(({ effect }) => {
      const label = EFFECT_LABELS[effect.kind];
      const timeInput = h("input", {
        type: "number",
        id: `fx-time-${effect.id}`,
        class: "num-input small fx-time-input",
        min: "0",
        max: String(duration),
        step: "0.1",
        value: effect.timeSec.toFixed(2),
        "aria-label": `${label} 효과음 시각(초)`,

        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const raw = Number(input.value);
          if (!Number.isFinite(raw)) {
            this.actions.onError("효과음 시각은 숫자로 입력해 주세요.");
            this.refresh();
            return;
          }
          try {
            const moved = store.moveEffect(effect.id, raw);
            this.actions.announce(`${label} 효과음을 ${moved.toFixed(1)}초로 옮겼어요.`);
            input.value = moved.toFixed(2);
          } catch (error) {
            this.actions.onError(errorMessage(error));
            this.refresh();
          }
        },
      });
      return h(
        "li",
        { class: "fx-item" },
        h(
          "div",
          { class: "fx-item-main" },
          h("span", { class: `fx-kind-chip fx-${effect.kind}` }, label),
          timeInput,
          h("span", { class: "fx-unit" }, "초"),
        ),
        h(
          "div",
          { class: "fx-item-actions" },
          h(
            "button",
            {
              type: "button",
              class: "btn btn-ghost btn-xs",
              "aria-label": `${label} 효과음 미리듣기`,
              onclick: () => this.preview(effect.kind),
            },
            icon("volume", 14),
            "미리듣기",
          ),
          h(
            "button",
            {
              type: "button",
              class: "icon-btn small danger-icon",
              "aria-label": `${effect.timeSec.toFixed(1)}초 ${label} 효과음 삭제`,
              title: "효과음 삭제",
              onclick: () => {
                if (store.deleteEffect(effect.id)) {
                  this.actions.announce(`${label} 효과음을 삭제했어요.`);
                }
              },
            },
            icon("trash", 15),
          ),
        ),
      );
    });

    const listSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "effect-list-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "effect-list-title" }, "효과음 목록"),
        h("span", { class: "count-badge" }, `${project.effects.length} / ${MAX_EFFECTS}`),
      ),
      sorted.length === 0
        ? h("p", { class: "panel-note" }, "아직 효과음이 없어요. 위에서 북·종·바람·빗소리·새소리 중 하나를 골라 보세요.")
        : h("ul", { class: "fx-list", "aria-label": "효과음 목록" }, ...listItems),
      h(
        "p",
        { class: "panel-note compact" },
        "미리듣기는 음량 설정을 따르며, 무음으로 재생하도록 해 두어도 미리듣기 버튼은 소리를 들려줍니다.",
      ),
    );

    return h("div", { class: "panel-stack" }, soundSection, addSection, listSection);
  }
}
