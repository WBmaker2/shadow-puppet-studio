import { clamp, deepClone, normalizeAngle, roundTo, truncateChars } from "../domain/math";
import { uid } from "../domain/ids";
import {
  baseAngles,
  basePose,
  clampAngleDeg,
  computePuppetBounds,
  createDuplicatedSubtree,
  defaultChildPivot,
  descendantIds,
  getPart,
  getRootPart,
  pickJointHandle,
  pickPuppetPartAt,
  partTreeOrder,
  rotateJoint,
  jointDragContext,
} from "../domain/puppet";
import { renderFrame } from "../render/render-frame";
import {
  MAX_PARTS,
  MAX_SAVED_PUPPETS,
  MOTIF_KINDS,
  MOTIF_LABELS,
  TONE_LABELS,
  type MotifKind,
  type Part,
  type PartShape,
  type PartTone,
  type PoseValue,
  type Project,
  type Puppet,
  type PuppetRoot,
} from "../domain/types";
import { h, clear, withFocusPreserved, setCssVar } from "./dom";
import { openConfirmDialog, openDialog, DialogHandle } from "./dialogs";
import { icon } from "./icons";

export type PuppetBuilderOptions = {
  puppet: Puppet;
  /** 저장 버튼: 편집기 프로젝트에 반영하고 모달을 닫는다. 오류를 던지면 모달에 표시한다. */
  onSave: (working: Puppet) => void;
  /** 내 인형에 저장: 보관함에 넣고 현재 개수를 돌려준다. 오류를 던지면 모달에 표시한다. */
  onSaveToLibrary: (working: Puppet) => number;
};

type PaletteItem = {
  key: string;
  label: string;
  baseName: string;
  shape: PartShape;
  tone?: PartTone;
};

const PRIMITIVE_PALETTE: PaletteItem[] = [
  { key: "circle", label: "원", baseName: "원", shape: { kind: "circle", radius: 26 } },
  { key: "ellipse", label: "타원", baseName: "타원", shape: { kind: "ellipse", rx: 32, ry: 20 } },
  { key: "rect", label: "둥근 사각형", baseName: "사각형", shape: { kind: "rect", w: 48, h: 64, radius: 12 } },
  { key: "capsule", label: "캡슐", baseName: "캡슐", shape: { kind: "capsule", w: 26, h: 70 } },
  { key: "line", label: "선(막대)", baseName: "막대", shape: { kind: "line", x2: 0, y2: 64, thickness: 14 } },
  { key: "triangle", label: "삼각형", baseName: "삼각형", shape: { kind: "triangle", w: 44, h: 40 } },
  { key: "hand", label: "손·발", baseName: "손·발", shape: { kind: "circle", radius: 12 }, tone: "ink" },
];

const MOTIF_SIZES: Record<MotifKind, number> = {
  hat: 48,
  ear: 52,
  wing: 64,
  tail: 44,
  crown: 48,
  sword: 72,
  staff: 82,
  boat: 64,
};

const MOTIF_PALETTE: PaletteItem[] = MOTIF_KINDS.map((motif) => ({
  key: `motif-${motif}`,
  label: MOTIF_LABELS[motif],
  baseName: MOTIF_LABELS[motif],
  shape: { kind: "motif", motif, size: MOTIF_SIZES[motif] },
  tone: "deep",
}));

type DimField = { key: string; label: string; value: number; min: number; max: number };

function dimensionFields(shape: PartShape): DimField[] {
  switch (shape.kind) {
    case "circle":
      return [{ key: "radius", label: "반지름 (px)", value: shape.radius, min: 4, max: 400 }];
    case "ellipse":
      return [
        { key: "rx", label: "가로 반지름 (px)", value: shape.rx, min: 4, max: 400 },
        { key: "ry", label: "세로 반지름 (px)", value: shape.ry, min: 4, max: 400 },
      ];
    case "rect":
      return [
        { key: "w", label: "너비 (px)", value: shape.w, min: 4, max: 400 },
        { key: "h", label: "높이 (px)", value: shape.h, min: 4, max: 400 },
        { key: "radius", label: "모서리 둥글기 (px)", value: shape.radius, min: 0, max: 400 },
      ];
    case "capsule":
    case "triangle":
      return [
        { key: "w", label: "너비 (px)", value: shape.w, min: 4, max: 400 },
        { key: "h", label: "높이 (px)", value: shape.h, min: 4, max: 400 },
      ];
    case "line":
      return [
        { key: "x2", label: "끝 X (px)", value: shape.x2, min: -400, max: 400 },
        { key: "y2", label: "끝 Y (px)", value: shape.y2, min: -400, max: 400 },
        { key: "thickness", label: "두께 (px)", value: shape.thickness, min: 4, max: 400 },
      ];
    case "motif":
      return [{ key: "size", label: "크기 (px)", value: shape.size, min: 4, max: 400 }];
  }
}

function dimRange(shape: PartShape, key: string): { min: number; max: number } {
  if (shape.kind === "rect" && key === "radius") return { min: 0, max: 400 };
  if (shape.kind === "line" && (key === "x2" || key === "y2")) return { min: -400, max: 400 };
  return { min: 4, max: 400 };
}

function setShapeDimension(shape: PartShape, key: string, rawValue: number): void {
  const range = dimRange(shape, key);
  const value = roundTo(clamp(rawValue, range.min, range.max), 1);
  if (shape.kind === "line" && (key === "x2" || key === "y2")) {
    const values = shape as unknown as Record<string, number>;
    values[key] = value;
    const otherKey = key === "x2" ? "y2" : "x2";
    const other = values[otherKey];
    // 선의 길이는 4px 이상이어야 한다. 반올림 뒤에도 4px 이상이 되도록 0.1px 올림해서 보정한다.
    if (Math.hypot(shape.x2, shape.y2) < 4) {
      const needed = Math.ceil(Math.sqrt(Math.max(0, 16.2 - other * other)) * 10) / 10;
      values[key] = value >= 0 ? needed : -needed;
    }
    return;
  }
  (shape as unknown as Record<string, number>)[key] = value;
}

function fitPreviewRoot(puppet: Puppet): PuppetRoot {
  const zeroPose: PoseValue = {
    angles: baseAngles(puppet),
    root: { x: 0, y: 0, scale: 1, flipX: false },
    opacity: 1,
  };
  const bounds = computePuppetBounds(puppet, zeroPose);
  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const scaleValue = clamp(Math.min(430 / width, 300 / height), 0.4, 1.8);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return {
    x: 480 - cx * scaleValue,
    y: 270 - cy * scaleValue,
    scale: scaleValue,
    flipX: false,
  };
}

function uniquePartName(parts: Part[], baseName: string): string {
  const names = new Set(parts.map((p) => p.name));
  const clean = truncateChars(baseName, 12);
  if (!names.has(clean)) return clean;
  for (let n = 2; n < 100; n++) {
    const suffix = ` ${n}`;
    const body = Array.from(clean).slice(0, 12 - suffix.length).join("").trimEnd();
    const candidate = `${body}${suffix}`;
    if (!names.has(candidate)) return candidate;
  }
  return truncateChars(`${clean} 복사`, 12);
}

/** 인형 빌더 모달: 미리보기에서 직접 관절을 돌리고, 파츠 트리·숫자 입력으로 조립한다. */
export function openPuppetBuilder(opts: PuppetBuilderOptions): void {
  const working: Puppet = deepClone(opts.puppet);
  working.root = fitPreviewRoot(working);
  let selectedPartId: string | null = working.parts[0]?.id ?? null;
  let dirty = false;
  let confirmingClose = false;
  let handle: DialogHandle | null = null;

  // DOM 참조
  let previewCanvas: HTMLCanvasElement;
  let previewCtx: CanvasRenderingContext2D | null = null;
  let treeHost: HTMLElement;
  let controlsHost: HTMLElement;
  let errorEl: HTMLElement;
  let noteEl: HTMLElement;
  let countEl: HTMLElement;
  let nameInput: HTMLInputElement;
  let liveEl: HTMLElement;

  let angleInput: HTMLInputElement | null = null;
  let pivotXInput: HTMLInputElement | null = null;
  let pivotYInput: HTMLInputElement | null = null;
  let dimInputs: Map<string, HTMLInputElement> = new Map();
  let flipBtn: HTMLButtonElement | null = null;

  function selectedPart(): Part | null {
    return selectedPartId ? getPart(working, selectedPartId) ?? null : null;
  }

  function announce(message: string): void {
    if (!liveEl) return;
    liveEl.textContent = "";
    window.setTimeout(() => {
      liveEl.textContent = message;
    }, 30);
  }

  function showError(message: string): void {
    noteEl.hidden = true;
    errorEl.textContent = message;
    errorEl.hidden = false;
    announce(message);
  }

  function hideMessages(): void {
    errorEl.hidden = true;
    errorEl.textContent = "";
    noteEl.hidden = true;
    noteEl.textContent = "";
  }

  function previewProject(): Project {
    return {
      id: "builder-preview",
      title: "",
      createdAt: 0,
      updatedAt: 0,
      durationSec: 15,
      background: "warm",
      props: [],
      puppets: [working],
      tracks: [],
      subtitles: [],
      effects: [],
      soundEnabled: false,
      version: 1,
    };
  }

  function updatePreviewAria(): void {
    const part = selectedPart();
    previewCanvas.setAttribute(
      "aria-label",
      `인형 미리보기. ${working.name || "이름 없는 인형"}, 파츠 ${working.parts.length}개.${part ? ` 선택한 파츠 ${part.name}, ${Math.round(part.angleDeg)}도.` : ""} 미리보기에서 흰 핀을 끌어 관절을 회전하고 인형을 끌어 옮길 수 있어요.`,
    );
  }

  function renderPreview(): void {
    if (!previewCtx) return;
    const pose = basePose(working);
    renderFrame(previewProject(), 0, previewCtx, {
      edit: true,
      livePoses: { [working.id]: pose },
      selectedPuppetId: working.id,
      selectedPartId,
      subtitleStyle: "basic",
      subtitleBgOpacity: 0.84,
    });
    updatePreviewAria();
  }

  function renderTree(): void {
    withFocusPreserved(treeHost, () => {
      clear(treeHost);
      if (working.parts.length === 0) {
        treeHost.appendChild(h("p", { class: "panel-note" }, "파츠가 없어요. 오른쪽에서 파츠를 추가해 주세요."));
        return;
      }
      const rows = partTreeOrder(working.parts);
      const list = h(
        "ul",
        { class: "part-list builder-tree", role: "list", "aria-label": "파츠 트리" },
        ...rows.map(({ part, depth }) => {
          const selected = part.id === selectedPartId;
          const btn = h(
            "button",
            {
              type: "button",
              id: `builder-tree-${part.id}`,
              class: `part-pick builder-part-pick${selected ? " is-selected" : ""}`,
              "aria-pressed": selected ? "true" : "false",
              "data-part-id": part.id,
              "aria-label": `${part.name}, ${Math.round(part.angleDeg)}도${part.parentId === null ? ", 루트 파츠" : ""}${selected ? ", 선택됨" : ""}`,
              onclick: () => selectPart(part.id),
            },
            h("span", { class: `tone-dot tone-${part.tone}`, "aria-hidden": "true" }),
            h("span", { class: "part-pick-name" }, part.name),
            part.parentId === null ? h("span", { class: "root-tag" }, "루트") : null,
            h("span", { class: "part-angle-badge" }, `${Math.round(part.angleDeg)}°`),
            selected ? icon("check", 15) : null,
          );
          setCssVar(btn, "--depth", String(depth));
          return h("li", { class: "part-row", role: "none" }, btn);
        }),
      );
      treeHost.appendChild(list);
    });
  }

  function updateTreeBadges(): void {
    for (const part of working.parts) {
      const btn = treeHost.querySelector<HTMLElement>(`[data-part-id="${part.id}"]`);
      if (!btn) continue;
      const badge = btn.querySelector<HTMLElement>(".part-angle-badge");
      if (badge) badge.textContent = `${Math.round(part.angleDeg)}°`;
      btn.setAttribute(
        "aria-label",
        `${part.name}, ${Math.round(part.angleDeg)}도${part.parentId === null ? ", 루트 파츠" : ""}${part.id === selectedPartId ? ", 선택됨" : ""}`,
      );
    }
  }

  function syncAngleControls(): void {
    const part = selectedPart();
    if (!part) return;
    if (angleInput) angleInput.value = String(Math.round(part.angleDeg));
    updatePreviewAria();
  }

  function syncPivotControls(): void {
    const part = selectedPart();
    if (!part) return;
    if (pivotXInput) pivotXInput.value = String(roundTo(part.pivot.x, 1));
    if (pivotYInput) pivotYInput.value = String(roundTo(part.pivot.y, 1));
  }

  function syncDimControls(): void {
    const part = selectedPart();
    if (!part) return;
    for (const field of dimensionFields(part.shape)) {
      const input = dimInputs.get(field.key);
      if (input) input.value = String(roundTo(field.value, 1));
    }
  }

  function syncFlipButton(): void {
    const part = selectedPart();
    if (!part || !flipBtn) return;
    const pressed = Boolean(part.flipX);
    flipBtn.setAttribute("aria-pressed", pressed ? "true" : "false");
    flipBtn.classList.toggle("is-pressed", pressed);
    const label = flipBtn.querySelector<HTMLElement>(".flip-label");
    if (label) label.textContent = pressed ? "좌우 반전됨" : "좌우 반전";
  }

  function selectPart(partId: string | null, focusTree = false): void {
    if (partId && !getPart(working, partId)) return;
    if (selectedPartId === partId) return;
    selectedPartId = partId;
    hideMessages();
    renderTree();
    renderControls();
    renderPreview();
    if (focusTree && partId) {
      treeHost.querySelector<HTMLButtonElement>(`#builder-tree-${CSS.escape(partId)}`)?.focus({ preventScroll: true });
    }
    const part = selectedPart();
    if (part) announce(`${part.name} 파츠 선택, ${Math.round(part.angleDeg)}도`);
  }

  function renderControls(): void {
    withFocusPreserved(controlsHost, () => {
      clear(controlsHost);
      angleInput = null;
      pivotXInput = null;
      pivotYInput = null;
      dimInputs = new Map();
      flipBtn = null;
      const part = selectedPart();
      if (!part) {
        controlsHost.appendChild(h("p", { class: "panel-note" }, "왼쪽 파츠 트리에서 파츠를 선택하거나, 위 ‘파츠 추가’로 새 파츠를 붙여 보세요."));
        return;
      }
      const isRoot = part.parentId === null;

      /* 이름 */
      const partNameInput = h("input", {
        type: "text",
        id: "builder-part-name",
        class: "text-input",
        value: part.name,
        autocomplete: "off",
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          const clean = truncateChars(input.value.trim(), 12) || "파츠";
          part.name = clean;
          input.value = clean;
          dirty = true;
          hideMessages();
          renderTree();
          renderControls();
          renderPreview();
        },
      });

      /* 각도 */
      angleInput = h("input", {
        type: "number",
        id: "builder-angle-input",
        class: "num-input angle-input",
        min: "-180",
        max: "180",
        step: "1",
        value: String(Math.round(part.angleDeg)),
        "aria-label": `${part.name} 관절 각도(도)`,
        oninput: (event: Event) => {
          const raw = (event.target as HTMLInputElement).value;
          if (raw.trim() === "" || raw === "-" || raw === "+") return;
          const value = Number(raw);
          if (!Number.isFinite(value)) return;
          part.angleDeg = clampAngleDeg(value);
          dirty = true;
          hideMessages();
          updateTreeBadges();
          renderPreview();
        },
        onchange: (event: Event) => {
          const input = event.target as HTMLInputElement;
          input.value = String(Math.round(part.angleDeg));
          announce(`${part.name} 관절 ${Math.round(part.angleDeg)}도`);
        },
      });
      const setAngle = (value: number) => {
        part.angleDeg = clampAngleDeg(value);
        dirty = true;
        hideMessages();
        syncAngleControls();
        updateTreeBadges();
        renderPreview();
        announce(`${part.name} 관절 ${Math.round(part.angleDeg)}도`);
      };

      /* 관절 위치 */
      pivotXInput = h("input", {
        type: "number",
        id: "builder-pivot-x",
        class: "num-input",
        min: "-400",
        max: "400",
        step: "1",
        value: String(roundTo(part.pivot.x, 1)),
        oninput: (event: Event) => {
          const raw = (event.target as HTMLInputElement).value;
          if (raw.trim() === "" || raw === "-") return;
          const value = Number(raw);
          if (!Number.isFinite(value)) return;
          part.pivot.x = roundTo(clamp(value, -400, 400), 1);
          dirty = true;
          hideMessages();
          renderPreview();
        },
        onchange: () => {
          pivotXInput!.value = String(roundTo(part.pivot.x, 1));
        },
      });
      pivotYInput = h("input", {
        type: "number",
        id: "builder-pivot-y",
        class: "num-input",
        min: "-400",
        max: "400",
        step: "1",
        value: String(roundTo(part.pivot.y, 1)),
        oninput: (event: Event) => {
          const raw = (event.target as HTMLInputElement).value;
          if (raw.trim() === "" || raw === "-") return;
          const value = Number(raw);
          if (!Number.isFinite(value)) return;
          part.pivot.y = roundTo(clamp(value, -400, 400), 1);
          dirty = true;
          hideMessages();
          renderPreview();
        },
        onchange: () => {
          pivotYInput!.value = String(roundTo(part.pivot.y, 1));
        },
      });

      /* 도형 치수 */
      const dimRows = dimensionFields(part.shape).map((field) => {
        const input = h("input", {
          type: "number",
          id: `builder-dim-${field.key}`,
          class: "num-input",
          min: String(field.min),
          max: String(field.max),
          step: "1",
          value: String(roundTo(field.value, 1)),
          oninput: (event: Event) => {
            const raw = (event.target as HTMLInputElement).value;
            if (raw.trim() === "" || raw === "-") return;
            const value = Number(raw);
            if (!Number.isFinite(value)) return;
            setShapeDimension(part.shape, field.key, value);
            dirty = true;
            hideMessages();
            // 선 최소 길이 보정으로 다른 입력 값이 바뀔 수 있어 함께 맞춘다.
            if (part.shape.kind === "line") {
              const other = field.key === "x2" ? "y2" : field.key === "y2" ? "x2" : null;
              if (other) {
                const otherInput = dimInputs.get(other);
                if (otherInput) otherInput.value = String(roundTo((part.shape as unknown as Record<string, number>)[other], 1));
              }
            }
            renderPreview();
          },
          onchange: (event: Event) => {
            (event.target as HTMLInputElement).value = String(
              roundTo((part.shape as unknown as Record<string, number>)[field.key] ?? 0, 1),
            );
          },
        });
        dimInputs.set(field.key, input);
        return h(
          "div",
          { class: "field-col builder-dim-field" },
          h("label", { class: "field-label small", for: `builder-dim-${field.key}` }, field.label),
          input,
        );
      });

      /* 톤 */
      const toneSelect = h(
        "select",
        {
          id: "builder-tone",
          class: "select",
          onchange: (event: Event) => {
            part.tone = (event.target as HTMLSelectElement).value as PartTone;
            dirty = true;
            hideMessages();
            renderTree();
            renderPreview();
          },
        },
        ...(Object.keys(TONE_LABELS) as PartTone[]).map((tone) =>
          h("option", { value: tone, selected: part.tone === tone }, TONE_LABELS[tone]),
        ),
      );

      /* 좌우 반전 */
      flipBtn = h(
        "button",
        {
          type: "button",
          id: "builder-flip",
          class: `btn btn-ghost btn-sm toggle-btn${part.flipX ? " is-pressed" : ""}`,
          "aria-pressed": part.flipX ? "true" : "false",
          onclick: () => {
            part.flipX = !part.flipX;
            dirty = true;
            hideMessages();
            syncFlipButton();
            renderPreview();
            announce(`${part.name} 좌우 반전 ${part.flipX ? "켜짐" : "꺼짐"}`);
          },
        },
        icon("arrowLeftRight", 16),
        h("span", { class: "flip-label" }, part.flipX ? "좌우 반전됨" : "좌우 반전"),
      );

      const controls = h(
        "div",
        { class: "builder-controls-inner" },
        h("h4", { class: "builder-controls-title" }, `‘${part.name}’ 편집`, isRoot ? h("span", { class: "root-tag" }, "루트") : null),
        h(
          "div",
          { class: "field-col" },
          h("label", { class: "field-label small", for: "builder-part-name" }, "파츠 이름 (12자 이내)"),
          partNameInput,
        ),
        h(
          "div",
          { class: "angle-row builder-angle-row" },
          h("div", { class: "field-col" }, h("label", { class: "field-label small", for: "builder-angle-input" }, "관절 각도"), h("div", { class: "angle-input-wrap" }, angleInput, h("span", { "aria-hidden": "true" }, "°"))),
          h(
            "button",
            {
              type: "button",
              id: "builder-angle-minus",
              class: "btn btn-ghost btn-sm",
              "aria-label": `${part.name} 관절 5도 줄이기`,
              onclick: () => setAngle(part.angleDeg - 5),
            },
            "−5°",
          ),
          h(
            "button",
            {
              type: "button",
              id: "builder-angle-plus",
              class: "btn btn-ghost btn-sm",
              "aria-label": `${part.name} 관절 5도 늘리기`,
              onclick: () => setAngle(part.angleDeg + 5),
            },
            "+5°",
          ),
        ),
        h(
          "div",
          { class: "field-grid two" },
          h("div", { class: "field-col" }, h("label", { class: "field-label small", for: "builder-pivot-x" }, "관절 위치 X (부모 기준 px)"), pivotXInput),
          h("div", { class: "field-col" }, h("label", { class: "field-label small", for: "builder-pivot-y" }, "관절 위치 Y (부모 기준 px)"), pivotYInput),
        ),
        h("div", { class: "field-grid two builder-dims" }, ...dimRows),
        h(
          "div",
          { class: "field-grid two" },
          h("div", { class: "field-col" }, h("label", { class: "field-label small", for: "builder-tone" }, "실루엣 톤"), toneSelect),
          h("div", { class: "field-col builder-flip-field" }, h("span", { class: "field-label small" }, "파츠 방향"), flipBtn),
        ),
        h(
          "div",
          { class: "builder-part-actions", role: "group", "aria-label": "파츠 복제와 삭제" },
          h(
            "button",
            { type: "button", id: "builder-duplicate", class: "btn btn-ghost btn-sm", onclick: () => duplicateSelected(false) },
            icon("copy", 15),
            "복제",
          ),
          h(
            "button",
            { type: "button", id: "builder-symmetric", class: "btn btn-ghost btn-sm", onclick: () => duplicateSelected(true) },
            icon("arrowLeftRight", 15),
            "좌우 대칭 복제",
          ),
          h(
            "button",
            { type: "button", id: "builder-delete", class: "btn btn-ghost btn-sm btn-text-danger", onclick: () => void deleteSelected() },
            icon("trash", 15),
            "삭제",
          ),
        ),
        h(
          "p",
          { class: "panel-note compact" },
          "관절 위치는 부모 파츠의 관절을 원점(0, 0)으로 한 좌표예요. 선(막대)은 끝점이 다음 파츠를 붙이기 좋은 위치가 됩니다.",
        ),
      );
      controlsHost.appendChild(controls);
    });
  }

  function addPart(item: PaletteItem): void {
    hideMessages();
    if (working.parts.length >= MAX_PARTS) {
      showError(`파츠는 최대 ${MAX_PARTS}개까지 만들 수 있어요. 하나를 삭제한 뒤 다시 추가해 주세요.`);
      return;
    }
    const root = getRootPart(working) ?? working.parts[0];
    const parent = selectedPart() ?? root;
    if (!parent) {
      showError("인형에 루트 파츠가 없어 새 파츠를 붙일 수 없어요.");
      return;
    }
    const part: Part = {
      id: uid("part"),
      name: uniquePartName(working.parts, item.baseName),
      parentId: parent.id,
      pivot: defaultChildPivot(parent),
      angleDeg: 0,
      shape: deepClone(item.shape),
      tone: item.tone ?? "deep",
    };
    working.parts.push(part);
    selectedPartId = part.id;
    dirty = true;
    renderTree();
    renderControls();
    renderPreview();
    updateCount();
    announce(`${part.name} 파츠를 ‘${parent.name}’에 추가했어요. 관절 위치 ${Math.round(part.pivot.x)}, ${Math.round(part.pivot.y)}`);
  }

  function duplicateSelected(symmetric: boolean): void {
    const part = selectedPart();
    if (!part) return;
    hideMessages();
    if (part.parentId === null) {
      showError("루트 파츠는 복제할 수 없어요. 자식 파츠를 선택해 복제해 주세요.");
      return;
    }
    const copies = createDuplicatedSubtree(working.parts, part.id, symmetric);
    if (copies.length === 0) return;
    if (working.parts.length + copies.length > MAX_PARTS) {
      showError(
        `파츠는 최대 ${MAX_PARTS}개까지 만들 수 있어요. 복제하면 ${working.parts.length + copies.length}개가 되어 초과합니다. 하나를 삭제한 뒤 다시 시도해 주세요.`,
      );
      return;
    }
    working.parts.push(...copies);
    selectedPartId = copies[0].id;
    dirty = true;
    renderTree();
    renderControls();
    renderPreview();
    updateCount();
    const msg = symmetric ? "좌우 대칭으로 복제했어요." : "파츠를 복제했어요.";
    announce(`${part.name} ${msg}`);
    window.setTimeout(() => {
      treeHost.querySelector<HTMLButtonElement>(`#builder-tree-${CSS.escape(copies[0].id)}`)?.focus({ preventScroll: true });
    }, 0);
  }

  async function deleteSelected(): Promise<void> {
    const part = selectedPart();
    if (!part) return;
    hideMessages();
    if (part.parentId === null) {
      showError("루트 파츠는 삭제할 수 없어요. 인형 전체는 빌더를 닫고 ‘무대에서 빼기’로 삭제해 주세요.");
      return;
    }
    const descendants = descendantIds(working.parts, part.id);
    const total = 1 + descendants.length;
    const ok = await openConfirmDialog({
      title: "파츠를 삭제할까요?",
      message:
        total > 1
          ? `‘${part.name}’ 파츠와 자식 파츠 ${descendants.length}개를 함께 삭제할까요?`
          : `‘${part.name}’ 파츠를 삭제할까요?`,
      detail: "자식 파츠도 함께 사라집니다. 저장하면 이 인형의 키프레임 각도에서도 삭제됩니다.",
      confirmLabel: "함께 삭제",
      danger: true,
    });
    if (!ok) return;
    if (!getPart(working, part.id)) return;
    const removeIds = new Set([part.id, ...descendants]);
    working.parts = working.parts.filter((p) => !removeIds.has(p.id));
    selectedPartId = part.parentId && getPart(working, part.parentId) ? part.parentId : working.parts[0]?.id ?? null;
    dirty = true;
    renderTree();
    renderControls();
    renderPreview();
    updateCount();
    announce(`${part.name} 파츠${descendants.length > 0 ? `와 자식 ${descendants.length}개` : ""}를 삭제했어요.`);
    window.setTimeout(() => {
      if (selectedPartId) {
        treeHost.querySelector<HTMLButtonElement>(`#builder-tree-${CSS.escape(selectedPartId)}`)?.focus({ preventScroll: true });
      }
    }, 0);
  }

  function updateCount(): void {
    countEl.textContent = `파츠 ${working.parts.length} / ${MAX_PARTS}`;
    countEl.classList.toggle("is-full", working.parts.length >= MAX_PARTS);
  }

  function buildWorkingOutput(): Puppet | null {
    const cleanName = truncateChars(nameInput.value.replace(/\s+/g, " ").trim(), 20);
    if (!cleanName) {
      showError("인형 이름을 입력해 주세요. (1~20자)");
      nameInput.focus();
      return null;
    }
    if (working.parts.length === 0) {
      showError("인형에는 파츠가 하나 이상 있어야 해요. 오른쪽에서 파츠를 추가해 주세요.");
      return null;
    }
    const out = deepClone(working);
    out.name = cleanName;
    for (const part of out.parts) {
      part.name = truncateChars(part.name.trim() || "파츠", 12);
      if (part.angleDeg < -180 || part.angleDeg > 180) part.angleDeg = clampAngleDeg(part.angleDeg);
    }
    return out;
  }

  /* ───────────────────────── 미리보기 포인터 조작 ───────────────────────── */

  type BuilderDrag =
    | {
        kind: "joint";
        pointerId: number;
        partId: string;
        partName: string;
        startPointerAngle: number;
        startAngleDeg: number;
        lastBucket: number;
      }
    | {
        kind: "puppet";
        pointerId: number;
        startPointer: { x: number; y: number };
        startRoot: PuppetRoot;
      };
  let drag: BuilderDrag | null = null;

  function toDesign(event: PointerEvent): { x: number; y: number } {
    const rect = previewCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * 960,
      y: ((event.clientY - rect.top) / rect.height) * 540,
    };
  }

  function onPreviewPointerDown(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (drag) return;
    const point = toDesign(event);
    const rect = previewCanvas.getBoundingClientRect();
    const scale = Math.max(0.2, rect.width / 960);
    const pose = basePose(working);
    const handle = pickJointHandle(working, pose, point, Math.max(11, (event.pointerType === "touch" ? 16 : 10) / scale));
    if (handle) {
      const part = getPart(working, handle.partId);
      const context = jointDragContext(working, pose, handle.partId, point);
      if (part && context) {
        selectPart(handle.partId);
        drag = {
          kind: "joint",
          pointerId: event.pointerId,
          partId: handle.partId,
          partName: part.name,
          startPointerAngle: context.startPointerAngle,
          startAngleDeg: context.startAngleDeg,
          lastBucket: Math.round(context.startAngleDeg / 5),
        };
        previewCanvas.setPointerCapture(event.pointerId);
        previewCanvas.focus({ preventScroll: true });
        event.preventDefault();
        announce(`${part.name} 관절 선택, ${Math.round(context.startAngleDeg)}도`);
        return;
      }
    }
    const pick = pickPuppetPartAt(previewProject(), 0, point, { [working.id]: pose }, 4 / scale);
    if (pick) {
      selectPart(pick.part.id);
      drag = {
        kind: "puppet",
        pointerId: event.pointerId,
        startPointer: point,
        startRoot: { ...working.root },
      };
      previewCanvas.setPointerCapture(event.pointerId);
      previewCanvas.focus({ preventScroll: true });
      event.preventDefault();
      announce(`${pick.part.name} 선택, ${q(pose.angles[pick.part.id] ?? pick.part.angleDeg)}도`);
    }
  }

  function q(value: number): number {
    return Math.round(value);
  }

  function onPreviewPointerMove(event: PointerEvent): void {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = toDesign(event);
    if (drag.kind === "joint") {
      const part = getPart(working, drag.partId);
      if (!part) return;
      const pose = basePose(working);
      let angle: number;
      try {
        angle = rotateJoint(working, drag.partId, point, {
          pose,
          startPointerAngle: drag.startPointerAngle,
          startAngleDeg: drag.startAngleDeg,
          snapDeg: event.shiftKey ? 15 : 0,
        });
      } catch {
        return;
      }
      if (part.angleDeg === angle) return;
      part.angleDeg = angle;
      dirty = true;
      hideMessages();
      syncAngleControls();
      updateTreeBadges();
      renderPreview();
      const bucket = Math.round(angle / 5);
      if (bucket !== drag.lastBucket) {
        drag.lastBucket = bucket;
        announce(`${drag.partName} 관절 ${Math.round(angle)}도`);
      }
      return;
    }
    const dx = point.x - drag.startPointer.x;
    const dy = point.y - drag.startPointer.y;
    working.root.x = roundTo(Math.min(900, Math.max(60, drag.startRoot.x + dx)), 1);
    working.root.y = roundTo(Math.min(500, Math.max(40, drag.startRoot.y + dy)), 1);
    dirty = true;
    renderPreview();
  }

  function onPreviewPointerUp(event: PointerEvent): void {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = drag;
    drag = null;
    try {
      if (previewCanvas.hasPointerCapture(event.pointerId)) previewCanvas.releasePointerCapture(event.pointerId);
    } catch {
      // 이미 해제됨
    }
    if (current.kind === "joint") {
      const part = getPart(working, current.partId);
      if (part) announce(`${part.name} 관절 ${Math.round(part.angleDeg)}도로 조정했어요.`);
    }
  }

  /* ───────────────────────── DOM 구성 ───────────────────────── */

  const paletteGrid = (items: PaletteItem[], prefix: string) =>
    h(
      "div",
      { class: "pill-grid builder-palette" },
      ...items.map((item) =>
        h(
          "button",
          {
            type: "button",
            id: `builder-add-${prefix}${item.key}`,
            class: "pill-btn",
            "data-add-part": item.key,
            "aria-label": `${item.label} 파츠 추가`,
            onclick: () => addPart(item),
          },
          icon("plus", 15),
          item.label,
        ),
      ),
    );

  previewCanvas = h("canvas", {
    id: "builder-preview",
    class: "builder-canvas",
    width: "640",
    height: "360",
    tabindex: "0",
    role: "img",
    "aria-label": "인형 미리보기",
    "aria-describedby": "builder-preview-hint",
  });
  previewCtx = previewCanvas.getContext("2d");
  previewCanvas.addEventListener("pointerdown", onPreviewPointerDown);
  previewCanvas.addEventListener("pointermove", onPreviewPointerMove);
  previewCanvas.addEventListener("pointerup", onPreviewPointerUp);
  previewCanvas.addEventListener("pointercancel", onPreviewPointerUp);

  errorEl = h("p", { id: "builder-error", class: "field-error builder-error", role: "alert", hidden: true });
  noteEl = h("p", { id: "builder-note", class: "builder-note", role: "status", hidden: true });

  nameInput = h("input", {
    type: "text",
    id: "builder-name",
    class: "text-input builder-name-input",
    value: working.name,
    autocomplete: "off",
    "aria-label": "인형 이름 (20자 이내)",
    oninput: (event: Event) => {
      working.name = (event.target as HTMLInputElement).value;
      dirty = true;
      hideMessages();
      updatePreviewAria();
    },
  });

  countEl = h("span", { class: "count-badge", id: "builder-count" }, `파츠 ${working.parts.length} / ${MAX_PARTS}`);
  treeHost = h("div", { class: "builder-tree-host" });
  controlsHost = h("section", { id: "builder-controls", class: "builder-controls", "aria-label": "선택한 파츠 편집" });
  liveEl = h("div", { class: "sr-only", "aria-live": "polite", "aria-atomic": "true" });

  const content = h(
    "div",
    { class: "builder" },
    h(
      "div",
      { class: "builder-top" },
      h("label", { class: "field-label small", for: "builder-name" }, "인형 이름"),
      nameInput,
      countEl,
    ),
    h(
      "div",
      { class: "builder-grid" },
      h(
        "div",
        { class: "builder-left" },
        h(
          "div",
          { class: "builder-preview-frame" },
          previewCanvas,
        ),
        h(
          "p",
          { class: "builder-hint", id: "builder-preview-hint" },
          "미리보기에서 흰 핀을 끌면 관절이 회전하고, 인형을 끌면 위치가 옮겨져요. Shift를 누르면 15° 단위로 맞춰집니다. ←/→로 선택 파츠를 1°(Shift 5°) 조절할 수도 있어요.",
        ),
        h(
          "div",
          { class: "builder-tree-head" },
          h("h3", { class: "builder-subtitle" }, "파츠 트리"),
          h("span", { class: "builder-sublabel" }, "선택한 파츠에 새 파츠가 붙어요"),
        ),
        treeHost,
      ),
      h(
        "div",
        { class: "builder-right" },
        h(
          "section",
          { class: "builder-add", "aria-labelledby": "builder-add-title" },
          h("h3", { id: "builder-add-title", class: "builder-subtitle" }, "파츠 추가"),
          h("h4", { class: "builder-palette-label" }, "기본 도형"),
          paletteGrid(PRIMITIVE_PALETTE, ""),
          h("h4", { class: "builder-palette-label" }, "소품 부품 (8종)"),
          paletteGrid(MOTIF_PALETTE, "motif-"),
        ),
        errorEl,
        noteEl,
        controlsHost,
      ),
    ),
    liveEl,
  );

  const tryClose = async (): Promise<void> => {
    if (confirmingClose) return;
    if (!dirty) {
      handle?.close();
      return;
    }
    confirmingClose = true;
    const ok = await openConfirmDialog({
      title: "저장하지 않은 편집이 있어요",
      message: "인형 빌더를 닫으면 지금까지 바꾼 파츠·관절·모양이 사라져요.",
      detail: "저장하려면 ‘계속 편집’을 누른 뒤 오른쪽 아래 ‘저장’을 눌러 주세요.",
      confirmLabel: "저장하지 않고 나가기",
      cancelLabel: "계속 편집",
      danger: true,
    });
    confirmingClose = false;
    if (ok) {
      dirty = false;
      handle?.close();
    }
  };

  const footer = [
    h("button", { type: "button", id: "builder-close", class: "btn btn-ghost", onclick: () => void tryClose() }, "닫기"),
    h(
      "button",
      {
        type: "button",
        id: "builder-save-library",
        class: "btn btn-ghost",
        onclick: () => {
          const out = buildWorkingOutput();
          if (!out) return;
          try {
            const count = opts.onSaveToLibrary(out);
            errorEl.hidden = true;
            noteEl.textContent = `내 인형 보관함에 ‘${out.name}’을(를) 저장했어요. (${count}/${MAX_SAVED_PUPPETS})`;
            noteEl.hidden = false;
            announce(noteEl.textContent);
          } catch (error) {
            showError(error instanceof Error ? error.message : "보관함에 저장하지 못했어요.");
          }
        },
      },
      icon("star", 17),
      "내 인형에 저장",
    ),
    h(
      "button",
      {
        type: "button",
        id: "builder-save",
        class: "btn btn-primary",
        onclick: () => {
          const out = buildWorkingOutput();
          if (!out) return;
          try {
            opts.onSave(out);
            dirty = false;
            handle?.close();
          } catch (error) {
            showError(error instanceof Error ? error.message : "인형을 저장하지 못했어요.");
          }
        },
      },
      icon("check", 17),
      "저장",
    ),
  ];

  handle = openDialog({
    title: "인형 빌더",
    subtitle: "파츠를 이어 붙이고 관절을 움직여 인형을 만들어요",
    size: "xl",
    content,
    footer,
    className: "builder-dialog",
    onRequestClose: () => {
      if (!dirty) return true;
      void tryClose();
      return false;
    },
    onClose: () => {
      previewCanvas.removeEventListener("pointerdown", onPreviewPointerDown);
      previewCanvas.removeEventListener("pointermove", onPreviewPointerMove);
      previewCanvas.removeEventListener("pointerup", onPreviewPointerUp);
      previewCanvas.removeEventListener("pointercancel", onPreviewPointerUp);
    },
  });

  // 미리보기 캔버스 키보드: ←/→로 선택 파츠 1°(Shift 5°) 회전
  previewCanvas.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const part = selectedPart();
    if (!part) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 5 : 1);
    part.angleDeg = normalizeAngle(Math.round(part.angleDeg + delta));
    dirty = true;
    hideMessages();
    syncAngleControls();
    updateTreeBadges();
    renderPreview();
    announce(`${part.name} 관절 ${Math.round(part.angleDeg)}도`);
  });

  renderTree();
  renderControls();
  renderPreview();
  updateCount();
}
