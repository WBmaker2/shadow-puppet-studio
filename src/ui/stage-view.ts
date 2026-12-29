import { EditorStore } from "../app/store";
import { clamp, normalizeAngle, roundTo } from "../domain/math";
import { clonePose, poseAt } from "../domain/pose";
import { pickPropAt, propCornerHandles, snapPropDrag } from "../domain/prop-geometry";
import { stageScreenToWorld } from "../render/render-frame";
import {
  type Bounds,
  basePose,
  computePuppetBounds,
  getPart,
  jointDragContext,
  pickJointHandle,
  pickPuppetPartAt,
  rotateJoint,
  trackFor,
} from "../domain/puppet";
import {
  PROP_LABELS,
  STAGE_CENTER_X,
  STAGE_FLOOR_Y,
  STAGE_H,
  STAGE_W,
  type PoseValue,
  type Puppet,
  type PuppetRoot,
  type SnapGuides,
} from "../domain/types";

type JointDrag = {
  kind: "joint";
  pointerId: number;
  puppetId: string;
  partId: string;
  partName: string;
  startPointerAngle: number;
  startAngleDeg: number;
  lastAngle: number;
  lastBucket: number;
};

type PuppetDrag = {
  kind: "puppet";
  pointerId: number;
  puppetIds: string[];
  primaryId: string;
  startPointer: { x: number; y: number };
  startRoots: Record<string, PuppetRoot>;
  startBounds: Bounds;
  moved: boolean;
};

type PropDrag = {
  kind: "prop";
  pointerId: number;
  propId: string;
  propLabel: string;
  startPointer: { x: number; y: number };
  startX: number;
  startY: number;
  moved: boolean;
};

type PropResize = {
  kind: "prop-resize";
  pointerId: number;
  propId: string;
  propLabel: string;
  anchor: { x: number; y: number };
  startDistance: number;
  startScale: number;
  lastScale: number;
};

type DragState = JointDrag | PuppetDrag | PropDrag | PropResize;

export type StageViewOptions = {
  canvas: HTMLCanvasElement;
  store: EditorStore;
  announce: (message: string) => void;
  /** 드래그 중 중앙선·바닥선 스냅 가이드 (null이면 숨김) */
  onGuidesChange?: (guides: SnapGuides | null) => void;
};

function unionBounds(list: Bounds[]): Bounds {
  if (list.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return list.reduce((acc, b) => ({
    minX: Math.min(acc.minX, b.minX),
    minY: Math.min(acc.minY, b.minY),
    maxX: Math.max(acc.maxX, b.maxX),
    maxY: Math.max(acc.maxY, b.maxY),
  }));
}

/**
 * 무대 캔버스의 포인터·키보드 입력을 편집기 Store의 포즈·소품 변경으로 연결한다.
 * 우선순위: 선택 소품 모서리 핸들 → 선택 인형 관절 핸들 → 인형(Shift+클릭 함께 선택) → 소품 → 빈 무대.
 */
export class StageView {
  private canvas: HTMLCanvasElement;
  private store: EditorStore;
  private announce: (message: string) => void;
  private onGuidesChange?: (guides: SnapGuides | null) => void;
  private drag: DragState | null = null;
  private loupe: HTMLCanvasElement | null = null;
  private loupeFrame = 0;

  constructor(opts: StageViewOptions) {
    this.canvas = opts.canvas;
    this.store = opts.store;
    this.announce = opts.announce;
    this.onGuidesChange = opts.onGuidesChange;
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerCancel);
    this.canvas.addEventListener("keydown", this.onKeyDown);
    this.canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  private onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  destroy(): void {
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.canvas.removeEventListener("keydown", this.onKeyDown);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
    if (this.drag) {
      try {
        this.store.endTransaction();
      } catch {
        // 정리 중 오류는 무시
      }
      this.drag = null;
    }
    this.hideLoupe();
    this.onGuidesChange?.(null);
  }

  /** 화면 좌표 → 카메라(줌·이동)를 거꾸로 적용한 무대(세계) 좌표 */
  private toDesign(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    const screenX = ((event.clientX - rect.left) / rect.width) * STAGE_W;
    const screenY = ((event.clientY - rect.top) / rect.height) * STAGE_H;
    return stageScreenToWorld(this.store.project, screenX, screenY);
  }

  /** 손가락·마우스 1px이 무대(세계) 좌표에서 몇 단위인지 (카메라 배율 반영) */
  private designScale(): number {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0) return 1;
    const cam = this.store.project.camera;
    const zoom = cam && Number.isFinite(cam.zoom) ? Math.max(1, cam.zoom) : 1;
    return (rect.width / STAGE_W) * zoom;
  }

  /** 터치로 관절을 끌 때 손가락 주변을 2배로 비춰 주는 돋보기 */
  private updateLoupe(event: PointerEvent): void {
    if (!this.loupe) {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      this.loupe = document.createElement("canvas");
      this.loupe.className = "stage-loupe";
      this.loupe.width = 144;
      this.loupe.height = 144;
      this.loupe.setAttribute("aria-hidden", "true");
      parent.appendChild(this.loupe);
    }
    const rect = this.canvas.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / Math.max(1, rect.width)) * this.canvas.width;
    const py = ((event.clientY - rect.top) / Math.max(1, rect.height)) * this.canvas.height;
    if (this.loupeFrame) cancelAnimationFrame(this.loupeFrame);
    this.loupeFrame = requestAnimationFrame(() => {
      const loupe = this.loupe;
      if (!loupe || this.drag?.kind !== "joint") return;
      const lctx = loupe.getContext("2d");
      if (!lctx) return;
      const size = 144;
      const srcSize = Math.min(size * 0.9, this.canvas.width);
      lctx.clearRect(0, 0, size, size);
      lctx.fillStyle = "#120c18";
      lctx.fillRect(0, 0, size, size);
      lctx.drawImage(
        this.canvas,
        clamp(px - srcSize / 2, 0, Math.max(0, this.canvas.width - srcSize)),
        clamp(py - srcSize / 2, 0, Math.max(0, this.canvas.height - srcSize)),
        srcSize,
        srcSize,
        0,
        0,
        size,
        size,
      );
      lctx.strokeStyle = "rgba(255, 146, 43, 0.95)";
      lctx.lineWidth = 2;
      lctx.beginPath();
      lctx.arc(size / 2, size / 2, 11, 0, Math.PI * 2);
      lctx.stroke();
      lctx.beginPath();
      lctx.moveTo(size / 2 - 20, size / 2);
      lctx.lineTo(size / 2 - 14, size / 2);
      lctx.moveTo(size / 2 + 14, size / 2);
      lctx.lineTo(size / 2 + 20, size / 2);
      lctx.moveTo(size / 2, size / 2 - 20);
      lctx.lineTo(size / 2, size / 2 - 14);
      lctx.moveTo(size / 2, size / 2 + 14);
      lctx.lineTo(size / 2, size / 2 + 20);
      lctx.stroke();
      loupe.classList.add("is-visible");
    });
  }

  private hideLoupe(): void {
    if (this.loupeFrame) {
      cancelAnimationFrame(this.loupeFrame);
      this.loupeFrame = 0;
    }
    this.loupe?.classList.remove("is-visible");
  }

  private currentPose(puppet: Puppet): PoseValue {
    const live = this.store.livePoses[puppet.id];
    if (live) return live;
    return poseAt(trackFor(this.store.project, puppet.id), this.store.currentTime, basePose(puppet));
  }

  private beginCapture(event: PointerEvent): void {
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.focus({ preventScroll: true });
    event.preventDefault();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (this.store.playing || this.drag) return;
    const point = this.toDesign(event);
    const scale = Math.max(0.2, this.designScale());
    const touch = event.pointerType === "touch";
    // 터치 손가락은 핸들·관절·파츠 히트 영역을 넉넉히 넓힌다.
    const handleRadius = Math.max(touch ? 24 : 11, (touch ? 22 : 10) / scale);
    const store = this.store;

    // (1) 선택한 소품의 모서리 핸들 → 크기 조절
    const selectedProp = store.project.props.find((p) => p.id === store.selectedPropId);
    if (selectedProp) {
      let best: { x: number; y: number } | null = null;
      let bestDist = Infinity;
      for (const handle of propCornerHandles(selectedProp)) {
        const dist = Math.hypot(handle.x - point.x, handle.y - point.y);
        if (dist <= handleRadius && dist < bestDist) {
          best = handle;
          bestDist = dist;
        }
      }
      if (best) {
        const propLabel = PROP_LABELS[selectedProp.kind];
        store.beginTransaction();
        this.drag = {
          kind: "prop-resize",
          pointerId: event.pointerId,
          propId: selectedProp.id,
          propLabel,
          anchor: { x: selectedProp.x, y: selectedProp.y },
          startDistance: Math.max(1, Math.hypot(point.x - selectedProp.x, point.y - selectedProp.y)),
          startScale: selectedProp.scale,
          lastScale: selectedProp.scale,
        };
        this.beginCapture(event);
        this.announce(`${propLabel} 소품 크기 조절, ${Math.round(selectedProp.scale * 100)}%`);
        return;
      }
    }

    // (2) 선택한 인형의 관절 핸들 → 회전 드래그
    const selected = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (selected) {
      const pose = this.currentPose(selected);
      const handle = pickJointHandle(selected, pose, point, handleRadius);
      if (handle) {
        const part = getPart(selected, handle.partId);
        const context = jointDragContext(selected, pose, handle.partId, point);
        if (part && context) {
          store.selectPart(handle.partId);
          store.beginTransaction();
          this.drag = {
            kind: "joint",
            pointerId: event.pointerId,
            puppetId: selected.id,
            partId: handle.partId,
            partName: part.name,
            startPointerAngle: context.startPointerAngle,
            startAngleDeg: context.startAngleDeg,
            lastAngle: context.startAngleDeg,
            lastBucket: Math.round(context.startAngleDeg / 5),
          };
          this.beginCapture(event);
          this.announce(`${part.name} 관절 선택, ${Math.round(context.startAngleDeg)}도`);
          return;
        }
      }
    }

    // (3) 인형 본체 → 선택(Shift+클릭은 함께 선택) + 이동 드래그
    const margin = (touch ? 9 : 3) / scale;
    const pick = pickPuppetPartAt(store.project, store.currentTime, point, store.livePoses, margin);
    if (pick) {
      const hitId = pick.puppet.id;
      const primary = store.selectedPuppetId;
      if (event.shiftKey && primary && hitId !== primary) {
        const added = store.toggleGroupPuppet(hitId);
        const count = store.selectedGroupIds.length;
        this.canvas.focus({ preventScroll: true });
        event.preventDefault();
        this.announce(
          added
            ? `${pick.puppet.name}을(를) 함께 선택했어요. 함께 선택 ${count}개.`
            : `${pick.puppet.name}을(를) 함께 선택에서 뺐어요. 함께 선택 ${count}개.`,
        );
        return;
      }

      const currentGroup = store.selectedGroupIds;
      let dragIds: string[];
      if (!event.shiftKey && currentGroup.length > 1 && currentGroup.includes(hitId)) {
        // 이미 함께 선택한 인형을 잡으면 그룹 전체를 함께 옮긴다.
        dragIds = [...currentGroup];
      } else {
        store.selectPuppet(hitId, pick.part.id);
        dragIds = [hitId];
      }

      const startRoots: Record<string, PuppetRoot> = {};
      const boundsList: Bounds[] = [];
      for (const id of dragIds) {
        const member = store.project.puppets.find((p) => p.id === id);
        if (!member) continue;
        const pose = this.currentPose(member);
        startRoots[id] = { ...pose.root };
        boundsList.push(computePuppetBounds(member, pose));
      }
      const primaryId = store.selectedPuppetId ?? hitId;
      store.beginTransaction();
      this.drag = {
        kind: "puppet",
        pointerId: event.pointerId,
        puppetIds: dragIds,
        primaryId,
        startPointer: point,
        startRoots,
        startBounds: unionBounds(boundsList),
        moved: false,
      };
      this.beginCapture(event);
      if (dragIds.length > 1) {
        this.announce(`${dragIds.length}개 인형을 함께 선택했어요. 끌어서 함께 옮길 수 있어요.`);
      } else {
        this.announce(`${pick.puppet.name} 선택, ${pick.part.name} ${Math.round(pick.pose.angles[pick.part.id] ?? pick.part.angleDeg)}도`);
      }
      return;
    }

    // (4) 소품 본체 → 선택 + 이동 드래그
    const prop = pickPropAt(store.project, point, (touch ? 9 : 4) / scale);
    if (prop) {
      const propLabel = PROP_LABELS[prop.kind];
      store.selectProp(prop.id);
      store.beginTransaction();
      this.drag = {
        kind: "prop",
        pointerId: event.pointerId,
        propId: prop.id,
        propLabel,
        startPointer: point,
        startX: prop.x,
        startY: prop.y,
        moved: false,
      };
      this.beginCapture(event);
      this.announce(`${propLabel} 소품 선택, 위치 ${Math.round(prop.x)}, ${Math.round(prop.y)}`);
      return;
    }

    // (5) 빈 무대 → 선택 해제
    store.clearSelection();
    this.announce("무대 선택을 해제했어요.");
  };

  private onPointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const store = this.store;
    const point = this.toDesign(event);

    if (drag.kind === "joint") {
      const puppet = store.project.puppets.find((p) => p.id === drag.puppetId);
      const pose = puppet ? this.currentPose(puppet) : null;
      if (!puppet || !pose) return;
      if (event.pointerType === "touch") this.updateLoupe(event);
      let angle: number;
      try {
        angle = rotateJoint(puppet, drag.partId, point, {
          pose,
          startPointerAngle: drag.startPointerAngle,
          startAngleDeg: drag.startAngleDeg,
          snapDeg: event.shiftKey ? 15 : 0,
        });
      } catch {
        return;
      }
      const current = pose.angles[drag.partId];
      if (current === angle) {
        drag.lastAngle = angle;
        return;
      }
      const nextPose = clonePose(pose);
      nextPose.angles[drag.partId] = angle;
      store.applyLivePose(drag.puppetId, nextPose, {
        label: `${drag.partName} 관절 회전`,
        reason: "pose",
      });
      drag.lastAngle = angle;
      const bucket = Math.round(angle / 5);
      if (bucket !== drag.lastBucket) {
        drag.lastBucket = bucket;
        this.announce(`${drag.partName} 관절 ${Math.round(angle)}도`);
      }
      return;
    }

    if (drag.kind === "puppet") {
      const dxRaw = point.x - drag.startPointer.x;
      const dyRaw = point.y - drag.startPointer.y;
      if (!drag.moved && Math.hypot(dxRaw, dyRaw) > 2) drag.moved = true;
      if (!drag.moved) return;

      let dx = dxRaw;
      let dy = dyRaw;
      let guides: SnapGuides | null = null;
      if (!event.altKey) {
        const nextGuides: SnapGuides = {};
        const boundsCenterX = (drag.startBounds.minX + drag.startBounds.maxX) / 2 + dx;
        if (Math.abs(boundsCenterX - STAGE_CENTER_X) <= 8) {
          dx += STAGE_CENTER_X - boundsCenterX;
          nextGuides.vertical = STAGE_CENTER_X;
        }
        const boundsBottom = drag.startBounds.maxY + dy;
        if (Math.abs(boundsBottom - STAGE_FLOOR_Y) <= 8) {
          dy += STAGE_FLOOR_Y - boundsBottom;
          nextGuides.horizontal = STAGE_FLOOR_Y;
        }
        if (nextGuides.vertical !== undefined || nextGuides.horizontal !== undefined) guides = nextGuides;
      }
      this.onGuidesChange?.(guides);

      const multi = drag.puppetIds.length > 1;
      for (const id of drag.puppetIds) {
        const puppet = store.project.puppets.find((p) => p.id === id);
        const pose = puppet ? this.currentPose(puppet) : null;
        const startRoot = drag.startRoots[id];
        if (!puppet || !pose || !startRoot) continue;
        const nextPose = clonePose(pose);
        nextPose.root.x = roundTo(clamp(startRoot.x + dx, 20, 940), 1);
        nextPose.root.y = roundTo(clamp(startRoot.y + dy, 20, 520), 1);
        if (nextPose.root.x === pose.root.x && nextPose.root.y === pose.root.y) continue;
        store.applyLivePose(id, nextPose, {
          label: multi ? "인형 함께 이동" : `${puppet.name} 위치 이동`,
          reason: "pose",
        });
      }
      return;
    }

    if (drag.kind === "prop") {
      const dx = point.x - drag.startPointer.x;
      const dy = point.y - drag.startPointer.y;
      if (!drag.moved && Math.hypot(dx, dy) > 2) drag.moved = true;
      if (!drag.moved) return;
      const propNow = store.project.props.find((p) => p.id === drag.propId);
      if (!propNow) return;
      const snapped = snapPropDrag(
        propNow,
        roundTo(clamp(drag.startX + dx, 0, STAGE_W), 1),
        roundTo(clamp(drag.startY + dy, 0, STAGE_H), 1),
        !event.altKey,
      );
      this.onGuidesChange?.(snapped.guides);
      store.updateProp(
        drag.propId,
        { x: roundTo(clamp(snapped.x, 0, STAGE_W), 1), y: roundTo(clamp(snapped.y, 0, STAGE_H), 1) },
        `${drag.propLabel} 소품 이동`,
      );
      return;
    }

    // prop-resize
    const dist = Math.hypot(point.x - drag.anchor.x, point.y - drag.anchor.y);
    const nextScale = roundTo(clamp(drag.startScale * (dist / drag.startDistance), 0.2, 3), 3);
    if (nextScale === drag.lastScale) return;
    drag.lastScale = nextScale;
    store.updateProp(drag.propId, { scale: nextScale }, `${drag.propLabel} 소품 크기 변경`);
  };

  private finishDrag(event: PointerEvent, commit: boolean): void {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.drag = null;
    this.hideLoupe();
    try {
      if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // 이미 해제됨
    }
    this.onGuidesChange?.(null);
    if (commit) {
      this.store.endTransaction();
    } else {
      // 취소 시에도 현재까지의 이동은 되돌릴 수 있게 트랜잭션을 닫는다.
      this.store.endTransaction();
    }

    if (!commit) return;
    if (drag.kind === "joint") {
      const unsaved = this.store.hasUnsavedPose(drag.puppetId);
      this.announce(
        `${drag.partName} 관절 ${Math.round(drag.lastAngle)}도로 조정했어요.${unsaved ? " K를 눌러 키프레임으로 저장하세요." : ""}`,
      );
    } else if (drag.kind === "puppet") {
      if (!drag.moved) return;
      if (drag.puppetIds.length > 1) {
        this.announce(`${drag.puppetIds.length}개 인형을 함께 옮겼어요.`);
      } else {
        const pose = this.store.livePoses[drag.primaryId];
        const puppet = this.store.project.puppets.find((p) => p.id === drag.primaryId);
        if (pose) {
          this.announce(`${puppet?.name ?? "인형"} 위치 ${Math.round(pose.root.x)}, ${Math.round(pose.root.y)}`);
        }
      }
    } else if (drag.kind === "prop") {
      if (!drag.moved) return;
      const prop = this.store.project.props.find((p) => p.id === drag.propId);
      if (prop) this.announce(`${drag.propLabel} 소품 위치 ${Math.round(prop.x)}, ${Math.round(prop.y)}`);
    } else {
      this.announce(`${drag.propLabel} 소품 크기 ${Math.round(drag.lastScale * 100)}%`);
    }
  }

  private onPointerUp = (event: PointerEvent): void => {
    this.finishDrag(event, true);
  };

  private onPointerCancel = (event: PointerEvent): void => {
    this.finishDrag(event, false);
  };

  /** 캔버스 포커스: ←/→ 선택 파츠 1°(Shift 5°) 회전, 선택 소품은 방향키 1px(Shift 10px) 이동 */
  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const store = this.store;
    if (store.playing) return;

    if (store.selectedPropId && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      const prop = store.project.props.find((p) => p.id === store.selectedPropId);
      if (!prop) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      store.beginTransaction();
      store.updateProp(prop.id, { x: prop.x + dx, y: prop.y + dy }, `${PROP_LABELS[prop.kind]} 소품 이동`);
      store.endTransaction();
      const next = store.project.props.find((p) => p.id === prop.id);
      if (next) this.announce(`${PROP_LABELS[prop.kind]} 소품 위치 ${Math.round(next.x)}, ${Math.round(next.y)}`);
      return;
    }

    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (!store.selectedPuppetId || !store.selectedPartId) return;
    const puppet = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    const part = puppet ? getPart(puppet, store.selectedPartId) : undefined;
    if (!puppet || !part) return;
    event.preventDefault();
    event.stopPropagation();
    const pose = this.currentPose(puppet);
    const current = pose.angles[part.id] ?? part.angleDeg;
    const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 5 : 1);
    const angle = normalizeAngle(Math.round(current + delta));
    const nextPose = clonePose(pose);
    nextPose.angles[part.id] = angle;
    store.commitLivePose(puppet.id, nextPose, {
      label: `${part.name} 관절 회전`,
      reason: "pose",
    });
    const unsaved = store.hasUnsavedPose(puppet.id);
    this.announce(`${part.name} 관절 ${angle}도${unsaved ? " · K를 눌러 저장하세요" : ""}`);
  };
}
