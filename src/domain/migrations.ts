import { uid } from "./ids";
import { isFiniteNumber } from "./math";

export const LATEST_PROJECT_VERSION = 2;

type PlainObject = Record<string, unknown>;

function isObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * v0(초기 실험 포맷) → v1 마이그레이션.
 * 초기 포맷에는 소품·트랙·자막·효과음·효과음 켜기·인형 무대 위치가 없을 수 있어 기본값을 채운다.
 */
function migrateV0ToV1(input: PlainObject): PlainObject {
  const now = Date.now();
  const puppets = Array.isArray(input.puppets) ? input.puppets : [];
  return {
    ...input,
    format: "shadow-puppet",
    version: 1,
    id: typeof input.id === "string" && input.id.length > 0 ? input.id : uid("project"),
    title: typeof input.title === "string" && input.title.trim().length > 0 ? input.title : "가져온 공연",
    createdAt: isFiniteNumber(input.createdAt) ? input.createdAt : now,
    updatedAt: isFiniteNumber(input.updatedAt) ? input.updatedAt : now,
    durationSec: isFiniteNumber(input.durationSec) ? input.durationSec : 15,
    background: typeof input.background === "string" ? input.background : "warm",
    props: Array.isArray(input.props) ? input.props : [],
    puppets: puppets.map((puppet) => {
      if (!isObject(puppet)) return puppet;
      return {
        ...puppet,
        root: isObject(puppet.root) ? puppet.root : { x: 430, y: 310, scale: 1, flipX: false },
      };
    }),
    tracks: Array.isArray(input.tracks) ? input.tracks : [],
    subtitles: Array.isArray(input.subtitles) ? input.subtitles : [],
    effects: Array.isArray(input.effects)
      ? input.effects.map((effect) => {
          // v0에서는 효과음을 "bell" 같은 문자열로 저장했다.
          if (typeof effect === "string") {
            return { id: uid("fx"), kind: effect, timeSec: 0 };
          }
          return effect;
        })
      : [],
    soundEnabled: typeof input.soundEnabled === "boolean" ? input.soundEnabled : true,
  };
}

/**
 * v1 → v2 마이그레이션.
 * v2에서 추가된 연출 필드(오프닝·엔딩·페이드·BGM·카메라)를 기본값으로 채운다.
 * 이미 값이 있는 필드는 그대로 두어 검증 단계에서 잘못된 값을 문장으로 거부하게 한다.
 */
function migrateV1ToV2(input: PlainObject): PlainObject {
  return {
    ...input,
    version: 2,
    intro: input.intro === undefined ? "none" : input.intro,
    outro: input.outro === undefined ? "none" : input.outro,
    fadeEdges: input.fadeEdges === undefined ? false : input.fadeEdges,
    bgm: input.bgm === undefined ? "none" : input.bgm,
    camera: input.camera === undefined ? { zoom: 1, x: 480, y: 270 } : input.camera,
  };
}

type Migration = (input: PlainObject) => PlainObject;

/** 버전 n → n+1 마이그레이션 레지스트리. 이후 스키마가 바뀌면 여기에 추가한다. */
const MIGRATIONS: Record<number, Migration> = {
  0: migrateV0ToV1,
  1: migrateV1ToV2,
};

/**
 * 프로젝트 페이로드를 최신 버전까지 단계적으로 변환한다.
 * 알 수 없는 미래 버전이나 형식이 다른 객체는 변환하지 않고 그대로 돌려주어 검증 단계에서 문장으로 거부하게 한다.
 */
export function migrateProjectPayload(input: unknown): unknown {
  if (!isObject(input)) return input;
  if (input.format !== "shadow-puppet") return input;
  let version = typeof input.version === "number" && Number.isFinite(input.version) ? input.version : 0;
  if (version >= LATEST_PROJECT_VERSION) return input;
  let data: PlainObject = { ...input, version };
  let guard = 0;
  while (version < LATEST_PROJECT_VERSION && guard < 20) {
    guard += 1;
    const migration = MIGRATIONS[version];
    if (!migration) return input;
    data = migration(data);
    if (!isFiniteNumber(data.version)) return input;
    version = data.version;
  }
  return data;
}
