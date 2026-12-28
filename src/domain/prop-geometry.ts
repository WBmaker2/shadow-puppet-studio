import type { Bounds } from "./puppet";
import type { Project, Prop, PropKind } from "./types";

/** 소품 그리기 좌표(원점 = prop.x, prop.y 기준)의 로컬 경계 상자 */
export const PROP_LOCAL_BOUNDS: Record<PropKind, Bounds> = {
  tree: { minX: -90, minY: -228, maxX: 90, maxY: 8 },
  house: { minX: -88, minY: -160, maxX: 88, maxY: 4 },
  moon: { minX: -62, minY: -62, maxX: 62, maxY: 62 },
  sun: { minX: -82, minY: -82, maxX: 82, maxY: 82 },
  cloud: { minX: -90, minY: -50, maxX: 90, maxY: 38 },
  grass: { minX: -68, minY: -66, maxX: 76, maxY: 4 },
  boat: { minX: -92, minY: -160, maxX: 92, maxY: 44 },
  mountain: { minX: -158, minY: -162, maxX: 158, maxY: 4 },
};

/** 소품의 월드(무대 설계 좌표) 경계 상자 */
export function propWorldBounds(prop: Prop): Bounds {
  const local = PROP_LOCAL_BOUNDS[prop.kind] ?? PROP_LOCAL_BOUNDS.tree;
  const sx = prop.scale * (prop.flipX ? -1 : 1);
  const sy = prop.scale;
  const x1 = prop.x + local.minX * sx;
  const x2 = prop.x + local.maxX * sx;
  const y1 = prop.y + local.minY * sy;
  const y2 = prop.y + local.maxY * sy;
  return {
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minY: Math.min(y1, y2),
    maxY: Math.max(y1, y2),
  };
}

/** 소품 로컬 좌표 기준 히트 테스트 */
export function hitTestProp(prop: Prop, point: { x: number; y: number }, margin = 0): boolean {
  if (!Number.isFinite(prop.scale) || prop.scale <= 0) return false;
  const local = PROP_LOCAL_BOUNDS[prop.kind];
  if (!local) return false;
  const sx = prop.scale * (prop.flipX ? -1 : 1);
  const lx = (point.x - prop.x) / sx;
  const ly = (point.y - prop.y) / prop.scale;
  const pad = margin / prop.scale;
  return (
    lx >= local.minX - pad &&
    lx <= local.maxX + pad &&
    ly >= local.minY - pad &&
    ly <= local.maxY + pad
  );
}

/** 가장 앞에 그려진(레이어가 높은) 소품을 고른다. */
export function pickPropAt(project: Project, point: { x: number; y: number }, margin = 0): Prop | null {
  const sorted = project.props
    .map((prop, index) => ({ prop, index }))
    .sort((a, b) => b.prop.layer - a.prop.layer || b.index - a.index);
  for (const { prop } of sorted) {
    if (hitTestProp(prop, point, margin)) return prop;
  }
  return null;
}

/** 소품 모서리 핸들(무대 좌표). 좌상·우상·우하·좌하 순서 */
export function propCornerHandles(prop: Prop): { corner: "nw" | "ne" | "se" | "sw"; x: number; y: number }[] {
  const b = propWorldBounds(prop);
  const pad = 8;
  const x1 = b.minX - pad;
  const x2 = b.maxX + pad;
  const y1 = b.minY - pad;
  const y2 = b.maxY + pad;
  return [
    { corner: "nw", x: x1, y: y1 },
    { corner: "ne", x: x2, y: y1 },
    { corner: "se", x: x2, y: y2 },
    { corner: "sw", x: x1, y: y2 },
  ];
}
