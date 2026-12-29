import { charLength, deepClone, isFiniteNumber } from "../domain/math";
import { migrateProjectPayload } from "../domain/migrations";
import {
  BACKGROUND_TONES,
  BGM_KINDS,
  CAMERA_MAX_ZOOM,
  CAMERA_MIN_ZOOM,
  EFFECT_KINDS,
  INTRO_KINDS,
  MAX_DURATION,
  MAX_EFFECTS,
  MAX_JSON_BYTES,
  MAX_KEYFRAMES,
  MAX_PARTS,
  MAX_PROPS,
  MAX_SPEAKER_CHARS,
  MAX_STAGE_PUPPETS,
  MAX_SUBTITLE_CHARS,
  MAX_SUBTITLES,
  MAX_TITLE_CHARS,
  MIN_DURATION,
  MOTIF_KINDS,
  OUTRO_KINDS,
  PROP_KINDS,
  STAGE_H,
  STAGE_W,
  type BackgroundTone,
  type BgmKind,
  type Easing,
  type EffectEvent,
  type EffectKind,
  type IntroKind,
  type OutroKind,
  type Keyframe,
  type MotifKind,
  type Part,
  type PartShape,
  type PartTone,
  type PoseValue,
  type Project,
  type ProjectExport,
  type Prop,
  type PropKind,
  type Puppet,
  type PuppetTrack,
  type SubtitleCue,
} from "../domain/types";

export type JsonParseResult =
  | { ok: true; project: Project }
  | { ok: false; error: string };

class ProjectFileError extends Error {}

function fail(message: string): never {
  throw new ProjectFileError(message);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireObject(value: unknown, label: string): Record<string, unknown> {
  if (!isObject(value)) fail(`${label} 정보가 올바르지 않아요.`);
  return value;
}

function requireString(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  minChars: number,
  maxChars: number,
  options: { trim?: boolean; noNewline?: boolean } = {},
): string {
  const raw = obj[key];
  if (typeof raw !== "string") fail(`${label} 값이 문자열이 아니에요.`);
  if (options.noNewline && (raw.includes("\n") || raw.includes("\r"))) {
    fail(`${label}에는 줄바꿈을 넣을 수 없어요.`);
  }
  const checked = options.trim === false ? raw : raw.trim();
  const len = charLength(checked);
  if (len < minChars || len > maxChars) {
    fail(`${label}은(는) ${minChars}~${maxChars}자여야 해요.`);
  }
  return checked;
}

function requireNumber(
  obj: Record<string, unknown>,
  key: string,
  label: string,
  min: number,
  max: number,
): number {
  const raw = obj[key];
  if (!isFiniteNumber(raw)) fail(`${label} 값이 올바른 숫자가 아니에요.`);
  if (raw < min || raw > max) {
    fail(`${label} 값이 허용 범위(${min}~${max})를 벗어났어요.`);
  }
  return raw;
}

function requireBoolean(obj: Record<string, unknown>, key: string, label: string): boolean {
  const raw = obj[key];
  if (typeof raw !== "boolean") fail(`${label} 값은 true 또는 false여야 해요.`);
  return raw as boolean;
}

function requireId(obj: Record<string, unknown>, label: string): string {
  return requireString(obj, "id", label, 1, 80, { trim: false });
}

function requireArray(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) fail(`${label} 목록이 배열이 아니에요.`);
  if (value.length > max) fail(`${label}은(는) 최대 ${max}개까지 불러올 수 있어요.`);
  return value;
}

function validateShape(raw: unknown): PartShape {
  const obj = requireObject(raw, "파츠 도형");
  const kind = obj.kind;
  const dim = (key: string, min = 4, max = 400): number => requireNumber(obj, key, "파츠 도형 값", min, max);
  switch (kind) {
    case "circle":
      return { kind: "circle", radius: dim("radius") };
    case "ellipse":
      return { kind: "ellipse", rx: dim("rx"), ry: dim("ry") };
    case "rect":
      return { kind: "rect", w: dim("w"), h: dim("h"), radius: dim("radius", 0, 400) };
    case "capsule":
      return { kind: "capsule", w: dim("w"), h: dim("h") };
    case "triangle":
      return { kind: "triangle", w: dim("w"), h: dim("h") };
    case "line": {
      const x2 = dim("x2", -400, 400);
      const y2 = dim("y2", -400, 400);
      const thickness = dim("thickness");
      if (Math.hypot(x2, y2) < 4) fail("선(막대) 파츠의 길이는 4px 이상이어야 해요.");
      return { kind: "line", x2, y2, thickness };
    }
    case "motif": {
      if (typeof obj.motif !== "string" || !MOTIF_KINDS.includes(obj.motif as MotifKind)) {
        fail("파츠 도형의 소품 부품 종류가 올바르지 않아요.");
      }
      return { kind: "motif", motif: obj.motif as MotifKind, size: dim("size") };
    }
    default:
      fail("파츠 도형 종류가 올바르지 않아요.");
  }
}

export function validatePuppetShape(raw: unknown): PartShape {
  return validateShape(raw);
}

function validatePart(raw: unknown, index: number): Part {
  const obj = requireObject(raw, `${index + 1}번째 파츠`);
  const id = requireId(obj, "파츠 id");
  const name = requireString(obj, "name", "파츠 이름", 1, 12);
  let parentId: string | null = null;
  if (obj.parentId !== null) {
    if (typeof obj.parentId !== "string" || obj.parentId.length === 0 || obj.parentId.length > 80) {
      fail("파츠의 부모 id가 올바르지 않아요.");
    }
    parentId = obj.parentId;
  }
  const pivot = requireObject(obj.pivot, "파츠 관절 위치");
  const px = requireNumber(pivot, "x", "관절 위치 X", -400, 400);
  const py = requireNumber(pivot, "y", "관절 위치 Y", -400, 400);
  const angleDeg = requireNumber(obj, "angleDeg", "관절 각도", -180, 180);
  const tone = obj.tone;
  if (tone !== "ink" && tone !== "deep" && tone !== "soft") {
    fail("파츠의 실루엣 톤이 올바르지 않아요.");
  }
  if (obj.flipX !== undefined && typeof obj.flipX !== "boolean") {
    fail("파츠 좌우 반전 값이 올바르지 않아요.");
  }
  const part: Part = {
    id,
    name,
    parentId,
    pivot: { x: px, y: py },
    angleDeg,
    shape: validateShape(obj.shape),
    tone: tone as PartTone,
  };
  if (obj.flipX === true) part.flipX = true;
  return part;
}

export function validatePuppetInput(raw: unknown): Puppet {
  const obj = requireObject(raw, "인형");
  const id = requireId(obj, "인형 id");
  const name = requireString(obj, "name", "인형 이름", 1, 20);
  const rawParts = requireArray(obj.parts, "인형 파츠", MAX_PARTS);
  if (rawParts.length === 0) fail("인형에는 파츠가 하나 이상 있어야 해요.");
  const parts = rawParts.map((p, i) => validatePart(p, i));
  const ids = new Set(parts.map((p) => p.id));
  if (ids.size !== parts.length) fail("인형 안에 같은 파츠 id가 두 번 들어 있어요.");
  const roots = parts.filter((p) => p.parentId === null);
  if (roots.length !== 1) fail("인형에는 루트 파츠가 정확히 하나 있어야 해요.");
  for (const part of parts) {
    if (part.parentId !== null) {
      if (!ids.has(part.parentId)) fail("파츠의 부모를 찾을 수 없어요.");
      if (part.parentId === part.id) fail("파츠가 자기 자신을 부모로 가질 수 없어요.");
    }
  }
  // 순환 참조 검사
  for (const part of parts) {
    const seen = new Set<string>([part.id]);
    let cur: Part | undefined = part;
    while (cur?.parentId) {
      if (seen.has(cur.parentId)) fail("파츠 연결에 순환 참조가 있어요.");
      seen.add(cur.parentId);
      cur = parts.find((p) => p.id === cur!.parentId);
    }
  }
  const root = requireObject(obj.root, "인형 무대 위치");
  return {
    id,
    name,
    parts,
    root: {
      x: requireNumber(root, "x", "인형 가로 위치", -100, 1200),
      y: requireNumber(root, "y", "인형 세로 위치", -100, 800),
      scale: requireNumber(root, "scale", "인형 크기", 0.1, 4),
      flipX: requireBoolean(root, "flipX", "인형 좌우 반전"),
    },
  };
}

function validatePose(raw: unknown, partIds: Set<string>): PoseValue {
  const obj = requireObject(raw, "포즈");
  const rawAngles = requireObject(obj.angles, "포즈 관절 각도");
  const angles: Record<string, number> = {};
  for (const [key, value] of Object.entries(rawAngles)) {
    if (!partIds.has(key)) fail("키프레임에 인형에 없는 파츠 각도가 들어 있어요.");
    if (!isFiniteNumber(value) || value < -180 || value > 180) {
      fail("키프레임 관절 각도가 허용 범위(-180~180)를 벗어났어요.");
    }
    angles[key] = value;
  }
  const root = requireObject(obj.root, "포즈 위치");
  if (obj.opacity !== undefined && (!isFiniteNumber(obj.opacity) || obj.opacity < 0 || obj.opacity > 1)) {
    fail("키프레임 투명도는 0~1 사이여야 해요.");
  }
  return {
    angles,
    root: {
      x: requireNumber(root, "x", "포즈 가로 위치", -100, 1200),
      y: requireNumber(root, "y", "포즈 세로 위치", -100, 800),
      scale: requireNumber(root, "scale", "포즈 크기", 0.1, 4),
      flipX: requireBoolean(root, "flipX", "포즈 좌우 반전"),
    },
    opacity: obj.opacity === undefined ? 1 : (obj.opacity as number),
  };
}

function validateTrack(raw: unknown, puppets: Puppet[], durationSec: number): PuppetTrack {
  const obj = requireObject(raw, "키프레임 트랙");
  const puppetId = requireString(obj, "puppetId", "트랙 인형 id", 1, 80, { trim: false });
  const puppet = puppets.find((p) => p.id === puppetId);
  if (!puppet) fail("키프레임 트랙이 가리키는 인형을 찾을 수 없어요.");
  const rawKeyframes = requireArray(obj.keyframes, "키프레임", MAX_KEYFRAMES);
  const partIds = new Set(puppet.parts.map((p) => p.id));
  const keyframes: Keyframe[] = [];
  const ids = new Set<string>();
  let prevTime = -Infinity;
  for (const item of rawKeyframes) {
    const kf = requireObject(item, "키프레임");
    const id = requireId(kf, "키프레임 id");
    if (ids.has(id)) fail("같은 키프레임 id가 두 번 들어 있어요.");
    ids.add(id);
    const timeSec = requireNumber(kf, "timeSec", "키프레임 시각", 0, durationSec);
    if (timeSec <= prevTime) {
      fail("키프레임은 시각 오름차순으로 정렬되어야 하고 같은 시각을 가질 수 없어요.");
    }
    prevTime = timeSec;
    const easing = kf.easing;
    if (easing !== "easeInOut" && easing !== "linear") {
      fail("키프레임 보간 방식이 올바르지 않아요.");
    }
    keyframes.push({
      id,
      timeSec,
      easing: easing as Easing,
      pose: validatePose(kf.pose, partIds),
    });
  }
  return { puppetId, keyframes };
}

function validateProp(raw: unknown): Prop {
  const obj = requireObject(raw, "소품");
  const kind = obj.kind;
  if (typeof kind !== "string" || !PROP_KINDS.includes(kind as PropKind)) {
    fail("소품 종류가 올바르지 않아요.");
  }
  return {
    id: requireId(obj, "소품 id"),
    kind: kind as PropKind,
    x: requireNumber(obj, "x", "소품 가로 위치", 0, 960),
    y: requireNumber(obj, "y", "소품 세로 위치", 0, 540),
    scale: requireNumber(obj, "scale", "소품 크기", 0.2, 3),
    flipX: requireBoolean(obj, "flipX", "소품 좌우 반전"),
    layer: requireNumber(obj, "layer", "소품 레이어", 0, 100),
  };
}

function validateSubtitle(raw: unknown, durationSec: number): SubtitleCue {
  const obj = requireObject(raw, "자막");
  const id = requireId(obj, "자막 id");
  const startSec = requireNumber(obj, "startSec", "자막 시작 시각", 0, durationSec);
  const endSec = requireNumber(obj, "endSec", "자막 끝 시각", 0, durationSec);
  if (startSec >= endSec) {
    fail("자막 끝 시각은 시작 시각보다 늦어야 해요.");
  }
  const text = requireString(obj, "text", "자막 내용", 1, MAX_SUBTITLE_CHARS, { noNewline: true });
  if (obj.position !== "bottom" && obj.position !== "top") {
    fail("자막 위치는 top 또는 bottom이어야 해요.");
  }
  const cue: SubtitleCue = {
    id,
    startSec,
    endSec,
    text,
    position: obj.position,
  };
  if (obj.speaker !== undefined) {
    if (typeof obj.speaker !== "string") fail("자막 화자 값이 문자열이 아니에요.");
    const speaker = obj.speaker.trim();
    if (speaker.length > 0) {
      if (charLength(speaker) > MAX_SPEAKER_CHARS) {
        fail(`자막 화자 이름은 ${MAX_SPEAKER_CHARS}자까지 입력할 수 있어요.`);
      }
      cue.speaker = speaker;
    }
  }
  return cue;
}

function validateEffect(raw: unknown, durationSec: number): EffectEvent {
  const obj = requireObject(raw, "효과음");
  const kind = obj.kind;
  if (typeof kind !== "string" || !EFFECT_KINDS.includes(kind as EffectKind)) {
    fail("효과음 종류가 올바르지 않아요.");
  }
  return {
    id: requireId(obj, "효과음 id"),
    timeSec: requireNumber(obj, "timeSec", "효과음 시각", 0, durationSec),
    kind: kind as EffectKind,
  };
}

/**
 * 프로젝트 JSON을 검증하고 화이트리스트 필드만 담은 새 Project를 돌려준다.
 * 하나라도 잘못되면 ProjectFileError 메시지를 던진다.
 */
export function validateProjectPayload(rawInput: unknown): Project {
  // 이전 버전(예: v0) 프로젝트는 최신 스키마로 단계적으로 변환한 뒤 검증한다.
  const input = migrateProjectPayload(rawInput);
  if (!isObject(input)) {
    fail("그림자 인형극 스튜디오 프로젝트 파일이 아니에요. 파일 형식을 확인해 주세요.");
  }
  if (input.format !== "shadow-puppet") {
    fail("그림자 인형극 스튜디오 프로젝트 파일이 아니에요. 파일 형식을 확인해 주세요.");
  }
  if (input.version !== 2) {
    fail("지원하지 않는 프로젝트 버전이에요. 버전 2 파일만 불러올 수 있어요.");
  }

  const id = requireId(input, "프로젝트 id");
  const title = requireString(input, "title", "공연 제목", 1, MAX_TITLE_CHARS);
  const createdAt = requireNumber(input, "createdAt", "만든 시각", 0, 8.64e15);
  const updatedAt = requireNumber(input, "updatedAt", "수정한 시각", 0, 8.64e15);
  const durationSec = requireNumber(input, "durationSec", "공연 길이", MIN_DURATION, MAX_DURATION);
  if (typeof input.background !== "string" || !BACKGROUND_TONES.includes(input.background as BackgroundTone)) {
    fail("무대 배경 톤이 올바르지 않아요.");
  }
  const soundEnabled = requireBoolean(input, "soundEnabled", "효과음 켜기");

  const rawProps = requireArray(input.props, "소품", MAX_PROPS);
  const props = rawProps.map(validateProp);
  if (new Set(props.map((p) => p.id)).size !== props.length) fail("소품 id가 서로 겹쳐요.");

  const rawPuppets = requireArray(input.puppets, "무대 인형", MAX_STAGE_PUPPETS);
  const puppets = rawPuppets.map(validatePuppetInput);
  if (new Set(puppets.map((p) => p.id)).size !== puppets.length) fail("무대 인형 id가 서로 겹쳐요.");

  const rawTracks = requireArray(input.tracks, "키프레임 트랙", MAX_STAGE_PUPPETS);
  const tracks = rawTracks.map((t) => validateTrack(t, puppets, durationSec));
  if (new Set(tracks.map((t) => t.puppetId)).size !== tracks.length) {
    fail("같은 인형에 키프레임 트랙이 두 개 들어 있어요.");
  }

  const rawSubtitles = requireArray(input.subtitles, "자막", MAX_SUBTITLES);
  const subtitles = rawSubtitles.map((s) => validateSubtitle(s, durationSec));
  if (new Set(subtitles.map((s) => s.id)).size !== subtitles.length) fail("자막 id가 서로 겹쳐요.");

  const rawEffects = requireArray(input.effects, "효과음", MAX_EFFECTS);
  const effects = rawEffects.map((e) => validateEffect(e, durationSec));
  if (new Set(effects.map((e) => e.id)).size !== effects.length) fail("효과음 id가 서로 겹쳐요.");

  // v2 연출 필드
  if (typeof input.intro !== "string" || !INTRO_KINDS.includes(input.intro as IntroKind)) {
    fail("오프닝 연출 값이 올바르지 않아요.");
  }
  if (typeof input.outro !== "string" || !OUTRO_KINDS.includes(input.outro as OutroKind)) {
    fail("엔딩 연출 값이 올바르지 않아요.");
  }
  const fadeEdges = requireBoolean(input, "fadeEdges", "가장자리 페이드");
  if (typeof input.bgm !== "string" || !BGM_KINDS.includes(input.bgm as BgmKind)) {
    fail("배경 음악 값이 올바르지 않아요.");
  }
  const rawCamera = requireObject(input.camera, "카메라 설정");
  const camera = {
    zoom: requireNumber(rawCamera, "zoom", "카메라 배율", CAMERA_MIN_ZOOM, CAMERA_MAX_ZOOM),
    x: requireNumber(rawCamera, "x", "카메라 가로 중심", 0, STAGE_W),
    y: requireNumber(rawCamera, "y", "카메라 세로 중심", 0, STAGE_H),
  };

  return {
    id,
    title,
    createdAt,
    updatedAt,
    durationSec,
    background: input.background as BackgroundTone,
    props,
    puppets,
    tracks,
    subtitles,
    effects,
    soundEnabled,
    intro: input.intro as IntroKind,
    outro: input.outro as OutroKind,
    fadeEdges,
    bgm: input.bgm as BgmKind,
    camera,
    version: 2,
  };
}

/** 파일 텍스트(바이트 크기 포함)를 검증해 프로젝트를 돌려준다. */
export function parseProjectJson(text: string): JsonParseResult {
  if (typeof text !== "string") {
    return { ok: false, error: "프로젝트 파일을 읽을 수 없어요. JSON 형식이 올바른지 확인해 주세요." };
  }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_JSON_BYTES) {
    return {
      ok: false,
      error: "프로젝트 파일이 1MB를 넘어 불러올 수 없어요. 더 작은 파일을 선택해 주세요.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "프로젝트 파일을 읽을 수 없어요. JSON 형식이 올바른지 확인해 주세요.",
    };
  }
  try {
    return { ok: true, project: validateProjectPayload(parsed) };
  } catch (error) {
    if (error instanceof ProjectFileError) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "프로젝트 파일을 확인하는 중 문제가 생겼어요. 파일을 다시 내려받아 주세요." };
  }
}

/** 내보내기용 페이로드: Project + format */
export function exportProjectPayload(project: Project): ProjectExport {
  const copy = deepClone(project);
  return { format: "shadow-puppet", ...copy };
}

export function serializeProjectJson(project: Project): string {
  return JSON.stringify(exportProjectPayload(project), null, 2);
}

/** 내보낼 파일명: shadow-puppet_제목_YYYYMMDD.json */
export function projectJsonFilename(project: Project, now = new Date()): string {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const slug = project.title
    .replace(/[\\/:*?"<>|]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 24);
  return `shadow-puppet_${slug || "project"}_${stamp}.json`;
}
