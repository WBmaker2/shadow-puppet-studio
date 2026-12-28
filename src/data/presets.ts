import { deepClone } from "../domain/math";
import type { Part, PartShape, PartTone, Puppet } from "../domain/types";

export type PresetKey =
  | "person"
  | "rabbit"
  | "bird"
  | "tree"
  | "cat"
  | "dragon"
  | "soldier"
  | "princess";

export const PRESET_KEYS: PresetKey[] = [
  "person",
  "rabbit",
  "bird",
  "tree",
  "cat",
  "dragon",
  "soldier",
  "princess",
];
export const PRESET_LABELS: Record<PresetKey, string> = {
  person: "사람",
  rabbit: "토끼",
  bird: "새",
  tree: "나무",
  cat: "고양이",
  dragon: "용",
  soldier: "병사",
  princess: "공주",
};

function makePart(
  id: string,
  name: string,
  parentId: string | null,
  pivot: { x: number; y: number },
  angleDeg: number,
  shape: PartShape,
  tone: PartTone,
): Part {
  return { id, name, parentId, pivot, angleDeg, shape, tone };
}

function makePuppet(id: string, name: string, parts: Part[]): Puppet {
  return {
    id,
    name,
    parts,
    root: { x: 480, y: 330, scale: 1, flipX: false },
  };
}

const PERSON_PARTS: Part[] = [
  makePart("person-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "rect", w: 64, h: 120, radius: 26 }, "deep"),
  makePart("person-head", "머리", "person-body", { x: 0, y: -62 }, 0, { kind: "circle", radius: 32 }, "ink"),
  makePart("person-arm-l-upper", "왼 위팔", "person-body", { x: -28, y: -46 }, 18, { kind: "line", x2: 0, y2: 54, thickness: 15 }, "deep"),
  makePart("person-arm-l-lower", "왼 아래팔", "person-arm-l-upper", { x: 0, y: 54 }, -12, { kind: "line", x2: 0, y2: 48, thickness: 13 }, "soft"),
  makePart("person-arm-r-upper", "오른 위팔", "person-body", { x: 28, y: -46 }, -18, { kind: "line", x2: 0, y2: 54, thickness: 15 }, "deep"),
  makePart("person-arm-r-lower", "오른 아래팔", "person-arm-r-upper", { x: 0, y: 54 }, 12, { kind: "line", x2: 0, y2: 48, thickness: 13 }, "soft"),
  makePart("person-leg-l", "왼 다리", "person-body", { x: -16, y: 55 }, -3, { kind: "line", x2: 0, y2: 82, thickness: 18 }, "ink"),
  makePart("person-leg-r", "오른 다리", "person-body", { x: 16, y: 55 }, 3, { kind: "line", x2: 0, y2: 82, thickness: 18 }, "ink"),
  makePart("person-foot-l", "왼 발", "person-leg-l", { x: 0, y: 82 }, 0, { kind: "line", x2: 15, y2: 0, thickness: 12 }, "ink"),
  makePart("person-foot-r", "오른 발", "person-leg-r", { x: 0, y: 82 }, 0, { kind: "line", x2: 15, y2: 0, thickness: 12 }, "ink"),
];

const RABBIT_PARTS: Part[] = [
  makePart("rabbit-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "ellipse", rx: 46, ry: 60 }, "deep"),
  makePart("rabbit-head", "머리", "rabbit-body", { x: 0, y: -56 }, 0, { kind: "circle", radius: 33 }, "ink"),
  makePart("rabbit-ear-l", "왼 귀", "rabbit-head", { x: -16, y: -24 }, -8, { kind: "line", x2: 0, y2: -74, thickness: 18 }, "deep"),
  makePart("rabbit-ear-r", "오른 귀", "rabbit-head", { x: 16, y: -24 }, 10, { kind: "line", x2: 0, y2: -70, thickness: 18 }, "deep"),
  makePart("rabbit-arm-l", "왼 팔", "rabbit-body", { x: -36, y: -24 }, 38, { kind: "line", x2: 0, y2: 40, thickness: 14 }, "deep"),
  makePart("rabbit-arm-r", "오른 팔", "rabbit-body", { x: 36, y: -24 }, -38, { kind: "line", x2: 0, y2: 40, thickness: 14 }, "deep"),
  makePart("rabbit-foot-l", "왼 발", "rabbit-body", { x: -24, y: 48 }, -6, { kind: "ellipse", rx: 22, ry: 12 }, "ink"),
  makePart("rabbit-foot-r", "오른 발", "rabbit-body", { x: 24, y: 48 }, 6, { kind: "ellipse", rx: 22, ry: 12 }, "ink"),
  makePart("rabbit-tail", "꼬리", "rabbit-body", { x: 42, y: 34 }, 0, { kind: "circle", radius: 15 }, "soft"),
];

const BIRD_PARTS: Part[] = [
  makePart("bird-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "ellipse", rx: 44, ry: 34 }, "deep"),
  makePart("bird-head", "머리", "bird-body", { x: 32, y: -24 }, 0, { kind: "circle", radius: 24 }, "ink"),
  makePart("bird-beak", "부리", "bird-head", { x: 18, y: 0 }, 90, { kind: "triangle", w: 18, h: 28 }, "ink"),
  makePart("bird-wing", "날개", "bird-body", { x: -6, y: -10 }, -24, { kind: "ellipse", rx: 34, ry: 19 }, "deep"),
  makePart("bird-tail", "꼬리", "bird-body", { x: -34, y: 6 }, -90, { kind: "triangle", w: 34, h: 44 }, "deep"),
  makePart("bird-leg-l", "왼 다리", "bird-body", { x: -8, y: 30 }, 10, { kind: "line", x2: 0, y2: 28, thickness: 6 }, "ink"),
  makePart("bird-leg-r", "오른 다리", "bird-body", { x: 8, y: 30 }, -6, { kind: "line", x2: 0, y2: 28, thickness: 6 }, "ink"),
  makePart("bird-foot-l", "왼 발가락", "bird-leg-l", { x: 0, y: 28 }, 0, { kind: "line", x2: 10, y2: 4, thickness: 6 }, "ink"),
  makePart("bird-foot-r", "오른 발가락", "bird-leg-r", { x: 0, y: 28 }, 0, { kind: "line", x2: -10, y2: 4, thickness: 6 }, "ink"),
];

const TREE_PARTS: Part[] = [
  makePart("tree-trunk", "줄기", null, { x: 0, y: 0 }, 0, { kind: "rect", w: 34, h: 160, radius: 8 }, "ink"),
  makePart("tree-crown", "수관", "tree-trunk", { x: 0, y: -74 }, 0, { kind: "circle", radius: 58 }, "deep"),
  makePart("tree-crown-l", "왼 가지", "tree-crown", { x: -42, y: 10 }, 0, { kind: "circle", radius: 36 }, "deep"),
  makePart("tree-crown-r", "오른 가지", "tree-crown", { x: 42, y: 12 }, 0, { kind: "circle", radius: 38 }, "deep"),
  makePart("tree-branch-l", "왼 잔가지", "tree-trunk", { x: -12, y: -28 }, 0, { kind: "line", x2: -46, y2: -30, thickness: 9 }, "ink"),
  makePart("tree-branch-r", "오른 잔가지", "tree-trunk", { x: 12, y: -38 }, 0, { kind: "line", x2: 44, y2: -28, thickness: 9 }, "ink"),
];

/* ───────────────────────── 확장 기본 인형 4종 ───────────────────────── */

const CAT_PARTS: Part[] = [
  makePart("cat-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "ellipse", rx: 44, ry: 56 }, "deep"),
  makePart("cat-head", "머리", "cat-body", { x: 0, y: -52 }, 0, { kind: "circle", radius: 31 }, "ink"),
  makePart("cat-ear-l", "왼 귀", "cat-head", { x: -18, y: -22 }, -14, { kind: "triangle", w: 26, h: 26 }, "deep"),
  makePart("cat-ear-r", "오른 귀", "cat-head", { x: 18, y: -22 }, 14, { kind: "triangle", w: 26, h: 26 }, "deep"),
  makePart("cat-arm-l", "왼 앞발", "cat-body", { x: -34, y: -20 }, 36, { kind: "line", x2: 0, y2: 38, thickness: 13 }, "deep"),
  makePart("cat-arm-r", "오른 앞발", "cat-body", { x: 34, y: -20 }, -36, { kind: "line", x2: 0, y2: 38, thickness: 13 }, "deep"),
  makePart("cat-leg-l", "왼 뒷다리", "cat-body", { x: -18, y: 40 }, 0, { kind: "line", x2: 0, y2: 30, thickness: 15 }, "ink"),
  makePart("cat-leg-r", "오른 뒷다리", "cat-body", { x: 18, y: 40 }, 0, { kind: "line", x2: 0, y2: 30, thickness: 15 }, "ink"),
  makePart("cat-foot-l", "왼 발", "cat-leg-l", { x: 0, y: 30 }, 0, { kind: "ellipse", rx: 18, ry: 10 }, "ink"),
  makePart("cat-foot-r", "오른 발", "cat-leg-r", { x: 0, y: 30 }, 0, { kind: "ellipse", rx: 18, ry: 10 }, "ink"),
  {
    ...makePart("cat-tail", "꼬리", "cat-body", { x: 36, y: 30 }, 8, { kind: "motif", motif: "tail", size: 46 }, "soft"),
    flipX: true,
  },
];

const DRAGON_PARTS: Part[] = [
  makePart("dragon-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "ellipse", rx: 46, ry: 38 }, "deep"),
  makePart("dragon-neck", "목", "dragon-body", { x: 20, y: -12 }, 0, { kind: "line", x2: 36, y2: -56, thickness: 30 }, "deep"),
  makePart("dragon-head", "머리", "dragon-neck", { x: 36, y: -56 }, 12, { kind: "ellipse", rx: 27, ry: 21 }, "ink"),
  makePart("dragon-horn-l", "왼 뿔", "dragon-head", { x: -10, y: -16 }, -18, { kind: "triangle", w: 16, h: 30 }, "deep"),
  makePart("dragon-horn-r", "오른 뿔", "dragon-head", { x: 6, y: -18 }, 10, { kind: "triangle", w: 16, h: 30 }, "deep"),
  {
    ...makePart("dragon-wing-back", "왼 날개", "dragon-body", { x: -14, y: -14 }, 8, { kind: "motif", motif: "wing", size: 64 }, "soft"),
    flipX: true,
  },
  makePart("dragon-wing-front", "오른 날개", "dragon-body", { x: -6, y: -18 }, -28, { kind: "motif", motif: "wing", size: 74 }, "deep"),
  makePart("dragon-tail", "꼬리", "dragon-body", { x: -36, y: 10 }, 8, { kind: "motif", motif: "tail", size: 56 }, "deep"),
  makePart("dragon-leg-l", "왼 다리", "dragon-body", { x: -20, y: 28 }, -6, { kind: "line", x2: 0, y2: 36, thickness: 16 }, "ink"),
  makePart("dragon-foot-l", "왼 발", "dragon-leg-l", { x: 0, y: 36 }, 0, { kind: "line", x2: 12, y2: 2, thickness: 12 }, "ink"),
  makePart("dragon-leg-r", "오른 다리", "dragon-body", { x: 18, y: 28 }, 6, { kind: "line", x2: 0, y2: 36, thickness: 16 }, "ink"),
  makePart("dragon-foot-r", "오른 발", "dragon-leg-r", { x: 0, y: 36 }, 0, { kind: "line", x2: 12, y2: 2, thickness: 12 }, "ink"),
];

const SOLDIER_PARTS: Part[] = [
  makePart("soldier-body", "몸통", null, { x: 0, y: 0 }, 0, { kind: "rect", w: 62, h: 116, radius: 24 }, "deep"),
  makePart("soldier-cape", "망토", "soldier-body", { x: 0, y: -44 }, 180, { kind: "triangle", w: 86, h: 108 }, "soft"),
  makePart("soldier-head", "머리", "soldier-body", { x: 0, y: -58 }, 0, { kind: "circle", radius: 30 }, "ink"),
  makePart("soldier-hat", "모자", "soldier-head", { x: 0, y: -25 }, 0, { kind: "motif", motif: "hat", size: 44 }, "ink"),
  makePart("soldier-arm-l-upper", "왼 위팔", "soldier-body", { x: -26, y: -44 }, 18, { kind: "line", x2: 0, y2: 50, thickness: 15 }, "deep"),
  makePart("soldier-arm-l-lower", "왼 아래팔", "soldier-arm-l-upper", { x: 0, y: 50 }, -32, { kind: "line", x2: 0, y2: 46, thickness: 13 }, "soft"),
  makePart("soldier-arm-r-upper", "오른 위팔", "soldier-body", { x: 26, y: -44 }, -22, { kind: "line", x2: 0, y2: 50, thickness: 15 }, "deep"),
  makePart("soldier-arm-r-lower", "오른 아래팔", "soldier-arm-r-upper", { x: 0, y: 50 }, 92, { kind: "line", x2: 0, y2: 46, thickness: 13 }, "soft"),
  makePart("soldier-leg-l", "왼 다리", "soldier-body", { x: -15, y: 54 }, -3, { kind: "line", x2: 0, y2: 80, thickness: 18 }, "ink"),
  makePart("soldier-leg-r", "오른 다리", "soldier-body", { x: 15, y: 54 }, 3, { kind: "line", x2: 0, y2: 80, thickness: 18 }, "ink"),
  makePart("soldier-boot-l", "왼 장화", "soldier-leg-l", { x: 0, y: 80 }, 0, { kind: "line", x2: 14, y2: 2, thickness: 14 }, "ink"),
  makePart("soldier-boot-r", "오른 장화", "soldier-leg-r", { x: 0, y: 80 }, 0, { kind: "line", x2: 14, y2: 2, thickness: 14 }, "ink"),
  makePart("soldier-sword", "검", "soldier-arm-r-lower", { x: 0, y: 46 }, 0, { kind: "motif", motif: "sword", size: 68 }, "ink"),
  makePart("soldier-shield", "방패", "soldier-arm-l-lower", { x: 0, y: 42 }, 0, { kind: "circle", radius: 19 }, "deep"),
];

const PRINCESS_PARTS: Part[] = [
  makePart("princess-dress", "드레스", null, { x: 0, y: 0 }, 0, { kind: "triangle", w: 116, h: 136 }, "deep"),
  makePart("princess-torso", "몸통", "princess-dress", { x: 0, y: -42 }, 0, { kind: "rect", w: 42, h: 62, radius: 16 }, "deep"),
  makePart("princess-head", "머리", "princess-torso", { x: 0, y: -34 }, 0, { kind: "circle", radius: 28 }, "ink"),
  makePart("princess-hair-l", "왼 머리", "princess-head", { x: -23, y: 4 }, 0, { kind: "ellipse", rx: 11, ry: 27 }, "deep"),
  makePart("princess-hair-r", "오른 머리", "princess-head", { x: 23, y: 4 }, 0, { kind: "ellipse", rx: 11, ry: 27 }, "deep"),
  makePart("princess-bun", "쪽머리", "princess-head", { x: 0, y: -25 }, 0, { kind: "circle", radius: 13 }, "deep"),
  makePart("princess-crown", "왕관", "princess-head", { x: 0, y: -30 }, 0, { kind: "motif", motif: "crown", size: 34 }, "ink"),
  makePart("princess-arm-l", "왼 팔", "princess-torso", { x: -20, y: -20 }, 36, { kind: "line", x2: 0, y2: 42, thickness: 11 }, "soft"),
  makePart("princess-arm-r", "오른 팔", "princess-torso", { x: 20, y: -20 }, -36, { kind: "line", x2: 0, y2: 42, thickness: 11 }, "soft"),
];

const PRESET_DEFINITIONS: Record<PresetKey, Puppet> = {
  person: makePuppet("preset-person", "사람", PERSON_PARTS),
  rabbit: makePuppet("preset-rabbit", "토끼", RABBIT_PARTS),
  bird: makePuppet("preset-bird", "새", BIRD_PARTS),
  tree: makePuppet("preset-tree", "나무", TREE_PARTS),
  cat: makePuppet("preset-cat", "고양이", CAT_PARTS),
  dragon: makePuppet("preset-dragon", "용", DRAGON_PARTS),
  soldier: makePuppet("preset-soldier", "병사", SOLDIER_PARTS),
  princess: makePuppet("preset-princess", "공주", PRINCESS_PARTS),
};

/** 기본 인형 사본을 돌려준다. (원본 상수는 절대 변하지 않는다) */
export function createPreset(key: PresetKey): Puppet {
  return deepClone(PRESET_DEFINITIONS[key]);
}

export function allPresetDefinitions(): Record<PresetKey, Puppet> {
  return deepClone(PRESET_DEFINITIONS);
}
