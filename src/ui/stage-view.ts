import { EditorStore } from "../app/store";
import { clamp, normalizeAngle, roundTo } from "../domain/math";
import { clonePose } from "../domain/pose";
import {
  basePose,
  getPart,
  jointDragContext,
  pickJointHandle,
  pickPuppetPartAt,
  poseInProject,
  rotateJoint,
  trackFor,
} from "../domain/puppet";
import { poseAt } from "../domain/pose";
import { STAGE_H, STAGE_W, type PoseValue, type Puppet } from "../domain/types";

type DragState =
  | {
      kind: "joint";
      pointerId: number;
      puppetId: string;
      partId: string;
      partName: string;
      startPointerAngle: number;
      startAngleDeg: number;
      lastAngle: number;
      lastBucket: number;
    }
  | {
      kind: "puppet";
      pointerId: number;
      puppetId: string;
      puppetName: string;
      startPointer: { x: number; y: number };
      startRoot: PoseValue["root"];
      moved: boolean;
    };

/**
 * 무대 캔버스의 포인터·키보드 입력을 편집기 Store의 포즈 변경으로 연결한다.
 * 렌더링은 Editor가 담당하고, 이 클래스는 히트 테스트·드래그·접근성 안내만 맡는다.
 */
export class StageView {
  private canvas: HTMLCanvasElement;
  private store: EditorStore;
  private announce: (message: string) => void;
  private drag: DragState | null = null;

  constructor(opts: {
    canvas: HTMLCanvasElement;
    store: EditorStore;
    announce: (message: string) => void;
  }) {
    this.canvas = opts.canvas;
    this.store = opts.store;
    this.announce = opts.announce;
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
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
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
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
  }

  private toDesign(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: ((event.clientX - rect.left) / rect.width) * STAGE_W,
      y: ((event.clientY - rect.top) / rect.height) * STAGE_H,
    };
  }

  private designScale(): number {
    const rect = this.canvas.getBoundingClientRect();
    return rect.width > 0 ? rect.width / STAGE_W : 1;
  }

  private currentPose(puppet: Puppet): PoseValue {
    const live = this.store.livePoses[puppet.id];
    if (live) return live;
    return poseAt(trackFor(this.store.project, puppet.id), this.store.currentTime, basePose(puppet));
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (this.store.playing || this.drag) return;
    const point = this.toDesign(event);
    const scale = Math.max(0.2, this.designScale());
    const handleRadius = (event.pointerType === "touch" ? 16 : 10) / scale;
    const store = this.store;

    // (1) 선택한 인형의 관절 핸들 → 회전 드래그
    const selected = store.project.puppets.find((p) => p.id === store.selectedPuppetId);
    if (selected) {
      const pose = this.currentPose(selected);
      const handle = pickJointHandle(selected, pose, point, Math.max(handleRadius, 11));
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
          this.canvas.setPointerCapture(event.pointerId);
          this.canvas.focus({ preventScroll: true });
          event.preventDefault();
          this.announce(`${part.name} 관절 선택, ${Math.round(context.startAngleDeg)}도`);
          return;
        }
      }
    }

    // (2) 인형 본체 → 선택 + 이동 드래그
    const margin = 3 / scale;
    const pick = pickPuppetPartAt(store.project, store.currentTime, point, store.livePoses, margin);
    if (pick) {
      const pose = pick.pose;
      store.selectPuppet(pick.puppet.id, pick.part.id);
      store.beginTransaction();
      this.drag = {
        kind: "puppet",
        pointerId: event.pointerId,
        puppetId: pick.puppet.id,
        puppetName: pick.puppet.name,
        startPointer: point,
        startRoot: { ...pose.root },
        moved: false,
      };
      this.canvas.setPointerCapture(event.pointerId);
      this.canvas.focus({ preventScroll: true });
      event.preventDefault();
      const angle = pose.angles[pick.part.id] ?? pick.part.angleDeg;
      this.announce(`${pick.puppet.name} 선택, ${pick.part.name} ${Math.round(angle)}도`);
      return;
    }

    // (3) 빈 무대 → 선택 해제
    store.clearSelection();
    this.announce("무대 선택을 해제했어요.");
  };

  private onPointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const store = this.store;
    if (drag.kind === "joint") {
      const puppet = store.project.puppets.find((p) => p.id === drag.puppetId);
      const pose = puppet ? this.currentPose(puppet) : null;
      if (!puppet || !pose) return;
      const point = this.toDesign(event);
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
      // 접근성: 매 픽셀이 아니라 5° 단위가 바뀔 때만 읽어 준다.
      if (bucket !== drag.lastBucket) {
        drag.lastBucket = bucket;
        this.announce(`${drag.partName} 관절 ${Math.round(angle)}도`);
      }
      return;
    }

    const puppet = store.project.puppets.find((p) => p.id === drag.puppetId);
    const pose = puppet ? store.livePoses[drag.puppetId] : null;
    if (!puppet || !pose) return;
    const point = this.toDesign(event);
    const dx = point.x - drag.startPointer.x;
    const dy = point.y - drag.startPointer.y;
    if (Math.hypot(dx, dy) > 2) drag.moved = true;
    if (!drag.moved) return;
    const nextPose = clonePose(pose);
    nextPose.root.x = roundTo(clamp(drag.startRoot.x + dx, 20, 940), 1);
    nextPose.root.y = roundTo(clamp(drag.startRoot.y + dy, 20, 520), 1);
    if (nextPose.root.x === pose.root.x && nextPose.root.y === pose.root.y) return;
    store.applyLivePose(drag.puppetId, nextPose, {
      label: `${drag.puppetName} 위치 이동`,
      reason: "pose",
    });
  };

  private onPointerUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.drag = null;
    try {
      if (this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      // 캡처가 이미 해제된 경우 무시
    }
    this.store.endTransaction();
    if (drag.kind === "joint") {
      const unsaved = this.store.hasUnsavedPose(drag.puppetId);
      this.announce(
        `${drag.partName} 관절 ${Math.round(drag.lastAngle)}도로 조정했어요.${unsaved ? " K를 눌러 키프레임으로 저장하세요." : ""}`,
      );
    } else if (drag.moved) {
      const pose = this.store.livePoses[drag.puppetId];
      if (pose) {
        this.announce(`${drag.puppetName} 위치 ${Math.round(pose.root.x)}, ${Math.round(pose.root.y)}`);
      }
    }
  };

  /** 캔버스에 포커스가 있을 때 ←/→로 선택 파츠를 1°(Shift 5°) 회전 */
  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const store = this.store;
    if (store.playing || !store.selectedPuppetId || !store.selectedPartId) return;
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
