import { describe, expect, it } from "vitest";
import { EditorStore, KeyframeExistsError } from "../../src/app/store";
import { PRESET_KEYS, PRESET_LABELS, createPreset } from "../../src/data/presets";
import { STAGE_SETS, getStageSet } from "../../src/data/stage-sets";
import { LESSON_PACKS, OBSERVATION_CHECKLIST, RUBRIC, ENGLISH_KIT } from "../../src/data/guide";
import { createEmptyProject } from "../../src/domain/project";
import { neighborKeyframes } from "../../src/domain/pose";
import {
  PROP_LOCAL_BOUNDS,
  hitTestProp,
  pickPropAt,
  propCornerHandles,
  propWorldBounds,
} from "../../src/domain/prop-geometry";
import { PROP_KINDS, type Project, type Prop } from "../../src/domain/types";
import { serializeProjectJson, validateProjectPayload } from "../../src/export/project-json";

function makeStore(): EditorStore {
  const project = createEmptyProject({ title: "편집 시험" });
  const store = new EditorStore(project);
  store.selectPuppet(project.puppets[0].id);
  return store;
}

function addPuppet(store: EditorStore, key: "rabbit" | "cat" | "dragon" | "soldier" | "princess" | "bird") {
  return store.addPuppet(createPreset(key), { position: { x: 520 }, baseY: 456 });
}

describe("인형·템플릿·교사 자료 콘텐츠", () => {
  it("기본 인형은 8종(사람·토끼·새·나무·고양이·용·병사·공주)이다", () => {
    expect(PRESET_KEYS).toEqual(["person", "rabbit", "bird", "tree", "cat", "dragon", "soldier", "princess"]);
    for (const key of PRESET_KEYS) {
      const puppet = createPreset(key);
      expect(puppet.name).toBe(PRESET_LABELS[key]);
      expect(puppet.parts.length).toBeGreaterThanOrEqual(4);
      expect(new Set(puppet.parts.map((p) => p.id)).size).toBe(puppet.parts.length);
      // 파츠 부모 참조가 항상 존재한다.
      const ids = new Set(puppet.parts.map((p) => p.id));
      for (const part of puppet.parts) {
        if (part.parentId !== null) expect(ids.has(part.parentId)).toBe(true);
      }
    }
    // 새 인형은 기본 인형과 다른 실루엣(파츠 구성)을 가진다.
    expect(createPreset("cat").parts.length).not.toBe(createPreset("person").parts.length);
    expect(createPreset("princess").name).not.toBe(createPreset("soldier").name);
  });

  it("무대 세트 3종은 서로 다른 배경·소품 구성을 가지며 모두 유효한 프로젝트가 된다", () => {
    expect(STAGE_SETS.map((s) => s.title)).toEqual(["달빛 숲", "노을 바다", "별빛 성"]);
    expect(getStageSet("sunset-sea").background).toBe("sunset");
    for (const set of STAGE_SETS) {
      const store = makeStore();
      expect(store.applyStageSet(set.background, set.props)).toBe(true);
      expect(store.project.background).toBe(set.background);
      expect(store.project.props).toHaveLength(set.props.length);
      expect(store.project.props.map((p) => p.layer)).toEqual(set.props.map((_, i) => i + 1));
      const validated = validateProjectPayload(JSON.parse(serializeProjectJson(store.project)));
      expect(validated.props).toHaveLength(set.props.length);
    }
  });

  it("학년·교과별 수업 팩 4종과 루브릭·관찰표·영어 자료가 갖춰져 있다", () => {
    expect(LESSON_PACKS).toHaveLength(4);
    expect(new Set(LESSON_PACKS.map((p) => p.id)).size).toBe(4);
    for (const pack of LESSON_PACKS) {
      expect(pack.title.length).toBeGreaterThan(2);
      expect(pack.objectives.length).toBeGreaterThanOrEqual(2);
      expect(pack.flow.length).toBeGreaterThanOrEqual(3);
      const minutes = pack.flow.reduce((sum, step) => sum + step.minutes, 0);
      expect(minutes).toBe(40);
    }
    expect(RUBRIC.criteria).toHaveLength(5);
    expect(RUBRIC.scale).toHaveLength(4);
    for (const criterion of RUBRIC.criteria) expect(criterion.levels).toHaveLength(4);
    expect(OBSERVATION_CHECKLIST.length).toBeGreaterThanOrEqual(6);
    expect(ENGLISH_KIT.title.length).toBeGreaterThan(0);
    expect(ENGLISH_KIT.steps.length).toBeGreaterThanOrEqual(4);
    expect(ENGLISH_KIT.panels).toHaveLength(4);
  });
});

describe("여러 인형 함께 선택", () => {
  it("Shift+클릭으로 그룹에 넣고 빼며 대표 인형 변경·소품 선택·삭제 시 정리된다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    const b = addPuppet(store, "rabbit");
    const c = addPuppet(store, "cat");
    // addPuppet은 새 인형을 선택한다.
    expect(store.selectedPuppetId).toBe(c.id);

    store.selectPuppet(a.id);
    expect(store.toggleGroupPuppet(b.id)).toBe(true);
    expect(store.selectedGroupIds).toEqual([a.id, b.id]);
    expect(store.groupPuppetIds).toEqual([b.id]);
    // 대표 인형은 그룹에 추가/제거되지 않는다.
    expect(store.toggleGroupPuppet(a.id)).toBe(false);
    // 같은 인형을 다시 Shift+클릭하면 그룹에서 빠진다.
    expect(store.toggleGroupPuppet(b.id)).toBe(false);
    expect(store.selectedGroupIds).toEqual([a.id]);
    // 없는 인형은 무시한다.
    expect(store.toggleGroupPuppet("missing")).toBe(false);

    store.toggleGroupPuppet(b.id);
    store.toggleGroupPuppet(c.id);
    expect(store.selectedGroupIds).toEqual([a.id, b.id, c.id]);

    // 대표 인형을 바꾸면 그룹은 해제된다.
    store.selectPuppet(b.id);
    expect(store.selectedGroupIds).toEqual([b.id]);

    store.toggleGroupPuppet(a.id);
    // 소품을 고르면 그룹이 해제된다.
    store.selectProp(store.project.props[0].id);
    expect(store.selectedGroupIds).toEqual([]);

    // 그룹에 있던 인형을 빼면 그룹에서도 사라진다.
    store.selectPuppet(a.id);
    store.toggleGroupPuppet(b.id);
    store.removePuppet(b.id);
    expect(store.selectedGroupIds).toEqual([a.id]);

    // 대표 인형을 빼면 남은 인형이 선택된다.
    store.selectPuppet(c.id);
    store.toggleGroupPuppet(a.id);
    store.removePuppet(c.id);
    expect(store.selectedPuppetId).toBe(a.id);
    expect(store.selectedGroupIds).toEqual([a.id]);
  });

  it("실행 취소로 그룹 인형이 되살아나도 선택 상태가 깨지지 않는다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    const b = addPuppet(store, "bird");
    store.selectPuppet(a.id);
    store.toggleGroupPuppet(b.id);
    store.removePuppet(b.id);
    expect(store.selectedGroupIds).toEqual([a.id]);
    expect(store.undo()).toBe(true);
    expect(store.project.puppets.some((p) => p.id === b.id)).toBe(true);
    expect(store.selectedGroupIds).toEqual([a.id]);
    store.selectPuppet(b.id);
    expect(store.selectedPuppetId).toBe(b.id);
  });
});

describe("포즈 복사·붙여넣기와 키프레임 도구", () => {
  it("C/V 클립보드는 루트·투명도·파츠 각도를 옮기고 실행 취소된다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    const cat = addPuppet(store, "cat");

    store.selectPuppet(a.id);
    const base = store.livePoses[a.id];
    const armPart = a.parts.find((p) => p.parentId !== null) ?? a.parts[0];
    const changed = {
      root: { ...base.root, x: 300, y: 400, scale: 1.2, flipX: true },
      angles: { ...base.angles, [armPart.id]: 75 },
      opacity: 0.6,
    };
    store.commitLivePose(a.id, changed, { label: "포즈 바꾸기", reason: "pose" });
    expect(store.copySelectedPose()).toBe(true);
    expect(store.poseClipboard).not.toBeNull();

    store.selectPuppet(cat.id);
    const before = structuredClone(store.livePoses[cat.id]);
    expect(store.pastePoseToSelected()).toBe(true);
    const pasted = store.livePoses[cat.id];
    expect(pasted.root).toEqual(changed.root);
    expect(pasted.opacity).toBe(0.6);
    // 고양이에 없는 파츠 id는 기존 값/기본값을 유지하고, 있는 파츠는 복사 값이 없으면 유지된다.
    expect(Object.keys(pasted.angles).sort()).toEqual(cat.parts.map((p) => p.id).sort());
    expect(store.hasUnsavedPose(cat.id)).toBe(true);

    // 붙여넣기는 실행 취소 한 단계로 되돌아간다.
    store.undo();
    expect(store.livePoses[cat.id].root).toEqual(before.root);
    expect(store.livePoses[cat.id].opacity).toBe(before.opacity);
  });

  it("파츠 id가 새로 발급된 같은 종류의 인형에도 파츠 이름을 기준으로 각도까지 붙여넣는다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    // 추가한 인형은 파츠 id가 새로 발급되지만 파츠 이름과 순서는 같다.
    const second = store.addPuppet(createPreset("person"), { position: { x: 600 }, baseY: 456 });
    expect(second.parts[0].id).not.toBe(a.parts[0].id);
    store.selectPuppet(a.id);
    const base = store.livePoses[a.id];
    const arm = a.parts.find((part) => part.parentId !== null) ?? a.parts[0];
    store.commitLivePose(
      a.id,
      { ...base, root: { ...base.root, x: 250, flipX: true }, angles: { ...base.angles, [arm.id]: 33 } },
      { label: "포즈", reason: "pose" },
    );
    store.copySelectedPose();
    store.selectPuppet(second.id);
    store.pastePoseToSelected();
    const armIndex = a.parts.findIndex((part) => part.id === arm.id);
    const targetArm = second.parts[armIndex];
    expect(targetArm.name).toBe(arm.name);
    expect(store.livePoses[second.id].angles[targetArm.id]).toBe(33);
    expect(store.livePoses[second.id].root.flipX).toBe(true);
  });

  it("포즈가 선택되지 않았거나 클립보드가 비면 복사·붙여넣기가 false다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    store.selectPuppet(a.id);
    expect(store.pastePoseToSelected()).toBe(false);
    store.clearSelection();
    expect(store.copySelectedPose()).toBe(false);
    expect(store.pastePoseToSelected()).toBe(false);
  });

  it("키프레임 보간을 키프레임마다 바꾸고, 현재 시각으로 복제하며, 충돌·제한을 검사한다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    store.selectPuppet(a.id);
    store.setTime(0);
    const first = store.saveSelectedKeyframe("easeInOut");
    expect(store.project.tracks[0].keyframes[0].easing).toBe("easeInOut");

    // 현재 시각(0초)에서 복제하면 원본과 같아 거부된다.
    expect(() => store.duplicateKeyframeToCurrent(store.project.tracks[0].keyframes[0].id)).toThrow(/같아요/);

    // 2초로 이동해 복제하면 같은 포즈·보간으로 새 키프레임이 생긴다.
    store.setTime(2);
    const sourceId = store.project.tracks[0].keyframes[0].id;
    const copiedTime = store.duplicateKeyframeToCurrent(sourceId);
    expect(copiedTime).toBe(2);
    let track = store.project.tracks[0];
    expect(track.keyframes).toHaveLength(2);
    expect(track.keyframes[1].easing).toBe("easeInOut");
    expect(track.keyframes[1].pose).toEqual(track.keyframes[0].pose);

    // 이미 키프레임이 있는 시각에 복제하면 충돌 오류
    expect(() => store.duplicateKeyframeToCurrent(sourceId)).toThrow(KeyframeExistsError);

    // 키프레임별 보간 변경은 해당 키프레임만 바꾼다.
    const secondId = track.keyframes[1].id;
    store.setKeyframeEasing(secondId, "linear");
    track = store.project.tracks[0];
    expect(track.keyframes.find((kf) => kf.id === sourceId)?.easing).toBe("easeInOut");
    expect(track.keyframes.find((kf) => kf.id === secondId)?.easing).toBe("linear");

    // 12개 제한까지 채우면 복제가 거부된다.
    for (let i = 0; i < 10; i++) {
      store.setTime(3 + i * 0.5);
      store.saveSelectedKeyframe("linear");
    }
    expect(store.project.tracks[0].keyframes).toHaveLength(12);
    store.setTime(14);
    expect(() => store.duplicateKeyframeToCurrent(sourceId)).toThrow();
    expect(first.timeSec).toBe(0);
  });

  it("온전 스킨 이웃 키프레임은 현재 시각의 직전·직후를 돌려주고 경계에서는 null이다", () => {
    const track = {
      puppetId: "p",
      keyframes: [
        { id: "k1", timeSec: 0, pose: { root: { x: 0, y: 0, scale: 1, flipX: false }, angles: {}, opacity: 1 }, easing: "easeInOut" as const },
        { id: "k2", timeSec: 3, pose: { root: { x: 10, y: 0, scale: 1, flipX: false }, angles: {}, opacity: 1 }, easing: "easeInOut" as const },
        { id: "k3", timeSec: 6, pose: { root: { x: 20, y: 0, scale: 1, flipX: false }, angles: {}, opacity: 1 }, easing: "easeInOut" as const },
      ],
    };
    expect(neighborKeyframes(track, 0)).toEqual({ prev: null, next: track.keyframes[1] });
    expect(neighborKeyframes(track, 2.9).prev?.id).toBe("k1");
    expect(neighborKeyframes(track, 2.9).next?.id).toBe("k2");
    expect(neighborKeyframes(track, 3).prev?.id).toBe("k1");
    expect(neighborKeyframes(track, 3).next?.id).toBe("k3");
    expect(neighborKeyframes(track, 6)).toEqual({ prev: track.keyframes[1], next: null });
    expect(neighborKeyframes(track, 9)).toEqual({ prev: track.keyframes[2], next: null });
    expect(neighborKeyframes(undefined, 1)).toEqual({ prev: null, next: null });
  });
});

describe("인형 레이어 순서와 소품 조작", () => {
  it("인형 순서를 앞뒤로 옮기고 경계에서는 false를 돌려준다", () => {
    const store = makeStore();
    const a = store.project.puppets[0];
    const b = addPuppet(store, "cat");
    const c = addPuppet(store, "dragon");
    expect(store.project.puppets.map((p) => p.id)).toEqual([a.id, b.id, c.id]);

    expect(store.movePuppetOrder(a.id, 1)).toBe(true);
    expect(store.project.puppets.map((p) => p.id)).toEqual([b.id, a.id, c.id]);
    expect(store.movePuppetOrder(a.id, -1)).toBe(true);
    expect(store.project.puppets.map((p) => p.id)).toEqual([a.id, b.id, c.id]);
    expect(store.movePuppetOrder(a.id, -1)).toBe(false);
    expect(store.movePuppetOrder(c.id, 1)).toBe(false);
    expect(store.movePuppetOrder("missing", 1)).toBe(false);

    // 실행 취소로 한 단계씩 되돌아간다.
    store.movePuppetOrder(c.id, -1);
    expect(store.project.puppets.map((p) => p.id)).toEqual([a.id, c.id, b.id]);
    store.undo();
    expect(store.project.puppets.map((p) => p.id)).toEqual([a.id, b.id, c.id]);
  });

  it("소품은 레이어 순으로 히트 테스트하고 좌표·크기를 클램프해 수정한다", () => {
    const store = makeStore();
    const [moon] = store.project.props;
    // 기본 소품: 달(레이어 1)은 (790, 112) 부근에 있다.
    expect(hitTestProp(moon, { x: moon.x, y: moon.y })).toBe(true);
    expect(hitTestProp(moon, { x: 20, y: 20 })).toBe(false);
    expect(hitTestProp({ ...moon, scale: 0 }, { x: moon.x, y: moon.y })).toBe(false);

    // 소품을 하나 추가하면 가장 앞 레이어가 된다.
    const added = store.addProp("house");
    expect(added).not.toBeNull();
    expect(added!.layer).toBe(5);
    expect(store.selectedPropId).toBe(added!.id);
    expect(pickPropAt(store.project, { x: added!.x, y: added!.y })?.id).toBe(added!.id);

    // 레이어 이동
    expect(store.shiftPropLayer(added!.id, -1)).toBe(true);
    expect(store.project.props.find((p) => p.id === added!.id)?.layer).toBe(4);
    expect(store.shiftPropLayer(added!.id, 1)).toBe(true);

    // 업데이트는 범위를 넘지 않게 다듬는다.
    store.updateProp(added!.id, { x: 5000, y: -30, scale: 99 });
    const updated = store.project.props.find((p) => p.id === added!.id)!;
    expect(updated.x).toBe(960);
    expect(updated.y).toBe(0);
    expect(updated.scale).toBe(3);
    store.updateProp(added!.id, { scale: 0.01, flipX: true });
    expect(store.project.props.find((p) => p.id === added!.id)!.scale).toBe(0.2);
    expect(store.project.props.find((p) => p.id === added!.id)!.flipX).toBe(true);

    // 삭제하면 선택이 풀리고 레이어가 다시 1..n으로 정리된다.
    expect(store.deleteProp(added!.id)).toBe(true);
    expect(store.selectedPropId).toBeNull();
    expect(store.project.props.map((p) => p.layer)).toEqual(store.project.props.map((_, i) => i + 1));
  });

  it("소품 경계 상자·모서리 핸들·히트 테스트가 좌우 반전과 배율을 반영한다", () => {
    const base: Prop = { id: "prop-test", kind: "boat", x: 400, y: 400, scale: 1, flipX: false, layer: 1 };
    const local = PROP_LOCAL_BOUNDS.boat;
    const bounds = propWorldBounds(base);
    expect(bounds).toEqual({
      minX: 400 + local.minX,
      maxX: 400 + local.maxX,
      minY: 400 + local.minY,
      maxY: 400 + local.maxY,
    });
    const handles = propCornerHandles(base);
    expect(handles.map((h) => h.corner)).toEqual(["nw", "ne", "se", "sw"]);
    expect(handles[0].x).toBe(bounds.minX - 8);
    expect(handles[0].y).toBe(bounds.minY - 8);

    // 좌우 비대칭인 풀(grass: 왼쪽 -68, 오른쪽 76)로 반전·배율을 확인한다.
    const grass: Prop = { id: "prop-grass", kind: "grass", x: 500, y: 400, scale: 2, flipX: true, layer: 1 };
    const grassLocal = PROP_LOCAL_BOUNDS.grass;
    const flippedBounds = propWorldBounds(grass);
    expect(flippedBounds.minX).toBe(500 - grassLocal.maxX * 2);
    expect(flippedBounds.maxX).toBe(500 - grassLocal.minX * 2);
    expect(flippedBounds.minY).toBe(400 + grassLocal.minY * 2);
    expect(flippedBounds.maxY).toBe(400 + grassLocal.maxY * 2);
    // 반전하면 원래 오른쪽으로 더 뻗은 부분(+76)이 왼쪽으로 간다. (경계 상자 안쪽만 맞는다)
    expect(hitTestProp(grass, { x: 500 + 144, y: 400 })).toBe(false); // 반전: 오른쪽은 636까지
    expect(hitTestProp(grass, { x: 500 - 144, y: 400 })).toBe(true); // 반전: 왼쪽은 348까지
    expect(hitTestProp({ ...grass, flipX: false }, { x: 500 - 144, y: 400 })).toBe(false); // 원래: 왼쪽은 364까지
    expect(hitTestProp({ ...grass, flipX: false }, { x: 500 + 144, y: 400 })).toBe(true); // 원래: 오른쪽은 652까지
    // 여백을 주면 경계 바깥도 맞는다.
    expect(hitTestProp(base, { x: 400 + local.maxX + 5, y: 400 })).toBe(false);
    expect(hitTestProp(base, { x: 400 + local.maxX + 5, y: 400 }, 10)).toBe(true);
  });

  it("무대 세트 적용은 실행 취소 한 단계로 되돌아가고 소품 선택을 푼다", () => {
    const store = makeStore();
    const beforeBackground = store.project.background;
    const beforeProps = store.project.props.map((p) => p.id);
    store.selectProp(store.project.props[1].id);
    const set = getStageSet("starlit-castle");
    store.applyStageSet(set.background, set.props);
    expect(store.selectedPropId).toBeNull();
    store.undo();
    expect(store.project.background).toBe(beforeBackground);
    expect(store.project.props.map((p) => p.id)).toEqual(beforeProps);
  });

  it("모든 소품 종류는 경계 상자를 갖고 소품 추가가 프로젝트 검증을 통과한다", () => {
    const store = makeStore();
    for (const kind of PROP_KINDS) {
      const prop = store.addProp(kind);
      expect(prop).not.toBeNull();
      expect(PROP_LOCAL_BOUNDS[kind]).toBeDefined();
      expect(hitTestProp(prop!, { x: prop!.x, y: prop!.y })).toBe(true);
    }
    const project: Project = JSON.parse(serializeProjectJson(store.project));
    expect(project.props).toHaveLength(4 + PROP_KINDS.length);
  });
});
