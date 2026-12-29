import { uid } from "../domain/ids";
import { basePose } from "../domain/puppet";
import { createPreset, type PresetKey } from "./presets";
import type {
  BackgroundTone,
  EffectEvent,
  EffectKind,
  Easing,
  Keyframe,
  PoseValue,
  Project,
  Prop,
  PropKind,
  Puppet,
  PuppetTrack,
  SubtitleCue,
} from "../domain/types";

export type TemplateId =
  | "sun-moon"
  | "simcheong-sea"
  | "brave-bird"
  | "cat-lantern"
  | "star-dragon"
  | "autumn-picnic";

export type CurriculumStandard = { code: string; text: string };

export type TemplateDef = {
  id: TemplateId;
  title: string;
  tagline: string;
  /** 홈 대표 템플릿에 노출할 주제 라벨 */
  theme: string;
  durationSec: number;
  previewTimeSec: number;
  /** 홈 첫 화면에 대표로 보여 줄지 (나머지는 템플릿 갤러리에서) */
  featured: boolean;
  /** 갤러리 필터·수업 연계용 메타데이터 */
  subjects: string[];
  grades: string;
  standards: CurriculumStandard[];
  question: string;
  create: () => Project;
};

type PropSpec = [kind: PropKind, x: number, y: number, scale: number, flipX: boolean, layer: number];

function stagePuppet(key: PresetKey, name: string, root: Partial<Puppet["root"]> = {}): Puppet {
  const puppet = createPreset(key);
  puppet.id = uid("puppet");
  puppet.name = name;
  puppet.root = { ...puppet.root, ...root };
  return puppet;
}

function prop([kind, x, y, scale, flipX, layer]: PropSpec): Prop {
  return { id: uid("prop"), kind, x, y, scale, flipX, layer };
}

function poseOf(
  puppet: Puppet,
  overrides: {
    root?: Partial<PoseValue["root"]>;
    angles?: Record<string, number>;
    opacity?: number;
  } = {},
): PoseValue {
  const base = basePose(puppet);
  return {
    angles: { ...base.angles, ...(overrides.angles ?? {}) },
    root: { ...base.root, ...(overrides.root ?? {}) },
    opacity: overrides.opacity ?? 1,
  };
}

function keyframe(
  puppet: Puppet,
  timeSec: number,
  easing: Easing,
  overrides: Parameters<typeof poseOf>[1],
): Keyframe {
  return { id: uid("kf"), timeSec, easing, pose: poseOf(puppet, overrides) };
}

function track(puppet: Puppet, keyframes: Keyframe[]): PuppetTrack {
  return { puppetId: puppet.id, keyframes };
}

function subtitle(
  startSec: number,
  endSec: number,
  text: string,
  speaker: string,
  position: "bottom" | "top" = "bottom",
): SubtitleCue {
  return { id: uid("cue"), startSec, endSec, text, position, speaker };
}

function effects(list: [EffectKind, number][]): EffectEvent[] {
  return list.map(([kind, timeSec]) => ({ id: uid("fx"), kind, timeSec }));
}

function makeProject(args: {
  title: string;
  durationSec: number;
  background: BackgroundTone;
  props: PropSpec[];
  puppets: Puppet[];
  tracks: PuppetTrack[];
  subtitles: SubtitleCue[];
  effects: EffectEvent[];
}): Project {
  const now = Date.now();
  return {
    id: uid("project"),
    title: args.title,
    createdAt: now,
    updatedAt: now,
    durationSec: args.durationSec,
    background: args.background,
    props: args.props.map(prop),
    puppets: args.puppets,
    tracks: args.tracks,
    subtitles: args.subtitles,
    effects: args.effects,
    soundEnabled: true,
    intro: "none",
    outro: "none",
    fadeEdges: false,
    bgm: "none",
    camera: { zoom: 1, x: 480, y: 270 },
    version: 2,
  };
}

/* ──────────────────────────── 1. 해와 달 ──────────────────────────── */

function createSunMoon(): Project {
  const rabbit = stagePuppet("rabbit", "아기 토끼", { x: 310, y: 384, scale: 1.15, flipX: false });
  const keeper = stagePuppet("person", "달 지기", { x: 660, y: 312, scale: 0.95, flipX: true });

  const rabbitTrack = track(rabbit, [
    keyframe(rabbit, 0, "easeInOut", {}),
    keyframe(rabbit, 2.6, "easeInOut", {
      angles: { "rabbit-ear-l": -16, "rabbit-ear-r": 18, "rabbit-arm-r": -15 },
    }),
    keyframe(rabbit, 5.0, "easeInOut", {
      root: { x: 340, y: 378 },
      angles: { "rabbit-arm-r": -132, "rabbit-arm-l": 46, "rabbit-ear-l": -10, "rabbit-ear-r": 20 },
    }),
    keyframe(rabbit, 7.6, "easeInOut", {
      root: { x: 398, y: 322 },
      angles: { "rabbit-arm-r": -158, "rabbit-arm-l": 64, "rabbit-ear-l": -4, "rabbit-ear-r": 6 },
    }),
    keyframe(rabbit, 9.4, "easeInOut", {
      root: { x: 420, y: 384 },
      angles: { "rabbit-arm-r": -12, "rabbit-arm-l": 30, "rabbit-ear-l": -8, "rabbit-ear-r": 10 },
    }),
    keyframe(rabbit, 13.2, "easeInOut", {
      root: { x: 420, y: 384 },
      angles: { "rabbit-arm-r": -30, "rabbit-arm-l": 40, "rabbit-ear-l": -6, "rabbit-ear-r": 8 },
    }),
  ]);

  const keeperTrack = track(keeper, [
    keyframe(keeper, 0, "easeInOut", {}),
    keyframe(keeper, 4.2, "easeInOut", {
      angles: { "person-arm-l-upper": 132, "person-arm-l-lower": 12, "person-arm-r-upper": -24 },
    }),
    keyframe(keeper, 8.4, "easeInOut", {
      root: { x: 654, y: 310 },
      angles: { "person-arm-l-upper": 84, "person-arm-l-lower": -18, "person-arm-r-upper": -22 },
    }),
    keyframe(keeper, 13.2, "easeInOut", {
      root: { x: 660, y: 312 },
      angles: { "person-arm-l-upper": 46, "person-arm-l-lower": -10, "person-arm-r-upper": -18 },
    }),
  ]);

  return makeProject({
    title: "해와 달",
    durationSec: 15,
    background: "sunset",
    props: [
      ["mountain", 160, 486, 1.15, false, 1],
      ["mountain", 830, 488, 1.05, true, 1],
      ["cloud", 210, 140, 0.75, false, 2],
      ["cloud", 565, 182, 0.5, true, 2],
      ["moon", 772, 116, 0.72, false, 3],
      ["sun", 766, 372, 0.9, false, 3],
      ["tree", 96, 472, 0.7, false, 4],
      ["grass", 190, 494, 0.85, false, 5],
      ["grass", 880, 494, 0.8, true, 5],
    ],
    puppets: [rabbit, keeper],
    tracks: [rabbitTrack, keeperTrack],
    subtitles: [
      subtitle(0.5, 3.2, "해가 지고, 달이 천천히 떠올랐어요.", "나레이션"),
      subtitle(3.8, 6.8, "달님, 오늘 밤도 환하게 비춰 주세요!", "아기 토끼"),
      subtitle(7.6, 10.4, "토끼의 인사에 달님이 더 밝게 빛났어요.", "나레이션"),
      subtitle(11.4, 14.4, "해와 달이 번갈아 세상을 따뜻하게 감쌌답니다.", "나레이션", "top"),
    ],
    effects: effects([
      ["bell", 0.8],
      ["wind", 6.8],
      ["drum", 9.3],
      ["bird", 11.4],
    ]),
  });
}

/* ──────────────────────────── 2. 심청의 바다 ──────────────────────────── */

function createSimcheongSea(): Project {
  const simcheong = stagePuppet("person", "심청", { x: 290, y: 318, scale: 1.02, flipX: false });
  const boatman = stagePuppet("person", "뱃사공", { x: 672, y: 322, scale: 0.98, flipX: true });
  boatman.parts.push({
    id: "boatman-hat",
    name: "모자",
    parentId: "person-head",
    pivot: { x: 0, y: -28 },
    angleDeg: 4,
    shape: { kind: "motif", motif: "hat", size: 42 },
    tone: "ink",
  });
  // 파츠 id가 기존 person-*와 겹치지 않는지 확인 (hat은 새 id)
  const simcheongTrack = track(simcheong, [
    keyframe(simcheong, 0, "easeInOut", {}),
    keyframe(simcheong, 3.0, "easeInOut", {
      root: { x: 334, y: 316 },
      angles: { "person-arm-r-upper": -56, "person-arm-r-lower": 24, "person-leg-l": -18, "person-leg-r": 14 },
    }),
    keyframe(simcheong, 6.0, "easeInOut", {
      root: { x: 352, y: 318 },
      angles: { "person-arm-r-upper": -132, "person-arm-r-lower": 14 },
    }),
    keyframe(simcheong, 9.2, "easeInOut", {
      root: { x: 454, y: 292, scale: 1.0 },
      angles: {
        "person-leg-l": -26,
        "person-leg-r": 22,
        "person-arm-r-upper": -62,
        "person-arm-l-upper": 34,
        "person-arm-r-lower": 10,
      },
    }),
    keyframe(simcheong, 12.0, "easeInOut", {
      root: { x: 552, y: 286, scale: 0.9 },
      angles: {
        "person-leg-l": -3,
        "person-leg-r": 3,
        "person-arm-r-upper": -30,
        "person-arm-l-upper": 30,
        "person-arm-r-lower": 12,
        "person-arm-l-lower": -12,
      },
    }),
    keyframe(simcheong, 15.4, "easeInOut", {
      root: { x: 554, y: 286, scale: 0.9 },
      angles: {
        "person-arm-l-upper": 124,
        "person-arm-l-lower": -18,
        "person-arm-r-upper": -46,
      },
    }),
    keyframe(simcheong, 19.4, "easeInOut", {
      root: { x: 554, y: 288, scale: 0.9 },
      angles: {
        "person-arm-l-upper": 30,
        "person-arm-l-lower": -12,
        "person-arm-r-upper": -40,
        "person-arm-r-lower": 12,
      },
    }),
  ]);

  const boatmanTrack = track(boatman, [
    keyframe(boatman, 0, "easeInOut", {}),
    keyframe(boatman, 2.8, "easeInOut", {
      root: { x: 672, y: 324 },
      angles: { "person-arm-l-upper": 76, "person-arm-l-lower": 46, "person-arm-r-upper": -26 },
    }),
    keyframe(boatman, 5.4, "easeInOut", {
      root: { x: 670, y: 322 },
      angles: { "person-arm-l-upper": -6, "person-arm-l-lower": 36, "person-arm-r-upper": -40 },
    }),
    keyframe(boatman, 8.6, "easeInOut", {
      root: { x: 668, y: 324 },
      angles: { "person-arm-l-upper": 72, "person-arm-l-lower": 42, "person-arm-r-upper": -26 },
    }),
    keyframe(boatman, 11.8, "easeInOut", {
      root: { x: 668, y: 322 },
      angles: { "person-arm-r-upper": -126, "person-arm-r-lower": -14, "person-arm-l-upper": 30 },
    }),
    keyframe(boatman, 15.6, "easeInOut", {
      root: { x: 670, y: 324 },
      angles: { "person-arm-l-upper": 70, "person-arm-l-lower": 42, "person-arm-r-upper": -26 },
    }),
    keyframe(boatman, 19.4, "easeInOut", {
      root: { x: 672, y: 322 },
      angles: { "person-arm-l-upper": 20, "person-arm-l-lower": -8, "person-arm-r-upper": -18 },
    }),
  ]);

  return makeProject({
    title: "심청의 바다",
    durationSec: 20,
    background: "moon",
    props: [
      ["cloud", 205, 140, 0.7, true, 1],
      ["cloud", 560, 190, 0.45, false, 1],
      ["moon", 792, 118, 0.92, false, 1],
      ["mountain", 150, 486, 1.1, false, 2],
      ["mountain", 850, 488, 0.98, true, 2],
      ["boat", 555, 458, 1.15, false, 3],
    ],
    puppets: [simcheong, boatman],
    tracks: [simcheongTrack, boatmanTrack],
    subtitles: [
      subtitle(0.6, 4.2, "깊고 푸른 바다 위로 작은 배 한 척이 떠갑니다.", "나레이션"),
      subtitle(4.8, 8.4, "아버지, 제가 바다 건너 빛을 찾아올게요.", "심청"),
      subtitle(8.9, 12.4, "파도가 춤추고, 달빛이 길을 밝혔어요.", "나레이션"),
      subtitle(13.0, 16.2, "용왕님, 심청이 왔습니다!", "뱃사공"),
      subtitle(16.8, 19.4, "심청은 씩씩하게 바다 너머로 걸어갔답니다.", "나레이션", "top"),
    ],
    effects: effects([
      ["wind", 0.4],
      ["rain", 5.2],
      ["drum", 8.8],
      ["wind", 12.6],
      ["bell", 13.2],
      ["bird", 16.8],
    ]),
  });
}

/* ──────────────────────────── 3. 용감한 작은 새 ──────────────────────────── */

function createBraveBird(): Project {
  const bird = stagePuppet("bird", "작은 새", { x: 300, y: 378, scale: 1.2, flipX: false });
  const tree = stagePuppet("tree", "나무", { x: 800, y: 392, scale: 0.95, flipX: false });

  const birdTrack = track(bird, [
    keyframe(bird, 0, "easeInOut", {}),
    keyframe(bird, 1.4, "easeInOut", {
      root: { x: 304, y: 366 },
      angles: { "bird-wing": -96, "bird-leg-l": 22, "bird-leg-r": -14 },
    }),
    keyframe(bird, 2.8, "easeInOut", {
      root: { x: 322, y: 374 },
      angles: { "bird-wing": 34, "bird-leg-l": 10, "bird-leg-r": -6 },
    }),
    keyframe(bird, 4.6, "easeInOut", {
      root: { x: 410, y: 304 },
      angles: { "bird-wing": -102, "bird-body": -4, "bird-leg-l": -4, "bird-leg-r": 4 },
    }),
    keyframe(bird, 6.4, "easeInOut", {
      root: { x: 500, y: 268 },
      angles: { "bird-wing": -48, "bird-body": 2 },
    }),
    keyframe(bird, 8.4, "easeInOut", {
      root: { x: 470, y: 312 },
      angles: { "bird-wing": 12, "bird-body": -12 },
    }),
    keyframe(bird, 10.4, "easeInOut", {
      root: { x: 592, y: 232 },
      angles: { "bird-wing": -112, "bird-body": 0 },
    }),
    keyframe(bird, 12.5, "easeInOut", {
      root: { x: 700, y: 192, scale: 1.15 },
      angles: { "bird-wing": -74, "bird-body": 4 },
    }),
    keyframe(bird, 14.4, "easeInOut", {
      root: { x: 728, y: 176, scale: 1.15 },
      angles: { "bird-wing": -34, "bird-body": 0 },
    }),
  ]);

  return makeProject({
    title: "용감한 작은 새",
    durationSec: 15,
    background: "warm",
    props: [
      ["sun", 220, 126, 0.95, false, 1],
      ["cloud", 640, 120, 0.82, true, 1],
      ["cloud", 420, 190, 0.5, false, 1],
      ["mountain", 800, 488, 0.92, true, 2],
      ["grass", 170, 494, 0.88, false, 4],
      ["grass", 590, 494, 0.8, true, 4],
    ],
    puppets: [bird, tree],
    tracks: [birdTrack],
    subtitles: [
      subtitle(0.5, 3.0, "작은 새 한 마리가 둥지에서 날갯짝을 폈어요.", "나레이션"),
      subtitle(3.6, 6.4, "오늘은 하늘 끝까지 날아가 볼 거야!", "작은 새"),
      subtitle(7.0, 9.8, "바람이 불어도 작은 새는 포기하지 않았어요.", "나레이션"),
      subtitle(10.6, 14.2, "마침내 작은 새는 햇살 속으로 힘차게 날아올랐답니다.", "나레이션"),
    ],
    effects: effects([
      ["bird", 0.5],
      ["wind", 4.0],
      ["wind", 7.2],
      ["bird", 10.4],
      ["bell", 12.2],
    ]),
  });
}

/* ──────────────────────────── 4. 고양이와 등불 (겨울·새해) ──────────────────────────── */

function createCatLantern(): Project {
  const cat = stagePuppet("cat", "호기심 고양이", { x: 250, y: 382, scale: 1.15, flipX: false });
  const keeper = stagePuppet("soldier", "등불 지기", { x: 650, y: 312, scale: 0.95, flipX: true });
  // 등불 지기는 검 대신 등불을 든 모습으로 검 파츠를 숨긴다.
  keeper.parts = keeper.parts.filter((part) => part.id !== "soldier-sword" && part.id !== "soldier-shield");

  const catTrack = track(cat, [
    keyframe(cat, 0, "easeInOut", {}),
    keyframe(cat, 2.2, "easeInOut", {
      angles: { "cat-ear-l": -24, "cat-ear-r": 24, "cat-tail": 18, "cat-head": -4 },
    }),
    keyframe(cat, 4.8, "easeInOut", {
      root: { x: 360, y: 378 },
      angles: {
        "cat-leg-l": -20,
        "cat-leg-r": 20,
        "cat-arm-l": 58,
        "cat-arm-r": -58,
        "cat-ear-l": -14,
        "cat-ear-r": 14,
        "cat-tail": 14,
      },
    }),
    keyframe(cat, 7.4, "easeInOut", {
      root: { x: 485, y: 352 },
      angles: {
        "cat-arm-r": -112,
        "cat-arm-l": 40,
        "cat-ear-l": -8,
        "cat-ear-r": 10,
        "cat-tail": 24,
        "cat-leg-l": 0,
        "cat-leg-r": 0,
      },
    }),
    keyframe(cat, 10.8, "easeInOut", {
      root: { x: 500, y: 382 },
      angles: { "cat-arm-r": -30, "cat-arm-l": 40, "cat-ear-l": 6, "cat-ear-r": -4, "cat-tail": 16 },
    }),
    keyframe(cat, 13.2, "easeInOut", {
      root: { x: 500, y: 382 },
      angles: { "cat-arm-r": -24, "cat-arm-l": 38, "cat-ear-l": 0, "cat-ear-r": 0, "cat-tail": -10 },
    }),
  ]);

  const keeperTrack = track(keeper, [
    keyframe(keeper, 0, "easeInOut", {}),
    keyframe(keeper, 3.0, "easeInOut", {
      angles: { "soldier-arm-l-upper": 122, "soldier-arm-l-lower": -16, "soldier-arm-r-upper": -24 },
    }),
    keyframe(keeper, 7.0, "easeInOut", {
      root: { x: 642, y: 310 },
      angles: { "soldier-arm-l-upper": 78, "soldier-arm-l-lower": -34, "soldier-arm-r-upper": -30 },
    }),
    keyframe(keeper, 12.6, "easeInOut", {
      root: { x: 650, y: 312 },
      angles: { "soldier-arm-l-upper": 32, "soldier-arm-l-lower": -32, "soldier-arm-r-upper": -22 },
    }),
  ]);

  return makeProject({
    title: "고양이와 등불",
    durationSec: 15,
    background: "moon",
    props: [
      ["cloud", 220, 132, 0.72, true, 1],
      ["moon", 800, 112, 0.82, false, 1],
      ["mountain", 150, 486, 1.0, false, 2],
      ["mountain", 840, 488, 0.9, true, 2],
      ["house", 720, 456, 1.18, false, 3],
      ["tree", 350, 470, 0.74, false, 3],
      ["grass", 140, 494, 0.85, false, 4],
      ["grass", 560, 494, 0.8, true, 4],
    ],
    puppets: [cat, keeper],
    tracks: [catTrack, keeperTrack],
    subtitles: [
      subtitle(0.5, 3.2, "눈처럼 하얀 달이 설날 밤 하늘에 떠올랐어요.", "나레이션"),
      subtitle(3.7, 6.6, "야옹! 저 집 앞에 반짝이는 게 있어요!", "고양이"),
      subtitle(7.0, 10.2, "등불 지기가 활짝 웃으며 길을 밝혀 주었어요.", "나레이션"),
      subtitle(11.0, 14.2, "고양이는 따뜻한 등불 아래에서 새해를 맞았답니다.", "나레이션", "top"),
    ],
    effects: effects([
      ["bell", 0.8],
      ["wind", 4.0],
      ["bird", 7.4],
      ["bell", 11.0],
      ["drum", 12.8],
    ]),
  });
}

/* ──────────────────────────── 5. 별을 지키는 용 ──────────────────────────── */

function createStarDragon(): Project {
  const dragon = stagePuppet("dragon", "아기 용", { x: 300, y: 356, scale: 1.15, flipX: false });
  const soldier = stagePuppet("soldier", "별지기 병사", { x: 665, y: 312, scale: 0.95, flipX: true });

  const dragonTrack = track(dragon, [
    keyframe(dragon, 0, "easeInOut", {}),
    keyframe(dragon, 2.4, "easeInOut", {
      root: { x: 350, y: 332 },
      angles: {
        "dragon-wing-front": -68,
        "dragon-wing-back": -36,
        "dragon-tail": 24,
        "dragon-neck": -4,
      },
    }),
    keyframe(dragon, 5.0, "easeInOut", {
      root: { x: 438, y: 288 },
      angles: {
        "dragon-wing-front": -104,
        "dragon-wing-back": -58,
        "dragon-tail": 8,
        "dragon-body": -6,
        "dragon-neck": -2,
      },
    }),
    keyframe(dragon, 7.8, "easeInOut", {
      root: { x: 516, y: 262 },
      angles: {
        "dragon-wing-front": -48,
        "dragon-wing-back": -22,
        "dragon-tail": -12,
        "dragon-body": 2,
        "dragon-neck": 4,
      },
    }),
    keyframe(dragon, 10.6, "easeInOut", {
      root: { x: 600, y: 236 },
      angles: {
        "dragon-wing-front": -110,
        "dragon-wing-back": -62,
        "dragon-tail": 20,
        "dragon-body": -4,
        "dragon-neck": -6,
      },
    }),
    keyframe(dragon, 13.4, "easeInOut", {
      root: { x: 642, y: 246 },
      angles: {
        "dragon-wing-front": -58,
        "dragon-wing-back": -30,
        "dragon-tail": 16,
        "dragon-body": 0,
        "dragon-neck": 0,
      },
    }),
  ]);

  const soldierTrack = track(soldier, [
    keyframe(soldier, 0, "easeInOut", {}),
    keyframe(soldier, 3.4, "easeInOut", {
      root: { x: 658, y: 308 },
      angles: {
        "soldier-arm-r-upper": -138,
        "soldier-arm-r-lower": 24,
        "soldier-arm-l-upper": 26,
      },
    }),
    keyframe(soldier, 6.2, "easeInOut", {
      root: { x: 650, y: 312 },
      angles: {
        "soldier-arm-r-upper": -74,
        "soldier-arm-r-lower": 78,
        "soldier-arm-l-upper": 58,
      },
    }),
    keyframe(soldier, 10.0, "easeInOut", {
      root: { x: 658, y: 308 },
      angles: {
        "soldier-arm-r-upper": -128,
        "soldier-arm-r-lower": 24,
        "soldier-arm-l-upper": 32,
      },
    }),
    keyframe(soldier, 13.4, "easeInOut", {
      root: { x: 665, y: 312 },
      angles: {
        "soldier-arm-r-upper": -22,
        "soldier-arm-r-lower": 92,
        "soldier-arm-l-upper": 18,
      },
    }),
  ]);

  return makeProject({
    title: "별을 지키는 용",
    durationSec: 15,
    background: "moon",
    props: [
      ["cloud", 180, 132, 0.75, false, 1],
      ["cloud", 590, 190, 0.46, true, 1],
      ["moon", 808, 114, 0.88, false, 1],
      ["mountain", 170, 488, 1.12, false, 2],
      ["mountain", 820, 488, 1.0, true, 2],
      ["tree", 110, 472, 0.7, false, 3],
      ["grass", 250, 494, 0.85, false, 4],
      ["grass", 880, 494, 0.8, true, 4],
    ],
    puppets: [dragon, soldier],
    tracks: [dragonTrack, soldierTrack],
    subtitles: [
      subtitle(0.5, 3.2, "밤하늘이 흔들리자 아기 용이 고개를 들었어요.", "나레이션"),
      subtitle(3.8, 6.8, "걱정 마세요! 내가 별을 꼭 지켜 줄게요.", "아기 용"),
      subtitle(7.3, 10.4, "병사는 검을 높이 들고 용과 함께 별을 지켰어요.", "나레이션"),
      subtitle(11.0, 14.3, "별들이 다시 반짝이자 모두 환하게 웃었답니다.", "나레이션", "top"),
    ],
    effects: effects([
      ["wind", 0.4],
      ["bell", 3.5],
      ["drum", 6.5],
      ["bird", 10.8],
      ["bell", 13.4],
    ]),
  });
}

/* ──────────────────────────── 6. 가을 소풍 ──────────────────────────── */

function createAutumnPicnic(): Project {
  const princess = stagePuppet("princess", "가을 공주", { x: 350, y: 372, scale: 1.05, flipX: false });
  const cat = stagePuppet("cat", "도시락 고양이", { x: 575, y: 380, scale: 1.05, flipX: true });

  const princessTrack = track(princess, [
    keyframe(princess, 0, "easeInOut", {}),
    keyframe(princess, 2.4, "easeInOut", {
      angles: { "princess-arm-l": 118, "princess-arm-r": -40, "princess-head": 5 },
    }),
    keyframe(princess, 5.0, "easeInOut", {
      root: { x: 360, y: 372 },
      angles: { "princess-arm-l": 62, "princess-arm-r": -112, "princess-head": -3 },
    }),
    keyframe(princess, 8.2, "easeInOut", {
      root: { x: 366, y: 370 },
      angles: { "princess-arm-l": 72, "princess-arm-r": -64, "princess-head": 4 },
    }),
    keyframe(princess, 11.6, "easeInOut", {
      root: { x: 366, y: 372 },
      angles: { "princess-arm-l": 40, "princess-arm-r": -34, "princess-head": 0 },
    }),
  ]);

  const catTrack = track(cat, [
    keyframe(cat, 0, "easeInOut", {}),
    keyframe(cat, 2.0, "easeInOut", {
      angles: { "cat-ear-l": -22, "cat-ear-r": 22, "cat-tail": -12 },
    }),
    keyframe(cat, 4.6, "easeInOut", {
      root: { x: 520, y: 382 },
      angles: { "cat-arm-r": -66, "cat-arm-l": 42, "cat-ear-l": -10, "cat-ear-r": 12, "cat-tail": 18 },
    }),
    keyframe(cat, 7.6, "easeInOut", {
      root: { x: 500, y: 382 },
      angles: { "cat-arm-r": -28, "cat-arm-l": 36, "cat-ear-l": 4, "cat-ear-r": -2, "cat-tail": -8 },
    }),
    keyframe(cat, 10.8, "easeInOut", {
      root: { x: 506, y: 382 },
      angles: { "cat-arm-r": -36, "cat-arm-l": 22, "cat-ear-l": -12, "cat-ear-r": 14, "cat-tail": 22 },
    }),
  ]);

  return makeProject({
    title: "가을 소풍",
    durationSec: 15,
    background: "sunset",
    props: [
      ["sun", 230, 124, 0.92, false, 1],
      ["cloud", 610, 128, 0.78, true, 1],
      ["cloud", 420, 196, 0.48, false, 1],
      ["mountain", 180, 488, 1.05, false, 2],
      ["mountain", 820, 488, 0.95, true, 2],
      ["tree", 760, 474, 0.95, false, 3],
      ["grass", 150, 494, 0.88, false, 4],
      ["grass", 610, 494, 0.8, true, 4],
      ["grass", 880, 494, 0.75, false, 4],
    ],
    puppets: [princess, cat],
    tracks: [princessTrack, catTrack],
    subtitles: [
      subtitle(0.5, 3.0, "가을 햇살이 언덕 위를 포근하게 감쌌어요.", "나레이션"),
      subtitle(3.5, 6.2, "도시락을 같이 먹자, 고양아!", "공주"),
      subtitle(6.8, 9.8, "야옹! 고양이는 신나서 꼬리를 흔들었어요.", "고양이"),
      subtitle(10.5, 14.2, "노을이 질 때까지 둘은 이야기꽃을 피웠답니다.", "나레이션", "top"),
    ],
    effects: effects([
      ["bird", 0.5],
      ["wind", 4.2],
      ["bell", 8.4],
      ["drum", 11.0],
    ]),
  });
}

export const TEMPLATE_DEFS: TemplateDef[] = [
  {
    id: "sun-moon",
    title: "해와 달",
    tagline: "해가 지고 달이 뜨는 밤, 아기 토끼가 달님에게 인사해요.",
    theme: "노을 · 우정",
    durationSec: 15,
    previewTimeSec: 7.8,
    featured: true,
    subjects: ["국어", "미술"],
    grades: "초 3~4학년",
    standards: [ { code: "4국05-01", text: "인물과 이야기의 흐름을 중심으로 작품을 감상한다." }, { code: "4미02-01", text: "관찰과 상상으로 아이디어를 떠올려 표현 주제를 구체화할 수 있다." } ],
    question: "토끼가 달님에게 인사할 때의 기분을 어떤 움직임과 색으로 보여 줄까요?",
    create: createSunMoon,
  },
  {
    id: "simcheong-sea",
    title: "심청의 바다",
    tagline: "달빛 바다에 배를 띄우고 빛을 찾아 떠나는 심청의 항해.",
    theme: "달빛 · 용기",
    durationSec: 20,
    previewTimeSec: 9.4,
    featured: true,
    subjects: ["국어", "음악", "연극"],
    grades: "초 3~6학년",
    standards: [ { code: "4국05-01", text: "인물과 이야기의 흐름을 중심으로 작품을 감상한다." }, { code: "6음01-03", text: "소리의 어울림을 생각하며 다양한 방법으로 함께 표현한다." } ],
    question: "심청이 바다로 떠나는 장면에 어떤 소리와 움직임이 어울릴까요?",
    create: createSimcheongSea,
  },
  {
    id: "brave-bird",
    title: "용감한 작은 새",
    tagline: "바람을 이겨 내고 햇살 속으로 날아오르는 작은 새의 하루.",
    theme: "햇살 · 도전",
    durationSec: 15,
    previewTimeSec: 10.6,
    featured: true,
    subjects: ["국어", "미술"],
    grades: "초 1~4학년",
    standards: [ { code: "4국05-04", text: "감각적 표현에 유의하여 작품을 감상하고, 감각적 표현을 활용하여 자신의 생각이나 감정을 표현한다." }, { code: "4미02-01", text: "관찰과 상상으로 아이디어를 떠올려 표현 주제를 구체화할 수 있다." } ],
    question: "작은 새가 바람을 이겨 내는 순간을 어떤 움직임으로 보여 줄까요?",
    create: createBraveBird,
  },
  {
    id: "cat-lantern",
    title: "고양이와 등불",
    tagline: "설날 밤, 호기심 많은 고양이가 등불 지기를 만나 새해를 맞아요.",
    theme: "겨울 · 새해",
    durationSec: 15,
    previewTimeSec: 7.4,
    featured: false,
    subjects: ["미술", "음악", "국어"],
    grades: "초 3~6학년",
    standards: [ { code: "6미02-03", text: "조형 요소의 어울림을 통해 조형 원리를 이해하고 주제 표현에 연결할 수 있다." }, { code: "6음03-01", text: "느낌과 아이디어를 떠올려 여러 매체나 방법으로 자신감 있게 표현한다." } ],
    question: "설날 밤 등불의 빛과 어둠을 어떤 색과 소리로 나타낼까요?",
    create: createCatLantern,
  },
  {
    id: "star-dragon",
    title: "별을 지키는 용",
    tagline: "별이 흔들리는 밤, 아기 용과 병사가 함께 하늘을 지켜요.",
    theme: "별빛 · 용기",
    durationSec: 15,
    previewTimeSec: 10.4,
    featured: false,
    subjects: ["국어", "미술", "연극"],
    grades: "초 5~6학년",
    standards: [ { code: "6국05-02", text: "비유적 표현의 효과에 유의하여 작품을 감상한다." }, { code: "6미02-02", text: "디지털 매체 등 다양한 표현 재료와 용구를 탐색하여 작품 제작에 활용할 수 있다." } ],
    question: "별을 지키는 용과 병사의 우정을 대사 없이 움직임으로 보여 준다면 어떻게 할까요?",
    create: createStarDragon,
  },
  {
    id: "autumn-picnic",
    title: "가을 소풍",
    tagline: "노을 진 언덕에서 공주와 고양이가 도시락을 나눠 먹어요.",
    theme: "가을 · 우정",
    durationSec: 15,
    previewTimeSec: 8.2,
    featured: false,
    subjects: ["국어", "미술"],
    grades: "초 3~4학년",
    standards: [ { code: "4국01-03", text: "상황에 적절한 준언어·비언어적 표현을 활용하여 듣고 말한다." }, { code: "4국05-04", text: "감각적 표현에 유의하여 작품을 감상하고, 감각적 표현을 활용하여 자신의 생각이나 감정을 표현한다." } ],
    question: "도시락을 나눠 먹는 두 친구의 대화를 자막과 몸짓으로 어떻게 표현할까요?",
    create: createAutumnPicnic,
  },
];

export const FEATURED_TEMPLATES: TemplateDef[] = TEMPLATE_DEFS.filter((t) => t.featured);

/** 템플릿을 새 프로젝트로 만든다. (id·시각은 매번 새로 발급) */
export function createTemplateProject(id: TemplateId): Project {
  const def = TEMPLATE_DEFS.find((t) => t.id === id);
  if (!def) throw new Error("템플릿을 찾지 못했어요.");
  return def.create();
}
