import { describe, expect, it } from "vitest";
import { createTemplateProject } from "../../src/data/templates";
import { createEmptyProject } from "../../src/domain/project";
import {
  MAX_SHARE_ENCODED_CHARS,
  buildShareUrl,
  decodeSharedProject,
  encodeProjectForShare,
  parseShareHash,
} from "../../src/domain/share";

describe("오프라인 공유 링크 인코딩", () => {
  it("텍스트 JSON 문법 오류가 아닌 링크는 #/import?d=... 형태로 만든다", () => {
    const url = buildShareUrl("z.abc_DEF-123", "https://example.github.io", "/shadow-puppet-studio/");
    expect(url).toBe("https://example.github.io/shadow-puppet-studio/#/import?d=z.abc_DEF-123");
    expect(buildShareUrl("p.xyz", "https://example.github.io", "/shadow-puppet-studio/index.html")).toBe(
      "https://example.github.io/shadow-puppet-studio/#/import?d=p.xyz",
    );
    expect(parseShareHash("#/import?d=z.abc_DEF-123")).toBe("z.abc_DEF-123");
    expect(parseShareHash("#/import?d=p.xyz")).toBe("p.xyz");
    // 잘못된 해시는 null
    expect(parseShareHash("#/home")).toBeNull();
    expect(parseShareHash("#/import")).toBeNull();
    expect(parseShareHash("#/import?d=")).toBeNull();
    expect(parseShareHash("#/import?d=z.bad!chars")).toBeNull();
    expect(parseShareHash("#/import?d=a&extra=1")).toBeNull();
  });

  it("빈 공연과 템플릿 공연을 인코딩한 뒤 그대로 복원한다", async () => {
    const empty = createEmptyProject({ title: "빈 공연" });
    const emptyEncoded = await encodeProjectForShare(empty);
    expect(emptyEncoded.ok).toBe(true);
    if (!emptyEncoded.ok) return;
    expect(emptyEncoded.encoded.length).toBeLessThanOrEqual(MAX_SHARE_ENCODED_CHARS);
    expect(emptyEncoded.encoded.slice(0, 2)).toBe("z.");
    const emptyDecoded = await decodeSharedProject(emptyEncoded.encoded);
    expect(emptyDecoded.ok).toBe(true);
    if (emptyDecoded.ok) {
      expect(emptyDecoded.project.id).toBe(empty.id);
      expect(emptyDecoded.project.title).toBe("빈 공연");
      expect(emptyDecoded.project.background).toBe(empty.background);
      expect(emptyDecoded.project.durationSec).toBe(empty.durationSec);
      expect(emptyDecoded.project.soundEnabled).toBe(empty.soundEnabled);
      expect(emptyDecoded.project.updatedAt).toBe(empty.updatedAt);
      // 내부 id는 받는 기기에서 새로 발급되고, 이름·위치·도형·파츠 구성은 그대로다.
      expect(emptyDecoded.project.puppets).toHaveLength(empty.puppets.length);
      expect(emptyDecoded.project.puppets[0].name).toBe(empty.puppets[0].name);
      expect(emptyDecoded.project.puppets[0].root).toEqual(empty.puppets[0].root);
      expect(emptyDecoded.project.puppets[0].id).not.toBe(empty.puppets[0].id);
      expect(emptyDecoded.project.puppets[0].parts.map((part) => part.name)).toEqual(empty.puppets[0].parts.map((part) => part.name));
      expect(emptyDecoded.project.puppets[0].parts.map((part) => part.shape)).toEqual(empty.puppets[0].parts.map((part) => part.shape));
      expect(emptyDecoded.project.props.map(({ id: _id, ...rest }) => rest)).toEqual(empty.props.map(({ id: _id, ...rest }) => rest));
    }

    const template = createTemplateProject("sun-moon");
    const encoded = await encodeProjectForShare(template);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    // 대표 템플릿도 QR로 읽을 수 있는 길이 안에 들어온다.
    expect(encoded.encoded.length).toBeLessThan(1700);
    const decoded = await decodeSharedProject(encoded.encoded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      const p = decoded.project;
      expect(p.id).toBe(template.id);
      expect(p.title).toBe(template.title);
      expect(p.durationSec).toBe(template.durationSec);
      expect(p.background).toBe(template.background);
      expect(p.puppets).toHaveLength(template.puppets.length);
      expect(p.puppets.map((puppet) => puppet.name)).toEqual(template.puppets.map((puppet) => puppet.name));
      for (let i = 0; i < template.puppets.length; i++) {
        const src = template.puppets[i];
        const dst = p.puppets[i];
        expect(dst.root).toEqual(src.root);
        expect(dst.parts.map((part) => part.name)).toEqual(src.parts.map((part) => part.name));
        expect(dst.parts.map((part) => part.shape)).toEqual(src.parts.map((part) => part.shape));
        expect(dst.parts.map((part) => part.tone)).toEqual(src.parts.map((part) => part.tone));
        expect(dst.parts.map((part) => part.pivot)).toEqual(src.parts.map((part) => part.pivot));
        expect(dst.parts.map((part) => part.angleDeg)).toEqual(src.parts.map((part) => part.angleDeg));
        expect(dst.parts.map((part) => part.flipX === true)).toEqual(src.parts.map((part) => part.flipX === true));
        // 부모 관계(인덱스 기준)도 그대로 유지된다.
        const srcIndex = new Map(src.parts.map((part, idx) => [part.id, idx]));
        const dstIndex = new Map(dst.parts.map((part, idx) => [part.id, idx]));
        expect(dst.parts.map((part) => (part.parentId === null ? -1 : dstIndex.get(part.parentId)))).toEqual(
          src.parts.map((part) => (part.parentId === null ? -1 : srcIndex.get(part.parentId))),
        );
      }
      expect(p.subtitles.map(({ id: _id, ...rest }) => rest)).toEqual(template.subtitles.map(({ id: _id, ...rest }) => rest));
      expect(p.effects.map(({ id: _id, ...rest }) => rest)).toEqual(template.effects.map(({ id: _id, ...rest }) => rest));
      expect(p.tracks).toHaveLength(template.tracks.length);
      for (let i = 0; i < template.tracks.length; i++) {
        const srcTrack = template.tracks[i];
        const dstTrack = p.tracks[i];
        expect(dstTrack.puppetId).toBe(p.puppets[template.puppets.findIndex((puppet) => puppet.id === srcTrack.puppetId)].id);
        expect(dstTrack.keyframes).toHaveLength(srcTrack.keyframes.length);
        for (let k = 0; k < srcTrack.keyframes.length; k++) {
          const srcKf = srcTrack.keyframes[k];
          const dstKf = dstTrack.keyframes[k];
          expect(dstKf.timeSec).toBe(srcKf.timeSec);
          expect(dstKf.easing).toBe(srcKf.easing);
          expect(dstKf.pose.root).toEqual(srcKf.pose.root);
          expect(dstKf.pose.opacity).toBe(srcKf.pose.opacity);
          // 파츠 id가 새로 발급되어도 같은 파츠 순서의 각도는 같다.
          const srcIndex = template.puppets.findIndex((puppet) => puppet.id === srcTrack.puppetId);
          const srcParts = template.puppets[srcIndex].parts;
          const dstParts = p.puppets[srcIndex].parts;
          expect(dstParts.map((part) => dstKf.pose.angles[part.id])).toEqual(
            srcParts.map((part) => srcKf.pose.angles[part.id]),
          );
        }
      }
    }
  });

  it("비압축(p.) 링크도 복원하고, 압축 해제를 지원하지 않으면 안내 문장을 돌려준다", async () => {
    const project = createEmptyProject({ title: "비압축 시험" });
    const originalDecompress = globalThis.DecompressionStream;
    const originalCompress = globalThis.CompressionStream;
    let plainEncoded = "";
    try {
      // 압축을 지원하지 않는 브라우저 흉내: 비압축 p. 링크를 만든다.
      // @ts-expect-error 압축 미지원 흉내
      globalThis.CompressionStream = undefined;
      const plain = await encodeProjectForShare(project);
      expect(plain.ok).toBe(true);
      if (!plain.ok) return;
      plainEncoded = plain.encoded;
      expect(plainEncoded.startsWith("p.")).toBe(true);
      expect(plainEncoded.length).toBeLessThanOrEqual(MAX_SHARE_ENCODED_CHARS);
    } finally {
      globalThis.CompressionStream = originalCompress;
    }
    const decodedPlain = await decodeSharedProject(plainEncoded);
    expect(decodedPlain.ok).toBe(true);
    if (decodedPlain.ok) expect(decodedPlain.project.id).toBe(project.id);

    const zipped = await encodeProjectForShare(project);
    expect(zipped.ok).toBe(true);
    if (!zipped.ok) return;
    expect(zipped.encoded.startsWith("z.")).toBe(true);
    try {
      // @ts-expect-error 압축 해제 미지원 브라우저 흉내
      globalThis.DecompressionStream = undefined;
      const blocked = await decodeSharedProject(zipped.encoded);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.error).toContain("최신 브라우저");
    } finally {
      globalThis.DecompressionStream = originalDecompress;
    }
  });

  it("손상·형식 오류·잘림 링크를 원인 문장과 함께 거부한다", async () => {
    expect((await decodeSharedProject("")).ok).toBe(false);
    expect((await decodeSharedProject("x.abc")).ok).toBe(false);
    expect((await decodeSharedProject("z.한글")).ok).toBe(false);
    expect((await decodeSharedProject("p." + "A".repeat(MAX_SHARE_ENCODED_CHARS + 5))).ok).toBe(false);
    const notJson = await decodeSharedProject("p.aGVsbG8"); // "hello"
    expect(notJson.ok).toBe(false);
    if (!notJson.ok) expect(notJson.error).toContain("읽을 수 없어요");

    const brokenZip = await decodeSharedProject("z.AAAA");
    expect(brokenZip.ok).toBe(false);

    // JSON이지만 프로젝트 형식이 아닌 경우
    const obj = btoa(JSON.stringify({ hello: "world" })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    const wrongShape = await decodeSharedProject(`p.${obj}`);
    expect(wrongShape.ok).toBe(false);
    if (!wrongShape.ok) expect(wrongShape.error).toContain("읽을 수 없어요");

    // 간결한 형식이지만 값이 범위를 벗어나면 검증 단계에서 거부한다.
    const invalidCompact = btoa(
      JSON.stringify({
        v: 2,
        i: "x",
        t: "title",
        c: 1,
        u: 2,
        d: 15,
        b: 0,
        s: 1,
        r: [0, 0, 0, 0, [1, 480, 270]],
        o: [[0, 99999, 0, 1, 0, 1]],
        p: [],
        k: [],
        q: [],
        e: [],
      }),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    const invalid = await decodeSharedProject(`p.${invalidCompact}`);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("공연 정보가 올바르지 않아요");

    // 지원하지 않는 버전 표시는 형식 오류로 거부한다.
    const wrongVersion = btoa(JSON.stringify({ v: 3 })).replace(/=+$/g, "");
    const wrong = await decodeSharedProject(`p.${wrongVersion}`);
    expect(wrong.ok).toBe(false);
  });

  it("아주 큰 공연은 2200자 제한에 걸려 JSON 파일 안내로 넘어간다", async () => {
    // 확실히 제한을 넘기는 큰 프로젝트: 5개 인형 × 12 키프레임 + 12개 자막 + 소품 12개
    const big = createTemplateProject("simcheong-sea");
    const sourcePuppet = big.puppets[0];
    const sourcePartIds = sourcePuppet.parts.map((p) => p.id);
    big.puppets = Array.from({ length: 5 }, (_, i) => {
      const copy = structuredClone(sourcePuppet);
      copy.id = `big-puppet-${i}`;
      copy.name = `인형 ${i}`;
      const idMap = new Map(sourcePartIds.map((id, j) => [id, `part-${i}-${j}`]));
      copy.parts = copy.parts.map((part, j) => ({
        ...part,
        id: idMap.get(part.id) as string,
        parentId: part.parentId ? (idMap.get(part.parentId) as string) : null,
        angleDeg: (j * 37 + i * 53) % 360,
      }));
      return copy;
    });
    big.tracks = big.puppets.map((puppet, i) => ({
      puppetId: puppet.id,
      keyframes: Array.from({ length: 12 }, (_, k) => ({
        id: `big-kf-${i}-${k}`,
        timeSec: k * 1.5,
        easing: "easeInOut" as const,
        pose: {
          root: { x: 100 + k * 23 + i * 17, y: 300 + ((k * 13 + i * 29) % 120), scale: 1 + (k % 5) * 0.07, flipX: (k + i) % 2 === 0 },
          angles: Object.fromEntries(puppet.parts.map((part, j) => [part.id, (k * 29 + j * 41 + i * 11) % 360])),
          opacity: 0.85,
        },
      })),
    }));
    big.subtitles = Array.from({ length: 12 }, (_, i) => ({
      id: `big-cue-${i}`,
      startSec: i * 1.6,
      endSec: i * 1.6 + 1.5,
      position: "bottom" as const,
      text: Array.from({ length: 60 }, (_, j) => "봄여름가을겨울바람구름별달강산하늘"[((i + 1) * 7 + (j + 1) * 13 + i * j) % 14]).join(""),
    }));
    const bigResult = await encodeProjectForShare(big);
    expect(bigResult.ok).toBe(false);
    if (!bigResult.ok) {
      expect(bigResult.reason).toContain("너무 길어요");
      expect(bigResult.reason).toContain(String(MAX_SHARE_ENCODED_CHARS));
    }
  });
});
