import type { BackgroundTone, PropKind } from "../domain/types";

export type StageSetId = "moon-forest" | "sunset-sea" | "starlit-castle";

export type StageSetProp = {
  kind: PropKind;
  x: number;
  y: number;
  scale: number;
  flipX: boolean;
};

export type StageSetDef = {
  id: StageSetId;
  title: string;
  description: string;
  background: BackgroundTone;
  props: StageSetProp[];
};

/** 배경 톤과 소품 구성을 한 번에 적용하는 무대 세트 3종 */
export const STAGE_SETS: StageSetDef[] = [
  {
    id: "moon-forest",
    title: "달빛 숲",
    description: "달빛 파랑 막 · 나무 2그루와 산, 풀",
    background: "moon",
    props: [
      { kind: "cloud", x: 205, y: 132, scale: 0.7, flipX: true },
      { kind: "moon", x: 802, y: 114, scale: 0.86, flipX: false },
      { kind: "mountain", x: 150, y: 486, scale: 1.05, flipX: false },
      { kind: "mountain", x: 822, y: 486, scale: 0.95, flipX: true },
      { kind: "tree", x: 238, y: 474, scale: 1.0, flipX: false },
      { kind: "tree", x: 742, y: 474, scale: 1.1, flipX: true },
      { kind: "grass", x: 424, y: 494, scale: 0.85, flipX: false },
      { kind: "grass", x: 572, y: 494, scale: 0.8, flipX: true },
    ],
  },
  {
    id: "sunset-sea",
    title: "노을 바다",
    description: "노을 주황 막 · 낮게 진 해와 배, 섬",
    background: "sunset",
    props: [
      { kind: "cloud", x: 225, y: 138, scale: 0.76, flipX: true },
      { kind: "cloud", x: 610, y: 178, scale: 0.48, flipX: false },
      { kind: "sun", x: 770, y: 342, scale: 0.9, flipX: false },
      { kind: "mountain", x: 142, y: 486, scale: 1.0, flipX: false },
      { kind: "mountain", x: 852, y: 488, scale: 0.95, flipX: true },
      { kind: "boat", x: 494, y: 458, scale: 1.18, flipX: false },
    ],
  },
  {
    id: "starlit-castle",
    title: "별빛 성",
    description: "달빛 파랑 막 · 큰 성과 산, 달",
    background: "moon",
    props: [
      { kind: "moon", x: 802, y: 114, scale: 0.9, flipX: false },
      { kind: "cloud", x: 232, y: 140, scale: 0.7, flipX: true },
      { kind: "mountain", x: 172, y: 488, scale: 1.05, flipX: false },
      { kind: "mountain", x: 812, y: 488, scale: 1.06, flipX: true },
      { kind: "tree", x: 118, y: 474, scale: 0.78, flipX: false },
      { kind: "house", x: 520, y: 458, scale: 1.34, flipX: false },
      { kind: "grass", x: 220, y: 494, scale: 0.85, flipX: false },
      { kind: "grass", x: 760, y: 494, scale: 0.82, flipX: true },
    ],
  },
];

export function getStageSet(id: StageSetId): StageSetDef {
  const found = STAGE_SETS.find((set) => set.id === id);
  if (!found) throw new Error("무대 세트를 찾지 못했어요.");
  return found;
}
