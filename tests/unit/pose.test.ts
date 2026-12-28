import { describe, expect, it } from "vitest";
import {
  KeyframeCollisionError,
  KeyframeLimitError,
  deleteKeyframe,
  keyframeAt,
  lerpAngle,
  moveKeyframe,
  poseAt,
  posesClose,
  saveKeyframe,
} from "../../src/domain/pose";
import { normalizeAngle } from "../../src/domain/math";
import type { Keyframe, PoseValue, PuppetTrack } from "../../src/domain/types";

const fallback: PoseValue = {
  angles: { head: 0, arm: 10 },
  root: { x: 100, y: 200, scale: 1, flipX: false },
  opacity: 1,
};

function pose(
  overrides: {
    angles?: Record<string, number>;
    root?: Partial<PoseValue["root"]>;
    opacity?: number;
  } = {},
): PoseValue {
  return {
    angles: { ...fallback.angles, ...(overrides.angles ?? {}) },
    root: { ...fallback.root, ...(overrides.root ?? {}) },
    opacity: overrides.opacity ?? fallback.opacity,
  };
}

function kf(id: string, timeSec: number, p: PoseValue, easing: Keyframe["easing"] = "easeInOut"): Keyframe {
  return { id, timeSec, easing, pose: p };
}

describe("각도 보간 유틸", () => {
  it("normalizeAngle은 -180 이상 180 미만으로 정규화한다", () => {
    expect(normalizeAngle(180)).toBe(-180);
    expect(normalizeAngle(181)).toBe(-179);
    expect(normalizeAngle(-181)).toBe(179);
    expect(normalizeAngle(540)).toBe(-180);
    expect(normalizeAngle(-0)).toBe(0);
  });

  it("lerpAngle은 최단 회전 경로를 쓴다 (350° → 10°)", () => {
    expect(lerpAngle(350, 10, 0)).toBe(-10);
    expect(lerpAngle(-10, 10, 0)).toBe(-10);
    expect(lerpAngle(-10, 10, 0.5)).toBe(0);
    expect(lerpAngle(-10, 10, 1)).toBe(10);
    // 170° → -170°는 +20°만큼 돈다.
    expect(lerpAngle(170, -170, 0.5)).toBe(-180);
    expect(lerpAngle(170, -170, 0.25)).toBe(175);
    // 350 → 10을 정규화된 -10 → 10으로 본 것과 같다.
    expect(lerpAngle(350, 10, 0.5)).toBe(0);
  });
});

describe("poseAt", () => {
  it("키프레임이 없으면 기본 포즈를 복사해 돌려준다", () => {
    const result = poseAt(undefined, 3, fallback);
    expect(result).toEqual(fallback);
    expect(result).not.toBe(fallback);
    expect(result.angles).not.toBe(fallback.angles);
    const emptyTrack: PuppetTrack = { puppetId: "p", keyframes: [] };
    expect(poseAt(emptyTrack, 7, fallback)).toEqual(fallback);
  });

  it("키프레임이 1개면 시각과 관계없이 그 포즈로 고정된다", () => {
    const p = pose({ angles: { arm: 55 }, root: { x: 300 } });
    const track: PuppetTrack = { puppetId: "p", keyframes: [kf("a", 4, p)] };
    expect(poseAt(track, 0, fallback).angles.arm).toBe(55);
    expect(poseAt(track, 4, fallback).root.x).toBe(300);
    expect(poseAt(track, 10, fallback).angles.arm).toBe(55);
  });

  it("첫 키프레임 이전과 마지막 이후는 첫/마지막 포즈를 유지한다", () => {
    const track: PuppetTrack = {
      puppetId: "p",
      keyframes: [
        kf("a", 2, pose({ angles: { arm: 20 } })),
        kf("b", 6, pose({ angles: { arm: 80 } })),
      ],
    };
    expect(poseAt(track, 0, fallback).angles.arm).toBe(20);
    expect(poseAt(track, 1.999, fallback).angles.arm).toBe(20);
    expect(poseAt(track, 6, fallback).angles.arm).toBe(80);
    expect(poseAt(track, 20, fallback).angles.arm).toBe(80);
  });

  it("easeInOut은 u·u·(3-2u) 곡선으로 보간한다", () => {
    const track: PuppetTrack = {
      puppetId: "p",
      keyframes: [
        kf("a", 0, pose({ angles: { arm: 0 } })),
        kf("b", 10, pose({ angles: { arm: 100 } }), "easeInOut"),
      ],
    };
    // u=0.25 → ease=0.15625 → 15.625
    expect(poseAt(track, 2.5, fallback).angles.arm).toBeCloseTo(15.625, 4);
    // u=0.5 → 0.5 → 50
    expect(poseAt(track, 5, fallback).angles.arm).toBeCloseTo(50, 6);
    // u=0.75 → 0.84375 → 84.375
    expect(poseAt(track, 7.5, fallback).angles.arm).toBeCloseTo(84.375, 4);
  });

  it("linear는 u 그대로 선형 보간한다", () => {
    const track: PuppetTrack = {
      puppetId: "p",
      keyframes: [
        kf("a", 0, pose({ angles: { arm: 0 } })),
        kf("b", 10, pose({ angles: { arm: 100 } }), "linear"),
      ],
    };
    expect(poseAt(track, 2.5, fallback).angles.arm).toBeCloseTo(25, 6);
    expect(poseAt(track, 5, fallback).angles.arm).toBeCloseTo(50, 6);
  });

  it("구간의 easing은 도착 키프레임(b)의 값을 쓴다", () => {
    const track: PuppetTrack = {
      puppetId: "p",
      keyframes: [
        kf("a", 0, pose({ angles: { arm: 0 } }), "linear"),
        kf("b", 4, pose({ angles: { arm: 100 } }), "linear"),
        kf("c", 8, pose({ angles: { arm: 200 } }), "easeInOut"),
      ],
    };
    expect(poseAt(track, 2, fallback).angles.arm).toBeCloseTo(50, 4); // linear
    // [4,8]에서 u=0.25 → ease 0.15625 → 100 + 15.625
    expect(poseAt(track, 5, fallback).angles.arm).toBeCloseTo(115.625, 3);
  });

  it("관절 각도는 최단 회전 경로로 보간한다 (350°→10°·170°→-170°)", () => {
    const a = pose({ angles: { arm: -10 } }); // 350°와 같음
    const b = pose({ angles: { arm: 10 } });
    const track: PuppetTrack = { puppetId: "p", keyframes: [kf("a", 0, a), kf("b", 2, b, "linear")] };
    expect(poseAt(track, 1, fallback).angles.arm).toBeCloseTo(0, 6);

    const c = pose({ angles: { arm: 170 } });
    const d = pose({ angles: { arm: -170 } });
    const track2: PuppetTrack = { puppetId: "p", keyframes: [kf("c", 0, c), kf("d", 2, d, "linear")] };
    // 170 → -170은 +20° 경로: 중간은 180(=-180)
    expect(Math.abs(poseAt(track2, 1, fallback).angles.arm)).toBe(180);
    expect(poseAt(track2, 0.5, fallback).angles.arm).toBeCloseTo(175, 6);
  });

  it("flipX는 구간 시작 값을 유지하고 opacity·위치·크기는 선형 보간한다", () => {
    const a = pose({ root: { x: 0, y: 100, scale: 1, flipX: true }, opacity: 0 });
    const b = pose({ root: { x: 200, y: 0, scale: 2, flipX: false }, opacity: 1 });
    const track: PuppetTrack = { puppetId: "p", keyframes: [kf("a", 0, a), kf("b", 4, b, "linear")] };
    const mid = poseAt(track, 2, fallback);
    expect(mid.root.x).toBeCloseTo(100, 6);
    expect(mid.root.y).toBeCloseTo(50, 6);
    expect(mid.root.scale).toBeCloseTo(1.5, 6);
    expect(mid.root.flipX).toBe(true);
    expect(mid.opacity).toBeCloseTo(0.5, 6);
    const end = poseAt(track, 4, fallback);
    expect(end.root.flipX).toBe(false);
  });

  it("키프레임에 빠진 각도는 fallback 값으로 채운다", () => {
    const partial: PoseValue = {
      angles: { arm: 70 },
      root: { x: 100, y: 200, scale: 1, flipX: false },
      opacity: 1,
    };
    const track: PuppetTrack = { puppetId: "p", keyframes: [kf("a", 0, partial)] };
    const result = poseAt(track, 0, fallback);
    expect(result.angles.head).toBe(0);
    expect(result.angles.arm).toBe(70);
  });
});

describe("saveKeyframe", () => {
  const base: PuppetTrack = { puppetId: "p", keyframes: [] };

  it("새 키프레임을 시각 오름차순으로 넣고 입력 track을 변경하지 않는다", () => {
    const first = saveKeyframe(base, 4, pose({ angles: { arm: 40 } }), "linear", "k2");
    expect(base.keyframes).toHaveLength(0);
    expect(first.keyframes[0]).toMatchObject({ id: "k2", timeSec: 4, easing: "linear" });
    const second = saveKeyframe(first, 1, pose({ angles: { arm: 10 } }), "easeInOut", "k1");
    expect(second.keyframes.map((k) => k.timeSec)).toEqual([1, 4]);
    expect(second.keyframes.map((k) => k.id)).toEqual(["k1", "k2"]);
  });

  it("같은 시각(0.01초 반올림)에 저장하면 기존 id를 유지한 채 덮어쓴다", () => {
    const track = saveKeyframe(base, 2, pose({ angles: { arm: 10 } }), "easeInOut", "keep-id");
    const updated = saveKeyframe(track, 2.004, pose({ angles: { arm: 99 } }), "linear");
    expect(updated.keyframes).toHaveLength(1);
    expect(updated.keyframes[0].id).toBe("keep-id");
    expect(updated.keyframes[0].easing).toBe("linear");
    expect(updated.keyframes[0].timeSec).toBe(2);
    expect(updated.keyframes[0].pose.angles.arm).toBe(99);
  });

  it("시각을 0.01초 단위로 반올림하고 0~30초로 자른다", () => {
    const track = saveKeyframe(base, -5, pose(), "easeInOut", "a");
    expect(track.keyframes[0].timeSec).toBe(0);
    const track2 = saveKeyframe(track, 33.333, pose(), "easeInOut", "b");
    expect(track2.keyframes[1].timeSec).toBe(30);
    const track3 = saveKeyframe(track2, 12.345, pose(), "easeInOut", "c");
    expect(track3.keyframes.map((k) => k.timeSec)).toEqual([0, 12.35, 30]);
  });

  it("12개가 이미 있으면 새 시각 저장은 KeyframeLimitError를 던진다", () => {
    let track = base;
    for (let i = 0; i < 12; i++) {
      track = saveKeyframe(track, i, pose({ angles: { arm: i * 10 } }), "easeInOut", `k${i}`);
    }
    expect(track.keyframes).toHaveLength(12);
    expect(() => saveKeyframe(track, 12.5, pose(), "easeInOut")).toThrow(KeyframeLimitError);
    expect(() => saveKeyframe(track, 12.5, pose(), "easeInOut")).toThrow(
      "키프레임이 가득 찼어요. 하나 삭제 후 저장해 주세요.",
    );
    // 같은 시각 덮어쓰기는 12개여도 허용
    const overwritten = saveKeyframe(track, 5, pose({ angles: { arm: -50 } }), "linear");
    expect(overwritten.keyframes).toHaveLength(12);
    expect(overwritten.keyframes.find((k) => k.timeSec === 5)?.pose.angles.arm).toBe(-50);
  });

  it("포즈를 깊은 복사해 이후 원본 변경의 영향을 받지 않는다", () => {
    const source = pose({ angles: { arm: 10 } });
    const track = saveKeyframe(base, 1, source, "easeInOut", "a");
    source.angles.arm = 999;
    expect(track.keyframes[0].pose.angles.arm).toBe(10);
  });
});

describe("키프레임 이동·삭제·보조 함수", () => {
  const track: PuppetTrack = {
    puppetId: "p",
    keyframes: [
      kf("a", 1, pose()),
      kf("b", 4, pose()),
    ],
  };

  it("moveKeyframe은 시각을 정렬하고 0~최대 길이로 자른다", () => {
    const moved = moveKeyframe(track, "b", 0.5, 10);
    expect(moved.keyframes.map((k) => [k.id, k.timeSec])).toEqual([["b", 0.5], ["a", 1]]);
    const clamped = moveKeyframe(track, "a", 50, 10);
    expect(clamped.keyframes[1]).toMatchObject({ id: "a", timeSec: 10 });
    const negative = moveKeyframe(track, "a", -3, 10);
    expect(negative.keyframes[0].timeSec).toBe(0);
  });

  it("다른 키프레임과 같은 시각으로 옮기면 KeyframeCollisionError", () => {
    expect(() => moveKeyframe(track, "b", 1, 10)).toThrow(KeyframeCollisionError);
    expect(() => moveKeyframe(track, "nope", 2, 10)).toThrow("옮길 키프레임을 찾지 못했어요.");
  });

  it("deleteKeyframe과 keyframeAt은 id·반올림 시각을 기준으로 동작한다", () => {
    expect(deleteKeyframe(track, "a").keyframes.map((k) => k.id)).toEqual(["b"]);
    expect(keyframeAt(track, 1.001)?.id).toBe("a");
    expect(keyframeAt(track, 1.5)).toBeUndefined();
    expect(keyframeAt(undefined, 0)).toBeUndefined();
  });

  it("posesClose는 반올림 오차 안의 포즈를 같다고 본다", () => {
    expect(posesClose(pose(), pose({ angles: { arm: 10.4 } }))).toBe(true);
    expect(posesClose(pose(), pose({ angles: { arm: 12 } }))).toBe(false);
    expect(posesClose(pose(), pose({ root: { flipX: true } }))).toBe(false);
    expect(posesClose(pose(), pose({ opacity: 0.5 }))).toBe(false);
  });
});
