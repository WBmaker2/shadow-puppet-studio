import { validateProjectPayload, validatePuppetInput } from "../export/project-json";
import { uid } from "./ids";
import {
  BACKGROUND_TONES,
  BGM_KINDS,
  EFFECT_KINDS,
  INTRO_KINDS,
  MAX_JSON_BYTES,
  MOTIF_KINDS,
  OUTRO_KINDS,
  PROP_KINDS,
  type BackgroundTone,
  type BgmKind,
  type EffectKind,
  type Easing,
  type IntroKind,
  type MotifKind,
  type OutroKind,
  type PartShape,
  type PartTone,
  type PoseValue,
  type Project,
  type PropKind,
  type Puppet,
} from "./types";

/**
 * QR 코드가 스캔 가능한 밀도로 유지되도록 공유 링크의 인코딩 부분 길이를 제한한다.
 * QR(오류 정정 L) 한 장에 담을 수 있는 최대 바이트(2,953) 안쪽이면서 화면에서 읽기 좋은 선.
 */
export const MAX_SHARE_ENCODED_CHARS = 2200;

const TONES: PartTone[] = ["ink", "deep", "soft"];
const SHAPE_KINDS = ["circle", "ellipse", "rect", "capsule", "triangle", "line", "motif"] as const;
const COMPACT_VERSION = 2;

export type ShareEncodeResult =
  | { ok: true; encoded: string }
  | { ok: false; reason: string };

export type ShareDecodeResult =
  | { ok: true; project: Project; puppets: Puppet[] }
  | { ok: false; error: string };

export type ShareEncodeOptions = {
  /** ‘내 인형 보관함도 함께’를 켜면 보관함 인형을 링크에 담는다. */
  puppets?: Puppet[];
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function pipeBytes(bytes: Uint8Array, transform: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(transform);
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/* ───────────────────────── 간결한 공유용 표현 ───────────────────────── */

type CompactPuppet = unknown[];

function shapeToCompact(shape: PartShape): (string | number)[] {
  const kind = SHAPE_KINDS.indexOf(shape.kind);
  switch (shape.kind) {
    case "circle":
      return [kind, shape.radius];
    case "ellipse":
      return [kind, shape.rx, shape.ry];
    case "rect":
      return [kind, shape.w, shape.h, shape.radius];
    case "capsule":
      return [kind, shape.w, shape.h];
    case "triangle":
      return [kind, shape.w, shape.h];
    case "line":
      return [kind, shape.x2, shape.y2, shape.thickness];
    case "motif":
      return [kind, MOTIF_KINDS.indexOf(shape.motif), shape.size];
  }
}

function compactPuppet(puppet: Puppet): CompactPuppet {
  const partIndex = new Map(puppet.parts.map((part, i) => [part.id, i]));
  return [
    puppet.name,
    [puppet.root.x, puppet.root.y, puppet.root.scale, puppet.root.flipX ? 1 : 0],
    puppet.parts.map((part) => [
      part.name,
      part.parentId === null ? -1 : (partIndex.get(part.parentId) ?? -2),
      part.pivot.x,
      part.pivot.y,
      part.angleDeg,
      shapeToCompact(part.shape),
      TONES.indexOf(part.tone),
      part.flipX ? 1 : 0,
    ]),
  ];
}

/** 키 이름과 반복되는 id를 덜어 내 공유 링크를 짧게 만든다. (압축 전 JSON 기준 60% 이상 감소) */
function compactProject(project: Project, puppets: Puppet[]) {
  const puppetIndex = new Map(project.puppets.map((p, i) => [p.id, i]));
  return {
    v: COMPACT_VERSION,
    i: project.id,
    t: project.title,
    c: project.createdAt,
    u: project.updatedAt,
    d: project.durationSec,
    b: BACKGROUND_TONES.indexOf(project.background),
    s: project.soundEnabled ? 1 : 0,
    r: [
      INTRO_KINDS.indexOf(project.intro),
      OUTRO_KINDS.indexOf(project.outro),
      project.fadeEdges ? 1 : 0,
      BGM_KINDS.indexOf(project.bgm),
      [project.camera.zoom, project.camera.x, project.camera.y],
    ],
    o: project.props.map((p) => [PROP_KINDS.indexOf(p.kind), p.x, p.y, p.scale, p.flipX ? 1 : 0, p.layer]),
    p: project.puppets.map(compactPuppet),
    k: project.tracks
      .filter((track) => puppetIndex.has(track.puppetId))
      .map((track) => {
        const pi = puppetIndex.get(track.puppetId) as number;
        const parts = project.puppets[pi].parts;
        return [
          pi,
          track.keyframes.map((kf) => [
            kf.timeSec,
            kf.easing === "linear" ? 1 : 0,
            [kf.pose.root.x, kf.pose.root.y, kf.pose.root.scale, kf.pose.root.flipX ? 1 : 0],
            kf.pose.opacity,
            parts.map((part) => (part.id in kf.pose.angles ? kf.pose.angles[part.id] : null)),
          ]),
        ];
      }),
    q: project.subtitles.map((cue) => [cue.startSec, cue.endSec, cue.text, cue.position === "top" ? 1 : 0, ...(cue.speaker ? [cue.speaker] : [])]),
    e: project.effects.map((fx) => [EFFECT_KINDS.indexOf(fx.kind), fx.timeSec]),
    ...(puppets.length > 0 ? { h: puppets.map(compactPuppet) } : {}),
  };
}

function reqArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} 배열이 아니에요`);
  return value;
}

function reqNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} 숫자가 아니에요`);
  return value;
}

function reqString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} 문자열이 아니에요`);
  return value;
}

function reqFlag(value: unknown): boolean {
  return value === 1 || value === true;
}

function reqIndex(value: unknown, length: number, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= length) {
    throw new Error(`${label} 범위를 벗어났어요`);
  }
  return value;
}

function shapeFromCompact(raw: unknown): PartShape {
  const arr = reqArray(raw, "도형");
  const kind = reqIndex(arr[0], SHAPE_KINDS.length, "도형 종류");
  switch (SHAPE_KINDS[kind]) {
    case "circle":
      return { kind: "circle", radius: reqNumber(arr[1], "원 반지름") };
    case "ellipse":
      return { kind: "ellipse", rx: reqNumber(arr[1], "타원 rx"), ry: reqNumber(arr[2], "타원 ry") };
    case "rect":
      return {
        kind: "rect",
        w: reqNumber(arr[1], "사각형 w"),
        h: reqNumber(arr[2], "사각형 h"),
        radius: reqNumber(arr[3], "사각형 모서리"),
      };
    case "capsule":
      return { kind: "capsule", w: reqNumber(arr[1], "캡슐 w"), h: reqNumber(arr[2], "캡슐 h") };
    case "triangle":
      return { kind: "triangle", w: reqNumber(arr[1], "삼각형 w"), h: reqNumber(arr[2], "삼각형 h") };
    case "line":
      return {
        kind: "line",
        x2: reqNumber(arr[1], "선 x2"),
        y2: reqNumber(arr[2], "선 y2"),
        thickness: reqNumber(arr[3], "선 두께"),
      };
    case "motif": {
      const motif = MOTIF_KINDS[reqIndex(arr[1], MOTIF_KINDS.length, "모티프")] as MotifKind;
      return { kind: "motif", motif, size: reqNumber(arr[2], "모티프 크기") };
    }
  }
}

function rootFromCompact(raw: unknown) {
  const arr = reqArray(raw, "위치");
  return {
    x: reqNumber(arr[0], "x"),
    y: reqNumber(arr[1], "y"),
    scale: reqNumber(arr[2], "크기"),
    flipX: reqFlag(arr[3]),
  };
}

/** 간결한 인형 표현을 새 id가 발급된 평범한 Puppet으로 되돌린다. */
function expandCompactPuppet(raw: unknown): { puppet: Puppet; partIds: string[] } {
  const arr = reqArray(raw, "인형 항목");
  const rawParts = reqArray(arr[2], "파츠");
  // 먼저 새 파츠 id를 모두 발급해 부모 인덱스 → 새 id로 바꿀 수 있게 한다.
  const partIds = rawParts.map(() => uid("part"));
  const parts = rawParts.map((rawPart, index) => {
    const part = reqArray(rawPart, "파츠 항목");
    const parentIndex = reqNumber(part[1], "부모 인덱스");
    let parentId: string | null = null;
    if (parentIndex !== -1) parentId = partIds[reqIndex(parentIndex, partIds.length, "부모 인덱스")];
    return {
      id: partIds[index],
      name: reqString(part[0], "파츠 이름"),
      parentId,
      pivot: { x: reqNumber(part[2], "관절 x"), y: reqNumber(part[3], "관절 y") },
      angleDeg: reqNumber(part[4], "관절 각도"),
      shape: shapeFromCompact(part[5]),
      tone: TONES[reqIndex(part[6], TONES.length, "파츠 톤")] as PartTone,
      ...(reqFlag(part[7]) ? { flipX: true } : {}),
    };
  });
  return {
    puppet: {
      id: uid("puppet"),
      name: reqString(arr[0], "인형 이름"),
      parts,
      root: rootFromCompact(arr[1]),
    },
    partIds,
  };
}

/** 간결한 표현을 검증기가 이해하는 평범한 프로젝트 객체 + 보관함 인형으로 되돌린다. (id는 새로 발급) */
function expandCompact(payload: unknown): { project: Record<string, unknown>; puppets: Record<string, unknown>[] } {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("공유 데이터 형식이 아니에요");
  }
  const data = payload as Record<string, unknown>;
  if (data.v !== COMPACT_VERSION) throw new Error("지원하지 않는 공유 데이터 버전이에요");

  const background = BACKGROUND_TONES[reqIndex(data.b, BACKGROUND_TONES.length, "배경")] as BackgroundTone;
  const props = reqArray(data.o, "소품").map((item) => {
    const arr = reqArray(item, "소품 항목");
    return {
      id: uid("prop"),
      kind: PROP_KINDS[reqIndex(arr[0], PROP_KINDS.length, "소품 종류")] as PropKind,
      x: reqNumber(arr[1], "소품 x"),
      y: reqNumber(arr[2], "소품 y"),
      scale: reqNumber(arr[3], "소품 크기"),
      flipX: reqFlag(arr[4]),
      layer: reqNumber(arr[5], "소품 레이어"),
    };
  });

  const expandedPuppets = reqArray(data.p, "인형").map(expandCompactPuppet);
  const puppets = expandedPuppets.map((row) => row.puppet);
  const puppetPartIds = expandedPuppets.map((row) => row.partIds);

  const tracks = reqArray(data.k, "트랙").map((item) => {
    const arr = reqArray(item, "트랙 항목");
    const puppetIndex = reqIndex(arr[0], puppets.length, "트랙 인형");
    const partIds = puppetPartIds[puppetIndex];
    const keyframes = reqArray(arr[1], "키프레임").map((rawKf) => {
      const kf = reqArray(rawKf, "키프레임 항목");
      const angles: Record<string, number> = {};
      const rawAngles = reqArray(kf[4], "관절 각도");
      if (rawAngles.length !== partIds.length) throw new Error("관절 개수가 인형과 맞지 않아요");
      rawAngles.forEach((value, index) => {
        if (value === null) return;
        angles[partIds[index]] = reqNumber(value, "관절 각도");
      });
      const easing: Easing = kf[1] === 1 ? "linear" : "easeInOut";
      const pose: PoseValue = {
        root: rootFromCompact(kf[2]),
        opacity: reqNumber(kf[3], "투명도"),
        angles,
      };
      return {
        id: uid("kf"),
        timeSec: reqNumber(kf[0], "키프레임 시각"),
        easing,
        pose,
      };
    });
    return { puppetId: puppets[puppetIndex].id, keyframes };
  });

  const subtitles = reqArray(data.q, "자막").map((item) => {
    const arr = reqArray(item, "자막 항목");
    const cue: Record<string, unknown> = {
      id: uid("cue"),
      startSec: reqNumber(arr[0], "자막 시작"),
      endSec: reqNumber(arr[1], "자막 끝"),
      text: reqString(arr[2], "자막 글"),
      position: arr[3] === 1 ? "top" : "bottom",
    };
    if (typeof arr[4] === "string" && arr[4].trim().length > 0) cue.speaker = arr[4];
    return cue;
  });

  const effects = reqArray(data.e, "효과음").map((item) => {
    const arr = reqArray(item, "효과음 항목");
    return {
      id: uid("fx"),
      kind: EFFECT_KINDS[reqIndex(arr[0], EFFECT_KINDS.length, "효과음 종류")] as EffectKind,
      timeSec: reqNumber(arr[1], "효과음 시각"),
    };
  });

  // 연출 필드 (v2 링크에는 항상 있고, 없으면 기본값)
  let intro: IntroKind = "none";
  let outro: OutroKind = "none";
  let fadeEdges = false;
  let bgm: BgmKind = "none";
  let camera = { zoom: 1, x: 480, y: 270 };
  if (data.r !== undefined) {
    const r = reqArray(data.r, "연출");
    intro = INTRO_KINDS[reqIndex(r[0], INTRO_KINDS.length, "오프닝")] as IntroKind;
    outro = OUTRO_KINDS[reqIndex(r[1], OUTRO_KINDS.length, "엔딩")] as OutroKind;
    fadeEdges = reqFlag(r[2]);
    bgm = BGM_KINDS[reqIndex(r[3], BGM_KINDS.length, "배경 음악")] as BgmKind;
    const cam = reqArray(r[4], "카메라");
    camera = { zoom: reqNumber(cam[0], "카메라 배율"), x: reqNumber(cam[1], "카메라 x"), y: reqNumber(cam[2], "카메라 y") };
  }

  const project: Record<string, unknown> = {
    format: "shadow-puppet",
    version: 2,
    id: reqString(data.i, "공연 id"),
    title: reqString(data.t, "제목"),
    createdAt: reqNumber(data.c, "만든 시각"),
    updatedAt: reqNumber(data.u, "수정한 시각"),
    durationSec: reqNumber(data.d, "길이"),
    background,
    props,
    puppets,
    tracks,
    subtitles,
    effects,
    soundEnabled: reqFlag(data.s),
    intro,
    outro,
    fadeEdges,
    bgm,
    camera,
  };

  const sharedPuppets: Record<string, unknown>[] = [];
  if (data.h !== undefined) {
    const rawPuppets = reqArray(data.h, "보관함 인형");
    if (rawPuppets.length > 20) throw new Error("보관함 인형이 너무 많아요");
    for (const rawPuppet of rawPuppets) {
      const { puppet } = expandCompactPuppet(rawPuppet);
      sharedPuppets.push(puppet as unknown as Record<string, unknown>);
    }
  }
  return { project, puppets: sharedPuppets };
}

/**
 * 프로젝트를 공유 링크 해시에 담을 문자열로 압축한다.
 * 간결한 표현으로 바꾼 뒤 CompressionStream(deflate-raw)이 있으면 z., 없으면 p. 접두사를 쓴다.
 */
export async function encodeProjectForShare(project: Project, opts: ShareEncodeOptions = {}): Promise<ShareEncodeResult> {
  const json = JSON.stringify(compactProject(project, opts.puppets ?? []));
  const bytes = new TextEncoder().encode(json);
  const plain = `p.${bytesToBase64Url(bytes)}`;
  let encoded = plain;
  if (typeof CompressionStream !== "undefined") {
    try {
      const compressed = await pipeBytes(bytes, new CompressionStream("deflate-raw") as TransformStream<Uint8Array, Uint8Array>);
      const zipped = `z.${bytesToBase64Url(compressed)}`;
      if (zipped.length < plain.length) encoded = zipped;
    } catch {
      // 압축을 지원하지 않거나 실패하면 비압축 링크를 쓴다.
    }
  }
  if (encoded.length > MAX_SHARE_ENCODED_CHARS) {
    return {
      ok: false,
      reason: `공연 내용이 많아 공유 링크가 너무 길어요(${encoded.length}자, 최대 ${MAX_SHARE_ENCODED_CHARS}자). ‘프로젝트 JSON 내려받기’로 파일을 보내 주세요.`,
    };
  }
  return { ok: true, encoded };
}

/** 공유 링크의 인코딩 문자열을 검증된 Project(+ 함께 보낸 보관함 인형)로 복원한다. (id는 내부 요소마다 새로 발급) */
export async function decodeSharedProject(encoded: string): Promise<ShareDecodeResult> {
  if (typeof encoded !== "string" || encoded.length < 3 || encoded.length > MAX_SHARE_ENCODED_CHARS + 100) {
    return { ok: false, error: "공유 링크가 올바르지 않아요. 링크가 잘리지 않았는지 확인해 주세요." };
  }
  const prefix = encoded.slice(0, 2);
  const body = encoded.slice(2);
  if ((prefix !== "z." && prefix !== "p.") || !/^[A-Za-z0-9_-]+$/.test(body)) {
    return { ok: false, error: "공유 링크가 올바르지 않아요. 링크 전체를 다시 복사해 주세요." };
  }
  try {
    let bytes = base64UrlToBytes(body);
    if (prefix === "z.") {
      if (typeof DecompressionStream === "undefined") {
        return { ok: false, error: "이 브라우저에서는 압축된 공유 링크를 열 수 없어요. 최신 브라우저에서 다시 열어 주세요." };
      }
      bytes = await pipeBytes(bytes, new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
    }
    if (bytes.length > MAX_JSON_BYTES) {
      return { ok: false, error: "공유 링크의 공연 내용이 1MB를 넘어 열 수 없어요." };
    }
    const text = new TextDecoder().decode(bytes);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: "공유 링크를 읽을 수 없어요. 링크가 잘렸거나 손상되었어요." };
    }
    let expanded: { project: Record<string, unknown>; puppets: Record<string, unknown>[] };
    try {
      expanded = expandCompact(parsed);
    } catch {
      return { ok: false, error: "공유 링크를 읽을 수 없어요. 링크가 잘렸거나 다른 앱의 링크예요." };
    }
    try {
      const project = validateProjectPayload(expanded.project);
      const puppets: Puppet[] = [];
      for (const rawPuppet of expanded.puppets) {
        try {
          puppets.push(validatePuppetInput(rawPuppet));
        } catch {
          // 보관함 인형 하나가 잘못돼도 공연 가져오기는 계속한다.
        }
      }
      return { ok: true, project, puppets };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      return { ok: false, error: `공유 링크의 공연 정보가 올바르지 않아요.${reason ? ` (${reason})` : ""}` };
    }
  } catch {
    return { ok: false, error: "공유 링크를 읽지 못했어요. 링크가 손상되지 않았는지 확인해 주세요." };
  }
}

export function buildShareUrl(encoded: string, origin: string, pathname: string): string {
  const base = `${origin}${pathname}`.replace(/\/index\.html$/i, "/");
  return `${base}#/import?d=${encoded}`;
}

/** #/import?d=... 해시에서 인코딩 문자열(접두사 포함)을 꺼낸다. */
export function parseShareHash(hash: string): string | null {
  const match = /^#\/import\?d=([zp])\.([A-Za-z0-9_-]+)$/.exec(hash);
  return match ? `${match[1]}.${match[2]}` : null;
}
