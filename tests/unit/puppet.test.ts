import { describe, expect, it } from "vitest";
import {
  applyTransform,
  basePose,
  clonePuppet,
  computePuppetBounds,
  createDuplicatedSubtree,
  defaultStageRoot,
  getJointHandles,
  hitTestShape,
  identity,
  multiply,
  pickJointHandle,
  pickPartAt,
  pickPuppetAt,
  rotate,
  rotateJoint,
  scale,
  solvePose,
  translate,
} from "../../src/domain/puppet";
import { createPreset } from "../../src/data/presets";
import { createEmptyProject } from "../../src/domain/project";
import type { Part, PoseValue, Puppet } from "../../src/domain/types";

function testPuppet(parts: Part[]): Puppet {
  return {
    id: "p1",
    name: "시험 인형",
    parts,
    root: { x: 100, y: 50, scale: 2, flipX: false },
  };
}

function poseOf(puppet: Puppet, overrides: Partial<PoseValue["root"]> = {}, angles: Record<string, number> = {}): PoseValue {
  return {
    angles: { ...Object.fromEntries(puppet.parts.map((p) => [p.id, p.angleDeg])), ...angles },
    root: { ...puppet.root, ...overrides },
    opacity: 1,
  };
}

describe("아핀 변환", () => {
  it("항등 행렬은 좌표를 바꾸지 않는다", () => {
    expect(applyTransform(identity(), { x: 3, y: -4 })).toEqual({ x: 3, y: -4 });
    const t = multiply(translate(10, 20), scale(2, 3));
    expect(applyTransform(t, { x: 1, y: 1 })).toEqual({ x: 12, y: 23 });
  });

  it("곱은 이동·회전·크기를 순서대로 합성한다", () => {
    const t = multiply(multiply(translate(100, 50), scale(2)), rotate(90));
    // rotate(90): (x,y) → (-y, x)
    const p = applyTransform(t, { x: 10, y: 0 });
    expect(p.x).toBeCloseTo(100, 6);
    expect(p.y).toBeCloseTo(70, 6);
  });

  it("translate × rotate × scale을 직접 합성한 값과 같다", () => {
    const a = translate(5, 7);
    const b = rotate(30);
    const c = scale(1.5, 2.5);
    const left = multiply(multiply(a, b), c);
    const right = multiply(a, multiply(b, c));
    for (const key of ["a", "b", "c", "d", "e", "f"] as const) {
      expect(left[key]).toBeCloseTo(right[key], 10);
    }
  });
});

describe("solvePose · 순운동학", () => {
  const root: Part = {
    id: "body",
    name: "몸통",
    parentId: null,
    pivot: { x: 0, y: 0 },
    angleDeg: 0,
    shape: { kind: "rect", w: 40, h: 80, radius: 8 },
    tone: "deep",
  };
  const arm: Part = {
    id: "arm",
    name: "팔",
    parentId: "body",
    pivot: { x: 10, y: 5 },
    angleDeg: 30,
    shape: { kind: "line", x2: 0, y2: 50, thickness: 10 },
    tone: "ink",
  };
  const hand: Part = {
    id: "hand",
    name: "손",
    parentId: "arm",
    pivot: { x: 0, y: 50 },
    angleDeg: -10,
    shape: { kind: "circle", radius: 8 },
    tone: "soft",
  };

  it("루트 변환 → 부모 누적 → 자식 변환 순서로 월드 좌표를 계산한다", () => {
    const puppet = testPuppet([root, arm, hand]);
    const pose = poseOf(puppet);
    const world = solvePose(puppet, pose);

    const stage = multiply(translate(100, 50), scale(2));
    const bodyWorld = multiply(stage, identity());
    const armWorld = multiply(multiply(multiply(bodyWorld, translate(10, 5)), rotate(30)), scale(1));
    const handWorld = multiply(multiply(armWorld, translate(0, 50)), rotate(-10));

    for (const [id, expected] of [["body", bodyWorld], ["arm", armWorld], ["hand", handWorld]] as const) {
      const actual = world.get(id)!;
      for (const key of ["a", "b", "c", "d", "e", "f"] as const) {
        expect(actual[key]).toBeCloseTo(expected[key], 9);
      }
    }
    // 팔의 관절(원점)은 몸통 로컬 (10,5)가 루트 변환된 위치
    expect(applyTransform(world.get("arm")!, { x: 0, y: 0 })).toEqual({ x: 120, y: 60 });
  });

  it("flipX는 루트 좌우를 뒤집고 자식 월드 좌표에도 누적된다", () => {
    const puppet = testPuppet([root, arm, hand]);
    const pose = poseOf(puppet, { flipX: true });
    const world = solvePose(puppet, pose);
    expect(applyTransform(world.get("arm")!, { x: 0, y: 0 })).toEqual({ x: 80, y: 60 });
    // 손 끝 점도 직접 합성과 일치한다.
    const stage = multiply(translate(100, 50), scale(-2, 2));
    const armWorld = multiply(multiply(multiply(stage, translate(10, 5)), rotate(30)), scale(1));
    const handWorld = multiply(multiply(armWorld, translate(0, 50)), rotate(-10));
    expect(applyTransform(world.get("hand")!, { x: 0, y: 50 })).toEqual(applyTransform(handWorld, { x: 0, y: 50 }));
  });

  it("파츠 배열 순서가 뒤섞여도 부모를 먼저 계산한다", () => {
    const puppet = testPuppet([hand, arm, root]);
    const a = solvePose(testPuppet([root, arm, hand]), poseOf(testPuppet([root, arm, hand])));
    const b = solvePose(puppet, poseOf(puppet));
    expect(b.get("hand")).toEqual(a.get("hand"));
  });

  it("파츠 24개 체인까지 계산한다", () => {
    const parts: Part[] = [];
    for (let i = 0; i < 24; i++) {
      parts.push({
        id: `part-${i}`,
        name: `파츠 ${i}`,
        parentId: i === 0 ? null : `part-${i - 1}`,
        pivot: { x: 10, y: 0 },
        angleDeg: 5,
        shape: { kind: "circle", radius: 4 },
        tone: "ink",
      });
    }
    const puppet = testPuppet(parts);
    const world = solvePose(puppet, poseOf(puppet));
    expect(world.size).toBe(24);
    expect(world.get("part-23")).toBeDefined();
    for (const value of Object.values(world.get("part-23")!)) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("파츠별 flipX는 도형 방향만 뒤집고 자식 관절 위치는 부모 로컬 좌표를 따른다", () => {
    const puppet = testPuppet([
      root,
      { ...arm, flipX: true },
    ]);
    const pose = poseOf(puppet, { flipX: false }, { arm: 0 });
    const world = solvePose(puppet, pose);
    // 파츠 로컬 x가 뒤집혀 (0,50)은 왼쪽으로, (10,0)은 왼쪽으로 10px 이동한다.
    expect(applyTransform(world.get("arm")!, { x: 0, y: 50 })).toEqual({ x: 120, y: 160 });
    expect(applyTransform(world.get("arm")!, { x: 10, y: 0 })).toEqual({ x: 100, y: 60 });
  });
});

describe("rotateJoint", () => {
  const root: Part = {
    id: "body",
    name: "몸통",
    parentId: null,
    pivot: { x: 0, y: 0 },
    angleDeg: 0,
    shape: { kind: "circle", radius: 20 },
    tone: "deep",
  };
  const arm: Part = {
    id: "arm",
    name: "팔",
    parentId: "body",
    pivot: { x: 20, y: 0 },
    angleDeg: 0,
    shape: { kind: "line", x2: 0, y2: 50, thickness: 10 },
    tone: "ink",
  };

  it("드래그 시작 포인터 각도와 현재 포인터 각도의 차이를 시작 각도에 더한다", () => {
    const puppet = testPuppet([root, arm]);
    puppet.root = { x: 0, y: 0, scale: 1, flipX: false };
    // 관절 원점은 (20, 0). 시작 포인터는 오른쪽(0rad), 현재 포인터는 아래(π/2rad) → +90°
    const angle = rotateJoint(puppet, "arm", { x: 20, y: 100 }, { startPointerAngle: 0, startAngleDeg: 20 });
    expect(angle).toBe(110);
  });

  it("-180~180으로 정규화하고 1° 단위로 반올림한다", () => {
    const puppet = testPuppet([root, arm]);
    puppet.root = { x: 0, y: 0, scale: 1, flipX: false };
    const wrapped = rotateJoint(puppet, "arm", { x: 20, y: 100 }, { startPointerAngle: 0, startAngleDeg: 170 });
    expect(wrapped).toBe(-100);
    // 22.6° 차이 → 23°
    const start = { x: 40, y: 0 };
    const rad = (22.6 * Math.PI) / 180;
    const pointer = { x: 20 + Math.cos(rad) * 50, y: Math.sin(rad) * 50 };
    const rounded = rotateJoint(puppet, "arm", pointer, { startPointerAngle: 0, startAngleDeg: 0 });
    expect(rounded).toBe(23);
    expect(rotateJoint(puppet, "arm", pointer, { startPointerAngle: 0, startAngleDeg: 0, snapDeg: 15 })).toBe(30);
    expect(start.x).toBe(40);
  });

  it("문맥 없이 호출하면 부모 회전을 뺀 절대 방향을 가리킨다", () => {
    const puppet = testPuppet([root, arm]);
    puppet.root = { x: 0, y: 0, scale: 1, flipX: false };
    // 부모(몸통)를 90° 회전하면 팔 관절은 (0,20)에 있다. 포인터가 관절 바로 아래 → 월드 방향 90°, 부모 90° → 로컬 0°
    const pose = poseOf(puppet, {}, { body: 90, arm: 0 });
    expect(rotateJoint(puppet, "arm", { x: 0, y: 120 }, { pose })).toBe(0);
    // 포인터가 관절 오른쪽 → 월드 0°, 부모 90° → -90°
    expect(rotateJoint(puppet, "arm", { x: 100, y: 20 }, { pose })).toBe(-90);
  });

  it("없는 파츠 id는 오류를 던진다", () => {
    const puppet = testPuppet([root]);
    expect(() => rotateJoint(puppet, "nope", { x: 0, y: 0 })).toThrow();
  });
});

describe("히트 테스트와 선택", () => {
  it("도형별 포함 판정을 한다", () => {
    expect(hitTestShape({ kind: "circle", radius: 10 }, { x: 6, y: 8 })).toBe(true);
    expect(hitTestShape({ kind: "circle", radius: 10 }, { x: 9, y: 9 })).toBe(false);
    expect(hitTestShape({ kind: "ellipse", rx: 20, ry: 10 }, { x: 10, y: 5 })).toBe(true);
    expect(hitTestShape({ kind: "ellipse", rx: 20, ry: 10 }, { x: 18, y: 9 })).toBe(false);
    expect(hitTestShape({ kind: "rect", w: 20, h: 10, radius: 3 }, { x: 10, y: 5 })).toBe(true);
    expect(hitTestShape({ kind: "line", x2: 0, y2: 100, thickness: 10 }, { x: 4, y: 50 })).toBe(true);
    expect(hitTestShape({ kind: "line", x2: 0, y2: 100, thickness: 10 }, { x: 8, y: 50 })).toBe(false);
    expect(hitTestShape({ kind: "triangle", w: 40, h: 40 }, { x: 0, y: 0 })).toBe(true);
    expect(hitTestShape({ kind: "triangle", w: 40, h: 40 }, { x: 20, y: 0 })).toBe(false);
    expect(hitTestShape({ kind: "motif", motif: "hat", size: 40 }, { x: 0, y: -20 })).toBe(true);
    expect(hitTestShape({ kind: "motif", motif: "hat", size: 40 }, { x: 0, y: 20 })).toBe(false);
  });

  it("가장 위에 그려진 인형과 파츠를 고르고 관절 핸들을 찾는다", () => {
    const project = createEmptyProject();
    const rabbit = createPreset("rabbit");
    rabbit.id = "rabbit-1";
    rabbit.root = { x: 430, y: 310, scale: 1, flipX: false };
    project.puppets.push(rabbit);
    // 같은 위치에 겹친 인형은 나중에 그린 쪽이 선택된다.
    const picked = pickPuppetAt(project, 0, { x: 430, y: 310 });
    expect(picked?.id).toBe("rabbit-1");
    const part = pickPartAt(project, 0, { x: 430, y: 310 });
    expect(part?.puppet.id).toBe("rabbit-1");
    expect(part?.part.id).toBe("rabbit-body");
    expect(pickPuppetAt(project, 0, { x: 920, y: 20 })).toBeNull();
    const pose = basePose(rabbit);
    const handles = getJointHandles(rabbit, pose);
    expect(handles.length).toBe(rabbit.parts.length);
    const head = handles.find((h) => h.partId === "rabbit-head")!;
    const found = pickJointHandle(rabbit, pose, { x: head.point.x + 4, y: head.point.y - 3 }, 12);
    expect(found?.partId).toBe("rabbit-head");
    expect(pickJointHandle(rabbit, pose, { x: head.point.x + 40, y: head.point.y + 40 }, 5)).toBeNull();
  });

  it("파츠가 겹치면 나중에 그린 자식 파츠가 선택된다", () => {
    const project = createEmptyProject();
    const person = project.puppets[0];
    const picked = pickPartAt(project, 0, { x: person.root.x, y: person.root.y });
    expect(picked?.part.id).toBe("person-body");
    // 머리 중심(목 관절에서 62px 위)을 찍으면 몸통보다 머리가 위에 있다.
    const headHit = pickPartAt(project, 0, { x: person.root.x, y: person.root.y - 62 });
    expect(headHit?.part.id).toBe("person-head");
  });
});

describe("인형 복제·대칭·기본 배치", () => {
  it("clonePuppet은 깊은 사본을 만들고 newIds로 모든 id를 새로 발급한다", () => {
    const person = createPreset("person");
    const copy = clonePuppet(person, { newIds: true, id: "custom", name: "새 사람", root: { x: 10 } });
    expect(copy.id).toBe("custom");
    expect(copy.name).toBe("새 사람");
    expect(copy.root.x).toBe(10);
    expect(copy.parts[0]).not.toBe(person.parts[0]);
    expect(copy.parts[0].id).not.toBe(person.parts[0].id);
    const ids = new Set(copy.parts.map((p) => p.id));
    expect(ids.size).toBe(copy.parts.length);
    // 부모 참조가 새 id로 다시 연결됐다.
    const head = copy.parts.find((p) => p.name === "머리")!;
    const body = copy.parts.find((p) => p.name === "몸통")!;
    expect(head.parentId).toBe(body.id);
    // 원본 불변
    expect(person.parts[0].id).toBe("person-body");
  });

  it("대칭 복제는 관절 X·각도를 뒤집고 flipX를 토글하며 자식 id를 다시 연결한다", () => {
    const person = createPreset("person");
    const copies = createDuplicatedSubtree(person.parts, "person-arm-l-upper", true);
    expect(copies.map((p) => p.name)).toEqual(["왼 위팔", "왼 아래팔"]);
    expect(copies[0].pivot.x).toBe(28);
    expect(copies[0].angleDeg).toBe(-18);
    expect(copies[0].flipX).toBe(true);
    expect(copies[0].parentId).toBe("person-body");
    expect(copies[1].parentId).toBe(copies[0].id);
    expect(copies[1].angleDeg).toBe(12);
    expect(new Set(copies.map((p) => p.id)).size).toBe(2);
  });

  it("일반 복제는 같은 부모에 붙고 선택 파츠의 X만 살짝 옮긴다", () => {
    const bird = createPreset("bird");
    const copies = createDuplicatedSubtree(bird.parts, "bird-wing", false);
    expect(copies).toHaveLength(1);
    expect(copies[0].parentId).toBe("bird-body");
    expect(copies[0].pivot.x).toBe(-6 + 24);
    expect(copies[0].angleDeg).toBe(-24);
  });

  it("기본 무대 위치는 바닥에 맞춰 계산되고 크기 제한을 지킨다", () => {
    const rabbit = createPreset("rabbit");
    const root = defaultStageRoot(rabbit, { scale: 1.5, floorY: 460, centerX: 480 });
    expect(root.scale).toBe(1.5);
    expect(root.x).toBeCloseTo(480, 0);
    expect(root.y).toBeLessThan(460);
    const pose = poseOf(rabbit, root);
    const bounds = computePuppetBounds(rabbit, pose);
    expect(bounds.maxY).toBeCloseTo(460, 0);
  });
});
