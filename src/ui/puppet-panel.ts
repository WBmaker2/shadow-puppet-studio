import { EditorStore, EditorEvent } from "../app/store";
import { clamp, normalizeAngle, roundTo } from "../domain/math";
import { clonePose } from "../domain/pose";
import {
  clampAngleDeg,
  describeShape,
  getPart,
  partTreeOrder,
  trackFor,
} from "../domain/puppet";
import { PRESET_KEYS, PRESET_LABELS, type PresetKey } from "../data/presets";
import {
  MAX_KEYFRAMES,
  MAX_PARTS,
  MAX_SAVED_PUPPETS,
  MAX_STAGE_PUPPETS,
  type Part,
  type Puppet,
} from "../domain/types";
import { clear, errorMessage, h, setCssVar, withFocusPreserved } from "./dom";
import { icon } from "./icons";

export type PuppetPanelActions = {
  getSavedPuppets: () => Puppet[];
  openBuilder: () => void;
  saveSelectedToLibrary: () => void;
  deleteSelectedPuppet: () => void;
  addPreset: (key: PresetKey) => void;
  addSavedPuppet: (id: string) => void;
  deleteSavedPuppet: (id: string) => void;
  seek: (timeSec: number) => void;
  announce: (message: string) => void;
  onError: (message: string) => void;
};

/** 인형 인스펙터: 무대 인형 선택/추가, 루트 조절, 파츠 목록·각도 입력, 키프레임 목록 */
export class PuppetPanel {
  private container: HTMLElement;
  private store: EditorStore;
  private actions: PuppetPanelActions;
  private unsubscribe: () => void;

  constructor(container: HTMLElement, store: EditorStore, actions: PuppetPanelActions) {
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
    if (event.type === "selection" || event.type === "poses") {
      this.refresh();
    } else if (event.type === "project") {
      if (
        event.reason === "structure" ||
        event.reason === "pose" ||
        event.reason === "keyframes" ||
        event.reason === "settings" ||
        event.reason === "history"
      ) {
        this.refresh();
      }
    }
  };

  /** 보관함 변경 등 외부 이유로 다시 그린다. */
  refresh(): void {
    withFocusPreserved(this.container, () => {
      clear(this.container);
      this.container.appendChild(this.build());
    });
  }

  private currentAngle(part: Part, puppet: Puppet): number {
    const live = this.store.livePoses[puppet.id];
    const value = live?.angles[part.id];
    return typeof value === "number" ? value : part.angleDeg;
  }

  private commitAngle(puppet: Puppet, part: Part, angleValue: number): void {
    const live = this.store.livePoses[puppet.id] ?? clonePose({
      angles: Object.fromEntries(puppet.parts.map((p) => [p.id, p.angleDeg])),
      root: { ...puppet.root },
      opacity: 1,
    });
    const nextPose = clonePose(live);
    nextPose.angles[part.id] = angleValue;
    this.store.commitLivePose(puppet.id, nextPose, {
      label: `${part.name} 관절 회전`,
      reason: "pose",
    });
    const unsaved = this.store.hasUnsavedPose(puppet.id);
    this.actions.announce(`${part.name} 관절 ${Math.round(angleValue)}도${unsaved ? " · K를 눌러 키프레임으로 저장하세요" : ""}`);
  }

  private build(): HTMLElement {
    const store = this.store;
    const project = store.project;
    const selectedPuppet = project.puppets.find((p) => p.id === store.selectedPuppetId) ?? null;
    const savedPuppets = this.actions.getSavedPuppets();

    /* ── 1. 무대 인형 ── */
    const puppetList = h(
      "ul",
      { class: "puppet-list", "aria-label": "무대에 놓인 인형" },
      ...project.puppets.map((puppet, index) => {
        const selected = puppet.id === store.selectedPuppetId;
        const btn = h(
          "button",
          {
            type: "button",
            id: `puppet-pick-${puppet.id}`,
            class: `puppet-pick${selected ? " is-selected" : ""}`,
            "aria-pressed": selected ? "true" : "false",
            "data-select-puppet": puppet.id,
            "aria-label": `${index + 1}번 인형 ${puppet.name}${selected ? ", 선택됨" : ""}`,
            onclick: () => {
              store.selectPuppet(puppet.id);
              this.actions.announce(`${puppet.name} 선택`);
            },
          },
          h("span", { class: "puppet-index", "aria-hidden": "true" }, String(index + 1)),
          h("span", { class: "puppet-pick-name" }, puppet.name),
          selected ? icon("check", 16) : null,
        );
        return h("li", {}, btn);
      }),
    );

    const stageSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "panel-puppets-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "panel-puppets-title" }, "무대 인형"),
        h("span", { class: "count-badge" }, `${project.puppets.length} / ${MAX_STAGE_PUPPETS}`),
      ),
      project.puppets.length === 0
        ? h("p", { class: "panel-note" }, "무대가 비어 있어요. 아래 ‘인형 추가’에서 인형을 놓아 보세요.")
        : puppetList,
      h(
        "div",
        { class: "panel-actions" },
        h(
          "button",
          { type: "button", id: "btn-open-builder", class: "btn btn-primary btn-sm", onclick: () => this.actions.openBuilder() },
          icon("edit", 16),
          "인형 빌더",
        ),
        h(
          "button",
          { type: "button", id: "btn-save-library", class: "btn btn-ghost btn-sm", onclick: () => this.actions.saveSelectedToLibrary() },
          icon("star", 16),
          "내 인형에 저장",
        ),
        selectedPuppet
          ? h(
              "button",
              { type: "button", class: "btn btn-ghost btn-sm btn-text-danger", onclick: () => this.actions.deleteSelectedPuppet() },
              icon("trash", 16),
              "무대에서 빼기",
            )
          : null,
      ),
    );

    /* ── 2. 인형 추가 ── */
    const presetButtons = PRESET_KEYS.map((key) =>
      h(
        "button",
        {
          type: "button",
          class: "pill-btn",
          "data-add-preset": key,
          "aria-label": `${PRESET_LABELS[key]} 인형 추가`,
          onclick: () => this.actions.addPreset(key),
        },
        icon("plus", 15),
        PRESET_LABELS[key],
      ),
    );

    const savedList = savedPuppets.length === 0
      ? h("p", { class: "panel-note" }, "아직 저장한 인형이 없어요. 인형 빌더에서 ‘내 인형에 저장’을 누르면 다른 공연에서도 다시 쓸 수 있어요.")
      : h(
          "ul",
          { class: "saved-puppet-list", "aria-label": "내 인형 보관함" },
          ...savedPuppets.map((puppet) =>
            h(
              "li",
              { class: "saved-puppet-row" },
              h(
                "button",
                {
                  type: "button",
                  id: `saved-puppet-add-${puppet.id}`,
                  class: "saved-puppet-add",
                  "aria-label": `보관함의 ${puppet.name} 인형을 무대에 추가`,
                  onclick: () => this.actions.addSavedPuppet(puppet.id),
                },
                icon("plus", 15),
                h("span", {}, puppet.name),
                h("small", {}, `파츠 ${puppet.parts.length}개`),
              ),
              h(
                "button",
                {
                  type: "button",
                  id: `saved-puppet-del-${puppet.id}`,
                  class: "icon-btn small danger-icon",
                  "aria-label": `보관함에서 ${puppet.name} 인형 삭제`,
                  title: "보관함에서 삭제",
                  onclick: () => this.actions.deleteSavedPuppet(puppet.id),
                },
                icon("trash", 16),
              ),
            ),
          ),
        );

    const addSection = h(
      "section",
      { class: "panel-section", "aria-labelledby": "panel-add-title" },
      h(
        "div",
        { class: "panel-section-head" },
        h("h3", { id: "panel-add-title" }, "인형 추가"),
        h("span", { class: "count-badge" }, "최대 5개"),
      ),
      h("p", { class: "sub-label" }, "기본 인형"),
      h("div", { class: "pill-grid" }, ...presetButtons),
      h("p", { class: "sub-label" }, `내 인형 (${savedPuppets.length}/${MAX_SAVED_PUPPETS})`),
      savedList,
    );

    /* ── 3. 선택한 인형 조절 ── */
    const selectedSections: HTMLElement[] = [];

    if (selectedPuppet) {
      const live = store.livePoses[selectedPuppet.id];
      const pose = live ?? {
        angles: Object.fromEntries(selectedPuppet.parts.map((p) => [p.id, p.angleDeg])),
        root: { ...selectedPuppet.root },
        opacity: 1,
      };
      const rootX = h("input", {
        type: "number",
        id: "puppet-root-x",
        class: "num-input",
        min: "20",
        max: "940",
        step: "1",
        value: String(Math.round(pose.root.x)),
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const value = Number(input.value);
          if (!Number.isFinite(value)) {
            this.actions.onError("가로 위치는 숫자로 입력해 주세요.");
            this.refresh();
            return;
          }
          const nextPose = clonePose(pose);
          nextPose.root.x = roundTo(clamp(value, 20, 940), 1);
          store.commitLivePose(selectedPuppet.id, nextPose, { label: "인형 가로 위치 변경", reason: "pose" });
          this.actions.announce(`${selectedPuppet.name} 가로 위치 ${Math.round(nextPose.root.x)}`);
        },
      });
      const rootY = h("input", {
        type: "number",
        id: "puppet-root-y",
        class: "num-input",
        min: "20",
        max: "520",
        step: "1",
        value: String(Math.round(pose.root.y)),
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const value = Number(input.value);
          if (!Number.isFinite(value)) {
            this.actions.onError("세로 위치는 숫자로 입력해 주세요.");
            this.refresh();
            return;
          }
          const nextPose = clonePose(pose);
          nextPose.root.y = roundTo(clamp(value, 20, 520), 1);
          store.commitLivePose(selectedPuppet.id, nextPose, { label: "인형 세로 위치 변경", reason: "pose" });
          this.actions.announce(`${selectedPuppet.name} 세로 위치 ${Math.round(nextPose.root.y)}`);
        },
      });

      const scaleValue = h("output", { class: "range-value", id: "puppet-scale-value", for: "puppet-scale-range" }, `${Math.round(pose.root.scale * 100)}%`);
      const scaleRange = h("input", {
        type: "range",
        id: "puppet-scale-range",
        class: "range-input",
        min: "40",
        max: "200",
        step: "1",
        value: String(Math.round(pose.root.scale * 100)),
        oninput: (event: Event) => {
          scaleValue.textContent = `${(event.target as HTMLInputElement).value}%`;
        },
        onchange: (event: Event) => {
          const percent = Number((event.target as HTMLInputElement).value);
          const nextPose = clonePose(pose);
          nextPose.root.scale = roundTo(clamp(percent / 100, 0.4, 2), 3);
          store.commitLivePose(selectedPuppet.id, nextPose, { label: "인형 크기 변경", reason: "pose" });
          this.actions.announce(`${selectedPuppet.name} 크기 ${Math.round(nextPose.root.scale * 100)}%`);
        },
      });

      const opacityValue = h("output", { class: "range-value", id: "puppet-opacity-value", for: "puppet-opacity-range" }, `${Math.round(pose.opacity * 100)}%`);
      const opacityRange = h("input", {
        type: "range",
        id: "puppet-opacity-range",
        class: "range-input",
        min: "0",
        max: "100",
        step: "1",
        value: String(Math.round(pose.opacity * 100)),
        oninput: (event: Event) => {
          opacityValue.textContent = `${(event.target as HTMLInputElement).value}%`;
        },
        onchange: (event: Event) => {
          const percent = Number((event.target as HTMLInputElement).value);
          const nextPose = clonePose(pose);
          nextPose.opacity = clamp(percent / 100, 0, 1);
          store.commitLivePose(selectedPuppet.id, nextPose, { label: "인형 투명도 변경", reason: "pose" });
          const unsaved = store.hasUnsavedPose(selectedPuppet.id);
          this.actions.announce(`${selectedPuppet.name} 투명도 ${percent}%${unsaved ? " · K를 눌러 저장하세요" : ""}`);
        },
      });

      const flipBtn = h(
        "button",
        {
          type: "button",
          id: "puppet-flip-btn",
          class: `btn btn-ghost btn-sm toggle-btn${pose.root.flipX ? " is-pressed" : ""}`,
          "aria-pressed": pose.root.flipX ? "true" : "false",
          onclick: () => {
            const nextPose = clonePose(pose);
            nextPose.root.flipX = !nextPose.root.flipX;
            store.commitLivePose(selectedPuppet.id, nextPose, { label: "인형 좌우 반전", reason: "pose" });
            this.actions.announce(`${selectedPuppet.name} 좌우 반전 ${nextPose.root.flipX ? "켜짐" : "꺼짐"}`);
          },
        },
        icon("arrowLeftRight", 16),
        pose.root.flipX ? "좌우 반전됨" : "좌우 반전",
      );

      selectedSections.push(
        h(
          "section",
          { class: "panel-section selected-puppet-section", "aria-labelledby": "panel-selected-title" },
          h(
            "div",
            { class: "panel-section-head" },
            h("h3", { id: "panel-selected-title" }, selectedPuppet.name),
            h("span", { class: "selected-chip" }, icon("check", 13), "선택됨"),
          ),
          h(
            "div",
            { class: "field-grid two" },
            h(
              "div",
              { class: "field-col" },
              h("label", { class: "field-label small", for: "puppet-root-x" }, "가로 위치 (px)"),
              rootX,
            ),
            h(
              "div",
              { class: "field-col" },
              h("label", { class: "field-label small", for: "puppet-root-y" }, "세로 위치 (px)"),
              rootY,
            ),
          ),
          h(
            "div",
            { class: "range-field" },
            h("label", { class: "field-label small", for: "puppet-scale-range" }, "크기"),
            h("div", { class: "range-row" }, scaleRange, scaleValue),
          ),
          h(
            "div",
            { class: "range-field" },
            h("label", { class: "field-label small", for: "puppet-opacity-range" }, "투명도"),
            h("div", { class: "range-row" }, opacityRange, opacityValue),
          ),
          h("div", { class: "inline-actions" }, flipBtn),
        ),
      );

      /* ── 4. 파츠 목록 + 각도 접근성 편집 ── */
      const rows = partTreeOrder(selectedPuppet.parts);
      const selectedPart = store.selectedPartId ? getPart(selectedPuppet, store.selectedPartId) ?? null : null;
      const partItems = rows.map(({ part, depth }) => {
        const selected = part.id === store.selectedPartId;
        const angle = Math.round(this.currentAngle(part, selectedPuppet));
        const btn = h(
          "button",
          {
            type: "button",
            id: `part-pick-${part.id}`,
            class: `part-pick${selected ? " is-selected" : ""}`,
            "aria-pressed": selected ? "true" : "false",
            "data-part-id": part.id,
            "aria-label": `${part.name}, ${angle}도${selected ? ", 선택됨" : ""}`,
            onclick: () => {
              store.selectPart(part.id);
              this.actions.announce(`${part.name} 파츠 선택, ${angle}도`);
            },
          },
          h("span", { class: `tone-dot tone-${part.tone}`, "aria-hidden": "true" }),
          h("span", { class: "part-pick-name" }, part.name),
          h("span", { class: "part-angle-badge" }, `${angle}°`),
          selected ? icon("check", 15) : null,
        );
        setCssVar(btn, "--depth", String(depth));
        return h("li", { class: "part-row", role: "none" }, btn);
      });

      let partEditor: HTMLElement;
      if (selectedPart) {
        const angle = clampAngleDeg(this.currentAngle(selectedPart, selectedPuppet));
        const angleInput = h("input", {
          type: "number",
          id: "part-angle-input",
          class: "num-input angle-input",
          min: "-180",
          max: "180",
          step: "1",
          value: String(angle),
          "aria-label": `${selectedPart.name} 관절 각도(도)`,
          onchange: (event: Event) => {
            const raw = Number((event.target as HTMLInputElement).value);
            if (!Number.isFinite(raw)) {
              this.actions.onError("관절 각도는 -180에서 180 사이의 숫자로 입력해 주세요.");
              this.refresh();
              return;
            }
            this.commitAngle(selectedPuppet, selectedPart, clampAngleDeg(raw));
          },
        });
        const nudge = (delta: number) => {
          const currentRaw = this.currentAngle(selectedPart, selectedPuppet);
          this.commitAngle(selectedPuppet, selectedPart, normalizeAngle(Math.round(currentRaw + delta)));
        };
        partEditor = h(
          "div",
          { class: "part-editor" },
          h("h4", {}, `${selectedPart.name} 관절`),
          h(
            "div",
            { class: "angle-row" },
            h("label", { class: "field-label small", for: "part-angle-input" }, "관절 각도"),
            h("div", { class: "angle-input-wrap" }, angleInput, h("span", { "aria-hidden": "true" }, "°")),
            h(
              "button",
              {
                type: "button",
                class: "btn btn-ghost btn-sm",
                "aria-label": `${selectedPart.name} 관절 5도 줄이기`,
                onclick: () => nudge(-5),
              },
              "−5°",
            ),
            h(
              "button",
              {
                type: "button",
                class: "btn btn-ghost btn-sm",
                "aria-label": `${selectedPart.name} 관절 5도 늘리기`,
                onclick: () => nudge(5),
              },
              "+5°",
            ),
          ),
          h("p", { class: "part-shape-desc" }, describeShape(selectedPart.shape)),
          h(
            "p",
            { class: "panel-note compact" },
            "각도 숫자 입력, ±5° 버튼, 무대에서 핸들 드래그, 캔버스 포커스 후 ←/→(1°, Shift 5°)로 조절할 수 있어요.",
          ),
          h(
            "button",
            {
              type: "button",
              class: "btn btn-ghost btn-sm",
              onclick: () => this.actions.openBuilder(),
            },
            icon("edit", 15),
            "빌더에서 모양·길이·위치 편집",
          ),
        );
      } else {
        partEditor = h(
          "p",
          { class: "panel-note" },
          "파츠를 선택하면 각도를 숫자로 조절할 수 있어요. 목록은 인형의 관절 순서대로 표시됩니다.",
        );
      }

      selectedSections.push(
        h(
          "section",
          { class: "panel-section", "aria-labelledby": "panel-parts-title" },
          h(
            "div",
            { class: "panel-section-head" },
            h("h3", { id: "panel-parts-title" }, "파츠"),
            h("span", { class: "count-badge" }, `${selectedPuppet.parts.length} / ${MAX_PARTS}`),
          ),
          h("ul", { class: "part-list", role: "list", "aria-label": `${selectedPuppet.name} 파츠 목록` }, ...partItems),
          partEditor,
        ),
      );

      /* ── 5. 키프레임 목록 ── */
      const track = trackFor(project, selectedPuppet.id);
      const keyframes = track?.keyframes ?? [];
      const kfRows = keyframes.map((kf) => {
        const timeInput = h("input", {
          type: "number",
          id: `kf-time-${kf.id}`,
          class: "num-input small kf-time-input",
          min: "0",
          max: String(project.durationSec),
          step: "0.01",
          value: kf.timeSec.toFixed(2),
          "aria-label": `키프레임 시각(초), 현재 ${kf.timeSec.toFixed(2)}초`,
          onchange: (event: Event) => {
            const input = event.target as HTMLInputElement;
            const raw = Number(input.value);
            if (!Number.isFinite(raw)) {
              this.actions.onError("키프레임 시각은 숫자로 입력해 주세요.");
              this.refresh();
              return;
            }
            try {
              const moved = store.moveKeyframe(kf.id, raw);
              this.actions.announce(`키프레임을 ${moved.toFixed(2)}초로 옮겼어요.`);
              input.value = moved.toFixed(2);
            } catch (error) {
              this.actions.onError(errorMessage(error));
              this.refresh();
            }
          },
        });
        const isCurrent = Math.abs(store.currentTime - kf.timeSec) <= 0.02;
        return h(
          "li",
          { class: `kf-row${isCurrent ? " is-current" : ""}` },
          h(
            "div",
            { class: "kf-row-main" },
            h("span", { class: "kf-row-idx", "aria-hidden": "true" }, icon("diamond", 12)),
            timeInput,
            h("span", { class: "kf-row-unit" }, "초"),
            h("span", { class: "kf-easing-tag" }, kf.easing === "linear" ? "일정하게" : "부드럽게"),
          ),
          h(
            "div",
            { class: "kf-row-actions" },
            h(
              "button",
              {
                type: "button",
                class: "btn btn-ghost btn-xs",
                "aria-current": isCurrent ? "true" : undefined,
                "aria-label": `${kf.timeSec.toFixed(2)}초로 이동`,
                onclick: () => {
                  this.actions.seek(kf.timeSec);
                  this.actions.announce(`${kf.timeSec.toFixed(2)}초로 이동했어요.`);
                },
              },
              "이동",
            ),
            h(
              "button",
              {
                type: "button",
                class: "icon-btn small danger-icon",
                "aria-label": `${kf.timeSec.toFixed(2)}초 키프레임 삭제`,
                title: "키프레임 삭제",
                onclick: () => {
                  if (store.deleteKeyframe(kf.id)) {
                    this.actions.announce(`${kf.timeSec.toFixed(2)}초 키프레임을 삭제했어요.`);
                  }
                },
              },
              icon("trash", 15),
            ),
          ),
        );
      });

      selectedSections.push(
        h(
          "section",
          { class: "panel-section", "aria-labelledby": "panel-kf-title" },
          h(
            "div",
            { class: "panel-section-head" },
            h("h3", { id: "panel-kf-title" }, `${selectedPuppet.name} 키프레임`),
            h("span", { class: "count-badge" }, `${keyframes.length} / ${MAX_KEYFRAMES}`),
          ),
          keyframes.length === 0
            ? h(
                "p",
                { class: "panel-note" },
                "아직 키프레임이 없어요. 포즈를 만든 뒤 ‘현재 포즈 저장(K)’을 누르면 이 목록에 추가됩니다.",
              )
            : h("ol", { class: "kf-list", "aria-label": `${selectedPuppet.name} 키프레임 목록` }, ...kfRows),
          h(
            "p",
            { class: "panel-note compact" },
            "시각을 숫자로 고치면 키프레임이 바로 옮겨져요. 현재 시각에 키프레임이 있으면 K가 ‘덮어쓰기’로 바뀝니다.",
          ),
        ),
      );
    }

    return h(
      "div",
      { class: "panel-stack" },
      stageSection,
      addSection,
      ...selectedSections,
    );
  }
}
