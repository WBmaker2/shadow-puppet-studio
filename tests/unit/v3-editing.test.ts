import { beforeEach, describe, expect, it } from "vitest";
import { EditorStore, KeyframeLimitError } from "../../src/app/store";
import { planBgmNotes } from "../../src/audio/bgm";
import { narrationClipId } from "../../src/audio/narration";
import {
  emptyObservation,
  hasObservationContent,
  loadObservation,
  saveObservation,
  OBSERVATION_STORAGE_KEY,
} from "../../src/data/assessment";
import { createPreset } from "../../src/data/presets";
import { BACKDROP_PALETTES } from "../../src/render/backdrop";
import { introDuration, outroDuration, isIntroActive } from "../../src/render/direction";
import { MOTION_PRESETS, findLimbs } from "../../src/domain/motion-presets";
import { createEmptyProject } from "../../src/domain/project";
import { snapPropDrag } from "../../src/domain/prop-geometry";
import { keyframeAt, neighborKeyframes } from "../../src/domain/pose";
import { stageScreenToWorld, stageWorldToScreen } from "../../src/render/render-frame";
import { toSrt, srtFilename, srtTime } from "../../src/export/srt";
import { POSTER_FORMATS } from "../../src/export/poster";
import { encodeVint, muxWebm, readWebmSummary, type WebmBlock } from "../../src/export/webm-muxer";
import type { Project, Prop, PuppetTrack } from "../../src/domain/types";

function makeStore(): { store: EditorStore; puppet: Project["puppets"][number] } {
  const project = createEmptyProject({ title: "v3 편집 시험" });
  const store = new EditorStore(project);
  const puppet = project.puppets[0];
  store.selectPuppet(puppet.id);
  return { store, puppet };
}

function trackOf(store: EditorStore): PuppetTrack {
  return store.project.tracks[0];
}

describe("동작 프리셋", () => {
  it("6종 프리셋 정의가 있고 각 프리셋은 현재 시각부터 키프레임 묶음을 만든다", () => {
    expect(MOTION_PRESETS.map((p) => p.id)).toEqual(["greet", "wave", "nod", "walk", "flap", "jump"]);
    for (const preset of MOTION_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(4);
      expect(preset.durationSec).toBeGreaterThan(0.5);
      const { store } = makeStore();
      const result = store.applyMotionPreset(preset.id);
      expect(result.presetKeyCount).toBeGreaterThanOrEqual(4);
      const track = trackOf(store);
      expect(track.puppetId).toBe(store.selectedPuppetId);
      // 키프레임 시각은 오름차순이고 공연 길이 안에 있다.
      const times = track.keyframes.map((kf) => kf.timeSec);
      expect(times[0]).toBe(0);
      expect([...times].sort((a, b) => a - b)).toEqual(times);
      expect(times[times.length - 1]).toBeLessThanOrEqual(store.project.durationSec);
      // 첫 포즈와 다른 포즈가 하나 이상 있다.
      const baseJson = JSON.stringify(track.keyframes[0].pose);
      expect(track.keyframes.some((kf) => JSON.stringify(kf.pose) !== baseJson)).toBe(true);
    }
  });

  it("프리셋별 동작 특성: 걷기는 뿌리를 옮기고 점프는 위로 솟구치며 손 흔들기는 팔을 올린다", () => {
    {
      const { store } = makeStore();
      store.applyMotionPreset("walk");
      const kfs = trackOf(store).keyframes;
      expect(kfs[kfs.length - 1].pose.root.x).toBeGreaterThan(kfs[0].pose.root.x + 60);
      expect(kfs.some((kf) => kf.pose.root.x !== kfs[0].pose.root.x)).toBe(true);
    }
    {
      const { store } = makeStore();
      store.applyMotionPreset("jump");
      const kfs = trackOf(store).keyframes;
      const minY = Math.min(...kfs.map((kf) => kf.pose.root.y));
      expect(kfs[0].pose.root.y - minY).toBeGreaterThan(40);
      expect(kfs[kfs.length - 1].pose.root.x).toBeGreaterThan(kfs[0].pose.root.x);
    }
    {
      const { store, puppet } = makeStore();
      const arm = puppet.parts.find((p) => p.name.includes("위팔"))!;
      const before = store.livePoses[puppet.id].angles[arm.id] ?? arm.angleDeg;
      store.applyMotionPreset("wave");
      const kfs = trackOf(store).keyframes;
      const maxDelta = Math.max(...kfs.map((kf) => (kf.pose.angles[arm.id] ?? 0) - before));
      expect(maxDelta).toBeGreaterThan(20);
    }
  });

  it("오른쪽 끝에 있는 인형은 걷기·점프에서 안쪽(왼쪽)으로 이동한다", () => {
    const { store, puppet } = makeStore();
    store.livePoses[puppet.id].root.x = 900;
    store.applyMotionPreset("walk");
    const kfs = trackOf(store).keyframes;
    expect(kfs[kfs.length - 1].pose.root.x).toBeLessThan(900);
    // 점프도 안쪽으로
    const { store: s2, puppet: p2 } = makeStore();
    s2.livePoses[p2.id].root.x = 900;
    s2.applyMotionPreset("jump");
    const kfs2 = trackOf(s2).keyframes;
    expect(kfs2[kfs2.length - 1].pose.root.x).toBeLessThan(900);
  });

  it("이름이 다른 인형(토끼·나무·용)에서도 프리셋이 무리 없이 적용된다", () => {
    const rabbit = createPreset("rabbit");
    const limbs = findLimbs(rabbit);
    expect(limbs.head?.name).toContain("머리");
    expect(limbs.arms.length).toBeGreaterThan(0);
    expect(limbs.legs.length).toBeGreaterThan(0);

    const tree = createPreset("tree");
    const treeLimbs = findLimbs(tree);
    expect(treeLimbs.head).toBeNull();
    expect(treeLimbs.arms.map((p) => p.name)).toEqual(["왼 가지", "오른 가지"]);

    const dragon = createPreset("dragon");
    expect(findLimbs(dragon).wings.map((p) => p.name)).toEqual(["왼 날개", "오른 날개"]);

    for (const key of ["rabbit", "tree", "dragon"] as const) {
      for (const preset of MOTION_PRESETS) {
        const project = createEmptyProject({ title: key });
        project.puppets[0] = createPreset(key);
        const store = new EditorStore(project);
        store.selectPuppet(project.puppets[0].id);
        expect(() => store.applyMotionPreset(preset.id)).not.toThrow();
        expect(trackOf(store).keyframes.length).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it("팔이 없는 나무의 ‘고개 끄덕’은 뿌리를 살짝 숙이고, 날갯짓은 날개 파츠를 움직인다", () => {
    const project = createEmptyProject({ title: "나무" });
    project.puppets[0] = createPreset("tree");
    const store = new EditorStore(project);
    store.selectPuppet(project.puppets[0].id);
    const beforeY = store.livePoses[project.puppets[0].id].root.y;
    store.applyMotionPreset("nod");
    expect(Math.max(...trackOf(store).keyframes.map((kf) => kf.pose.root.y))).toBeGreaterThan(beforeY);

    const dragonProject = createEmptyProject({ title: "용" });
    dragonProject.puppets[0] = createPreset("dragon");
    const dragonStore = new EditorStore(dragonProject);
    const dragon = dragonProject.puppets[0];
    dragonStore.selectPuppet(dragon.id);
    const wing = dragon.parts.find((p) => p.name === "왼 날개")!;
    const baseAngle = dragonStore.livePoses[dragon.id].angles[wing.id] ?? wing.angleDeg;
    dragonStore.applyMotionPreset("flap");
    const angles = trackOf(dragonStore).keyframes.map((kf) => kf.pose.angles[wing.id]);
    expect(Math.max(...angles) - baseAngle).toBeGreaterThan(15);
  });

  it("같은 시각에 다시 적용하면 겹치는 키프레임을 대체하고, 12개를 넘으면 KeyframeLimitError를 낸다", () => {
    const { store } = makeStore();
    const first = store.applyMotionPreset("wave");
    expect(first.replaced).toBe(0);
    const beforeCount = trackOf(store).keyframes.length;
    const again = store.applyMotionPreset("wave");
    expect(again.replaced).toBeGreaterThan(0);
    expect(trackOf(store).keyframes.length).toBe(beforeCount);

    // 다른 시각에 프리셋을 이어 붙여 12개를 채운다.
    store.setTime(2);
    store.applyMotionPreset("jump"); // 5개 → 11개
    expect(trackOf(store).keyframes.length).toBe(11);
    store.setTime(4);
    expect(() => store.applyMotionPreset("greet")).toThrow(KeyframeLimitError);
    expect(trackOf(store).keyframes.length).toBe(11);
  });

  it("프리셋 적용은 실행 취소 한 단계로 되돌아가고, 끝에 너무 가까우면 거부하며 남은 길이에 맞춰 비율을 줄인다", () => {
    const { store } = makeStore();
    store.applyMotionPreset("greet");
    expect(store.project.tracks).toHaveLength(1);
    store.undo();
    expect(store.project.tracks).toHaveLength(0);

    store.setTime(14.8);
    expect(() => store.applyMotionPreset("greet")).toThrow(/너무 가까워요/);
    store.setTime(14.2);
    store.applyMotionPreset("greet");
    const kfs = trackOf(store).keyframes;
    expect(kfs[0].timeSec).toBeCloseTo(14.2, 1);
    expect(kfs[kfs.length - 1].timeSec).toBeLessThanOrEqual(15);
    expect(kfs[kfs.length - 1].timeSec).toBeGreaterThan(14.5);
  });

  it("인형을 선택하지 않으면 프리셋을 적용할 수 없다", () => {
    const { store } = makeStore();
    store.clearSelection();
    expect(() => store.applyMotionPreset("wave")).toThrow(/먼저 무대에서/);
  });
});

describe("키프레임 다중 선택·복사·붙여넣기·전체 이동", () => {
  function setupTrack(): ReturnType<typeof makeStore> {
    const ctx = makeStore();
    const { store, puppet } = ctx;
    store.setTime(0);
    store.saveSelectedKeyframe("easeInOut");
    store.setTime(1);
    const part = puppet.parts.find((p) => p.parentId !== null)!;
    const live = store.livePoses[puppet.id];
    store.commitLivePose(puppet.id, { ...live, root: { ...live.root, x: 250, flipX: true }, angles: { ...live.angles, [part.id]: 40 } }, { label: "pose", reason: "pose" });
    store.saveSelectedKeyframe("linear");
    store.setTime(2);
    store.saveSelectedKeyframe("easeInOut");
    return ctx;
  }

  it("체크박스처럼 키프레임을 여러 개 선택·해제하고 선택 목록을 정리한다", () => {
    const { store } = setupTrack();
    const kfs = trackOf(store).keyframes;
    expect(store.selectedKeyframes).toEqual([]);
    expect(store.toggleKeyframeSelection(kfs[0].id)).toBe(true);
    expect(store.toggleKeyframeSelection(kfs[2].id)).toBe(true);
    expect(store.selectedKeyframes).toEqual([kfs[0].id, kfs[2].id]);
    expect(store.toggleKeyframeSelection(kfs[0].id)).toBe(false);
    expect(store.selectedKeyframes).toEqual([kfs[2].id]);
    expect(store.toggleKeyframeSelection("missing")).toBe(false);

    // 키프레임을 삭제하면 선택에서도 빠진다.
    store.deleteKeyframe(kfs[2].id);
    expect(store.selectedKeyframes).toEqual([]);

    // 다른 인형을 선택하면 선택이 비워진다.
    store.toggleKeyframeSelection(kfs[0].id);
    const other = store.addPuppet(createPreset("cat"), { position: { x: 600 } });
    expect(store.selectedPuppetId).toBe(other.id);
    expect(store.selectedKeyframes).toEqual([]);

    store.toggleKeyframeSelection(kfs[0].id); // 다른 인형의 트랙에는 없으므로 무시
    expect(store.selectedKeyframes).toEqual([]);
    store.clearKeyframeSelection();
  });

  it("선택한 키프레임을 복사해 다른 인형의 현재 시각에 붙여넣으면 파츠 이름으로 각도를 옮긴다", () => {
    const { store, puppet } = setupTrack();
    const kfs = trackOf(store).keyframes;
    store.toggleKeyframeSelection(kfs[0].id);
    store.toggleKeyframeSelection(kfs[1].id);
    expect(store.copySelectedKeyframes()).toBe(2);
    expect(store.hasKeyframeClipboard).toBe(true);
    expect(store.copySelectedKeyframes()).toBe(2); // 선택 유지

    // 같은 종류의 새 인형에 붙여넣기
    const cat = store.addPuppet(createPreset("person"), { position: { x: 500 } });
    expect(cat.id).not.toBe(puppet.id);
    store.setTime(5);
    const result = store.pasteKeyframesToSelected();
    expect(result.added).toBe(2);
    expect(result.startTime).toBe(5);
    const targetTrack = store.project.tracks.find((t) => t.puppetId === cat.id)!;
    expect(targetTrack.keyframes.map((kf) => kf.timeSec)).toEqual([5, 6]);
    const sourceSecond = trackOf(store).keyframes[1];
    const targetSecond = targetTrack.keyframes[1];
    expect(targetSecond.easing).toBe("linear");
    expect(targetSecond.pose.root).toEqual(sourceSecond.pose.root);
    // 파츠 이름이 같은 팔의 각도가 40도로 옮겨진다.
    const sourceArm = puppet.parts.find((p) => (sourceSecond.pose.angles[p.id] ?? p.angleDeg) === 40)!;
    const targetArm = cat.parts.find((p) => p.name === sourceArm.name)!;
    expect(targetSecond.pose.angles[targetArm.id]).toBe(40);
    // 붙여넣은 키프레임이 선택 상태가 된다.
    expect(store.selectedKeyframes.sort()).toEqual(targetTrack.keyframes.map((kf) => kf.id).sort());

    // 이미 키프레임이 있는 시각에 다시 붙여넣으면 충돌 안내
    store.setTime(5);
    expect(() => store.pasteKeyframesToSelected()).toThrow(/이미 키프레임이 있어요/);
    // 공연 끝을 넘으면 거부
    store.setTime(14.5);
    expect(() => store.pasteKeyframesToSelected()).toThrow(/공연 끝을 넘어요/);
  });

  it("붙여넣기로 12개를 넘거나 복사한 것이 없으면 안내 오류를 낸다", () => {
    const { store } = setupTrack();
    expect(() => store.pasteKeyframesToSelected()).toThrow(/먼저 키프레임을 선택해 복사/);
    const kfs = trackOf(store).keyframes;
    store.toggleKeyframeSelection(kfs[0].id);
    store.copySelectedKeyframes();
    // 3개가 있는 트랙에 같은 인형으로 2개짜리를 붙여넣어 12개 초과를 만든다.
    for (let i = 3; i <= 10; i++) {
      store.setTime(i + 0.5);
      store.saveSelectedKeyframe("easeInOut");
    }
    expect(trackOf(store).keyframes).toHaveLength(11);
    store.clearKeyframeSelection();
    store.toggleKeyframeSelection(trackOf(store).keyframes[0].id);
    store.toggleKeyframeSelection(trackOf(store).keyframes[1].id);
    store.copySelectedKeyframes(); // 2개
    store.setTime(0.25); // 빈 시각
    // 0.25와 1.25(두 번째 키프레임 위치) → 1.25는 기존 1초 키프레임과 겹치지 않지만 1.25+? 1.0 → offset 0.75? 원래 0,1 → 0.25,1.25
    expect(() => store.pasteKeyframesToSelected()).toThrow(/가득/);
  });

  it("선택 삭제와 전체 이동(±0.5초)이 동작하고 공연 밖으로 나가면 거부한다", () => {
    const { store } = setupTrack();
    const kfs = trackOf(store).keyframes;
    store.toggleKeyframeSelection(kfs[1].id);
    store.toggleKeyframeSelection(kfs[2].id);
    expect(store.deleteSelectedKeyframes()).toBe(2);
    expect(trackOf(store).keyframes.map((kf) => kf.timeSec)).toEqual([0]);
    store.undo();
    expect(trackOf(store).keyframes).toHaveLength(3);

    expect(store.shiftAllKeyframes(0.5)).toBe(3);
    expect(trackOf(store).keyframes.map((kf) => kf.timeSec)).toEqual([0.5, 1.5, 2.5]);
    expect(store.shiftAllKeyframes(-0.5)).toBe(3);
    expect(trackOf(store).keyframes.map((kf) => kf.timeSec)).toEqual([0, 1, 2]);
    expect(() => store.shiftAllKeyframes(-0.5)).toThrow(/0초 앞으로/);
    expect(() => store.shiftAllKeyframes(14)).toThrow(/공연 끝을/);
    expect(store.shiftAllKeyframes(0)).toBe(0);
  });
});

describe("연출 설정(오프닝·BGM·카메라)과 소품 순서", () => {
  it("setShowOption으로 오프닝·엔딩·페이드·BGM을 바꾸고 실행 취소할 수 있다", () => {
    const { store } = makeStore();
    expect(store.setShowOption({ intro: "title" })).toBe(true);
    store.setShowOption({ intro: "curtain", outro: "curtain", fadeEdges: true, bgm: "playful" });
    expect(store.project.intro).toBe("curtain");
    expect(store.project.outro).toBe("curtain");
    expect(store.project.fadeEdges).toBe(true);
    expect(store.project.bgm).toBe("playful");
    // 잘못된 값은 무시한다.
    store.setShowOption({ intro: "fireworks" as never, bgm: "rock" as never });
    expect(store.project.intro).toBe("curtain");
    expect(store.project.bgm).toBe("playful");
    store.undo();
    expect(store.project.intro).toBe("title");
    expect(store.project.outro).toBe("none");
    expect(store.project.fadeEdges).toBe(false);
    expect(store.project.bgm).toBe("none");
  });

  it("setCamera는 줌 1~1.8과 무대 범위로 값을 다듬는다", () => {
    const { store } = makeStore();
    store.setCamera({ zoom: 5, x: -100, y: 999 });
    expect(store.project.camera).toEqual({ zoom: 1.8, x: 0, y: 540 });
    store.setCamera({ zoom: 0.2, x: 400, y: 300 });
    expect(store.project.camera).toEqual({ zoom: 1, x: 400, y: 300 });
    store.setCamera({ zoom: 1.25, x: 510, y: 255 });
    expect(store.project.camera).toEqual({ zoom: 1.25, x: 510, y: 255 });
    store.undo();
    expect(store.project.camera.zoom).toBe(1);
    // 배경 톤도 새 톤으로 바꿀 수 있다.
    expect(store.setBackground("snow")).toBe(true);
    expect(store.project.background).toBe("snow");
    expect(store.setBackground("warm")).toBe(true);
  });

  it("reorderProps는 소품 배열 순서를 바꾸고 레이어를 1..n으로 다시 매긴다", () => {
    const { store } = makeStore();
    const ids = store.project.props.map((p) => p.id);
    // 현재 [moon L4?] 실제 생성 순서: 달, 구름, 풀, 풀 (레이어 1..4)
    const reversed = [...ids].reverse();
    expect(store.reorderProps(reversed)).toBe(true);
    expect(store.project.props.map((p) => p.id)).toEqual(reversed);
    expect(store.project.props.map((p) => p.layer)).toEqual([1, 2, 3, 4]);
    // 이미 그 순서면 false
    expect(store.reorderProps(reversed)).toBe(false);
    // 일부만 넘기면 나머지는 원래 순서대로 뒤에 붙는다.
    expect(store.reorderProps([reversed[2]])).toBe(true);
    expect(store.project.props.map((p) => p.id)).toEqual([reversed[2], reversed[0], reversed[1], reversed[3]]);
    expect(store.project.props.map((p) => p.layer)).toEqual([1, 2, 3, 4]);
    store.undo();
    expect(store.project.props.map((p) => p.id)).toEqual(reversed);
    expect(store.reorderProps(["missing"])).toBe(false);
    expect(store.reorderProps([])).toBe(false);
  });
});

describe("카메라 좌표 변환과 소품 스냅", () => {
  it("stageScreenToWorld와 stageWorldToScreen은 서로의 역변환이다", () => {
    const project = createEmptyProject();
    // 기본 카메라(100%, 가운데)는 항등 변환
    expect(stageScreenToWorld(project, 300, 200)).toEqual({ x: 300, y: 200 });
    project.camera = { zoom: 1.4, x: 500, y: 250 };
    const world = stageScreenToWorld(project, 700, 180);
    expect(world.x).toBeCloseTo(500 + (700 - 480) / 1.4, 5);
    expect(world.y).toBeCloseTo(250 + (180 - 270) / 1.4, 5);
    const screen = stageWorldToScreen(project, world.x, world.y);
    expect(screen.x).toBeCloseTo(700, 5);
    expect(screen.y).toBeCloseTo(180, 5);
    // 화면 가운데(480,270)는 카메라 중심을 비춘다.
    expect(stageWorldToScreen(project, 500, 250)).toEqual({ x: 480, y: 270 });
    // 카메라가 없거나 깨진 값이어도 기본값으로 동작한다.
    const broken = { ...project, camera: undefined as never };
    expect(stageScreenToWorld(broken, 300, 200)).toEqual({ x: 300, y: 200 });
  });

  it("snapPropDrag는 소품 중심을 중앙선(x=480)에, 아래쪽을 바닥선(y=462)에 8px 안에서 맞춘다", () => {
    const moon: Pick<Prop, "kind" | "scale" | "flipX"> = { kind: "moon", scale: 1, flipX: false };
    const centered = snapPropDrag(moon, 485, 150, true);
    expect(centered.x).toBe(480);
    expect(centered.guides).toEqual({ vertical: 480 });
    // 아래쪽 경계 = y + 62 (달 반지름) → y=405면 바닥 467, 바닥선 462와 5px 차이 → y=400으로 스냅
    const floor = snapPropDrag(moon, 300, 405, true);
    expect(floor.y).toBe(400);
    expect(floor.guides).toEqual({ horizontal: 462 });
    // 두 조건 동시에
    const both = snapPropDrag(moon, 478, 403, true);
    expect(both.x).toBe(480);
    expect(both.y).toBe(400);
    expect(both.guides).toEqual({ vertical: 480, horizontal: 462 });
    // 8px 밖은 스냅하지 않는다.
    const far = snapPropDrag(moon, 492, 300, true);
    expect(far.x).toBe(492);
    expect(far.guides).toBeNull();
    // Alt(비활성)면 그대로
    const off = snapPropDrag(moon, 485, 400, false);
    expect(off).toEqual({ x: 485, y: 400, guides: null });
  });
});

describe("SRT 자막 내보내기", () => {
  it("srtTime은 HH:MM:SS,mmm 형식으로 바꾼다", () => {
    expect(srtTime(0)).toBe("00:00:00,000");
    expect(srtTime(1.5)).toBe("00:00:01,500");
    expect(srtTime(65.1234)).toBe("00:01:05,123");
    expect(srtTime(3661.007)).toBe("01:01:01,007");
    expect(srtTime(-5)).toBe("00:00:00,000");
    expect(srtTime(Number.NaN)).toBe("00:00:00,000");
  });

  it("toSrt는 시작 시각 순으로 정렬하고 화자를 앞에 붙인다", () => {
    const srt = toSrt([
      { id: "c2", startSec: 4, endSec: 5.25, text: "두 번째", position: "bottom" },
      { id: "c1", startSec: 1.2, endSec: 2.5, text: "안녕, 달님!", position: "bottom", speaker: "토끼" },
    ]);
    expect(srt).toBe(
      "1\n00:00:01,200 --> 00:00:02,500\n토끼: 안녕, 달님!\n\n2\n00:00:04,000 --> 00:00:05,250\n두 번째\n",
    );
    expect(toSrt([])).toBe("");
  });

  it("srtFilename은 제목을 안전한 파일 이름으로 다듬는다", () => {
    const name = srtFilename('토끼/달: "이야기"', new Date(2026, 11, 29));
    expect(name).toBe("토끼달_이야기_20261229.srt");
    expect(srtFilename("   ", new Date(2026, 0, 2))).toBe("shadow-puppet_20260102.srt");
  });
});

describe("WebM muxer", () => {
  it("EBML vint 크기를 규칙대로 인코딩한다", () => {
    expect([...encodeVint(0)]).toEqual([0x80]);
    expect([...encodeVint(1)]).toEqual([0x81]);
    expect([...encodeVint(126)]).toEqual([0xfe]);
    expect([...encodeVint(127)]).toEqual([0x40, 0x7f]);
    expect([...encodeVint(16382)]).toEqual([0x7f, 0xfe]);
    expect([...encodeVint(16383)]).toEqual([0x20, 0x3f, 0xff]);
    expect(() => encodeVint(-1)).toThrow();
  });

  it("VP9 영상 + Opus 오디오 블록을 하나의 WebM으로 묶는다", () => {
    const blocks: WebmBlock[] = [
      { track: 1, timestampMs: 0, keyframe: true, data: new Uint8Array([1, 2, 3]) },
      { track: 2, timestampMs: 10, keyframe: false, data: new Uint8Array([9, 9]) },
      { track: 1, timestampMs: 33, keyframe: false, data: new Uint8Array([4, 5, 6]) },
      { track: 1, timestampMs: 66, keyframe: false, data: new Uint8Array([7, 8, 9]) },
    ];
    const bytes = muxWebm(
      {
        width: 1280,
        height: 720,
        videoCodec: "V_VP9",
        frameDurationMs: 1000 / 30,
        durationMs: 200,
        audio: { codecPrivate: new Uint8Array(19), sampleRate: 48000, channels: 2 },
      },
      blocks,
    );
    const summary = readWebmSummary(bytes);
    expect(summary.docType).toBe("webm");
    expect(summary.codecs).toEqual(["V_VP9", "A_OPUS"]);
    expect(summary.width).toBe(1280);
    expect(summary.height).toBe(720);
    expect(summary.durationMs).toBe(200);
    expect(summary.trackNumbers).toEqual([1, 2]);
    expect(summary.blockCount).toBe(4);
    expect(summary.videoBlocks).toBe(3);
    expect(summary.audioBlocks).toBe(1);
    expect(summary.keyframes).toBe(1);
    expect(summary.firstVideoMs).toBe(0);
    expect(summary.lastVideoMs).toBe(66);
  });

  it("오디오가 없으면 영상 트랙만, 1초가 넘는 블록은 여러 클러스터로 나눠 담는다", () => {
    const blocks: WebmBlock[] = [
      { track: 1, timestampMs: 0, keyframe: true, data: new Uint8Array([1]) },
      { track: 1, timestampMs: 500, keyframe: false, data: new Uint8Array([2]) },
      { track: 1, timestampMs: 1200, keyframe: true, data: new Uint8Array([3]) },
      { track: 1, timestampMs: 2500, keyframe: false, data: new Uint8Array([4]) },
    ];
    const bytes = muxWebm({ width: 720, height: 1280, videoCodec: "V_VP8", durationMs: 2600 }, blocks);
    const summary = readWebmSummary(bytes);
    expect(summary.codecs).toEqual(["V_VP8"]);
    expect(summary.audioBlocks).toBe(0);
    expect(summary.trackNumbers).toEqual([1]);
    expect(summary.blockCount).toBe(4);
    expect(summary.keyframes).toBe(2);
    expect(summary.firstVideoMs).toBe(0);
    expect(summary.lastVideoMs).toBe(2500);
    expect(bytes.length).toBeGreaterThan(40);
  });
});

describe("합성 BGM 계획", () => {
  it("none은 빈 배열, 세 가지 곡은 구간 안에 노음 계획을 만든다", () => {
    expect(planBgmNotes("none", 0, 5)).toEqual([]);
    for (const kind of ["calm", "playful", "mystery"] as const) {
      const notes = planBgmNotes(kind, 0, 2);
      expect(notes.length).toBeGreaterThan(0);
      for (const note of notes) {
        expect(note.timeSec).toBeGreaterThanOrEqual(0);
        expect(note.timeSec).toBeLessThan(2);
        expect(note.frequency).toBeGreaterThan(20);
        expect(note.durationSec).toBeGreaterThan(0);
        expect(note.gain).toBeGreaterThan(0);
      }
      // 같은 입력에는 같은 결과(결정적)
      expect(planBgmNotes(kind, 0, 2)).toEqual(notes);
      expect(planBgmNotes(kind, 5, 5)).toEqual([]);
    }
  });

  it("곡은 반복되며 긴 구간에서도 노음 수가 상한(900)을 넘지 않는다", () => {
    const calm = planBgmNotes("calm", 0, 30);
    // 72bpm 16박 = 약 13.33초마다 반복 → 30초 구간에는 두 번째 반복의 노음이 있다.
    expect(calm.some((n) => n.timeSec > 13.5)).toBe(true);
    expect(planBgmNotes("playful", 0, 600).length).toBeLessThanOrEqual(900);
    // 구간 중간부터 계획하면 그 이후 노음만 나온다.
    const mid = planBgmNotes("calm", 10, 12);
    expect(mid.every((n) => n.timeSec >= 10 && n.timeSec < 12)).toBe(true);
  });
});

describe("모둠 관찰표 저장", () => {
  class MemoryStorage {
    private map = new Map<string, string>();
    getItem(k: string) {
      return this.map.has(k) ? (this.map.get(k) as string) : null;
    }
    setItem(k: string, v: string) {
      this.map.set(k, String(v));
    }
    removeItem(k: string) {
      this.map.delete(k);
    }
    clear() {
      this.map.clear();
    }
  }
  beforeEach(() => {
    (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage();
  });

  it("비어 있는 기본 관찰표를 돌려주고 저장·불러오기 왕복이 같다", () => {
    const empty = loadObservation();
    expect(hasObservationContent(empty)).toBe(false);
    expect(empty).toEqual(emptyObservation());
    const saved = saveObservation({
      groupName: "달빛 모둠",
      date: "12월 29일",
      observer: "선생님",
      ratings: { 0: "good", 2: "practice" },
      memo: { 0: "포즈가 또렷해요" },
      updatedAt: 0,
    });
    expect(saved.updatedAt).toBeGreaterThan(0);
    expect(hasObservationContent(saved)).toBe(true);
    const loaded = loadObservation();
    expect(loaded.groupName).toBe("달빛 모둠");
    expect(loaded.observer).toBe("선생님");
    expect(loaded.ratings).toEqual({ 0: "good", 2: "practice" });
    expect(loaded.memo).toEqual({ 0: "포즈가 또렷해요" });
  });

  it("손상된 저장값과 잘못된 평가 값은 안전하게 걸러낸다", () => {
    localStorage.setItem(OBSERVATION_STORAGE_KEY, "{broken");
    expect(loadObservation()).toEqual(emptyObservation());
    localStorage.setItem(
      OBSERVATION_STORAGE_KEY,
      JSON.stringify({ groupName: 123, ratings: { 0: "good", 1: "bad", x: "ok" }, memo: { 0: "메모", 1: 5 } }),
    );
    const loaded = loadObservation();
    expect(loaded.groupName).toBe("");
    expect(loaded.ratings).toEqual({ 0: "good" });
    expect(loaded.memo).toEqual({ 0: "메모" });
    // 긴 입력은 잘라서 저장한다.
    const saved = saveObservation({ ...emptyObservation(), groupName: "가".repeat(50), memo: { 0: "나".repeat(120) } });
    expect(saved.groupName).toHaveLength(30);
    expect(saved.memo[0]).toHaveLength(80);
  });
});

describe("기타 상수", () => {
  it("포스터 형식 3종의 크기와 안내 문구가 있다", () => {
    expect(POSTER_FORMATS.landscape).toMatchObject({ width: 1280, height: 720 });
    expect(POSTER_FORMATS.portrait).toMatchObject({ width: 720, height: 1280 });
    expect(POSTER_FORMATS.square).toMatchObject({ width: 720, height: 720 });
    for (const spec of Object.values(POSTER_FORMATS)) expect(spec.label.length).toBeGreaterThan(1);
  });

  it("내레이션 클립 id는 projectId:cueId 형식이고 neighborKeyframes는 그대로 동작한다", () => {
    expect(narrationClipId("proj", "cue-1")).toBe("proj:cue-1");
    const track: PuppetTrack = {
      puppetId: "p",
      keyframes: [
        { id: "a", timeSec: 1, easing: "easeInOut", pose: { root: { x: 0, y: 0, scale: 1, flipX: false }, angles: {}, opacity: 1 } },
        { id: "b", timeSec: 3, easing: "easeInOut", pose: { root: { x: 0, y: 0, scale: 1, flipX: false }, angles: {}, opacity: 1 } },
      ],
    };
    expect(neighborKeyframes(track, 2)).toEqual({ prev: track.keyframes[0], next: track.keyframes[1] });
    expect(keyframeAt(track, 3)?.id).toBe("b");
    expect(keyframeAt(track, 2.5)).toBeUndefined();
  });
});

describe("배경 팔레트 색상 골든과 연출 타이밍", () => {
  it("5종 배경 팔레트의 위·가운데·아래 색이 고정값과 같고 서로 구분된다", () => {
    expect(BACKDROP_PALETTES).toEqual({
      warm: {
        top: "#ffe9b8",
        mid: "#ffdd97",
        bottom: "#e9ae5c",
        glow: "rgba(255, 248, 224, 0.86)",
        vignette: "rgba(70, 34, 18, 0.38)",
        floor: "rgba(18, 10, 20, 0.84)",
      },
      moon: {
        top: "#d8e3ff",
        mid: "#ece9ff",
        bottom: "#9fb0e4",
        glow: "rgba(252, 250, 255, 0.78)",
        vignette: "rgba(19, 24, 64, 0.42)",
        floor: "rgba(9, 12, 35, 0.86)",
      },
      sunset: {
        top: "#ffd9a8",
        mid: "#ffb27d",
        bottom: "#e1755b",
        glow: "rgba(255, 240, 205, 0.8)",
        vignette: "rgba(74, 22, 36, 0.4)",
        floor: "rgba(24, 9, 24, 0.85)",
      },
      forest: {
        top: "#dcf1c8",
        mid: "#c2e3a9",
        bottom: "#78ad6d",
        glow: "rgba(250, 255, 228, 0.82)",
        vignette: "rgba(16, 44, 26, 0.42)",
        floor: "rgba(10, 24, 17, 0.86)",
      },
      snow: {
        top: "#f1f5ff",
        mid: "#e2ebfb",
        bottom: "#adc0e0",
        glow: "rgba(255, 255, 255, 0.88)",
        vignette: "rgba(28, 38, 74, 0.38)",
        floor: "rgba(16, 22, 44, 0.86)",
      },
    });
    const tops = new Set(Object.values(BACKDROP_PALETTES).map((p) => p.top));
    expect(tops.size).toBe(5);
    // 숲 배경은 초록 채널이 가장 크고, 눈 배경은 파랑 채널이 가장 크다.
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const forest = rgb(BACKDROP_PALETTES.forest.mid);
    expect(forest[1]).toBeGreaterThan(forest[0]);
    expect(forest[1]).toBeGreaterThan(forest[2]);
    const snow = rgb(BACKDROP_PALETTES.snow.mid);
    expect(snow[2]).toBeGreaterThan(snow[1]);
    expect(snow[2]).toBeGreaterThan(snow[0]);
  });

  it("오프닝·엔딩 길이는 공연 길이에 비례하되 짧은 공연에서도 안전하다", () => {
    expect(introDuration(15)).toBeGreaterThan(0);
    expect(introDuration(5)).toBeLessThanOrEqual(5 / 2);
    expect(outroDuration(15)).toBeGreaterThan(0);
    expect(introDuration(1)).toBeGreaterThan(0);

    const project = createEmptyProject();
    project.intro = "title";
    expect(isIntroActive(project, 0)).toBe(true);
    expect(isIntroActive(project, 14.9)).toBe(false);
    project.intro = "none";
    expect(isIntroActive(project, 0)).toBe(false);
  });
});
