import {
  RAD_TO_DEG,
  clamp,
  deepClone,
  degToRad,
  normalizeAngle,
  roundAngle,
  roundTo,
} from "./math";
import { uid } from "./ids";
import { poseAt } from "./pose";
import {
  MAX_PARTS,
  MOTIF_LABELS,
  STAGE_W,
  type MotifKind,
  type Part,
  type PartShape,
  type PoseValue,
  type Project,
  type Puppet,
  type PuppetRoot,
  type PuppetTrack,
  type WorldTransform,
} from "./types";

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export const IDENTITY: WorldTransform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function identity(): WorldTransform {
  return { ...IDENTITY };
}

export function translate(x: number, y: number): WorldTransform {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function scale(sx: number, sy: number = sx): WorldTransform {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

/** 화면 좌표(y 아래)에서 양의 각도는 시계 방향 회전 */
export function rotate(deg: number): WorldTransform {
  const r = degToRad(deg);
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

/** a × b (b를 먼저 적용하고 a를 적용) */
export function multiply(a: WorldTransform, b: WorldTransform): WorldTransform {
  return {
    a: a.a * b.a + a.c * b.b,
    b: a.b * b.a + a.d * b.b,
    c: a.a * b.c + a.c * b.d,
    d: a.b * b.c + a.d * b.d,
    e: a.a * b.e + a.c * b.f + a.e,
    f: a.b * b.e + a.d * b.f + a.f,
  };
}

export function applyTransform(t: WorldTransform, p: { x: number; y: number }): { x: number; y: number } {
  return { x: t.a * p.x + t.c * p.y + t.e, y: t.b * p.x + t.d * p.y + t.f };
}

export function invertTransform(t: WorldTransform): WorldTransform {
  const det = t.a * t.d - t.b * t.c;
  if (Math.abs(det) < 1e-12) return identity();
  const ia = t.d / det;
  const ib = -t.b / det;
  const ic = -t.c / det;
  const id = t.a / det;
  return {
    a: ia,
    b: ib,
    c: ic,
    d: id,
    e: -(ia * t.e + ic * t.f),
    f: -(ib * t.e + id * t.f),
  };
}

export function multiplyAll(...list: WorldTransform[]): WorldTransform {
  return list.reduce((acc, cur) => multiply(acc, cur), identity());
}

export function rootStageTransform(root: PuppetRoot): WorldTransform {
  return {
    a: root.scale * (root.flipX ? -1 : 1),
    b: 0,
    c: 0,
    d: root.scale,
    e: root.x,
    f: root.y,
  };
}

export function partLocalTransform(part: Part, angleDeg: number): WorldTransform {
  return multiplyAll(
    translate(part.pivot.x, part.pivot.y),
    rotate(angleDeg),
    scale(part.flipX ? -1 : 1, 1),
  );
}

/** 파츠 id → 월드 변환 (파츠 배열 순서와 무관하게 부모를 먼저 계산) */
export function solvePose(puppet: Puppet, pose: PoseValue): Map<string, WorldTransform> {
  const byId = new Map(puppet.parts.map((p) => [p.id, p]));
  const stage = rootStageTransform(pose.root);
  const memo = new Map<string, WorldTransform>();
  const visiting = new Set<string>();

  const solve = (part: Part): WorldTransform => {
    const cached = memo.get(part.id);
    if (cached) return cached;
    if (visiting.has(part.id)) {
      // 손상된 순환 참조는 루트 변환으로 안전하게 끊는다.
      return stage;
    }
    visiting.add(part.id);
    const angle = pose.angles[part.id] ?? part.angleDeg;
    const local = partLocalTransform(part, angle);
    const parent = part.parentId ? byId.get(part.parentId) : undefined;
    const world = parent ? multiply(solve(parent), local) : multiply(stage, local);
    visiting.delete(part.id);
    memo.set(part.id, world);
    return world;
  };

  for (const part of puppet.parts) solve(part);
  return memo;
}

export function baseAngles(puppet: Puppet): Record<string, number> {
  const angles: Record<string, number> = {};
  for (const part of puppet.parts) angles[part.id] = part.angleDeg;
  return angles;
}

export function basePose(puppet: Puppet): PoseValue {
  return {
    angles: baseAngles(puppet),
    root: { ...puppet.root },
    opacity: 1,
  };
}

export function getPart(puppet: Puppet, partId: string): Part | undefined {
  return puppet.parts.find((p) => p.id === partId);
}

export function getRootPart(puppet: Puppet): Part | undefined {
  return puppet.parts.find((p) => p.parentId === null);
}

export function childrenOf(parts: Part[], parentId: string | null): Part[] {
  return parts.filter((p) => p.parentId === parentId);
}

export function descendantIds(parts: Part[], partId: string): string[] {
  const result: string[] = [];
  const visit = (id: string) => {
    for (const child of parts) {
      if (child.parentId === id) {
        result.push(child.id);
        visit(child.id);
      }
    }
  };
  visit(partId);
  return result;
}

export type PartTreeRow = { part: Part; depth: number };

/** 루트부터 깊이 우선 순서로 파츠 목록을 만든다. (고아 파츠도 뒤에 포함) */
export function partTreeOrder(parts: Part[]): PartTreeRow[] {
  const rows: PartTreeRow[] = [];
  const seen = new Set<string>();
  const roots = parts.filter((p) => p.parentId === null || !parts.some((x) => x.id === p.parentId));
  const visit = (part: Part, depth: number) => {
    if (seen.has(part.id)) return;
    seen.add(part.id);
    rows.push({ part, depth });
    for (const child of parts.filter((p) => p.parentId === part.id)) {
      visit(child, depth + 1);
    }
  };
  for (const root of roots) visit(root, 0);
  for (const part of parts) if (!seen.has(part.id)) visit(part, 0);
  return rows;
}

/** 렌더 순서: 부모가 자식보다 먼저 오도록 깊이 오름차순 정렬 */
export function puppetDrawOrder(parts: Part[]): Part[] {
  const depthOf = (part: Part): number => {
    let depth = 0;
    let current: Part | undefined = part;
    const guard = new Set<string>();
    while (current?.parentId) {
      if (guard.has(current.id)) break;
      guard.add(current.id);
      const parent: Part | undefined = parts.find((p) => p.id === current!.parentId);
      if (!parent) break;
      depth += 1;
      current = parent;
    }
    return depth;
  };
  return parts
    .map((part, index) => ({ part, index, depth: depthOf(part) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map((entry) => entry.part);
}

const MOTIF_BOUNDS: Record<MotifKind, Bounds> = {
  hat: { minX: -0.86, minY: -1.06, maxX: 0.86, maxY: 0.14 },
  ear: { minX: -0.3, minY: -1.08, maxX: 0.3, maxY: 0.14 },
  wing: { minX: -0.12, minY: -1.0, maxX: 1.16, maxY: 0.36 },
  tail: { minX: -1.12, minY: -0.46, maxX: 0.2, maxY: 0.66 },
  crown: { minX: -0.76, minY: -1.0, maxX: 0.76, maxY: 0.14 },
  sword: { minX: -0.42, minY: -1.2, maxX: 0.42, maxY: 0.5 },
  staff: { minX: -0.46, minY: -1.32, maxX: 0.52, maxY: 1.02 },
  boat: { minX: -0.92, minY: -0.92, maxX: 0.92, maxY: 0.5 },
};

export function motifBounds(motif: MotifKind, size: number): Bounds {
  const b = MOTIF_BOUNDS[motif] ?? MOTIF_BOUNDS.hat;
  return { minX: b.minX * size, minY: b.minY * size, maxX: b.maxX * size, maxY: b.maxY * size };
}

/** 파츠 원점 기준 로컬 경계 상자 */
export function shapeBounds(shape: PartShape): Bounds {
  switch (shape.kind) {
    case "circle":
      return { minX: -shape.radius, minY: -shape.radius, maxX: shape.radius, maxY: shape.radius };
    case "ellipse":
      return { minX: -shape.rx, minY: -shape.ry, maxX: shape.rx, maxY: shape.ry };
    case "rect":
    case "capsule":
    case "triangle":
      return { minX: -shape.w / 2, minY: -shape.h / 2, maxX: shape.w / 2, maxY: shape.h / 2 };
    case "line": {
      const h = shape.thickness / 2;
      return {
        minX: Math.min(0, shape.x2) - h,
        minY: Math.min(0, shape.y2) - h,
        maxX: Math.max(0, shape.x2) + h,
        maxY: Math.max(0, shape.y2) + h,
      };
    }
    case "motif":
      return motifBounds(shape.motif, shape.size);
  }
}

export function computePuppetBounds(puppet: Puppet, pose: PoseValue): Bounds {
  const transforms = solvePose(puppet, pose);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const part of puppet.parts) {
    const world = transforms.get(part.id);
    if (!world) continue;
    const local = shapeBounds(part.shape);
    const corners = [
      { x: local.minX, y: local.minY },
      { x: local.maxX, y: local.minY },
      { x: local.maxX, y: local.maxY },
      { x: local.minX, y: local.maxY },
    ];
    for (const corner of corners) {
      const p = applyTransform(world, corner);
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

export type JointHandle = {
  puppetId: string;
  partId: string;
  partName: string;
  point: { x: number; y: number };
  angleDeg: number;
};

/** 선택한 인형의 모든 관절 핀 월드 좌표 */
export function getJointHandles(puppet: Puppet, pose: PoseValue): JointHandle[] {
  const transforms = solvePose(puppet, pose);
  const result: JointHandle[] = [];
  for (const row of partTreeOrder(puppet.parts)) {
    const part = row.part;
    const world = transforms.get(part.id);
    if (!world) continue;
    result.push({
      puppetId: puppet.id,
      partId: part.id,
      partName: part.name,
      point: applyTransform(world, { x: 0, y: 0 }),
      angleDeg: pose.angles[part.id] ?? part.angleDeg,
    });
  }
  return result;
}

/** 가장 가까운 관절 핸들을 찾는다. (화면에 그린 순서의 역순으로 우선) */
export function pickJointHandle(
  puppet: Puppet,
  pose: PoseValue,
  point: { x: number; y: number },
  radius: number,
): JointHandle | null {
  const handles = getJointHandles(puppet, pose);
  let best: JointHandle | null = null;
  let bestDist = Infinity;
  for (let i = handles.length - 1; i >= 0; i--) {
    const h = handles[i];
    const dist = Math.hypot(h.point.x - point.x, h.point.y - point.y);
    if (dist <= radius && dist < bestDist) {
      best = h;
      bestDist = dist;
    }
  }
  return best;
}

function pointInTriangle(px: number, py: number, w: number, h: number): boolean {
  const ax = 0;
  const ay = -h / 2;
  const bx = -w / 2;
  const by = h / 2;
  const cx = w / 2;
  const cy = h / 2;
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestShape(shape: PartShape, p: { x: number; y: number }, margin = 0): boolean {
  switch (shape.kind) {
    case "circle": {
      const r = shape.radius + margin;
      return p.x * p.x + p.y * p.y <= r * r;
    }
    case "ellipse": {
      const rx = shape.rx + margin;
      const ry = shape.ry + margin;
      if (rx <= 0 || ry <= 0) return false;
      return (p.x * p.x) / (rx * rx) + (p.y * p.y) / (ry * ry) <= 1;
    }
    case "rect":
    case "capsule":
      return (
        Math.abs(p.x) <= shape.w / 2 + margin && Math.abs(p.y) <= shape.h / 2 + margin
      );
    case "triangle":
      return pointInTriangle(p.x, p.y, shape.w + margin * 2, shape.h + margin * 2);
    case "line":
      return (
        distanceToSegment(p.x, p.y, 0, 0, shape.x2, shape.y2) <=
        shape.thickness / 2 + margin
      );
    case "motif": {
      const b = motifBounds(shape.motif, shape.size);
      return (
        p.x >= b.minX - margin &&
        p.x <= b.maxX + margin &&
        p.y >= b.minY - margin &&
        p.y <= b.maxY + margin
      );
    }
  }
}

/** 인형에서 포인터에 닿은 가장 위쪽 파츠를 반환한다. */
export function hitTestPuppet(
  puppet: Puppet,
  pose: PoseValue,
  point: { x: number; y: number },
  margin = 0,
): Part | null {
  const transforms = solvePose(puppet, pose);
  const order = puppetDrawOrder(puppet.parts);
  for (let i = order.length - 1; i >= 0; i--) {
    const part = order[i];
    const world = transforms.get(part.id);
    if (!world) continue;
    const local = applyTransform(invertTransform(world), point);
    if (hitTestShape(part.shape, local, margin)) {
      return part;
    }
  }
  return null;
}

export type PuppetPick = {
  puppet: Puppet;
  part: Part;
  pose: PoseValue;
};

export function poseInProject(
  project: Project,
  puppet: Puppet,
  timeSec: number,
  livePoses?: Record<string, PoseValue>,
): PoseValue {
  const live = livePoses?.[puppet.id];
  if (live) return live;
  return poseAt(trackFor(project, puppet.id), timeSec, basePose(puppet));
}

export function trackFor(project: Project, puppetId: string): PuppetTrack | undefined {
  return project.tracks.find((track) => track.puppetId === puppetId);
}

/** 가장 위에 그려진 인형부터 히트 테스트한다. */
export function pickPuppetPartAt(
  project: Project,
  timeSec: number,
  point: { x: number; y: number },
  livePoses?: Record<string, PoseValue>,
  margin = 0,
): PuppetPick | null {
  for (let i = project.puppets.length - 1; i >= 0; i--) {
    const puppet = project.puppets[i];
    const pose = poseInProject(project, puppet, timeSec, livePoses);
    const part = hitTestPuppet(puppet, pose, point, margin);
    if (part) return { puppet, part, pose };
  }
  return null;
}

export function pickPuppetAt(
  project: Project,
  timeSec: number,
  point: { x: number; y: number },
  livePoses?: Record<string, PoseValue>,
): Puppet | null {
  return pickPuppetPartAt(project, timeSec, point, livePoses)?.puppet ?? null;
}

/** pickPuppetPartAt의 별칭 (파츠 히트 테스트) */
export function pickPartAt(
  project: Project,
  timeSec: number,
  point: { x: number; y: number },
  livePoses?: Record<string, PoseValue>,
  margin = 0,
): PuppetPick | null {
  return pickPuppetPartAt(project, timeSec, point, livePoses, margin);
}

export type RotateJointOptions = {
  pose?: PoseValue;
  /** 드래그 시작 순간의 핀→포인터 각도(라디안) */
  startPointerAngle?: number;
  /** 드래그 시작 순간의 파츠 각도(도) */
  startAngleDeg?: number;
  /** 0보다 크면 해당 각도 단위로 스냅(Shift=15) */
  snapDeg?: number;
};

/**
 * 관절 회전.
 * - 드래그 문맥(startPointerAngle·startAngleDeg)이 있으면 두 포인터 각도의 차이를 시작 각도에 더한다.
 * - 문맥이 없으면 핀→포인터 방향을 가리키도록 부모 회전을 뺀 절대 각도를 돌려준다.
 * 결과는 -180~180으로 정규화하고 1° 단위로 반올림한다.
 */
export function rotateJoint(
  puppet: Puppet,
  partId: string,
  pointer: { x: number; y: number },
  options: RotateJointOptions = {},
): number {
  const part = getPart(puppet, partId);
  if (!part) throw new Error("선택한 파츠를 찾지 못했어요.");
  const pose = options.pose ?? basePose(puppet);
  const transforms = solvePose(puppet, pose);
  const world = transforms.get(partId) ?? identity();
  const origin = applyTransform(world, { x: 0, y: 0 });
  const pointerAngle = Math.atan2(pointer.y - origin.y, pointer.x - origin.x);

  if (options.startPointerAngle !== undefined && options.startAngleDeg !== undefined) {
    let deg = options.startAngleDeg + (pointerAngle - options.startPointerAngle) * RAD_TO_DEG;
    if (options.snapDeg && options.snapDeg > 0) {
      deg = Math.round(deg / options.snapDeg) * options.snapDeg;
    }
    return normalizeAngle(Math.round(deg));
  }

  const parentWorld = part.parentId
    ? transforms.get(part.parentId)
    : rootStageTransform(pose.root);
  const parentAngle = Math.atan2(parentWorld?.b ?? 0, parentWorld?.a ?? 1);
  return normalizeAngle(Math.round((pointerAngle - parentAngle) * RAD_TO_DEG));
}

/** 드래그 시작에 필요한 핀 좌표와 시작 각도 */
export function jointDragContext(
  puppet: Puppet,
  pose: PoseValue,
  partId: string,
  pointer: { x: number; y: number },
): { startPointerAngle: number; startAngleDeg: number } | null {
  const part = getPart(puppet, partId);
  if (!part) return null;
  const world = solvePose(puppet, pose).get(partId);
  if (!world) return null;
  const origin = applyTransform(world, { x: 0, y: 0 });
  return {
    startPointerAngle: Math.atan2(pointer.y - origin.y, pointer.x - origin.x),
    startAngleDeg: pose.angles[partId] ?? part.angleDeg,
  };
}

/** 돌려준 좌표에서 월드 상대 회전량(라디안)을 구한다. */
export function worldAngleOf(t: WorldTransform): number {
  return Math.atan2(t.b, t.a);
}

/** 인형 사본을 만든다. newIds=true면 인형·파츠 id를 새로 발급한다. */
export function clonePuppet(
  puppet: Puppet,
  options: {
    id?: string;
    newIds?: boolean;
    name?: string;
    root?: Partial<PuppetRoot>;
  } = {},
): Puppet {
  const copy = deepClone(puppet);
  copy.id = options.id ?? (options.newIds ? uid("puppet") : copy.id);
  copy.name = options.name ?? copy.name;
  copy.root = { ...copy.root, ...(options.root ?? {}) };
  if (options.newIds) {
    const map = new Map<string, string>();
    for (const part of copy.parts) map.set(part.id, uid("part"));
    for (const part of copy.parts) {
      part.id = map.get(part.id)!;
      if (part.parentId) part.parentId = map.get(part.parentId) ?? part.parentId;
    }
  }
  return copy;
}

/**
 * 선택한 파츠와 자식 파츠들을 복제한다.
 * symmetric=true면 부모의 세로축 기준으로 관절 X·각도를 뒤집고 파츠 반전을 토글한다.
 */
export function createDuplicatedSubtree(
  parts: Part[],
  sourceId: string,
  symmetric: boolean,
  makeId: (() => string) | null = null,
): Part[] {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const ordered: Part[] = [];
  const visit = (id: string) => {
    const part = byId.get(id);
    if (!part) return;
    ordered.push(part);
    for (const child of parts.filter((p) => p.parentId === id)) visit(child.id);
  };
  visit(sourceId);
  if (ordered.length === 0) return [];

  const idMap = new Map<string, string>();
  for (const part of ordered) idMap.set(part.id, makeId ? makeId() : uid("part"));

  return ordered.map((source) => {
    const copy = deepClone(source);
    copy.id = idMap.get(source.id)!;
    if (source.id === sourceId) {
      copy.parentId = source.parentId;
    } else {
      copy.parentId = idMap.get(source.parentId ?? "") ?? source.parentId;
    }
    if (symmetric) {
      copy.pivot.x = -copy.pivot.x;
      copy.angleDeg = normalizeAngle(-copy.angleDeg);
      copy.flipX = !copy.flipX;
    } else if (source.id === sourceId) {
      copy.pivot.x += 24;
    }
    return copy;
  });
}

/** 인형의 루트 파츠를 기준으로 무대 바닥에 자연스럽게 서도록 기본 위치를 계산한다. */
export function defaultStageRoot(
  puppet: Puppet,
  opts: { scale?: number; centerX?: number; floorY?: number } = {},
): PuppetRoot {
  const scaleValue = clamp(opts.scale ?? puppet.root.scale ?? 1, 0.2, 3);
  const centerX = opts.centerX ?? STAGE_W / 2;
  const floorY = opts.floorY ?? 462;
  const zeroPose: PoseValue = {
    angles: baseAngles(puppet),
    root: { x: 0, y: 0, scale: 1, flipX: false },
    opacity: 1,
  };
  const bounds = computePuppetBounds(puppet, zeroPose);
  const localCenterX = (bounds.minX + bounds.maxX) / 2;
  return {
    x: roundTo(centerX - localCenterX * scaleValue, 1),
    y: roundTo(floorY - bounds.maxY * scaleValue, 1),
    scale: scaleValue,
    flipX: false,
  };
}

/** 파츠 트리 구조 요약 */
export function describeShape(shape: PartShape): string {
  switch (shape.kind) {
    case "circle":
      return `원 · 반지름 ${Math.round(shape.radius)}px`;
    case "ellipse":
      return `타원 · ${Math.round(shape.rx * 2)}×${Math.round(shape.ry * 2)}px`;
    case "rect":
      return `둥근 사각형 · ${Math.round(shape.w)}×${Math.round(shape.h)}px`;
    case "capsule":
      return `캡슐 · ${Math.round(shape.w)}×${Math.round(shape.h)}px`;
    case "triangle":
      return `삼각형 · ${Math.round(shape.w)}×${Math.round(shape.h)}px`;
    case "line":
      return `선(막대) · 길이 ${Math.round(Math.hypot(shape.x2, shape.y2))}px, 두께 ${Math.round(shape.thickness)}px`;
    case "motif":
      return `소품 부품 · ${MOTIF_LABELS[shape.motif]} ${Math.round(shape.size)}px`;
  }
}

/** 부모 로컬 좌표에서 자식을 붙이기 좋은 기본 관절 위치 */
export function defaultChildPivot(parent: Part): { x: number; y: number } {
  if (parent.shape.kind === "line") {
    return { x: roundTo(parent.shape.x2, 1), y: roundTo(parent.shape.y2, 1) };
  }
  const bounds = shapeBounds(parent.shape);
  return { x: 0, y: roundTo(bounds.minY, 1) };
}

/** 각도(도)를 -180~180 범위에서 1° 단위로 바꾼다. */
export function clampAngleDeg(value: number): number {
  return roundAngle(clamp(Number.isFinite(value) ? value : 0, -180, 180));
}

/** 파츠 하나를 복제·이동할 때 각도·치수를 안전하게 반올림한다. */
export function sanitizePartForEdit(part: Part): Part {
  part.pivot.x = roundTo(clamp(part.pivot.x, -400, 400), 1);
  part.pivot.y = roundTo(clamp(part.pivot.y, -400, 400), 1);
  part.angleDeg = normalizeAngle(roundTo(part.angleDeg, 1));
  return part;
}

export const MAX_PART_COUNT = MAX_PARTS;
