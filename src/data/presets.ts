import { deepClone } from "../domain/math";
import type { Part, PartShape, PartTone, Puppet } from "../domain/types";

export type PresetKey = "person" | "rabbit" | "bird" | "tree";

export const PRESET_KEYS: PresetKey[] = ["person", "rabbit", "bird", "tree"];
export const PRESET_LABELS: Record<PresetKey, string> = {
  person: "사람",
  rabbit: "토끼",
  bird: "새",
  tree: "나무",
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

const PRESET_DEFINITIONS: Record<PresetKey, Puppet> = {
  person: makePuppet("preset-person", "사람", PERSON_PARTS),
  rabbit: makePuppet("preset-rabbit", "토끼", RABBIT_PARTS),
  bird: makePuppet("preset-bird", "새", BIRD_PARTS),
  tree: makePuppet("preset-tree", "나무", TREE_PARTS),
};

/** 기본 인형 사본을 돌려준다. (원본 상수는 절대 변하지 않는다) */
export function createPreset(key: PresetKey): Puppet {
  return deepClone(PRESET_DEFINITIONS[key]);
}

export function allPresetDefinitions(): Record<PresetKey, Puppet> {
  return deepClone(PRESET_DEFINITIONS);
}
