import { clamp, deepClone, roundTime, roundTo, truncateChars } from "./math";
import { uid } from "./ids";
import {
  basePose,
  clonePuppet,
  defaultStageRoot,
  descendantIds,
  getRootPart,
} from "./puppet";
import { createPreset } from "../data/presets";
import {
  MAX_PUPPET_NAME_CHARS,
  MAX_STAGE_PUPPETS,
  MAX_TITLE_CHARS,
  MIN_DURATION,
  MAX_DURATION,
  type BackgroundTone,
  type EffectKind,
  type PoseValue,
  type Project,
  type Prop,
  type PropKind,
  type Puppet,
  type PuppetRoot,
  type SubtitleCue,
} from "./types";

export class ProjectLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectLimitError";
  }
}

export const DEFAULT_PROP_POSITION: Record<PropKind, { x: number; y: number; scale: number }> = {
  tree: { x: 190, y: 472, scale: 1 },
  house: { x: 760, y: 470, scale: 1 },
  moon: { x: 790, y: 112, scale: 0.8 },
  sun: { x: 190, y: 120, scale: 0.85 },
  cloud: { x: 520, y: 140, scale: 0.8 },
  grass: { x: 300, y: 490, scale: 0.9 },
  boat: { x: 480, y: 462, scale: 1 },
  mountain: { x: 480, y: 480, scale: 1 },
};

export function normalizeTitle(title: string): string {
  return truncateChars(title.replace(/\s+/g, " ").trim(), MAX_TITLE_CHARS);
}

export function uniqueTitle(base: string, suffix: string, max = MAX_TITLE_CHARS): string {
  const tail = suffix;
  const chars = Array.from(base.trim());
  const allowed = Math.max(1, max - Array.from(tail).length);
  return `${chars.slice(0, allowed).join("").trimEnd()}${tail}`;
}

export function uniquePuppetName(existing: Puppet[], desired: string, max = MAX_PUPPET_NAME_CHARS): string {
  const names = new Set(existing.map((p) => p.name));
  const clean = truncateChars(desired.trim() || "인형", max);
  if (!names.has(clean)) return clean;
  for (let n = 2; n < 100; n++) {
    const suffix = ` ${n}`;
    const base = Array.from(clean).slice(0, max - Array.from(suffix).length).join("").trimEnd();
    const candidate = `${base}${suffix}`;
    if (!names.has(candidate)) return candidate;
  }
  return truncateChars(`${clean} 복사`, max);
}

/** 새 공연 기본 장면: 따뜻한 막, 기본 사람 인형 1개, 달·구름·풀 소품 */
export function createEmptyProject(options: { title?: string; background?: BackgroundTone } = {}): Project {
  const now = Date.now();
  const person = createPreset("person");
  person.id = uid("puppet");
  person.root = defaultStageRoot(person, { scale: 1, centerX: 430, floorY: 456 });
  const project: Project = {
    id: uid("project"),
    title: normalizeTitle(options.title ?? "새 공연"),
    createdAt: now,
    updatedAt: now,
    durationSec: 15,
    background: options.background ?? "warm",
    props: [
      { id: uid("prop"), kind: "moon", x: 790, y: 112, scale: 0.78, flipX: false, layer: 1 },
      { id: uid("prop"), kind: "cloud", x: 610, y: 150, scale: 0.62, flipX: false, layer: 2 },
      { id: uid("prop"), kind: "grass", x: 150, y: 492, scale: 0.9, flipX: false, layer: 3 },
      { id: uid("prop"), kind: "grass", x: 820, y: 492, scale: 0.85, flipX: true, layer: 4 },
    ],
    puppets: [person],
    tracks: [],
    subtitles: [],
    effects: [],
    soundEnabled: true,
    intro: "none",
    outro: "none",
    fadeEdges: false,
    bgm: "none",
    camera: { zoom: 1, x: 480, y: 270 },
    version: 2,
  };
  return project;
}

export function cloneProjectData(project: Project): Project {
  return deepClone(project);
}

/** 같은 장면을 새 프로젝트로 복제한다. (id·제목·시각 갱신) */
export function duplicateProject(project: Project, newTitle?: string): Project {
  const now = Date.now();
  const copy = cloneProjectData(project);
  copy.id = uid("project");
  copy.title = normalizeTitle(newTitle ?? uniqueTitle(project.title, " 복사본"));
  copy.createdAt = now;
  copy.updatedAt = now;
  return copy;
}

/**
 * 무대에 인형을 추가한다. (project를 직접 변경)
 * 새 인형 id를 발급하고, 이름이 겹치면 번호를 붙인다.
 */
export function addPuppetToProject(
  project: Project,
  source: Puppet,
  opts: { position?: Partial<PuppetRoot>; baseY?: number } = {},
): Puppet {
  if (project.puppets.length >= MAX_STAGE_PUPPETS) {
    throw new ProjectLimitError("무대에는 인형을 최대 5개까지 놓을 수 있어요. 하나를 빼고 다시 추가해 주세요.");
  }
  const copy = clonePuppet(source, { newIds: true, id: uid("puppet") });
  copy.name = uniquePuppetName(project.puppets, source.name);
  const initialRoot = defaultStageRoot(copy, {
    scale: clamp(source.root?.scale ?? 1, 0.4, 2),
    centerX: 480,
    floorY: opts.baseY ?? 456,
  });
  copy.root = { ...initialRoot, ...(opts.position ?? {}) };
  project.puppets.push(copy);
  return copy;
}

/** 무대에서 인형과 키프레임 트랙을 제거한다. (project를 직접 변경) */
export function removePuppetFromProject(project: Project, puppetId: string): void {
  project.puppets = project.puppets.filter((p) => p.id !== puppetId);
  project.tracks = project.tracks.filter((t) => t.puppetId !== puppetId);
}

/** 소품 추가 (project를 직접 변경) */
export function addPropToProject(project: Project, kind: PropKind): Prop {
  if (project.props.length >= 12) {
    throw new ProjectLimitError("소품은 최대 12개까지 놓을 수 있어요. 하나를 삭제한 뒤 다시 추가해 주세요.");
  }
  const pos = DEFAULT_PROP_POSITION[kind];
  const maxLayer = project.props.reduce((max, p) => Math.max(max, p.layer), 0);
  const prop: Prop = {
    id: uid("prop"),
    kind,
    x: pos.x,
    y: pos.y,
    scale: pos.scale,
    flipX: false,
    layer: maxLayer + 1,
  };
  project.props.push(prop);
  return prop;
}

export function normalizePropLayers(props: Prop[]): void {
  const sorted = [...props].sort((a, b) => a.layer - b.layer);
  sorted.forEach((prop, index) => {
    prop.layer = index + 1;
  });
}

/** 소품 레이어를 한 칸 앞(dir=1) 또는 뒤(dir=-1)로 옮긴다. */
export function shiftPropLayer(project: Project, propId: string, dir: 1 | -1): boolean {
  const sorted = [...project.props].sort((a, b) => a.layer - b.layer);
  // 레이어 번호에 빈칸이 있어도 한 칸씩 확실히 움직이도록 먼저 1..n으로 정리한다.
  sorted.forEach((prop, i) => {
    prop.layer = i + 1;
  });
  const index = sorted.findIndex((p) => p.id === propId);
  if (index < 0) return false;
  const target = index + dir;
  if (target < 0 || target >= sorted.length) return false;
  const tmp = sorted[index];
  sorted[index] = sorted[target];
  sorted[target] = tmp;
  sorted.forEach((prop, i) => {
    prop.layer = i + 1;
  });
  return true;
}

/** 파츠(와 자식들)를 인형에서 제거한다. (project/인형을 직접 변경) 루트는 제거할 수 없다. */
export function removePartSubtree(puppet: Puppet, partId: string): string[] {
  const root = getRootPart(puppet);
  if (!root) throw new Error("인형의 루트 파츠를 찾지 못했어요.");
  if (root.id === partId) {
    throw new Error("루트 파츠는 삭제할 수 없어요. 인형 전체는 ‘무대에서 빼기’로 삭제해 주세요.");
  }
  const removed = [partId, ...descendantIds(puppet.parts, partId)];
  const removedSet = new Set(removed);
  puppet.parts = puppet.parts.filter((p) => !removedSet.has(p.id));
  return removed;
}

export type OverflowCounts = { keyframes: number; subtitles: number; effects: number; total: number };

/** 공연 길이를 줄일 때 영향을 받는 항목 수 (확인 모달용) */
export function countContentBeyondDuration(project: Project, newDuration: number): OverflowCounts {
  let keyframes = 0;
  for (const track of project.tracks) {
    keyframes += track.keyframes.filter((kf) => kf.timeSec > newDuration + 1e-6).length;
  }
  const subtitles = project.subtitles.filter(
    (cue) => cue.startSec >= newDuration - 1e-6 || cue.endSec > newDuration + 1e-6,
  ).length;
  const effects = project.effects.filter((e) => e.timeSec > newDuration + 1e-6).length;
  return { keyframes, subtitles, effects, total: keyframes + subtitles + effects };
}

/** 공연 길이를 바꾸며 끝을 넘는 항목을 정리한다. (project를 직접 변경) */
export function applyDurationChange(project: Project, newDurationInput: number): void {
  const newDuration = clamp(Math.round(newDurationInput), MIN_DURATION, MAX_DURATION);
  project.durationSec = newDuration;
  for (const track of project.tracks) {
    track.keyframes = track.keyframes.filter((kf) => kf.timeSec <= newDuration + 1e-6);
  }
  project.subtitles = project.subtitles
    .filter((cue) => cue.startSec < newDuration - 1e-6)
    .map((cue) => ({ ...cue, endSec: Math.min(cue.endSec, newDuration) }))
    .filter((cue) => cue.endSec > cue.startSec + 1e-6);
  project.effects = project.effects.filter((e) => e.timeSec <= newDuration + 1e-6);
  project.updatedAt = Date.now();
}

/** 새 포즈 객체를 안전하게 복제하고 각도를 1° 반올림한다. */
export function roundedPose(pose: PoseValue): PoseValue {
  const angles: Record<string, number> = {};
  for (const [key, value] of Object.entries(pose.angles)) {
    angles[key] = Math.round(value);
  }
  return {
    angles,
    root: {
      x: roundTo(pose.root.x, 1),
      y: roundTo(pose.root.y, 1),
      scale: roundTo(pose.root.scale, 3),
      flipX: pose.root.flipX,
    },
    opacity: clamp(roundTo(pose.opacity, 3), 0, 1),
  };
}

/** 트랙이 없으면 새 빈 트랙을 만들어 project.tracks에 넣는다. */
export function ensureTrack(project: Project, puppetId: string) {
  let track = project.tracks.find((t) => t.puppetId === puppetId);
  if (!track) {
    track = { puppetId, keyframes: [] };
    project.tracks.push(track);
  }
  return track;
}

export function dropEmptyTrack(project: Project, puppetId: string): void {
  project.tracks = project.tracks.filter((t) => !(t.puppetId === puppetId && t.keyframes.length === 0));
}

export function initialPoseFor(puppet: Puppet): PoseValue {
  return basePose(puppet);
}

export function timeLabelFor(t: number): string {
  return `${roundTime(t).toFixed(2)}초`;
}

export type { EffectKind, SubtitleCue };
