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

export type TemplateId = "sun-moon" | "simcheong-sea" | "brave-bird";

export type TemplateDef = {
  id: TemplateId;
  title: string;
  tagline: string;
  durationSec: number;
  previewTimeSec: number;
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
    version: 1,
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

export const TEMPLATE_DEFS: TemplateDef[] = [
  {
    id: "sun-moon",
    title: "해와 달",
    tagline: "해가 지고 달이 뜨는 밤, 아기 토끼가 달님에게 인사해요.",
    durationSec: 15,
    previewTimeSec: 7.8,
    create: createSunMoon,
  },
  {
    id: "simcheong-sea",
    title: "심청의 바다",
    tagline: "달빛 바다에 배를 띄우고 빛을 찾아 떠나는 심청의 항해.",
    durationSec: 20,
    previewTimeSec: 9.4,
    create: createSimcheongSea,
  },
  {
    id: "brave-bird",
    title: "용감한 작은 새",
    tagline: "바람을 이겨 내고 햇살 속으로 날아오르는 작은 새의 하루.",
    durationSec: 15,
    previewTimeSec: 10.6,
    create: createBraveBird,
  },
];

/** 템플릿을 새 프로젝트로 만든다. (id·시각은 매번 새로 발급) */
export function createTemplateProject(id: TemplateId): Project {
  const def = TEMPLATE_DEFS.find((t) => t.id === id);
  if (!def) throw new Error("템플릿을 찾지 못했어요.");
  return def.create();
}
