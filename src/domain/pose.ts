import { clamp, deepClone, easeInOut, lerp, lerpAngle, roundTime } from "./math";
import { uid } from "./ids";
import {
  MAX_DURATION,
  MAX_KEYFRAMES,
  type Easing,
  type Keyframe,
  type PoseValue,
  type PuppetTrack,
} from "./types";

export { lerpAngle } from "./math";

export class KeyframeLimitError extends Error {
  constructor() {
    super("키프레임이 가득 찼어요. 하나 삭제 후 저장해 주세요.");
    this.name = "KeyframeLimitError";
  }
}

export class KeyframeExistsError extends Error {
  constructor(public readonly timeSec: number) {
    super(`${timeSec.toFixed(2)}초에 이미 키프레임이 있어요. 덮어쓸지 확인해 주세요.`);
    this.name = "KeyframeExistsError";
  }
}

export class KeyframeCollisionError extends Error {
  constructor(public readonly timeSec: number) {
    super(`${timeSec.toFixed(2)}초에 다른 키프레임이 있어요. 다른 시각으로 옮겨 주세요.`);
    this.name = "KeyframeCollisionError";
  }
}

/** 누락된 각도·루트 값을 기본 포즈로 채운 새 포즈를 만든다. */
export function normalizePose(pose: Partial<PoseValue> | undefined, fallback: PoseValue): PoseValue {
  const angles: Record<string, number> = {};
  const keys = new Set<string>([
    ...Object.keys(fallback.angles),
    ...Object.keys(pose?.angles ?? {}),
  ]);
  for (const key of keys) {
    const value = pose?.angles?.[key];
    angles[key] = typeof value === "number" && Number.isFinite(value)
      ? value
      : (fallback.angles[key] ?? 0);
  }
  const root = pose?.root;
  return {
    angles,
    root: {
      x: root && Number.isFinite(root.x) ? root.x : fallback.root.x,
      y: root && Number.isFinite(root.y) ? root.y : fallback.root.y,
      scale: root && Number.isFinite(root.scale) ? root.scale : fallback.root.scale,
      flipX: root && typeof root.flipX === "boolean" ? root.flipX : fallback.root.flipX,
    },
    opacity: pose && Number.isFinite(pose.opacity) ? clamp(pose.opacity as number, 0, 1) : fallback.opacity,
  };
}

export function clonePose(pose: PoseValue): PoseValue {
  return {
    angles: { ...pose.angles },
    root: { ...pose.root },
    opacity: pose.opacity,
  };
}

/**
 * 시각 t의 포즈를 계산한다.
 * - 키프레임 0개: fallback
 * - 첫 키프레임 이전·마지막 이후: 첫/마지막 포즈 유지
 * - 구간: b.easing을 적용해 보간 (각도는 최단 회전, flipX는 a 값 유지)
 */
export function poseAt(
  track: PuppetTrack | undefined,
  t: number,
  fallback: PoseValue,
): PoseValue {
  const keyframes = track?.keyframes ?? [];
  if (keyframes.length === 0) {
    return clonePose(fallback);
  }
  const first = keyframes[0];
  if (t <= first.timeSec) {
    return normalizePose(clonePose(first.pose), fallback);
  }
  const last = keyframes[keyframes.length - 1];
  if (t >= last.timeSec) {
    return normalizePose(clonePose(last.pose), fallback);
  }

  let a = first;
  let b = last;
  for (let i = 0; i < keyframes.length - 1; i++) {
    const cur = keyframes[i];
    const next = keyframes[i + 1];
    if (t >= cur.timeSec && t <= next.timeSec) {
      a = cur;
      b = next;
      break;
    }
  }

  const span = b.timeSec - a.timeSec;
  const rawU = span <= 0 ? 1 : clamp((t - a.timeSec) / span, 0, 1);
  const u = b.easing === "linear" ? rawU : easeInOut(rawU);

  const poseA = normalizePose(a.pose, fallback);
  const poseB = normalizePose(b.pose, fallback);

  const angles: Record<string, number> = {};
  for (const id of Object.keys(poseA.angles)) {
    angles[id] = lerpAngle(poseA.angles[id] ?? 0, poseB.angles[id] ?? poseA.angles[id] ?? 0, u);
  }

  return {
    angles,
    root: {
      x: lerp(poseA.root.x, poseB.root.x, u),
      y: lerp(poseA.root.y, poseB.root.y, u),
      scale: lerp(poseA.root.scale, poseB.root.scale, u),
      // flipX는 불연속 값이므로 구간 시작 값을 유지한다.
      flipX: poseA.root.flipX,
    },
    opacity: clamp(lerp(poseA.opacity, poseB.opacity, u), 0, 1),
  };
}

/**
 * 현재 시각의 포즈를 키프레임으로 저장한다. (입력 track은 변경하지 않음)
 * 같은 시각(0.01초 반올림)이면 덮어쓰고, 새 시각인데 12개면 KeyframeLimitError.
 */
export function saveKeyframe(
  track: PuppetTrack,
  t: number,
  pose: PoseValue,
  easing: Easing = "easeInOut",
  newId?: string,
): PuppetTrack {
  const timeSec = roundTime(clamp(Number.isFinite(t) ? t : 0, 0, MAX_DURATION));
  const keyframes = track.keyframes.map((kf) => ({
    ...kf,
    pose: clonePose(kf.pose),
  }));
  const existingIndex = keyframes.findIndex((kf) => kf.timeSec === timeSec);
  const storedPose = clonePose(pose);

  if (existingIndex >= 0) {
    keyframes[existingIndex] = {
      ...keyframes[existingIndex],
      timeSec,
      easing,
      pose: storedPose,
    };
  } else {
    if (keyframes.length >= MAX_KEYFRAMES) {
      throw new KeyframeLimitError();
    }
    keyframes.push({
      id: newId ?? uid("kf"),
      timeSec,
      easing,
      pose: storedPose,
    });
  }
  keyframes.sort((a, b) => a.timeSec - b.timeSec);
  return { puppetId: track.puppetId, keyframes };
}

/** 키프레임 시각을 옮긴다. 다른 키프레임과 겹치면 KeyframeCollisionError. */
export function moveKeyframe(
  track: PuppetTrack,
  keyframeId: string,
  newTime: number,
  maxTimeSec = MAX_DURATION,
): PuppetTrack {
  const timeSec = roundTime(clamp(Number.isFinite(newTime) ? newTime : 0, 0, Math.min(maxTimeSec, MAX_DURATION)));
  const target = track.keyframes.find((kf) => kf.id === keyframeId);
  if (!target) {
    throw new Error("옮길 키프레임을 찾지 못했어요.");
  }
  const collision = track.keyframes.find((kf) => kf.id !== keyframeId && kf.timeSec === timeSec);
  if (collision) {
    throw new KeyframeCollisionError(timeSec);
  }
  const keyframes = track.keyframes
    .map((kf) => (kf.id === keyframeId ? { ...kf, timeSec } : { ...kf, pose: clonePose(kf.pose) }))
    .sort((a, b) => a.timeSec - b.timeSec);
  return { puppetId: track.puppetId, keyframes };
}

export function deleteKeyframe(track: PuppetTrack, keyframeId: string): PuppetTrack {
  return {
    puppetId: track.puppetId,
    keyframes: track.keyframes
      .filter((kf) => kf.id !== keyframeId)
      .map((kf) => ({ ...kf, pose: clonePose(kf.pose) })),
  };
}

export function setKeyframeEasing(track: PuppetTrack, keyframeId: string, easing: Easing): PuppetTrack {
  return {
    puppetId: track.puppetId,
    keyframes: track.keyframes.map((kf) =>
      kf.id === keyframeId ? { ...kf, easing } : { ...kf, pose: clonePose(kf.pose) },
    ),
  };
}

/** 현재 시각(0.01초 반올림)에 정확히 있는 키프레임 */
export function keyframeAt(track: PuppetTrack | undefined, t: number): Keyframe | undefined {
  if (!track) return undefined;
  const timeSec = roundTime(t);
  return track.keyframes.find((kf) => Math.abs(kf.timeSec - timeSec) < 0.0001);
}

/** 현재 시각 기준 이전·다음 키프레임 (온전 스킨 표시용) */
export function neighborKeyframes(
  track: PuppetTrack | undefined,
  t: number,
  tolerance = 0.02,
): { prev: Keyframe | null; next: Keyframe | null } {
  const list = track?.keyframes ?? [];
  let prev: Keyframe | null = null;
  let next: Keyframe | null = null;
  for (const kf of list) {
    if (kf.timeSec < t - tolerance) prev = kf;
    else if (kf.timeSec > t + tolerance && !next) next = kf;
  }
  return { prev, next };
}

/** 현재 시각과 사실상 같은(±0.02초) 키프레임 */
export function keyframeNear(track: PuppetTrack | undefined, t: number, tolerance = 0.02): Keyframe | undefined {
  if (!track) return undefined;
  return track.keyframes.find((kf) => Math.abs(kf.timeSec - t) <= tolerance);
}

/** 두 포즈가 UI 반올림 오차 안에서 같은지 비교한다. */
export function posesClose(a: PoseValue, b: PoseValue, angleTolerance = 0.51, rootTolerance = 0.05): boolean {
  if (a.root.flipX !== b.root.flipX) return false;
  if (Math.abs(a.root.x - b.root.x) > rootTolerance) return false;
  if (Math.abs(a.root.y - b.root.y) > rootTolerance) return false;
  if (Math.abs(a.root.scale - b.root.scale) > 0.002) return false;
  if (Math.abs(a.opacity - b.opacity) > 0.006) return false;
  const keys = new Set([...Object.keys(a.angles), ...Object.keys(b.angles)]);
  for (const key of keys) {
    const av = a.angles[key] ?? 0;
    const bv = b.angles[key] ?? 0;
    let diff = Math.abs(av - bv) % 360;
    if (diff > 180) diff = 360 - diff;
    if (diff > angleTolerance) return false;
  }
  return true;
}
