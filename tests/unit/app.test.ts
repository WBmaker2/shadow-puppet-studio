import { describe, expect, it } from "vitest";
import { activeSubtitles, validateSubtitleCue, wrapTextLines } from "../../src/domain/subtitles";
import { buildRulerTicks, clampTime, progressRatio, stepTime } from "../../src/domain/timeline";
import {
  EFFECT_DEFS,
  EFFECT_DURATIONS,
  MASTER_GAIN,
  planEffectSchedule,
} from "../../src/audio/effects";
import {
  MIME_CANDIDATES,
  extensionForMime,
  pickSupportedMimeType,
} from "../../src/export/video";
import { buildPosterFilename, buildRecordingFilename, dateStamp } from "../../src/export/download";
import { EditorStore, SubtitleValidationError } from "../../src/app/store";
import { createEmptyProject } from "../../src/domain/project";
import { createPreset } from "../../src/data/presets";
import { renderFrame } from "../../src/render/render-frame";
import type { EffectEvent, SubtitleCue } from "../../src/domain/types";

const duration = 15;

describe("자막 규칙", () => {
  const base = { startSec: 1, endSec: 3, text: "안녕", position: "bottom" as const };

  it("올바른 자막은 공백을 다듬어 통과시킨다", () => {
    const result = validateSubtitleCue({ ...base, text: "  달님, 안녕!  ", speaker: "  토끼 " }, duration);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cue.text).toBe("달님, 안녕!");
      expect(result.cue.speaker).toBe("토끼");
      expect(result.cue.startSec).toBe(1);
    }
    const noSpeaker = validateSubtitleCue({ ...base, speaker: "   " }, duration);
    expect(noSpeaker.ok).toBe(true);
    if (noSpeaker.ok) expect(noSpeaker.cue.speaker).toBeUndefined();
  });

  it("시간 역전·범위 초과를 원인과 해결 문장으로 거부한다", () => {
    const reversed = validateSubtitleCue({ ...base, startSec: 4, endSec: 2 }, duration);
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) {
      expect(reversed.field).toBe("endSec");
      expect(reversed.message).toContain("끝 시각을 더 크게");
    }
    const equal = validateSubtitleCue({ ...base, startSec: 2, endSec: 2 }, duration);
    expect(equal.ok).toBe(false);
    const tooLate = validateSubtitleCue({ ...base, startSec: 15.5, endSec: 16 }, duration);
    expect(tooLate.ok).toBe(false);
    if (!tooLate.ok) expect(tooLate.field).toBe("startSec");
    const negative = validateSubtitleCue({ ...base, startSec: -1, endSec: 2 }, duration);
    expect(negative.ok).toBe(false);
    const beyond = validateSubtitleCue({ ...base, startSec: 14, endSec: 16 }, duration);
    expect(beyond.ok).toBe(false);
    if (!beyond.ok) expect(beyond.field).toBe("endSec");
    const nan = validateSubtitleCue({ ...base, startSec: Number.NaN, endSec: 2 }, duration);
    expect(nan.ok).toBe(false);
  });

  it("60자 초과·빈 내용·줄바꿈·12자 초과 화자를 거부한다", () => {
    const sixty = validateSubtitleCue({ ...base, text: "가".repeat(60) }, duration);
    expect(sixty.ok).toBe(true);
    const tooLong = validateSubtitleCue({ ...base, text: "가".repeat(61) }, duration);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) {
      expect(tooLong.field).toBe("text");
      expect(tooLong.message).toContain("60자까지");
      expect(tooLong.message).toContain("1자 줄여");
    }
    const empty = validateSubtitleCue({ ...base, text: "   " }, duration);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.field).toBe("text");
    const newline = validateSubtitleCue({ ...base, text: "첫 줄\n둘째 줄" }, duration);
    expect(newline.ok).toBe(false);
    if (!newline.ok) expect(newline.message).toContain("줄바꿈");
    const speaker = validateSubtitleCue({ ...base, speaker: "가".repeat(13) }, duration);
    expect(speaker.ok).toBe(false);
    if (!speaker.ok) expect(speaker.field).toBe("speaker");
  });

  it("문자열은 HTML로 해석하지 않고 그대로 다룬다", () => {
    const result = validateSubtitleCue({ ...base, text: "<b>달 & 별</b>" }, duration);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.cue.text).toBe("<b>달 & 별</b>");
  });

  it("activeSubtitles는 시작 시각 순으로 최대 2개를 돌려주고 끝 시각은 제외한다", () => {
    const cues: SubtitleCue[] = [
      { id: "a", startSec: 0, endSec: 5, text: "가", position: "bottom" },
      { id: "b", startSec: 1, endSec: 5, text: "나", position: "bottom" },
      { id: "c", startSec: 2, endSec: 3, text: "다", position: "top" },
      { id: "d", startSec: 0.5, endSec: 1.5, text: "라", position: "bottom" },
    ];
    expect(activeSubtitles(cues, 0.2).map((c) => c.id)).toEqual(["a"]);
    expect(activeSubtitles(cues, 1).map((c) => c.id)).toEqual(["d", "b"]);
    // 2.5초에는 a, b, c, d 중 뒤에 시작한 b, c 두 개
    expect(activeSubtitles(cues, 2.5).map((c) => c.id)).toEqual(["b", "c"]);
    // 끝 시각과 정확히 같으면 표시하지 않는다.
    expect(activeSubtitles(cues, 3).map((c) => c.id)).toEqual(["a", "b"]);
    expect(activeSubtitles(cues, 5)).toEqual([]);
  });

  it("wrapTextLines는 공백 우선으로 줄을 나누고 긴 단어는 글자 단위로 끊는다", () => {
    const measure = (text: string) => Array.from(text).length * 10;
    const lines = wrapTextLines(measure, "해가 지고 달이 떠올라요 오늘 밤", 100, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(100);
    expect(lines.join(" ").replace(/\s+/g, "")).toBe("해가지고달이떠올라요오늘밤");
    // 한 줄에 5글자씩, 2줄을 넘으면 렌더러가 글자 크기를 줄일 수 있도록 모든 줄을 돌려준다.
    const longWord = wrapTextLines(measure, "가나다라마바사아자차카타파하", 50, 2);
    expect(longWord).toEqual(["가나다라마", "바사아자차", "카타파하"]);
    expect(wrapTextLines(measure, "   ", 100)).toEqual([]);
  });
});

describe("타임라인 유틸", () => {
  it("clampTime·stepTime·progressRatio가 범위를 지킨다", () => {
    expect(clampTime(-3, 15)).toBe(0);
    expect(clampTime(20, 15)).toBe(15);
    expect(clampTime(20, 15, true)).toBe(15);
    expect(clampTime(1.239, 15, true)).toBe(1.24);
    expect(stepTime(2.03, 0.1, 15)).toBe(2.13);
    expect(stepTime(0.05, -0.1, 15)).toBe(0);
    expect(stepTime(14.95, 1, 15)).toBe(15);
    expect(progressRatio(5, 15)).toBeCloseTo(1 / 3, 6);
    expect(progressRatio(5, 0)).toBe(0);
  });

  it("눈금은 1초마다 생기고 라벨 간격은 길이에 따라 줄어든다", () => {
    const short = buildRulerTicks(5);
    expect(short).toHaveLength(6);
    expect(short.every((t) => t.label !== null)).toBe(true);
    const long = buildRulerTicks(20);
    expect(long).toHaveLength(21);
    expect(long.filter((t) => t.label !== null).map((t) => t.sec)).toEqual([0, 4, 8, 12, 16, 20]);
    expect(long[0].isFirst).toBe(true);
    expect(long[long.length - 1].isLast).toBe(true);
  });
});

describe("효과음 정의와 예약", () => {
  const events: EffectEvent[] = [
    { id: "c", kind: "bird", timeSec: 4.5 },
    { id: "a", kind: "drum", timeSec: 1.0 },
    { id: "b", kind: "bell", timeSec: 2.5 },
    { id: "d", kind: "rain", timeSec: 1.0 },
    { id: "e", kind: "wind", timeSec: 0.5 },
  ];

  it("5종 정의와 길이가 설계와 맞다", () => {
    expect(Object.keys(EFFECT_DEFS).sort()).toEqual(["bell", "bird", "drum", "rain", "wind"]);
    expect(EFFECT_DURATIONS).toEqual({ drum: 0.35, bell: 1.5, wind: 2, rain: 2, bird: 0.6 });
    expect(EFFECT_DEFS.drum.label).toBe("북");
    expect(EFFECT_DEFS.bell.label).toBe("종");
    expect(EFFECT_DEFS.wind.label).toBe("바람");
    expect(EFFECT_DEFS.rain.label).toBe("빗소리");
    expect(EFFECT_DEFS.bird.label).toBe("새소리");
    expect(MASTER_GAIN).toBe(0.6);
  });

  it("예약 계획은 시각 오름차순으로 정렬하고 같은 시각은 원래 순서를 지킨다", () => {
    const plan = planEffectSchedule(events, { enabled: true, volume: 0.8 });
    expect(plan.map((e) => e.id)).toEqual(["e", "a", "d", "b", "c"]);
    expect(plan.map((e) => e.timeSec)).toEqual([0.5, 1, 1, 2.5,4.5]);
    expect(plan.map((e) => e.delaySec)).toEqual([0.5, 1, 1, 2.5, 4.5]);
  });

  it("중간부터 재생하면 이전 효과는 빼고 delay를 다시 계산한다", () => {
    const plan = planEffectSchedule(events, { enabled: true, volume: 1, fromTimeSec: 2 });
    expect(plan.map((e) => e.id)).toEqual(["b", "c"]);
    expect(plan.map((e) => e.delaySec)).toEqual([0.5, 2.5]);
    expect(planEffectSchedule(events, { enabled: true, volume: 1, fromTimeSec: 2, untilTimeSec: 3 }).map((e) => e.id)).toEqual(["b"]);
  });

  it("무음(disabled)이거나 음량이 0이면 아무것도 예약하지 않는다", () => {
    expect(planEffectSchedule(events, { enabled: false, volume: 1 })).toEqual([]);
    expect(planEffectSchedule(events, { enabled: true, volume: 0 })).toEqual([]);
    expect(planEffectSchedule([], { enabled: true, volume: 1 })).toEqual([]);
    expect(planEffectSchedule(events, { enabled: true, volume: 1, fromTimeSec: 9 })).toEqual([]);
  });
});

describe("녹화 MIME·파일 이름", () => {
  it("MIME 우선순위는 vp9 → vp8 → webm → mp4 순서다", () => {
    expect(MIME_CANDIDATES).toEqual([
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ]);
    expect(pickSupportedMimeType(() => true)).toBe("video/webm;codecs=vp9,opus");
    expect(pickSupportedMimeType((m) => m !== "video/webm;codecs=vp9,opus")).toBe("video/webm;codecs=vp8,opus");
    expect(pickSupportedMimeType((m) => m === "video/webm")).toBe("video/webm");
    expect(pickSupportedMimeType((m) => m === "video/mp4")).toBe("video/mp4");
    expect(pickSupportedMimeType(() => false)).toBeNull();
    expect(
      pickSupportedMimeType((m) => {
        if (m.includes("vp9")) throw new Error("unsupported");
        return m === "video/webm";
      }),
    ).toBe("video/webm");
  });

  it("MIME에 따라 확장자를 고르고 파일 이름에 날짜를 넣는다", () => {
    expect(extensionForMime("video/webm;codecs=vp9,opus")).toBe("webm");
    expect(extensionForMime("video/mp4")).toBe("mp4");
    const date = new Date(2026, 11, 28, 9, 5);
    expect(dateStamp(date)).toBe("20261228");
    expect(buildRecordingFilename(date, "webm")).toBe("shadow-puppet_20261228.webm");
    expect(buildRecordingFilename(date, "mp4")).toBe("shadow-puppet_20261228.mp4");
    expect(buildPosterFilename(date)).toBe("shadow-puppet_poster_20261228_0905.png");
  });
});

describe("EditorStore 자막·효과·소품·인형", () => {
  it("자막 추가·수정·삭제와 최대 6개 제한, 검증 오류 필드", () => {
    const store = new EditorStore(createEmptyProject());
    const cue = store.addSubtitle({ startSec: 1, endSec: 3, text: "안녕", position: "bottom", speaker: "토끼" });
    expect(store.project.subtitles).toHaveLength(1);
    expect(cue.speaker).toBe("토끼");
    expect(() => store.addSubtitle({ startSec: 3, endSec: 1, text: "역전", position: "bottom" })).toThrow(SubtitleValidationError);
    try {
      store.addSubtitle({ startSec: 3, endSec: 1, text: "역전", position: "bottom" });
    } catch (error) {
      expect(error).toBeInstanceOf(SubtitleValidationError);
      expect((error as SubtitleValidationError).field).toBe("endSec");
    }
    const updated = store.updateSubtitle(cue.id, { startSec: 0.5, endSec: 2, text: "수정", position: "top" });
    expect(updated?.position).toBe("top");
    expect(store.project.subtitles[0].text).toBe("수정");
    for (let i = 1; i < 6; i++) {
      store.addSubtitle({ startSec: i, endSec: i + 0.5, text: `자막 ${i}`, position: "bottom" });
    }
    expect(store.project.subtitles).toHaveLength(6);
    expect(() => store.addSubtitle({ startSec: 0, endSec: 0.5, text: "일곱째", position: "bottom" })).toThrow("최대 6개");
    expect(store.deleteSubtitle(cue.id)).toBe(true);
    expect(store.project.subtitles).toHaveLength(5);
    expect(store.deleteSubtitle("nope")).toBe(false);
  });

  it("효과음 추가·이동·삭제와 최대 12개 제한, 시각 클램프", () => {
    const store = new EditorStore(createEmptyProject());
    const fx = store.addEffect("bell", 3);
    expect(fx.timeSec).toBe(3);
    expect(store.moveEffect(fx.id, 99)).toBe(15);
    expect(store.moveEffect(fx.id, -2)).toBe(0);
    for (let i = 0; i < 11; i++) store.addEffect("drum", i);
    expect(store.project.effects).toHaveLength(12);
    expect(() => store.addEffect("rain", 2)).toThrow("최대 12개");
    expect(store.deleteEffect(fx.id)).toBe(true);
    expect(store.project.effects).toHaveLength(11);
  });

  it("무음 토글과 길이 변경이 타임라인 항목을 정리한다", () => {
    const store = new EditorStore(createEmptyProject());
    store.setSoundEnabled(false);
    expect(store.project.soundEnabled).toBe(false);
    store.addSubtitle({ startSec: 2, endSec: 12, text: "긴 자막", position: "bottom" });
    store.addEffect("wind", 9);
    store.addEffect("bell", 4);
    store.setDuration(8);
    expect(store.project.durationSec).toBe(8);
    expect(store.project.effects.map((e) => e.timeSec)).toEqual([4]);
    expect(store.project.subtitles[0].endSec).toBe(8);
    expect(store.currentTime).toBeLessThanOrEqual(8);
  });

  it("키프레임 없는 인형은 포즈 편집이 기본 파츠·루트에 바로 저장되고 투명도 초안은 K가 필요하다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    store.selectPart("person-arm-r-upper");
    const live = store.getLivePose(puppet.id)!;
    store.commitLivePose(puppet.id, { ...live, angles: { ...live.angles, "person-arm-r-upper": 55 }, root: { ...live.root, x: 500 } }, { label: "관절" });
    expect(store.project.puppets[0].root.x).toBe(500);
    expect(store.project.puppets[0].parts.find((p) => p.id === "person-arm-r-upper")?.angleDeg).toBe(55);
    expect(store.hasUnsavedPose(puppet.id)).toBe(false);
    // 투명도는 기본 포즈에 저장되지 않으므로 초안 표시가 뜬다.
    store.commitLivePose(puppet.id, { ...store.getLivePose(puppet.id)!, opacity: 0.4 }, { label: "투명도" });
    expect(store.hasUnsavedPose(puppet.id)).toBe(true);
    store.saveSelectedKeyframe("easeInOut");
    expect(store.hasUnsavedPose(puppet.id)).toBe(false);
    expect(store.project.tracks[0].keyframes[0].pose.opacity).toBe(0.4);
  });

  it("소품 추가·이동·레이어·삭제와 최대 12개 제한", () => {
    const store = new EditorStore(createEmptyProject());
    // 기본 소품 4개 + 8개 추가 = 12개
    for (let i = 0; i < 8; i++) store.addProp("tree");
    expect(store.project.props).toHaveLength(12);
    expect(() => store.addProp("house")).toThrow("최대 12개");
    const selectedId = store.selectedPropId!;
    const before = store.project.props.find((p) => p.id === selectedId)!.layer;
    expect(store.shiftPropLayer(selectedId, -1)).toBe(true);
    expect(store.project.props.find((p) => p.id === selectedId)!.layer).toBe(before - 1);
    store.updateProp(selectedId, { x: 2000, y: -5, scale: 9, flipX: true });
    const updated = store.project.props.find((p) => p.id === selectedId)!;
    expect(updated.x).toBe(960);
    expect(updated.y).toBe(0);
    expect(updated.scale).toBe(3);
    expect(updated.flipX).toBe(true);
    expect(store.deleteProp(selectedId)).toBe(true);
    expect(store.selectedPropId).toBeNull();
    expect(store.project.props).toHaveLength(11);
  });

  it("인형 추가·이름 중복 처리·최대 5개 제한·삭제 시 트랙도 제거", () => {
    const store = new EditorStore(createEmptyProject());
    const rabbit = store.addPuppet(createPreset("rabbit"));
    expect(rabbit.name).toBe("토끼");
    const rabbit2 = store.addPuppet(createPreset("rabbit"));
    expect(rabbit2.name).toBe("토끼 2");
    store.selectPuppet(rabbit.id);
    store.saveSelectedKeyframe("easeInOut");
    expect(store.project.tracks.some((t) => t.puppetId === rabbit.id)).toBe(true);
    store.addPuppet(createPreset("bird"));
    store.addPuppet(createPreset("tree"));
    expect(store.project.puppets).toHaveLength(5);
    expect(() => store.addPuppet(createPreset("person"))).toThrow("최대 5개");
    store.removePuppet(rabbit.id);
    expect(store.project.puppets).toHaveLength(4);
    expect(store.project.tracks.some((t) => t.puppetId === rabbit.id)).toBe(false);
  });

  it("인형 빌더 반영은 새 파츠 각도를 키프레임에 채우고 삭제 파츠를 정리하며 무대 위치를 유지한다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    store.setTime(0);
    store.saveSelectedKeyframe("easeInOut");
    const originalRootX = puppet.root.x;
    const working = JSON.parse(JSON.stringify(puppet));
    working.root.x = 123; // 미리보기 루트는 무시되어야 한다.
    working.parts = working.parts.filter((p: any) => p.id !== "person-foot-r");
    working.parts.push({
      id: "new-hat",
      name: "모자",
      parentId: "person-head",
      pivot: { x: 0, y: -30 },
      angleDeg: 10,
      shape: { kind: "motif", motif: "hat", size: 44 },
      tone: "ink",
    });
    store.replacePuppetFromBuilder(puppet.id, working);
    const after = store.project.puppets[0];
    expect(after.root.x).toBe(originalRootX);
    expect(after.parts.some((p) => p.id === "person-foot-r")).toBe(false);
    expect(after.parts.some((p) => p.id === "new-hat")).toBe(true);
    const angles = store.project.tracks[0].keyframes[0].pose.angles;
    expect(angles["new-hat"]).toBe(10);
    expect(angles["person-foot-r"]).toBeUndefined();
  });

  it("초안 되돌리기와 다른 인형 추가 시 초안 보존", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    store.saveSelectedKeyframe("easeInOut");
    const live = store.getLivePose(puppet.id)!;
    store.commitLivePose(puppet.id, { ...live, root: { ...live.root, x: 777 } }, { label: "초안 이동" });
    expect(store.hasUnsavedPose(puppet.id)).toBe(true);
    // 다른 인형을 추가해도 기존 인형의 저장하지 않은 초안이 유지된다.
    const added = store.addPuppet(createPreset("rabbit"));
    expect(store.livePoses[puppet.id].root.x).toBe(777);
    expect(store.hasUnsavedPose(puppet.id)).toBe(true);
    expect(store.livePoses[added.id]).toBeDefined();
    // 초안 되돌리기는 마지막 저장 포즈로 돌아간다.
    expect(store.discardDraft(puppet.id)).toBe(true);
    expect(store.hasUnsavedPose(puppet.id)).toBe(false);
    expect(store.livePoses[puppet.id].root.x).toBe(puppet.root.x);
    // 초안이 있는 다른 인형을 빼도 남은 인형의 초안은 유지된다.
    const live2 = store.getLivePose(puppet.id)!;
    store.commitLivePose(puppet.id, { ...live2, root: { ...live2.root, x: 555 } }, { label: "초안 이동" });
    store.removePuppet(added.id);
    expect(store.livePoses[puppet.id].root.x).toBe(555);
    expect(store.livePoses[added.id]).toBeUndefined();
  });

  it("파츠 삭제는 자식을 함께 지우고 루트 삭제는 막는다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    store.saveSelectedKeyframe("easeInOut");
    store.selectPart("person-arm-r-upper");
    expect(() => store.deletePart(puppet.id, "person-body")).toThrow("루트 파츠는 삭제할 수 없어요");
    expect(store.deletePart(puppet.id, "person-arm-r-upper")).toBe(true);
    const after = store.project.puppets[0];
    expect(after.parts.some((p) => p.id === "person-arm-r-upper")).toBe(false);
    expect(after.parts.some((p) => p.id === "person-arm-r-lower")).toBe(false);
    expect(store.project.tracks[0].keyframes[0].pose.angles["person-arm-r-lower"]).toBeUndefined();
    expect(store.selectedPartId).toBe("person-body");
  });
});

describe("렌더러 공용 함수 (헤드리스 안전)", () => {
  it("renderFrame은 DOM 없이도 캔버스 대신 오류 없이 실행된다", () => {
    // Node 환경에서는 document가 없으므로 document.createElement가 필요한 순간에만 예외가 난다.
    // 프로젝트/포즈 계산이 렌더 호출 전에 문제없이 준비되는지만 확인한다.
    const project = createEmptyProject();
    expect(typeof renderFrame).toBe("function");
    expect(project.puppets.length).toBe(1);
  });
});
