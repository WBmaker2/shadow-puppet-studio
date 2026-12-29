import { describe, expect, it } from "vitest";
import {
  applyDurationChange,
  countContentBeyondDuration,
  createEmptyProject,
  duplicateProject,
  normalizeTitle,
  uniquePuppetName,
  uniqueTitle,
} from "../../src/domain/project";
import { parseProjectJson, serializeProjectJson, validateProjectPayload } from "../../src/export/project-json";
import { createTemplateProject, TEMPLATE_DEFS } from "../../src/data/templates";
import { EditorStore } from "../../src/app/store";
import type { ProjectExport } from "../../src/domain/types";

function validPayload(): ProjectExport {
  const project = createTemplateProject("sun-moon");
  return JSON.parse(serializeProjectJson(project)) as ProjectExport;
}

function parseWith(mutator: (payload: Record<string, any>) => void): ReturnType<typeof parseProjectJson> {
  const payload = validPayload() as unknown as Record<string, any>;
  mutator(payload);
  return parseProjectJson(JSON.stringify(payload));
}

describe("프로젝트 기본값·복제", () => {
  it("새 공연은 기본 15초, 따뜻한 배경, 사람 인형 1개와 소품으로 시작한다", () => {
    const project = createEmptyProject();
    expect(project.title).toBe("새 공연");
    expect(project.version).toBe(2);
    // v3 연출 기본값
    expect(project.intro).toBe("none");
    expect(project.outro).toBe("none");
    expect(project.fadeEdges).toBe(false);
    expect(project.bgm).toBe("none");
    expect(project.camera).toEqual({ zoom: 1, x: 480, y: 270 });
    expect(project.durationSec).toBe(15);
    expect(project.background).toBe("warm");
    expect(project.puppets).toHaveLength(1);
    expect(project.puppets[0].name).toBe("사람");
    expect(project.puppets[0].parts.length).toBeGreaterThanOrEqual(4);
    expect(project.props).toHaveLength(4);
    expect(project.soundEnabled).toBe(true);
    // 기본 인형도 유효한 프로젝트로 내보낼 수 있다.
    expect(parseProjectJson(serializeProjectJson(project)).ok).toBe(true);
  });

  it("제목과 이름은 글자 수 제한을 지켜 다듬는다", () => {
    expect(normalizeTitle("  안녕   세상  ")).toBe("안녕 세상");
    expect(Array.from(normalizeTitle("가".repeat(40))).length).toBe(30);
    expect(uniqueTitle("가".repeat(30), " 복사본")).toHaveLength(30);
    expect(uniqueTitle("토끼와 달", " 복사본")).toBe("토끼와 달 복사본");
    expect(uniquePuppetName([], "토끼")).toBe("토끼");
    const existing = [{ name: "토끼" } as any, { name: "토끼 2" } as any];
    expect(uniquePuppetName(existing, "토끼")).toBe("토끼 3");
    expect(uniquePuppetName([{ name: "가".repeat(20) } as any], "가".repeat(20))).toBe(`${"가".repeat(18)} 2`);
  });

  it("duplicateProject는 새 id·제목·시각을 만들고 원본은 그대로 둔다", () => {
    const source = createEmptyProject();
    const copy = duplicateProject(source);
    expect(copy.id).not.toBe(source.id);
    expect(copy.title).toBe("새 공연 복사본");
    expect(copy.puppets[0].id).toBe(source.puppets[0].id);
    copy.puppets[0].name = "바뀐 이름";
    expect(source.puppets[0].name).toBe("사람");
    expect(copy.createdAt).toBeGreaterThanOrEqual(source.createdAt);
  });
});

describe("템플릿 6종", () => {
  it("대표 3종과 추가 3종(고양이와 등불·별을 지키는 용·가을 소풍)이 있다", () => {
    expect(TEMPLATE_DEFS.map((t) => t.title)).toEqual([
      "해와 달",
      "심청의 바다",
      "용감한 작은 새",
      "고양이와 등불",
      "별을 지키는 용",
      "가을 소풍",
    ]);
    expect(TEMPLATE_DEFS.map((t) => t.durationSec)).toEqual([15, 20, 15, 15, 15, 15]);
    // 홈 대표 영역은 앞의 3종만 크게 보여 주고, 나머지는 갤러리에서 본다.
    expect(TEMPLATE_DEFS.filter((t) => t.featured).map((t) => t.id)).toEqual([
      "sun-moon",
      "simcheong-sea",
      "brave-bird",
    ]);
  });

  it.each(TEMPLATE_DEFS.map((def) => [def.title, def.id] as const))(
    "%s 템플릿은 검증을 통과하고 인형·키프레임·자막·효과음을 갖춘다",
    (_title, id) => {
      const project = createTemplateProject(id);
      const payload = JSON.parse(serializeProjectJson(project));
      expect(() => validateProjectPayload(payload)).not.toThrow();
      const validated = validateProjectPayload(payload);
      expect(validated.puppets.length).toBeGreaterThanOrEqual(1);
      expect(validated.puppets.length).toBeLessThanOrEqual(5);
      expect(validated.subtitles.length).toBeGreaterThanOrEqual(4);
      expect(validated.effects.length).toBeGreaterThanOrEqual(3);
      expect(validated.tracks.reduce((n, t) => n + t.keyframes.length, 0)).toBeGreaterThanOrEqual(4);
      for (const cue of validated.subtitles) {
        expect(Array.from(cue.text).length).toBeLessThanOrEqual(60);
        expect(cue.startSec).toBeLessThan(cue.endSec);
        expect(cue.endSec).toBeLessThanOrEqual(validated.durationSec);
      }
      // 템플릿마다 새 id가 발급된다.
      const again = createTemplateProject(id);
      expect(again.id).not.toBe(project.id);
    },
  );
});

describe("프로젝트 JSON 내보내기·검증", () => {
  it("정상 프로젝트를 내보내고 다시 가져오면 왕복이 같다", () => {
    const project = createTemplateProject("simcheong-sea");
    const json = serializeProjectJson(project);
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe("shadow-puppet");
    expect(parsed.version).toBe(2);
    const result = parseProjectJson(json);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.project).toEqual(project);
      // 정규화된 프로젝트를 다시 내보내고 가져와도 내용이 같다.
      const second = parseProjectJson(serializeProjectJson(result.project));
      expect(second.ok).toBe(true);
      if (second.ok) expect(second.project).toEqual(result.project);
    }
  });

  it("형식이 다르거나 버전이 다르면 전용 문장으로 거부한다", () => {
    const format = parseWith((p) => {
      p.format = "other";
    });
    expect(format.ok).toBe(false);
    if (!format.ok) expect(format.error).toContain("프로젝트 파일이 아니에요");
    const version = parseWith((p) => {
      p.version = 3;
    });
    expect(version.ok).toBe(false);
    if (!version.ok) expect(version.error).toContain("버전 2 파일만");
  });

  it("JSON 문법 오류와 1MB 초과 파일을 거부한다", () => {
    const broken = parseProjectJson("{not json");
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.error).toContain("JSON 형식");
    const huge = `${" ".repeat(1_000_001)}{}`;
    const over = parseProjectJson(huge);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error).toContain("1MB를 넘어");
  });

  it("인형·파츠·키프레임·자막·효과음·소품 개수 제한을 지킨다", () => {
    const manyParts = parseWith((p) => {
      const parts = p.puppets[0].parts as any[];
      const template = parts[0];
      while (parts.length < 25) parts.push({ ...template, id: `extra-${parts.length}`, parentId: null });
    });
    expect(manyParts.ok).toBe(false);

    const manyPuppets = parseWith((p) => {
      const puppet = p.puppets[0];
      while (p.puppets.length < 6) p.puppets.push({ ...JSON.parse(JSON.stringify(puppet)), id: `p-${p.puppets.length}` });
    });
    expect(manyPuppets.ok).toBe(false);

    const manyKeyframes = parseWith((p) => {
      const track = p.tracks[0];
      const pose = JSON.parse(JSON.stringify(track.keyframes[0].pose));
      track.keyframes = Array.from({ length: 13 }, (_, i) => ({ id: `k-${i}`, timeSec: i * 0.5, easing: "easeInOut", pose }));
    });
    expect(manyKeyframes.ok).toBe(false);

    const manySubtitles = parseWith((p) => {
      const cue = p.subtitles[0];
      p.subtitles = Array.from({ length: 7 }, (_, i) => ({ ...cue, id: `cue-${i}`, startSec: i * 0.5, endSec: i * 0.5 + 0.4 }));
    });
    expect(manySubtitles.ok).toBe(false);

    const manyEffects = parseWith((p) => {
      p.effects = Array.from({ length: 13 }, (_, i) => ({ id: `fx-${i}`, kind: "bell", timeSec: i * 0.2 }));
    });
    expect(manyEffects.ok).toBe(false);

    const manyProps = parseWith((p) => {
      p.props = Array.from({ length: 13 }, (_, i) => ({ id: `prop-${i}`, kind: "tree", x: 10, y: 400, scale: 1, flipX: false, layer: i }));
    });
    expect(manyProps.ok).toBe(false);
  });

  it("문자열 길이 제한을 지킨다 (제목 30자·자막 60자·화자 12자)", () => {
    const title = parseWith((p) => {
      p.title = "가".repeat(31);
    });
    expect(title.ok).toBe(false);
    const text = parseWith((p) => {
      p.subtitles[0].text = "가".repeat(61);
    });
    expect(text.ok).toBe(false);
    const speaker = parseWith((p) => {
      p.subtitles[0].speaker = "가".repeat(13);
    });
    expect(speaker.ok).toBe(false);
    const newline = parseWith((p) => {
      p.subtitles[0].text = "첫 줄\n둘째 줄";
    });
    expect(newline.ok).toBe(false);
  });

  it("숫자 범위·유한값·트랙 정합성·자막 시간·순환 파츠를 검증한다", () => {
    const duration = parseWith((p) => {
      p.durationSec = 4;
    });
    expect(duration.ok).toBe(false);
    const durationBig = parseWith((p) => {
      p.durationSec = 31;
    });
    expect(durationBig.ok).toBe(false);
    const opacity = parseWith((p) => {
      p.tracks[0].keyframes[0].pose.opacity = 1.2;
    });
    expect(opacity.ok).toBe(false);
    const unknownKey = parseWith((p) => {
      p.tracks[0].keyframes[0].pose.angles["no-such-part"] = 10;
    });
    expect(unknownKey.ok).toBe(false);
    const unknownTrack = parseWith((p) => {
      p.tracks[0].puppetId = "no-such-puppet";
    });
    expect(unknownTrack.ok).toBe(false);
    const unsorted = parseWith((p) => {
      const k = p.tracks[0].keyframes;
      [k[0], k[1]] = [k[1], k[0]];
      if (k[0].timeSec === k[1].timeSec) k[1].timeSec = k[0].timeSec - 0.1;
    });
    expect(unsorted.ok).toBe(false);
    const subtitleOrder = parseWith((p) => {
      p.subtitles[0].startSec = 3;
      p.subtitles[0].endSec = 2;
    });
    expect(subtitleOrder.ok).toBe(false);
    const subtitleBeyond = parseWith((p) => {
      p.subtitles[0].endSec = p.durationSec + 1;
    });
    expect(subtitleBeyond.ok).toBe(false);
    const cycle = parseWith((p) => {
      const parts = p.puppets[0].parts;
      parts[0].parentId = parts[2].id;
    });
    expect(cycle.ok).toBe(false);
    const twoRoots = parseWith((p) => {
      p.puppets[0].parts[1].parentId = null;
    });
    expect(twoRoots.ok).toBe(false);
    const badShape = parseWith((p) => {
      p.puppets[0].parts[0].shape.rx = 1000;
    });
    expect(badShape.ok).toBe(false);
  });

  it("NaN·Infinity(1e999)가 들어오면 거부하고 원본 객체를 바꾸지 않는다", () => {
    const payload = validPayload();
    const snapshot = JSON.stringify(payload);
    const bad = JSON.stringify(payload).replace(/"updatedAt":\d+/, '"updatedAt":1e999');
    const result = parseProjectJson(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("숫자");
    expect(JSON.stringify(payload)).toBe(snapshot);
    // 검증 실패가 입력을 변경하지 않는다.
    const mutated = validPayload() as unknown as Record<string, any>;
    mutated.title = "";
    expect(() => validateProjectPayload(mutated)).toThrow();
    expect(mutated.title).toBe("");
  });

  it("모르는 속성은 버리고 허용된 필드만 정규화한다", () => {
    const payload = validPayload() as unknown as Record<string, any>;
    payload.extra = "위험";
    payload.puppets[0].evil = "<script>";
    const result = parseProjectJson(JSON.stringify(payload));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect("extra" in result.project).toBe(false);
      expect("evil" in result.project.puppets[0]).toBe(false);
    }
  });
});

describe("공연 길이 정리", () => {
  it("줄이면 끝을 넘는 키프레임·자막·효과음을 확인하고 정리한다", () => {
    const project = createTemplateProject("simcheong-sea"); // 20초
    const counts = countContentBeyondDuration(project, 10);
    expect(counts.keyframes).toBeGreaterThan(0);
    expect(counts.subtitles).toBeGreaterThan(0);
    expect(counts.effects).toBeGreaterThan(0);
    expect(counts.total).toBe(counts.keyframes + counts.subtitles + counts.effects);
    applyDurationChange(project, 10);
    expect(project.durationSec).toBe(10);
    for (const track of project.tracks) {
      for (const kf of track.keyframes) expect(kf.timeSec).toBeLessThanOrEqual(10);
    }
    for (const cue of project.subtitles) {
      expect(cue.startSec).toBeLessThan(cue.endSec);
      expect(cue.endSec).toBeLessThanOrEqual(10);
    }
    for (const effect of project.effects) expect(effect.timeSec).toBeLessThanOrEqual(10);
    expect(parseProjectJson(serializeProjectJson(project)).ok).toBe(true);
  });

  it("길이는 5~30초로 제한된다", () => {
    const project = createEmptyProject();
    applyDurationChange(project, 2);
    expect(project.durationSec).toBe(5);
    applyDurationChange(project, 99);
    expect(project.durationSec).toBe(30);
  });
});

describe("EditorStore 실행 취소·다시 실행", () => {
  it("실행 취소는 최대 20단계까지 보관하고 undo/redo 후 프로젝트가 같다", () => {
    const store = new EditorStore(createEmptyProject());
    expect(store.canUndo).toBe(false);
    expect(store.undo()).toBe(false);
    for (let i = 1; i <= 25; i++) {
      store.setTitle(`공연 ${i}`);
    }
    expect(store.project.title).toBe("공연 25");
    expect(store.undoDepth).toBe(20);
    const latest = JSON.stringify({ ...store.project, updatedAt: 0 });
    for (let i = 0; i < 25; i++) store.undo();
    // 20단계만 되돌릴 수 있다 → 제목은 5번째 변경 상태
    expect(store.project.title).toBe("공연 5");
    expect(store.canUndo).toBe(false);
    for (let i = 0; i < 25; i++) store.redo();
    expect(JSON.stringify({ ...store.project, updatedAt: 0 })).toBe(latest);
    expect(store.canRedo).toBe(false);
  });

  it("트랜잭션 안의 여러 갱신은 실행 취소 한 단계로 묶인다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    const initialX = puppet.root.x;
    const pose = store.getLivePose(puppet.id)!;
    store.beginTransaction();
    for (let i = 1; i <= 5; i++) {
      store.applyLivePose(puppet.id, { ...pose, root: { ...pose.root, x: initialX + i * 10 } }, { label: "이동" });
    }
    store.endTransaction();
    expect(store.undoDepth).toBe(1);
    expect(store.project.puppets[0].root.x).toBe(initialX + 50);
    store.undo();
    expect(store.project.puppets[0].root.x).toBe(initialX);
    store.redo();
    expect(store.project.puppets[0].root.x).toBe(initialX + 50);
  });

  it("키프레임이 있는 인형의 포즈 초안은 K로 저장하기 전까지 프로젝트를 바꾸지 않는다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    store.selectPart("person-arm-r-upper");
    store.setTime(0.5);
    store.saveSelectedKeyframe("easeInOut");
    expect(store.hasUnsavedPose(puppet.id)).toBe(false);
    const live = store.getLivePose(puppet.id)!;
    const draft = { ...live, angles: { ...live.angles, "person-arm-r-upper": 70 }, root: { ...live.root, x: 500 } };
    store.commitLivePose(puppet.id, draft, { label: "초안" });
    expect(store.hasUnsavedPose(puppet.id)).toBe(true);
    // 저장된 프로젝트의 키프레임은 그대로다.
    const savedAngle = store.project.tracks[0].keyframes[0].pose.angles["person-arm-r-upper"];
    expect(savedAngle).toBe(-18);
    // K 저장 → 프로젝트 키프레임 갱신, 초안 표시 해제
    const result = store.saveSelectedKeyframe("linear", { overwrite: true });
    expect(result.overwritten).toBe(true);
    expect(result.count).toBe(1);
    expect(store.project.tracks[0].keyframes[0].pose.angles["person-arm-r-upper"]).toBe(70);
    expect(store.project.tracks[0].keyframes[0].pose.root.x).toBe(500);
    expect(store.hasUnsavedPose(puppet.id)).toBe(false);
  });

  it("같은 시각에 K를 다시 누르면 덮어쓰기 확인이 필요하고 12개 제한을 지킨다", () => {
    const store = new EditorStore(createEmptyProject());
    const puppet = store.project.puppets[0];
    store.selectPuppet(puppet.id);
    for (let i = 0; i < 12; i++) {
      store.setTime(i);
      store.saveSelectedKeyframe("easeInOut");
    }
    expect(store.project.tracks[0].keyframes).toHaveLength(12);
    store.setTime(5);
    expect(() => store.saveSelectedKeyframe("easeInOut")).toThrow("이미 키프레임이 있어요");
    expect(() => store.saveSelectedKeyframe("easeInOut", { overwrite: true })).not.toThrow();
    store.setTime(12.5);
    expect(() => store.saveSelectedKeyframe("easeInOut")).toThrow("키프레임이 가득 찼어요");
  });
});
