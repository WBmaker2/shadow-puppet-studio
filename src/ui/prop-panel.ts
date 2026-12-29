import { EditorStore, EditorEvent } from "../app/store";
import { STAGE_SETS } from "../data/stage-sets";
import { clamp, roundTo } from "../domain/math";
import {
  MAX_PROPS,
  PROP_KINDS,
  PROP_LABELS,
  type Prop,
  type PropKind,
} from "../domain/types";
import { clear, errorMessage, h, makeSectionsCollapsible, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type PropPanelActions = {
  announce: (message: string) => void;
  onError: (message: string) => void;
};

/** 소품 인스펙터: 8종 추가, 목록, 위치·크기·반전·레이어·삭제 */
export class PropPanel {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: PropPanelActions;
  private unsubscribe: () => void;

  constructor(container: HTMLElement, store: EditorStore, actions: PropPanelActions) {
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
    if (event.type === "selection") {
      this.refresh();
    } else if (event.type === "project") {
      if (event.reason === "props" || event.reason === "history") this.refresh();
    }
  };

  refresh(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      this.container.appendChild(this.build());
      makeSectionsCollapsible(this.container);
    });
  }

  private propName(prop: Prop, sortedAsc: Prop[]): string {
    const same = sortedAsc.filter((p) => p.kind === prop.kind);
    if (same.length <= 1) return PROP_LABELS[prop.kind];
    const idx = same.findIndex((p) => p.id === prop.id);
    return `${PROP_LABELS[prop.kind]} ${idx + 1}`;
  }

  private addProp(kind: PropKind): void {
    try {
      const prop = this.store.addProp(kind);
      if (prop) this.actions.announce(`${PROP_LABELS[kind]} 소품을 추가했어요.`);
    } catch (error) {
      this.actions.onError(errorMessage(error));
    }
  }

  private build(): HTMLElement {
    const store = this.store;
    const props = store.project.props;
    const sortedAsc = [...props].sort((a, b) => a.layer - b.layer);
    const selected = props.find((p) => p.id === store.selectedPropId) ?? null;

    const stageSetSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "panel-stage-set-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "panel-stage-set-title" }, "무대 세트"),
        h("span", { class: "count-badge" }, "한 번에 꾸미기"),
      ),
      h(
        "div",
        { class: "stage-set-list" },
        ...STAGE_SETS.map((set) =>
          h(
            "button",
            {
              type: "button",
              class: "stage-set-btn",
              id: `stage-set-${set.id}`,
              "aria-label": `${set.title} 무대 세트 적용. ${set.description}`,
              onclick: () => {
                try {
                  const changed = store.applyStageSet(set.background, set.props);
                  this.actions.announce(
                    changed ? `‘${set.title}’ 무대 세트를 적용했어요. 실행 취소로 되돌릴 수 있어요.` : `‘${set.title}’ 무대 세트가 이미 적용되어 있어요.`,
                  );
                } catch (error) {
                  this.actions.onError(errorMessage(error));
                }
              },
            },
            h("strong", {}, set.title),
            h("small", {}, set.description),
          ),
        ),
      ),
      h("p", { class: "panel-note compact" }, "배경 톤과 소품 구성을 한 번에 바꿔요. 인형은 그대로 남고, 실행 취소로 되돌릴 수 있어요."),
    );

    const paletteButtons = PROP_KINDS.map((kind) =>
      h(
        "button",
        {
          type: "button",
          class: "pill-btn",
          "data-add-prop": kind,
          "aria-label": `${PROP_LABELS[kind]} 소품 추가`,
          onclick: () => this.addProp(kind),
        },
        icon("plus", 15),
        PROP_LABELS[kind],
      ),
    );

    const paletteSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "panel-add-prop-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "panel-add-prop-title" }, "소품 추가"),
        h("span", { class: "count-badge" }, `${props.length} / ${MAX_PROPS}`),
      ),
      props.length >= MAX_PROPS
        ? h("p", { class: "panel-note" }, "소품은 최대 12개까지 놓을 수 있어요. 하나를 삭제한 뒤 다시 추가해 주세요.")
        : h("div", { class: "pill-grid" }, ...paletteButtons),
      h(
        "p",
        { class: "panel-note compact" },
        "소품은 인형 뒤쪽에 그려집니다. 무대에서 직접 끌어 옮기고 모서리 핸들로 크기를 조절하며, 목록에서 ⋮⋮ 손잡이를 끌어 앞뒤 순서를 바꿀 수 있어요.",
      ),
    );

    const frontFirst = [...sortedAsc].reverse();
    let draggedPropId: string | null = null;
    const applyPropDrop = (draggedId: string, targetId: string) => {
      if (draggedId === targetId) return;
      const ascending = [...store.project.props].sort((a, b) => a.layer - b.layer).map((p) => p.id);
      const draggedIndex = ascending.indexOf(draggedId);
      if (draggedIndex < 0 || !ascending.includes(targetId)) return;
      const reduced = ascending.filter((id) => id !== draggedId);
      const targetIndex = reduced.indexOf(targetId);
      reduced.splice(targetIndex + 1, 0, draggedId);
      if (store.reorderProps(reduced)) {
        const targetProp = store.project.props.find((p) => p.id === targetId);
        const moved = store.project.props.find((p) => p.id === draggedId);
        if (moved && targetProp) {
          this.actions.announce(
            `${this.propName(moved, store.project.props)} 소품을 ${this.propName(targetProp, store.project.props)} 앞으로 옮겼어요.`,
          );
        }
      }
    };
    const propList = props.length === 0
      ? h("p", { class: "panel-note" }, "아직 소품이 없어요. 달·해·나무·집 등을 더해 무대 분위기를 만들어 보세요.")
      : h(
          "ul",
          { class: "prop-list", "aria-label": "무대 소품 목록, 앞에 있는 것부터" },
          ...frontFirst.map((prop) => {
            const isSelected = prop.id === store.selectedPropId;
            const name = this.propName(prop, sortedAsc);
            return h(
              "li",
              {
                class: "prop-row",
                draggable: "true",
                "data-prop-row": prop.id,
                ondragstart: (event: DragEvent) => {
                  draggedPropId = prop.id;
                  event.dataTransfer?.setData("text/plain", prop.id);
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
                  (event.currentTarget as HTMLElement).classList.add("is-dragging");
                },
                ondragover: (event: DragEvent) => {
                  if (!draggedPropId || draggedPropId === prop.id) return;
                  event.preventDefault();
                  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
                  (event.currentTarget as HTMLElement).classList.add("is-drag-over");
                },
                ondragleave: (event: DragEvent) => {
                  (event.currentTarget as HTMLElement).classList.remove("is-drag-over");
                },
                ondrop: (event: DragEvent) => {
                  event.preventDefault();
                  (event.currentTarget as HTMLElement).classList.remove("is-drag-over");
                  const id = draggedPropId ?? event.dataTransfer?.getData("text/plain") ?? "";
                  draggedPropId = null;
                  applyPropDrop(id, prop.id);
                },
                ondragend: (event: DragEvent) => {
                  draggedPropId = null;
                  (event.currentTarget as HTMLElement).classList.remove("is-dragging", "is-drag-over");
                },
              },
              h("span", { class: "prop-drag-handle", "aria-hidden": "true", title: "끌어서 순서 바꾸기" }, "⋮⋮"),
              h(
                "button",
                {
                  type: "button",
                  id: `prop-pick-${prop.id}`,
                  class: `prop-pick${isSelected ? " is-selected" : ""}`,
                  "aria-pressed": isSelected ? "true" : "false",
                  "data-select-prop": prop.id,
                  "aria-label": `소품 ${name}, 레이어 ${prop.layer}${isSelected ? ", 선택됨" : ""}`,
                  onclick: () => {
                    store.selectProp(prop.id);
                    this.actions.announce(`${name} 소품 선택`);
                  },
                },
                h("span", { class: "prop-layer-badge", "aria-hidden": "true" }, `L${prop.layer}`),
                h("span", { class: "prop-pick-name" }, name),
                h("span", { class: "prop-pick-meta" }, `크기 ${Math.round(prop.scale * 100)}%${prop.flipX ? " · 반전" : ""}`),
                isSelected ? icon("check", 15) : null,
              ),
            );
          }),
        );

    const listSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "panel-prop-list-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "panel-prop-list-title" }, "무대 소품"),
        h("span", { class: "count-badge" }, "앞 → 뒤"),
      ),
      propList,
    );

    const selectedSections: HTMLElement[] = [];
    if (selected) {
      const name = this.propName(selected, sortedAsc);
      const xInput = h("input", {
        type: "number",
        id: "prop-x",
        class: "num-input",
        min: "0",
        max: "960",
        step: "1",
        value: String(Math.round(selected.x)),
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const value = Number(input.value);
          if (!Number.isFinite(value)) {
            this.actions.onError("소품 가로 위치는 숫자로 입력해 주세요.");
            this.refresh();
            return;
          }
          const next = roundTo(clamp(value, 0, 960), 1);
          store.updateProp(selected.id, { x: next }, `${name} 가로 위치 변경`);
          this.actions.announce(`${name} 가로 위치 ${Math.round(next)}`);
        },
      });
      const yInput = h("input", {
        type: "number",
        id: "prop-y",
        class: "num-input",
        min: "0",
        max: "540",
        step: "1",
        value: String(Math.round(selected.y)),
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const value = Number(input.value);
          if (!Number.isFinite(value)) {
            this.actions.onError("소품 세로 위치는 숫자로 입력해 주세요.");
            this.refresh();
            return;
          }
          const next = roundTo(clamp(value, 0, 540), 1);
          store.updateProp(selected.id, { y: next }, `${name} 세로 위치 변경`);
          this.actions.announce(`${name} 세로 위치 ${Math.round(next)}`);
        },
      });
      const scaleValue = h("output", { class: "range-value", id: "prop-scale-value", for: "prop-scale-range" }, `${Math.round(selected.scale * 100)}%`);
      const scaleRange = h("input", {
        type: "range",
        id: "prop-scale-range",
        class: "range-input",
        min: "20",
        max: "300",
        step: "5",
        value: String(Math.round(selected.scale * 100)),
        oninput: (event: Event) => {
          scaleValue.textContent = `${(event.target as HTMLInputElement).value}%`;
        },
        onchange: (event: Event) => {
          const percent = Number((event.target as HTMLInputElement).value);
          const next = roundTo(clamp(percent / 100, 0.2, 3), 3);
          store.updateProp(selected.id, { scale: next }, `${name} 크기 변경`);
          this.actions.announce(`${name} 크기 ${Math.round(next * 100)}%`);
        },
      });

      const flipBtn = h(
        "button",
        {
          type: "button",
          id: "prop-flip-btn",
          class: `btn btn-ghost btn-sm toggle-btn${selected.flipX ? " is-pressed" : ""}`,
          "aria-pressed": selected.flipX ? "true" : "false",
          onclick: () => {
            store.updateProp(selected.id, { flipX: !selected.flipX }, `${name} 좌우 반전`);
            this.actions.announce(`${name} 좌우 반전 ${!selected.flipX ? "켜짐" : "꺼짐"}`);
          },
        },
        icon("arrowLeftRight", 16),
        selected.flipX ? "좌우 반전됨" : "좌우 반전",
      );

      selectedSections.push(
        h(
          "section",
          { class: "panel-section selected-prop-section", "aria-labelledby": "panel-prop-selected-title" },
          h(
            "div",
            { class: "panel-section-head" },
            h("h3", { id: "panel-prop-selected-title" }, name),
            h("span", { class: "selected-chip" }, icon("check", 13), `레이어 ${selected.layer}`),
          ),
          h(
            "div",
            { class: "field-grid two" },
            h(
              "div",
              { class: "field-col" },
              h("label", { class: "field-label small", for: "prop-x" }, "가로 위치 (px)"),
              xInput,
            ),
            h(
              "div",
              { class: "field-col" },
              h("label", { class: "field-label small", for: "prop-y" }, "세로 위치 (px)"),
              yInput,
            ),
          ),
          h(
            "div",
            { class: "range-field" },
            h("label", { class: "field-label small", for: "prop-scale-range" }, "크기"),
            h("div", { class: "range-row" }, scaleRange, scaleValue),
          ),
          h("div", { class: "inline-actions" }, flipBtn),
          h(
            "div",
            { class: "layer-actions", role: "group", "aria-label": "소품 레이어 순서" },
            h(
              "button",
              {
                type: "button",
                class: "btn btn-ghost btn-sm",
                onclick: () => {
                  const moved = store.shiftPropLayer(selected.id, -1);
                  if (moved) this.actions.announce(`${name} 소품을 뒤로 보냈어요.`);
                },
              },
              icon("arrowDown", 15),
              "뒤로",
            ),
            h(
              "button",
              {
                type: "button",
                class: "btn btn-ghost btn-sm",
                onclick: () => {
                  const moved = store.shiftPropLayer(selected.id, 1);
                  if (moved) this.actions.announce(`${name} 소품을 앞으로 가져왔어요.`);
                },
              },
              icon("arrowUp", 15),
              "앞으로",
            ),
          ),
          h(
            "button",
            {
              type: "button",
              class: "btn btn-ghost btn-sm btn-text-danger",
              onclick: () => {
                if (store.deleteProp(selected.id)) this.actions.announce(`${name} 소품을 삭제했어요.`);
              },
            },
            icon("trash", 16),
            "소품 삭제",
          ),
        ),
      );
    }

    return h("div", { class: "panel-stack" }, stageSetSection, paletteSection, listSection, ...selectedSections);
  }
}
