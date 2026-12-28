import { clamp, deepClone, normalizeAngle, roundTime, roundTo } from "../domain/math";
import { uid } from "../domain/ids";
import {
  KeyframeCollisionError,
  KeyframeExistsError,
  KeyframeLimitError,
  clonePose,
  deleteKeyframe as deleteKeyframeDomain,
  keyframeAt,
  moveKeyframe as moveKeyframeDomain,
  poseAt,
  posesClose,
  saveKeyframe as saveKeyframeDomain,
  setKeyframeEasing as setKeyframeEasingDomain,
} from "../domain/pose";
import {
  basePose,
  getPart,
  trackFor,
} from "../domain/puppet";
import {
  addPropToProject,
  addPuppetToProject,
  applyDurationChange,
  normalizePropLayers,
  normalizeTitle,
  removePartSubtree,
  removePuppetFromProject,
  roundedPose,
  shiftPropLayer as shiftPropLayerDomain,
} from "../domain/project";
import {
  validateSubtitleCue,
  type SubtitleCueDraft,
  type SubtitleField,
} from "../domain/subtitles";
import { clampTime } from "../domain/timeline";
import {
  EFFECT_LABELS,
  MAX_DURATION,
  MAX_EFFECTS,
  MAX_KEYFRAMES,
  MAX_SUBTITLES,
  MIN_DURATION,
  type BackgroundTone,
  type Easing,
  type EffectEvent,
  type EffectKind,
  type PoseValue,
  type Project,
  type Prop,
  type PropKind,
  type Puppet,
  type PuppetRoot,
  type PuppetTrack,
  type SubtitleCue,
} from "../domain/types";

export class SubtitleValidationError extends Error {
  constructor(
    public readonly field: SubtitleField,
    message: string,
  ) {
    super(message);
    this.name = "SubtitleValidationError";
  }
}

export type ProjectChangeReason =
  | "pose"
  | "structure"
  | "props"
  | "subtitles"
  | "effects"
  | "keyframes"
  | "settings"
  | "history";

export type EditorEvent =
  | { type: "project"; reason: ProjectChangeReason }
  | { type: "time"; timeSec: number; source: "seek" | "play" }
  | { type: "poses"; puppetId?: string }
  | { type: "selection"; puppetId: string | null; partId: string | null; propId: string | null }
  | { type: "playback"; playing: boolean }
  | { type: "history" }
  | { type: "clipboard" };

type Listener = (event: EditorEvent) => void;

function withoutUpdatedAt(project: Project): string {
  return JSON.stringify({ ...project, updatedAt: 0 });
}

/**
 * 편집기 상태 저장소.
 * - 불변 Project 스냅샷 + 실행 취소/다시 실행 20단계
 * - 인형별 편집 중 포즈(livePoses)와 저장된 키프레임을 분리
 */
export class EditorStore {
  private _project: Project;
  private listeners = new Set<Listener>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private txSnapshot: string | null = null;

  currentTime = 0;
  playing = false;
  selectedPuppetId: string | null = null;
  selectedPartId: string | null = null;
  selectedPropId: string | null = null;
  livePoses: Record<string, PoseValue> = {};
  /** Shift+클릭으로 함께 선택한 추가 인형 id (대표 인형은 selectedPuppetId) */
  private groupIds: string[] = [];
  /** 현재 세션에서 복사한 포즈 (저장되지 않음) */
  poseClipboard: PoseValue | null = null;
  /** 복사한 포즈의 파츠 id·이름 순서 — 다른 인형에 붙여넣을 때 이름으로 관절을 이어 준다. */
  private poseClipboardParts: Array<{ id: string; name: string }> = [];

  get groupPuppetIds(): string[] {
    return this.groupIds.filter((id) => id !== this.selectedPuppetId && this._project.puppets.some((p) => p.id === id));
  }

  get selectedGroupIds(): string[] {
    return this.selectedPuppetId ? [this.selectedPuppetId, ...this.groupPuppetIds] : [];
  }

  constructor(project: Project) {
    this._project = deepClone(project);
    this.syncLivePosesInternal(this.currentTime);
  }

  get project(): Project {
    return this._project;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: EditorEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }

  /* ───────────────────────── 프로젝트 변경·실행 취소 ───────────────────────── */

  private pushUndo(snapshot: string): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > 20) this.undoStack.shift();
  }

  /** 드래그처럼 여러 번 갱신할 때 실행 취소를 한 단계로 묶는다. */
  beginTransaction(): void {
    if (this.txSnapshot !== null) return;
    this.txSnapshot = JSON.stringify(this._project);
  }

  endTransaction(): void {
    const snapshot = this.txSnapshot;
    this.txSnapshot = null;
    if (snapshot === null) return;
    if (snapshot !== JSON.stringify(this._project)) {
      this.pushUndo(snapshot);
      this.redoStack = [];
      this.emit({ type: "history" });
    }
  }

  /**
   * 프로젝트를 불변 갱신한다. 트랜잭션 밖이면 자동으로 실행 취소 스냅샷을 남긴다.
   * 내용이 그대로면 false를 돌려주고 이벤트를 보내지 않는다.
   */
  update(
    mutator: (draft: Project) => void,
    opts: { label?: string; reason: ProjectChangeReason },
  ): boolean {
    const beforeContent = withoutUpdatedAt(this._project);
    const draft = deepClone(this._project);
    mutator(draft);
    const afterContent = withoutUpdatedAt(draft);
    if (beforeContent === afterContent) return false;
    if (this.txSnapshot === null) {
      this.pushUndo(JSON.stringify(this._project));
      this.redoStack = [];
    }
    draft.updatedAt = Date.now();
    this._project = draft;
    this.emit({ type: "project", reason: opts.reason });
    return true;
  }

  private restoreSnapshot(snapshot: string): void {
    const restored = JSON.parse(snapshot) as Project;
    restored.updatedAt = Date.now();
    this._project = restored;
    this.currentTime = clampTime(this.currentTime, restored.durationSec, true);
    this.groupIds = [];
    this.pruneSelectionState();
    this.syncLivePosesInternal(this.currentTime);
    this.emit({ type: "project", reason: "history" });
    this.emit({ type: "time", timeSec: this.currentTime, source: "seek" });
    this.emit({ type: "poses" });
    this.emit({
      type: "selection",
      puppetId: this.selectedPuppetId,
      partId: this.selectedPartId,
      propId: this.selectedPropId,
    });
    this.emit({ type: "history" });
  }

  undo(): boolean {
    if (this.txSnapshot !== null) this.endTransaction();
    const snapshot = this.undoStack.pop();
    if (snapshot === undefined) return false;
    this.redoStack.push(JSON.stringify(this._project));
    if (this.redoStack.length > 20) this.redoStack.shift();
    this.restoreSnapshot(snapshot);
    return true;
  }

  redo(): boolean {
    if (this.txSnapshot !== null) this.endTransaction();
    const snapshot = this.redoStack.pop();
    if (snapshot === undefined) return false;
    this.pushUndo(JSON.stringify(this._project));
    this.restoreSnapshot(snapshot);
    return true;
  }

  /* ───────────────────────── 선택 ───────────────────────── */

  private emitSelection(): void {
    this.emit({
      type: "selection",
      puppetId: this.selectedPuppetId,
      partId: this.selectedPartId,
      propId: this.selectedPropId,
    });
  }

  selectPuppet(puppetId: string | null, partId?: string | null): void {
    if (puppetId === null) {
      if (this.selectedPuppetId === null && this.selectedPartId === null && this.selectedPropId === null && this.groupIds.length === 0) return;
      this.selectedPuppetId = null;
      this.selectedPartId = null;
      this.selectedPropId = null;
      this.groupIds = [];
      this.emitSelection();
      return;
    }
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) return;
    const prevPuppet = this.selectedPuppetId;
    const prevPart = this.selectedPartId;
    const prevProp = this.selectedPropId;
    const hadGroup = this.groupIds.length > 0;
    this.groupIds = [];
    this.selectedPuppetId = puppetId;
    this.selectedPropId = null;
    if (partId !== undefined) {
      this.selectedPartId = partId && getPart(puppet, partId) ? partId : null;
    } else if (prevPuppet !== puppetId || !this.selectedPartId || !getPart(puppet, this.selectedPartId)) {
      this.selectedPartId = null;
    }
    if (
      prevPuppet !== this.selectedPuppetId ||
      prevPart !== this.selectedPartId ||
      prevProp !== this.selectedPropId ||
      hadGroup
    ) {
      this.emitSelection();
    }
  }

  /** Shift+클릭으로 대표 인형 외의 인형을 함께 선택/해제한다. */
  toggleGroupPuppet(puppetId: string): boolean {
    if (!this._project.puppets.some((p) => p.id === puppetId)) return false;
    if (!this.selectedPuppetId) {
      this.selectPuppet(puppetId);
      return true;
    }
    if (puppetId === this.selectedPuppetId) return false;
    const existing = this.groupIds.indexOf(puppetId);
    if (existing >= 0) {
      this.groupIds.splice(existing, 1);
      this.emitSelection();
      return false;
    }
    this.groupIds.push(puppetId);
    this.emitSelection();
    return true;
  }

  clearGroupSelection(): void {
    if (this.groupIds.length === 0) return;
    this.groupIds = [];
    this.emitSelection();
  }

  selectPart(partId: string | null): void {
    if (!this.selectedPuppetId) {
      if (partId !== null) return;
    } else {
      const puppet = this._project.puppets.find((p) => p.id === this.selectedPuppetId);
      if (!puppet) return;
      if (partId !== null && !getPart(puppet, partId)) return;
    }
    if (this.selectedPartId === partId) return;
    this.selectedPartId = partId;
    this.emitSelection();
  }

  selectProp(propId: string | null): void {
    if (propId === null) {
      if (this.selectedPropId === null) return;
      this.selectedPropId = null;
      this.emitSelection();
      return;
    }
    if (!this._project.props.some((p) => p.id === propId)) return;
    const prev = `${this.selectedPuppetId}|${this.selectedPartId}|${this.selectedPropId}|${this.groupIds.join(",")}`;
    this.selectedPropId = propId;
    this.selectedPuppetId = null;
    this.selectedPartId = null;
    this.groupIds = [];
    if (prev !== `null|null|${propId}|`) this.emitSelection();
  }

  clearSelection(): void {
    if (
      this.selectedPuppetId === null &&
      this.selectedPartId === null &&
      this.selectedPropId === null &&
      this.groupIds.length === 0
    ) {
      return;
    }
    this.selectedPuppetId = null;
    this.selectedPartId = null;
    this.selectedPropId = null;
    this.groupIds = [];
    this.emitSelection();
  }

  private pruneSelectionState(): boolean {
    let changed = false;
    let puppet = this.selectedPuppetId
      ? this._project.puppets.find((p) => p.id === this.selectedPuppetId)
      : undefined;
    if (this.selectedPuppetId && !puppet) {
      this.selectedPuppetId = null;
      this.selectedPartId = null;
      changed = true;
    }
    if (this.selectedPuppetId) {
      puppet = this._project.puppets.find((p) => p.id === this.selectedPuppetId);
      if (this.selectedPartId && (!puppet || !getPart(puppet, this.selectedPartId))) {
        this.selectedPartId = null;
        changed = true;
      }
      if (this.selectedPropId !== null) {
        this.selectedPropId = null;
        changed = true;
      }
    }
    if (this.selectedPropId && !this._project.props.some((p) => p.id === this.selectedPropId)) {
      this.selectedPropId = null;
      changed = true;
    }
    const validGroup = this.groupIds.filter((id) => this._project.puppets.some((p) => p.id === id));
    if (validGroup.length !== this.groupIds.length) {
      this.groupIds = validGroup;
      changed = true;
    }
    return changed;
  }

  /* ───────────────────────── 시각·포즈 ───────────────────────── */

  private syncLivePosesInternal(t: number): void {
    const next: Record<string, PoseValue> = {};
    for (const puppet of this._project.puppets) {
      const track = trackFor(this._project, puppet.id);
      next[puppet.id] = poseAt(track, t, basePose(puppet));
    }
    this.livePoses = next;
  }

  syncLivePoses(t = this.currentTime): void {
    this.syncLivePosesInternal(t);
    this.emit({ type: "poses" });
  }

  setTime(timeSec: number, opts: { source: "seek" | "play"; sync?: boolean } = { source: "seek" }): void {
    const next = clampTime(timeSec, this._project.durationSec, opts.source === "seek");
    if (next === this.currentTime && opts.source === "seek") return;
    this.currentTime = next;
    this.emit({ type: "time", timeSec: next, source: opts.source });
    if (opts.sync !== false && !this.playing) {
      this.syncLivePoses(next);
    }
  }

  setPlaying(playing: boolean): void {
    if (this.playing === playing) return;
    this.playing = playing;
    this.emit({ type: "playback", playing });
  }

  getLivePose(puppetId: string): PoseValue | null {
    const live = this.livePoses[puppetId];
    return live ? clonePose(live) : null;
  }

  /** 저장하지 않은 포즈 초안을 버리고 현재 시각의 키프레임 포즈(또는 기본 포즈)로 되돌린다. */
  discardDraft(puppetId: string): boolean {
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) return false;
    const track = trackFor(this._project, puppetId);
    this.livePoses[puppetId] = poseAt(track, this.currentTime, basePose(puppet));
    this.emit({ type: "poses", puppetId });
    return true;
  }

  hasUnsavedPose(puppetId: string): boolean {
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    const live = this.livePoses[puppetId];
    if (!puppet || !live) return false;
    const track = trackFor(this._project, puppetId);
    // 키프레임이 없어도 투명도처럼 기본 포즈에 저장되지 않는 값은 K로 저장해야 한다.
    const saved = poseAt(track, this.currentTime, basePose(puppet));
    return !posesClose(live, saved);
  }

  /**
   * 포즈를 갱신한다. (트랜잭션이 열려 있으면 실행 취소를 묶고, 아니면 한 단계로 기록)
   * 키프레임이 없는 인형은 기본 파츠 각도·루트 위치도 함께 저장된다.
   */
  applyLivePose(
    puppetId: string,
    newPose: PoseValue,
    opts: { label: string; reason?: ProjectChangeReason } = { label: "포즈 변경" },
  ): void {
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) throw new Error("선택한 인형을 찾지 못했어요.");
    const pose = roundedPose(newPose);
    this.livePoses[puppetId] = pose;
    const track = trackFor(this._project, puppetId);
    const hasKeyframes = Boolean(track && track.keyframes.length > 0);
    if (!hasKeyframes) {
      this.update(
        (draft) => {
          const draftPuppet = draft.puppets.find((p) => p.id === puppetId);
          if (!draftPuppet) return;
          draftPuppet.root = { ...pose.root };
          for (const part of draftPuppet.parts) {
            const angle = pose.angles[part.id];
            if (typeof angle === "number" && Number.isFinite(angle)) {
              part.angleDeg = normalizeAngle(angle);
            }
          }
        },
        { label: opts.label, reason: opts.reason ?? "pose" },
      );
    }
    this.emit({ type: "poses", puppetId });
  }

  commitLivePose(
    puppetId: string,
    newPose: PoseValue,
    opts: { label: string; reason?: ProjectChangeReason } = { label: "포즈 변경" },
  ): void {
    this.beginTransaction();
    this.applyLivePose(puppetId, newPose, opts);
    this.endTransaction();
  }

  saveSelectedKeyframe(
    easing: Easing,
    opts: { overwrite?: boolean } = {},
  ): { timeSec: number; overwritten: boolean; count: number } {
    const puppetId = this.selectedPuppetId;
    if (!puppetId) throw new Error("먼저 무대에서 인형을 선택해 주세요.");
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) throw new Error("선택한 인형을 찾지 못했어요.");
    const timeSec = roundTime(clampTime(this.currentTime, this._project.durationSec, true));
    const existingTrack = trackFor(this._project, puppetId);
    const existing = keyframeAt(existingTrack, timeSec);
    if (existing && !opts.overwrite) {
      throw new KeyframeExistsError(timeSec);
    }
    const livePose = this.livePoses[puppetId] ?? poseAt(existingTrack, timeSec, basePose(puppet));
    const baseTrack: PuppetTrack = existingTrack ?? { puppetId, keyframes: [] };
    const nextTrack = saveKeyframeDomain(baseTrack, timeSec, livePose, easing);
    this.update(
      (draft) => {
        const idx = draft.tracks.findIndex((t) => t.puppetId === puppetId);
        if (idx >= 0) draft.tracks[idx] = nextTrack;
        else draft.tracks.push(nextTrack);
      },
      {
        label: existing ? `${puppet.name} 키프레임 덮어쓰기` : `${puppet.name} 키프레임 저장`,
        reason: "keyframes",
      },
    );
    return { timeSec, overwritten: Boolean(existing), count: nextTrack.keyframes.length };
  }

  deleteKeyframe(keyframeId: string): boolean {
    const puppetId = this.selectedPuppetId;
    if (!puppetId) return false;
    const track = trackFor(this._project, puppetId);
    if (!track || !track.keyframes.some((kf) => kf.id === keyframeId)) return false;
    const nextTrack = deleteKeyframeDomain(track, keyframeId);
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    this.update(
      (draft) => {
        const idx = draft.tracks.findIndex((t) => t.puppetId === puppetId);
        if (idx < 0) return;
        if (nextTrack.keyframes.length === 0) draft.tracks.splice(idx, 1);
        else draft.tracks[idx] = nextTrack;
      },
      { label: `${puppet?.name ?? "인형"} 키프레임 삭제`, reason: "keyframes" },
    );
    this.syncLivePoses(this.currentTime);
    return true;
  }

  moveKeyframe(keyframeId: string, newTime: number): number {
    const puppetId = this.selectedPuppetId;
    if (!puppetId) throw new Error("먼저 인형을 선택해 주세요.");
    const track = trackFor(this._project, puppetId);
    if (!track) throw new Error("옮길 키프레임을 찾지 못했어요.");
    const nextTrack = moveKeyframeDomain(track, keyframeId, newTime, this._project.durationSec);
    const moved = nextTrack.keyframes.find((kf) => kf.id === keyframeId);
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    this.update(
      (draft) => {
        const idx = draft.tracks.findIndex((t) => t.puppetId === puppetId);
        if (idx >= 0) draft.tracks[idx] = nextTrack;
      },
      { label: `${puppet?.name ?? "인형"} 키프레임 이동`, reason: "keyframes" },
    );
    this.syncLivePoses(this.currentTime);
    return moved?.timeSec ?? clampTime(newTime, this._project.durationSec, true);
  }

  setKeyframeEasing(keyframeId: string, easing: Easing): void {
    const puppetId = this.selectedPuppetId;
    if (!puppetId) return;
    const track = trackFor(this._project, puppetId);
    if (!track) return;
    const nextTrack = setKeyframeEasingDomain(track, keyframeId, easing);
    this.update(
      (draft) => {
        const idx = draft.tracks.findIndex((t) => t.puppetId === puppetId);
        if (idx >= 0) draft.tracks[idx] = nextTrack;
      },
      { label: "키프레임 보간 변경", reason: "keyframes" },
    );
  }

  /** 선택한 키프레임의 포즈를 현재 시각에 복제한다. */
  duplicateKeyframeToCurrent(keyframeId: string): number {
    const puppetId = this.selectedPuppetId;
    if (!puppetId) throw new Error("먼저 인형을 선택해 주세요.");
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) throw new Error("선택한 인형을 찾지 못했어요.");
    const track = trackFor(this._project, puppetId);
    const source = track?.keyframes.find((kf) => kf.id === keyframeId);
    if (!track || !source) throw new Error("복제할 키프레임을 찾지 못했어요.");
    const targetTime = roundTime(clampTime(this.currentTime, this._project.durationSec, true));
    if (Math.abs(targetTime - source.timeSec) < 0.005) {
      throw new Error("현재 시각이 원본 키프레임과 같아요. 다른 시각으로 이동한 뒤 복제해 주세요.");
    }
    if (keyframeAt(track, targetTime)) {
      throw new KeyframeExistsError(targetTime);
    }
    const nextTrack = saveKeyframeDomain(track, targetTime, source.pose, source.easing);
    this.update(
      (draft) => {
        const idx = draft.tracks.findIndex((t) => t.puppetId === puppetId);
        if (idx >= 0) draft.tracks[idx] = nextTrack;
      },
      { label: `${puppet.name} 키프레임 복제`, reason: "keyframes" },
    );
    return targetTime;
  }

  /* ───────────────────────── 포즈 클립보드 ───────────────────────── */

  copySelectedPose(): boolean {
    const puppetId = this.selectedPuppetId;
    const puppet = puppetId ? this._project.puppets.find((p) => p.id === puppetId) : undefined;
    if (!puppetId || !puppet) return false;
    const live = this.livePoses[puppetId] ?? poseAt(trackFor(this._project, puppetId), this.currentTime, basePose(puppet));
    this.poseClipboard = clonePose(live);
    this.poseClipboardParts = puppet.parts.map((part) => ({ id: part.id, name: part.name }));
    this.emit({ type: "clipboard" });
    return true;
  }

  /**
   * 복사해 둔 포즈를 선택한 인형에게 붙여넣는다.
   * 파츠 id가 같으면 그대로, 다르면 같은 이름의 파츠(예: ‘머리’, ‘왼팔’)에 각도를 옮기고
   * 짝이 없는 파츠는 현재 값/기본값을 유지한다.
   */
  pastePoseToSelected(): boolean {
    const clipboard = this.poseClipboard;
    const puppetId = this.selectedPuppetId;
    const puppet = puppetId ? this._project.puppets.find((p) => p.id === puppetId) : undefined;
    if (!clipboard || !puppetId || !puppet) return false;
    const live = this.livePoses[puppetId] ?? poseAt(trackFor(this._project, puppetId), this.currentTime, basePose(puppet));
    const next = clonePose(live);
    next.root = { ...clipboard.root };
    next.opacity = clipboard.opacity;
    const angleByName = new Map<string, number>();
    for (const source of this.poseClipboardParts) {
      const angle = clipboard.angles[source.id];
      if (typeof angle === "number" && !angleByName.has(source.name)) angleByName.set(source.name, angle);
    }
    for (const part of puppet.parts) {
      next.angles[part.id] =
        clipboard.angles[part.id] ?? angleByName.get(part.name) ?? live.angles[part.id] ?? part.angleDeg;
    }
    this.commitLivePose(puppetId, next, { label: "포즈 붙여넣기", reason: "pose" });
    return true;
  }

  /* ───────────────────────── 소품·무대 세트 ───────────────────────── */

  /** 배경 톤과 소품 구성을 한 번에 적용한다. (무대 세트) */
  applyStageSet(
    background: BackgroundTone,
    propSpecs: Array<{ kind: PropKind; x: number; y: number; scale: number; flipX: boolean }>,
  ): boolean {
    const changed = this.update(
      (draft) => {
        draft.background = background;
        draft.props = propSpecs.slice(0, 12).map((spec, index) => ({
          id: uid("prop"),
          kind: spec.kind,
          x: roundTo(clamp(spec.x, 0, 960), 1),
          y: roundTo(clamp(spec.y, 0, 540), 1),
          scale: roundTo(clamp(spec.scale, 0.2, 3), 3),
          flipX: Boolean(spec.flipX),
          layer: index + 1,
        }));
      },
      { label: "무대 세트 적용", reason: "props" },
    );
    if (changed && this.selectedPropId) {
      this.selectedPropId = null;
      this.emitSelection();
    }
    return changed;
  }

  /* ───────────────────────── 프로젝트 설정 ───────────────────────── */

  setTitle(title: string): boolean {
    const clean = normalizeTitle(title);
    if (!clean) return false;
    return this.update(
      (draft) => {
        draft.title = clean;
      },
      { label: "공연 이름 변경", reason: "settings" },
    );
  }

  setSoundEnabled(enabled: boolean): boolean {
    return this.update(
      (draft) => {
        draft.soundEnabled = enabled;
      },
      { label: enabled ? "효과음 켜기" : "효과음 끄기", reason: "settings" },
    );
  }

  setBackground(tone: Project["background"]): boolean {
    return this.update(
      (draft) => {
        draft.background = tone;
      },
      { label: "무대 배경 변경", reason: "settings" },
    );
  }

  setDuration(newDurationInput: number): boolean {
    const newDuration = clamp(Math.round(newDurationInput), MIN_DURATION, MAX_DURATION);
    if (newDuration === this._project.durationSec) return false;
    let changed = false;
    this.update(
      (draft) => {
        changed = true;
        applyDurationChange(draft, newDuration);
      },
      { label: "공연 길이 변경", reason: "settings" },
    );
    if (!changed) return false;
    this.currentTime = clampTime(this.currentTime, newDuration, true);
    this.emit({ type: "time", timeSec: this.currentTime, source: "seek" });
    this.syncLivePoses(this.currentTime);
    return true;
  }

  /* ───────────────────────── 자막 ───────────────────────── */

  private checkSubtitle(input: SubtitleCueDraft): SubtitleCueDraft {
    const result = validateSubtitleCue(input, this._project.durationSec);
    if (!result.ok) throw new SubtitleValidationError(result.field, result.message);
    return result.cue;
  }

  addSubtitle(input: SubtitleCueDraft): SubtitleCue {
    if (this._project.subtitles.length >= MAX_SUBTITLES) {
      throw new Error("자막은 최대 6개까지 넣을 수 있어요. 하나를 삭제한 뒤 다시 추가해 주세요.");
    }
    const cue: SubtitleCue = { id: uid("cue"), ...this.checkSubtitle(input) };
    this.update(
      (draft) => {
        draft.subtitles.push(cue);
      },
      { label: "자막 추가", reason: "subtitles" },
    );
    return cue;
  }

  updateSubtitle(id: string, input: SubtitleCueDraft): SubtitleCue | null {
    const existing = this._project.subtitles.find((c) => c.id === id);
    if (!existing) throw new Error("수정할 자막을 찾지 못했어요.");
    const checked = this.checkSubtitle(input);
    const next: SubtitleCue = { id, ...checked };
    this.update(
      (draft) => {
        const idx = draft.subtitles.findIndex((c) => c.id === id);
        if (idx >= 0) draft.subtitles[idx] = next;
      },
      { label: "자막 수정", reason: "subtitles" },
    );
    return next;
  }

  deleteSubtitle(id: string): boolean {
    if (!this._project.subtitles.some((c) => c.id === id)) return false;
    this.update(
      (draft) => {
        draft.subtitles = draft.subtitles.filter((c) => c.id !== id);
      },
      { label: "자막 삭제", reason: "subtitles" },
    );
    return true;
  }

  /* ───────────────────────── 효과음 ───────────────────────── */

  addEffect(kind: EffectKind, timeSec = this.currentTime): EffectEvent {
    if (this._project.effects.length >= MAX_EFFECTS) {
      throw new Error("효과음은 최대 12개까지 넣을 수 있어요. 하나를 삭제한 뒤 다시 추가해 주세요.");
    }
    const event: EffectEvent = {
      id: uid("fx"),
      kind,
      timeSec: clampTime(roundTime(timeSec), this._project.durationSec, true),
    };
    this.update(
      (draft) => {
        draft.effects.push(event);
      },
      { label: `${EFFECT_LABELS[kind]} 효과음 추가`, reason: "effects" },
    );
    return event;
  }

  moveEffect(id: string, timeSec: number): number {
    const existing = this._project.effects.find((e) => e.id === id);
    if (!existing) throw new Error("옮길 효과음을 찾지 못했어요.");
    const nextTime = clampTime(roundTime(timeSec), this._project.durationSec, true);
    this.update(
      (draft) => {
        const target = draft.effects.find((e) => e.id === id);
        if (target) target.timeSec = nextTime;
      },
      { label: "효과음 시각 변경", reason: "effects" },
    );
    return nextTime;
  }

  deleteEffect(id: string): boolean {
    if (!this._project.effects.some((e) => e.id === id)) return false;
    this.update(
      (draft) => {
        draft.effects = draft.effects.filter((e) => e.id !== id);
      },
      { label: "효과음 삭제", reason: "effects" },
    );
    return true;
  }

  /* ───────────────────────── 소품 ───────────────────────── */

  addProp(kind: PropKind): Prop | null {
    let createdId: string | null = null;
    this.update(
      (draft) => {
        createdId = addPropToProject(draft, kind).id;
      },
      { label: "소품 추가", reason: "props" },
    );
    if (!createdId) return null;
    const created = this._project.props.find((p) => p.id === createdId) ?? null;
    if (created) this.selectProp(created.id);
    return created;
  }

  updateProp(
    id: string,
    patch: Partial<Pick<Prop, "x" | "y" | "scale" | "flipX">>,
    label = "소품 조정",
  ): boolean {
    const changed = this.update(
      (draft) => {
        const prop = draft.props.find((p) => p.id === id);
        if (!prop) return;
        if (patch.x !== undefined && Number.isFinite(patch.x)) prop.x = roundTo(clamp(patch.x, 0, 960), 1);
        if (patch.y !== undefined && Number.isFinite(patch.y)) prop.y = roundTo(clamp(patch.y, 0, 540), 1);
        if (patch.scale !== undefined && Number.isFinite(patch.scale)) prop.scale = roundTo(clamp(patch.scale, 0.2, 3), 3);
        if (patch.flipX !== undefined) prop.flipX = Boolean(patch.flipX);
      },
      { label, reason: "props" },
    );
    return changed;
  }

  shiftPropLayer(id: string, dir: 1 | -1): boolean {
    let moved = false;
    this.update(
      (draft) => {
        moved = shiftPropLayerDomain(draft, id, dir);
      },
      { label: dir === 1 ? "소품을 앞으로" : "소품을 뒤로", reason: "props" },
    );
    return moved;
  }

  deleteProp(id: string): boolean {
    const existed = this._project.props.some((p) => p.id === id);
    if (!existed) return false;
    this.update(
      (draft) => {
        draft.props = draft.props.filter((p) => p.id !== id);
        normalizePropLayers(draft.props);
      },
      { label: "소품 삭제", reason: "props" },
    );
    if (this.selectedPropId === id) {
      this.selectedPropId = null;
      this.emitSelection();
    }
    return true;
  }

  /* ───────────────────────── 인형 ───────────────────────── */

  addPuppet(
    source: Puppet,
    opts: { position?: Partial<PuppetRoot>; baseY?: number } = {},
  ): Puppet {
    let createdId: string | null = null;
    this.update(
      (draft) => {
        createdId = addPuppetToProject(draft, source, opts).id;
      },
      { label: `${source.name} 인형 추가`, reason: "structure" },
    );
    if (!createdId) throw new Error("인형을 추가하지 못했어요.");
    const created = this._project.puppets.find((p) => p.id === createdId);
    if (!created) throw new Error("인형을 추가하지 못했어요.");
    // 다른 인형의 저장하지 않은 포즈 초안은 그대로 두고 새 인형의 포즈만 준비한다.
    this.livePoses = {
      ...this.livePoses,
      [created.id]: poseAt(trackFor(this._project, created.id), this.currentTime, basePose(created)),
    };
    this.emit({ type: "poses" });
    this.selectPuppet(created.id);
    return created;
  }

  removePuppet(id: string): string | null {
    const puppet = this._project.puppets.find((p) => p.id === id);
    if (!puppet) return null;
    const remaining = this._project.puppets.filter((p) => p.id !== id);
    this.update(
      (draft) => {
        removePuppetFromProject(draft, id);
      },
      { label: `${puppet.name} 인형 빼기`, reason: "structure" },
    );
    // 제거한 인형의 초안만 지우고 나머지 인형의 초안은 유지한다.
    const nextPoses = { ...this.livePoses };
    delete nextPoses[id];
    this.livePoses = nextPoses;
    const wasInGroup = this.groupIds.includes(id);
    this.groupIds = this.groupIds.filter((gid) => gid !== id);
    this.emit({ type: "poses" });
    if (this.selectedPuppetId === id) {
      this.selectPuppet(remaining[0]?.id ?? null);
    } else if (this.selectedPropId && !this._project.props.some((p) => p.id === this.selectedPropId)) {
      this.selectedPropId = null;
    } else if (wasInGroup) {
      this.emitSelection();
    }
    return puppet.name;
  }

  /** 인형 그리기 순서(레이어)를 한 칸 앞(dir=1) 또는 뒤(dir=-1)로 옮긴다. */
  movePuppetOrder(puppetId: string, dir: 1 | -1): boolean {
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) return false;
    let moved = false;
    this.update(
      (draft) => {
        const index = draft.puppets.findIndex((p) => p.id === puppetId);
        const target = index + dir;
        if (index < 0 || target < 0 || target >= draft.puppets.length) return;
        [draft.puppets[index], draft.puppets[target]] = [draft.puppets[target], draft.puppets[index]];
        moved = true;
      },
      { label: dir === 1 ? `${puppet.name} 인형을 앞으로` : `${puppet.name} 인형을 뒤로`, reason: "structure" },
    );
    return moved;
  }

  /**
   * 인형 빌더의 작업 사본을 프로젝트에 반영한다. (무대 배치 루트는 유지)
   * 새 파츠에는 현재 포즈 각도, 삭제된 파츠는 모든 키프레임에서 제거한다.
   */
  replacePuppetFromBuilder(puppetId: string, working: Puppet, label = "인형 편집"): boolean {
    const current = this._project.puppets.find((p) => p.id === puppetId);
    if (!current) throw new Error("편집할 인형을 찾지 못했어요.");
    const name = working.name.trim().slice(0, 20) || current.name;
    const newParts = deepClone(working.parts);
    if (newParts.length === 0) throw new Error("인형에는 파츠가 하나 이상 있어야 해요.");
    const ids = new Set(newParts.map((p) => p.id));
    if (ids.size !== newParts.length) throw new Error("파츠 id가 서로 겹쳐요.");
    const newPartIds = new Set(newParts.map((p) => p.id));
    const live = this.livePoses[puppetId] ?? basePose(current);
    const fallbackAngles: Record<string, number> = { ...live.angles };
    for (const part of newParts) {
      if (fallbackAngles[part.id] === undefined) fallbackAngles[part.id] = part.angleDeg;
    }

    const changed = this.update(
      (draft) => {
        const draftPuppet = draft.puppets.find((p) => p.id === puppetId);
        if (!draftPuppet) return;
        draftPuppet.name = name;
        draftPuppet.parts = newParts;
        // 무대 배치 위치(draftPuppet.root)는 그대로 둔다.
        const track = draft.tracks.find((t) => t.puppetId === puppetId);
        if (track) {
          for (const kf of track.keyframes) {
            const angles: Record<string, number> = {};
            for (const part of newParts) {
              const oldVal = kf.pose.angles[part.id];
              angles[part.id] = normalizeAngle(
                Math.round(typeof oldVal === "number" && Number.isFinite(oldVal) ? oldVal : fallbackAngles[part.id] ?? part.angleDeg),
              );
            }
            kf.pose.angles = angles;
          }
        }
      },
      { label, reason: "structure" },
    );

    // 선택한 파츠가 사라졌으면 해제한다.
    if (this.selectedPuppetId === puppetId && this.selectedPartId && !newPartIds.has(this.selectedPartId)) {
      this.selectedPartId = null;
      this.emitSelection();
    }
    // 구조가 바뀐 인형만 다시 계산하고 다른 인형의 초안은 유지한다.
    const updatedPuppet = this._project.puppets.find((p) => p.id === puppetId);
    if (updatedPuppet) {
      this.livePoses = {
        ...this.livePoses,
        [puppetId]: poseAt(trackFor(this._project, puppetId), this.currentTime, basePose(updatedPuppet)),
      };
    }
    this.emit({ type: "poses" });
    return changed;
  }

  /** 무대에서 파츠(자식 포함)를 삭제하고 키프레임 각도에서도 지운다. */
  deletePart(puppetId: string, partId: string): boolean {
    const puppet = this._project.puppets.find((p) => p.id === puppetId);
    if (!puppet) throw new Error("인형을 찾지 못했어요.");
    const part = getPart(puppet, partId);
    if (!part) throw new Error("삭제할 파츠를 찾지 못했어요.");
    let removed: string[] = [];
    this.update(
      (draft) => {
        const draftPuppet = draft.puppets.find((p) => p.id === puppetId);
        if (!draftPuppet) return;
        removed = removePartSubtree(draftPuppet, partId);
        const removedSet = new Set(removed);
        const track = draft.tracks.find((t) => t.puppetId === puppetId);
        if (track) {
          for (const kf of track.keyframes) {
            for (const id of removedSet) delete kf.pose.angles[id];
          }
        }
      },
      { label: `‘${part.name}’ 파츠 삭제`, reason: "structure" },
    );
    if (removed.length === 0) return false;
    if (this.selectedPuppetId === puppetId && this.selectedPartId && removed.includes(this.selectedPartId)) {
      this.selectedPartId = part.parentId && getPart(this._project.puppets.find((p) => p.id === puppetId)!, part.parentId) ? part.parentId : null;
      this.emitSelection();
    }
    this.syncLivePosesInternal(this.currentTime);
    this.emit({ type: "poses" });
    return true;
  }

  /** 키프레임 최대 개수 상수 재수출 (UI 표시용) */
  get maxKeyframes(): number {
    return MAX_KEYFRAMES;
  }
}

export { KeyframeCollisionError, KeyframeExistsError, KeyframeLimitError };
