import { clamp, normalizeAngle, roundTime, roundTo } from "./math";
import { uid } from "./ids";
import { clonePose, saveKeyframe } from "./pose";
import { basePose, partTreeOrder } from "./puppet";
import {
  MAX_KEYFRAMES,
  type Easing,
  type MotionPresetId,
  type Part,
  type PoseValue,
  type Puppet,
  type PuppetTrack,
} from "./types";
import { KeyframeLimitError } from "./pose";

export type MotionPresetDef = {
  id: MotionPresetId;
  label: string;
  description: string;
  durationSec: number;
};

/** 동작 프리셋 6종 — 현재 시각을 시작점으로 선택 인형의 키프레임 묶음을 만든다. */
export const MOTION_PRESETS: MotionPresetDef[] = [
  { id: "greet", label: "인사", description: "고개를 숙이며 팔을 모아 인사해요", durationSec: 1.6 },
  { id: "wave", label: "손 흔들기", description: "팔을 들어 좌우로 흔들어요", durationSec: 1.8 },
  { id: "nod", label: "고개 끄덕", description: "머리를 두 번 끄덕여요", durationSec: 1.1 },
  { id: "walk", label: "걷기", description: "다리를 번갈아 옮기며 걸어가요", durationSec: 2.4 },
  { id: "flap", label: "날갯짓", description: "날개(또는 팔)를 위아래로 펄럭여요", durationSec: 1.4 },
  { id: "jump", label: "점프", description: "웅크렸다가 힘차게 뛰어올라요", durationSec: 1.2 },
];

type PresetSeed = { offsetSec: number; pose: PoseValue; easing: Easing };

type PuppetLimbs = {
  head: Part | null;
  arms: Part[];
  legs: Part[];
  wings: Part[];
};

function orderedParts(puppet: Puppet): Part[] {
  return partTreeOrder(puppet.parts).map((row) => row.part);
}

/** 파츠 이름으로 머리·팔·다리·날개를 찾는다. 이름이 비슷한 파츠가 없으면 빈 목록. */
export function findLimbs(puppet: Puppet): PuppetLimbs {
  const parts = orderedParts(puppet);
  const root = parts.find((p) => p.parentId === null);
  const head = parts.find((p) => /머리/.test(p.name) && p.id !== root?.id) ?? null;
  const wings = parts.filter((p) => /날개/.test(p.name));
  const upperArms = parts.filter((p) => /위팔/.test(p.name));
  const lowerArms = parts.filter((p) => /아래팔/.test(p.name));
  const plainArms = parts.filter((p) => /(^|\s)팔$|앞발/.test(p.name));
  const arms = [...upperArms, ...lowerArms, ...plainArms].filter(
    (part, index, list) => part !== head && list.indexOf(part) === index,
  );
  const branches = parts.filter((p) => /가지/.test(p.name) && !/잔가지/.test(p.name));
  const legs = parts.filter((p) => /다리|장화/.test(p.name));
  const feet = parts.filter((p) => /(^|\s)발$/.test(p.name) && p !== head);
  return {
    head,
    arms: arms.length > 0 ? arms : branches,
    legs: legs.length > 0 ? legs : feet,
    wings,
  };
}

function shifted(base: PoseValue, partDeltas: Array<[Part | null | undefined, number]>, rootDelta?: Partial<PoseValue["root"]>): PoseValue {
  const pose = clonePose(base);
  for (const [part, delta] of partDeltas) {
    if (!part || !Number.isFinite(delta) || delta === 0) continue;
    const current = pose.angles[part.id] ?? part.angleDeg;
    pose.angles[part.id] = normalizeAngle(roundTo(current + delta, 1));
  }
  if (rootDelta) {
    pose.root = {
      x: roundTo(clamp((rootDelta.x ?? pose.root.x), -100, 1200), 1),
      y: roundTo(clamp((rootDelta.y ?? pose.root.y), -100, 800), 1),
      scale: pose.root.scale,
      flipX: pose.root.flipX,
    };
  }
  return pose;
}

/** 걷기·점프에서 무대 밖으로 나가지 않도록 이동 방향을 정한다. */
function travelDirection(baseX: number, distance: number): number {
  if (baseX + distance <= 910) return distance;
  if (baseX - distance >= 50) return -distance;
  return 0;
}

/**
 * 프리셋의 키프레임 시드(상대 시각 + 포즈)를 만든다.
 * 파츠 이름이 맞지 않으면 뿌리 이동·가용한 파츠로 자연스럽게 대체한다.
 */
export function buildPresetSeeds(presetId: MotionPresetId, puppet: Puppet, base: PoseValue): PresetSeed[] {
  const limbs = findLimbs(puppet);
  const { head, arms, legs, wings } = limbs;
  const armA = arms.find((p) => /위팔/.test(p.name)) ?? arms[0] ?? null;
  const armB = arms.find((p) => /아래팔/.test(p.name) && p.id !== armA?.id) ?? arms.find((p) => p.id !== armA?.id) ?? null;
  const legA = legs[0] ?? null;
  const legB = legs.find((p) => /오른|줄기/.test(p.name) && p !== legA) ?? legs[1] ?? null;
  const wingA = wings[0] ?? armA;
  const wingB = wings[1] ?? (wings.length > 0 ? null : armB);
  const seed = (offsetSec: number, pose: PoseValue, easing: Easing = "easeInOut"): PresetSeed => ({ offsetSec, pose, easing });

  switch (presetId) {
    case "greet": {
      const bent = shifted(
        base,
        [
          [head, 15],
          [armA, 22],
          [armB, 18],
        ],
        { y: base.root.y + 6 },
      );
      const deeper = shifted(
        base,
        [
          [head, 19],
          [armA, 28],
          [armB, 24],
        ],
        { y: base.root.y + 9 },
      );
      return [seed(0, clonePose(base)), seed(0.55, bent), seed(1.05, deeper), seed(1.6, clonePose(base))];
    }
    case "wave": {
      const up = shifted(base, [
        [armA, 38],
        [armB, 0],
      ]);
      if (armB && armB !== armA) {
        return [
          seed(0, clonePose(base)),
          seed(0.35, shifted(up, [[armB, 30]])),
          seed(0.75, shifted(up, [[armB, -32]])),
          seed(1.15, shifted(up, [[armB, 30]])),
          seed(1.5, shifted(up, [[armB, -20]])),
          seed(1.8, clonePose(base)),
        ];
      }
      // 팔이 하나뿐이면 그 팔을 위아래로 흔든다.
      return [
        seed(0, clonePose(base)),
        seed(0.4, shifted(base, [[armA, 24]])),
        seed(0.8, shifted(base, [[armA, -16]])),
        seed(1.2, shifted(base, [[armA, 24]])),
        seed(1.8, clonePose(base)),
      ];
    }
    case "nod": {
      if (head) {
        return [
          seed(0, clonePose(base)),
          seed(0.3, shifted(base, [[head, 17]])),
          seed(0.62, shifted(base, [[head, -7]])),
          seed(0.86, shifted(base, [[head, 13]])),
          seed(1.1, clonePose(base)),
        ];
      }
      // 머리 파츠가 없으면 몸 전체를 살짝 숙인다.
      return [
        seed(0, clonePose(base)),
        seed(0.35, shifted(base, [], { y: base.root.y + 10 })),
        seed(0.75, shifted(base, [], { y: base.root.y + 2 })),
        seed(1.1, clonePose(base)),
      ];
    }
    case "walk": {
      const dx = travelDirection(base.root.x, 140);
      const at = (frac: number, lift = 0) => ({
        x: base.root.x + dx * frac,
        y: base.root.y - lift,
      });
      const stepA = (frac: number, lift = 0) =>
        shifted(
          base,
          [
            [legA, 24],
            [legB, -24],
            [armA, -20],
            [armB, 20],
          ],
          at(frac, lift),
        );
      const stepB = (frac: number, lift = 0) =>
        shifted(
          base,
          [
            [legA, -24],
            [legB, 24],
            [armA, 20],
            [armB, -20],
          ],
          at(frac, lift),
        );
      const midA = shifted(base, [[legA, 12], [legB, -10], [armA, -8], [armB, 8]], at(0.17, 5));
      const midB = shifted(base, [[legA, -10], [legB, 12], [armA, 8], [armB, -8]], at(0.5, 5));
      const midC = shifted(base, [[legA, 12], [legB, -10], [armA, -8], [armB, 8]], at(0.83, 5));
      return [
        seed(0, clonePose(base)),
        seed(0.6, stepA(0.25, 0)),
        seed(1.2, stepB(0.5, 0)),
        seed(1.8, stepA(0.75, 0)),
        seed(2.4, shifted(base, [], at(1, 0))),
        // 중간 들뜸 프레임은 보간이 자연스럽도록 주요 시각 사이에 둔다.
        // (키프레임 수를 아끼기 위해 6개만 사용)
      ].map((s, i) => (i === 1 ? { ...s, pose: midA } : i === 2 ? { ...s, pose: midB } : i === 3 ? { ...s, pose: midC } : s));
    }
    case "flap": {
      const a = wingA;
      const b = wingB;
      return [
        seed(0, clonePose(base)),
        seed(0.25, shifted(base, [[a, 30], [b, 26]], { y: base.root.y - 4 })),
        seed(0.6, shifted(base, [[a, -24], [b, -20]], { y: base.root.y + 2 })),
        seed(0.95, shifted(base, [[a, 28], [b, 24]], { y: base.root.y - 4 })),
        seed(1.4, clonePose(base)),
      ];
    }
    case "jump": {
      const dx = travelDirection(base.root.x, 70);
      const startX = base.root.x;
      return [
        seed(0, clonePose(base)),
        seed(
          0.2,
          shifted(base, [[armA, -18], [armB, -14], [head, 6]], { y: base.root.y + 9, x: startX }),
        ),
        seed(
          0.55,
          shifted(base, [[armA, 40], [armB, 34], [legA, 14], [legB, 14], [head, -8]], {
            y: base.root.y - 72,
            x: startX + dx * 0.5,
          }),
        ),
        seed(
          0.88,
          shifted(base, [[armA, 14], [armB, 10], [head, 5]], { y: base.root.y + 5, x: startX + dx * 0.9 }),
        ),
        seed(1.2, shifted(base, [], { y: base.root.y, x: startX + dx })),
      ];
    }
  }
}

export type PresetApplyResult = {
  track: PuppetTrack;
  presetKeyCount: number;
  replaced: number;
};

/**
 * 프리셋 키프레임을 기존 트랙에 반영한 새 트랙을 만든다.
 * - 시작 시각(startTime) 기준으로 프리셋 길이를 남은 공연 길이에 맞춰 비율 조정한다.
 * - 프리셋 시각과 겹치는 기존 키프레임은 대체한다.
 * - 결과가 12개를 넘으면 KeyframeLimitError.
 */
export function buildPresetTrack(
  track: PuppetTrack | undefined,
  puppet: Puppet,
  livePose: PoseValue | undefined,
  presetId: MotionPresetId,
  startTime: number,
  durationSec: number,
): PresetApplyResult {
  const def = MOTION_PRESETS.find((p) => p.id === presetId);
  if (!def) throw new Error("동작 프리셋을 찾지 못했어요.");
  const start = clamp(startTime, 0, durationSec);
  const remaining = durationSec - start;
  if (remaining < 0.4) {
    throw new Error("현재 시각이 공연 끝에 너무 가까워요. 조금 앞으로 이동한 뒤 프리셋을 적용해 주세요.");
  }
  const scale = Math.min(1, remaining / def.durationSec);
  const base = livePose ? clonePose(livePose) : basePose(puppet);
  const seeds = buildPresetSeeds(presetId, puppet, base);
  const times = seeds.map((seed) => roundTime(clamp(start + seed.offsetSec * scale, 0, durationSec)));
  // 겹치는 시각의 기존 키프레임은 대체되므로 개수에서 제외한다.
  const kept = (track?.keyframes ?? []).filter((kf) => !times.some((t) => Math.abs(kf.timeSec - t) < 0.015));
  if (kept.length + seeds.length > MAX_KEYFRAMES) {
    throw new KeyframeLimitError();
  }
  const keptIds = new Set(kept.map((kf) => kf.id));
  const replaced = (track?.keyframes.length ?? 0) - kept.length;
  // 새 시드 시각과 겹치지 않는 기존 키프레임만 남긴 임시 트랙에서 시작한다.
  let nextTrack: PuppetTrack = {
    puppetId: puppet.id,
    keyframes: (track?.keyframes ?? [])
      .filter((kf) => keptIds.has(kf.id))
      .map((kf) => ({ ...kf, pose: clonePose(kf.pose) })),
  };
  seeds.forEach((seed, index) => {
    nextTrack = saveKeyframe(nextTrack, times[index], seed.pose, seed.easing, uid("kf"));
  });
  return { track: nextTrack, presetKeyCount: seeds.length, replaced };
}
