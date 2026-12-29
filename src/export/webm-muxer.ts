/**
 * 아주 작은 WebM(Matroska) muxer — 정밀 렌더(WebCodecs)에서 만든 VP8/VP9 영상 프레임과
 * Opus 오디오 프레임을 하나의 재생 가능한 .webm 파일로 묶는다.
 * 외부 라이브러리 없이 EBML 헤더·Info·Tracks·Cluster/SimpleBlock만 기록한다. (Cues 없음)
 */

export type WebmVideoCodecId = "V_VP8" | "V_VP9";

export type WebmBlock = {
  /** 1 = 영상, 2 = 오디오 */
  track: number;
  timestampMs: number;
  keyframe: boolean;
  data: Uint8Array;
};

export type WebmMuxOptions = {
  width: number;
  height: number;
  videoCodec: WebmVideoCodecId;
  frameDurationMs?: number;
  durationMs: number;
  audio?: {
    codecPrivate: Uint8Array;
    sampleRate: number;
    channels: number;
  };
};

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function idBytes(id: number): Uint8Array {
  if (id <= 0xff) return new Uint8Array([id]);
  if (id <= 0xffff) return new Uint8Array([(id >>> 8) & 0xff, id & 0xff]);
  if (id <= 0xffffff) return new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
  return new Uint8Array([(id >>> 24) & 0xff, (id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
}

/** EBML 데이터 크기 vint (1~8바이트, 값이 들어갈 수 있는 가장 짧은 길이) */
export function encodeVint(value: number): Uint8Array {
  if (!Number.isFinite(value) || value < 0) throw new Error("EBML 크기가 올바르지 않아요.");
  for (let length = 1; length <= 8; length++) {
    const max = Math.pow(2, 7 * length) - 2;
    if (value <= max) {
      const bytes = new Uint8Array(length);
      let v = value;
      for (let i = length - 1; i >= 0; i--) {
        bytes[i] = v % 256;
        v = Math.floor(v / 256);
      }
      bytes[0] |= 1 << (8 - length);
      return bytes;
    }
  }
  throw new Error("EBML 크기가 너무 커요.");
}

function uintBytes(value: number, minLength = 1): Uint8Array {
  const v = Math.max(0, Math.floor(value));
  const bytes: number[] = [];
  let rest = v;
  while (rest > 0) {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  }
  while (bytes.length < minLength) bytes.unshift(0);
  return new Uint8Array(bytes);
}

function floatBytes(value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, false);
  return bytes;
}

function textBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function element(id: number, data: Uint8Array): Uint8Array {
  return concat([idBytes(id), encodeVint(data.length), data]);
}

function elemUint(id: number, value: number, minLength = 1): Uint8Array {
  return element(id, uintBytes(value, minLength));
}

function elemFloat(id: number, value: number): Uint8Array {
  return element(id, floatBytes(value));
}

function elemString(id: number, value: string): Uint8Array {
  return element(id, textBytes(value));
}

function elemRaw(id: number, data: Uint8Array): Uint8Array {
  return element(id, data);
}

function buildEbmlHeader(): Uint8Array {
  return element(
    0x1a45dfa3,
    concat([
      elemUint(0x4286, 1), // EBMLVersion
      elemUint(0x42f7, 1), // EBMLReadVersion
      elemUint(0x42f2, 4), // EBMLMaxIDLength
      elemUint(0x42f3, 8), // EBMLMaxSizeLength
      elemString(0x4282, "webm"), // DocType
      elemUint(0x4287, 4), // DocTypeVersion
      elemUint(0x4285, 2), // DocTypeReadVersion
    ]),
  );
}

function buildInfo(durationMs: number): Uint8Array {
  return elemRaw(
    0x1549a966,
    concat([
      elemUint(0x2ad7b1, 1_000_000), // TimecodeScale: 1ms
      elemString(0x4d80, "ShadowPuppetStudio"), // MuxingApp
      elemString(0x5741, "ShadowPuppetStudio"), // WritingApp
      elemFloat(0x4489, Math.max(0, durationMs)), // Duration (ms)
    ]),
  );
}

function buildVideoTrack(opts: WebmMuxOptions): Uint8Array {
  return elemRaw(
    0xae,
    concat([
      elemUint(0xd7, 1), // TrackNumber
      elemUint(0x73c5, 1), // TrackUID
      elemUint(0x83, 1), // TrackType: video
      elemUint(0x9c, 0), // FlagLacing
      elemString(0x86, opts.videoCodec), // CodecID
      ...(opts.frameDurationMs && opts.frameDurationMs > 0
        ? [elemUint(0x23e383, Math.round(opts.frameDurationMs * 1_000_000))] // DefaultDuration (ns)
        : []),
      elemRaw(
        0xe0,
        concat([
          elemUint(0xb0, opts.width), // PixelWidth
          elemUint(0xba, opts.height), // PixelHeight
        ]),
      ),
    ]),
  );
}

function buildAudioTrack(audio: NonNullable<WebmMuxOptions["audio"]>): Uint8Array {
  return elemRaw(
    0xae,
    concat([
      elemUint(0xd7, 2), // TrackNumber
      elemUint(0x73c5, 2), // TrackUID
      elemUint(0x83, 2), // TrackType: audio
      elemUint(0x9c, 0), // FlagLacing
      elemString(0x86, "A_OPUS"), // CodecID
      elemRaw(0x63a2, audio.codecPrivate), // CodecPrivate (OpusHead)
      elemUint(0x56aa, 6_500_000), // CodecDelay (ns)
      elemUint(0x56bb, 80_000_000), // SeekPreRoll (ns)
      elemRaw(
        0xe1,
        concat([
          elemFloat(0xb5, audio.sampleRate), // SamplingFrequency
          elemUint(0x9f, audio.channels), // Channels
        ]),
      ),
    ]),
  );
}

function buildBlock(track: number, relativeMs: number, keyframe: boolean, data: Uint8Array): Uint8Array {
  const header = new Uint8Array(4);
  header[0] = 0x80 | track; // 트랙 번호 vint (1~126)
  new DataView(header.buffer).setInt16(1, Math.max(-32768, Math.min(32767, Math.round(relativeMs))), false);
  header[3] = keyframe ? 0x80 : 0x00;
  return concat([header, data]);
}

/** 블록을 타임코드 순으로 정렬해 클러스터(약 1초 단위)로 묶는다. */
function buildClusters(blocks: WebmBlock[]): Uint8Array[] {
  const sorted = blocks
    .map((block, index) => ({ block, index }))
    .sort((a, b) => a.block.timestampMs - b.block.timestampMs || a.block.track - b.block.track || a.index - b.index)
    .map((row) => row.block);
  const clusters: Uint8Array[] = [];
  const CLUSTER_MS = 1000;
  let currentStart = -1;
  let currentBlocks: Uint8Array[] = [];
  const flush = () => {
    if (currentStart < 0 || currentBlocks.length === 0) return;
    clusters.push(elemRaw(0x1f43b675, concat([elemUint(0xe7, currentStart), ...currentBlocks])));
    currentBlocks = [];
  };
  for (const block of sorted) {
    const timeMs = Math.max(0, Math.round(block.timestampMs));
    if (currentStart < 0 || timeMs - currentStart >= CLUSTER_MS) {
      flush();
      currentStart = timeMs;
    }
    currentBlocks.push(elemRaw(0xa3, buildBlock(block.track, timeMs - currentStart, block.keyframe, block.data)));
  }
  flush();
  return clusters;
}

/** 영상·오디오 블록을 하나의 WebM 파일 바이트로 묶는다. */
export function muxWebm(opts: WebmMuxOptions, blocks: WebmBlock[]): Uint8Array {
  const tracks = elemRaw(0x1654ae6b, concat([buildVideoTrack(opts), ...(opts.audio ? [buildAudioTrack(opts.audio)] : [])]));
  const info = buildInfo(opts.durationMs);
  const clusters = buildClusters(blocks);
  const segment = elemRaw(0x18538067, concat([info, tracks, ...clusters]));
  return concat([buildEbmlHeader(), segment]);
}

/* ───────────────────────── 테스트·검증용 요약 파서 ───────────────────────── */

export type WebmSummary = {
  docType: string;
  codecs: string[];
  width: number;
  height: number;
  durationMs: number;
  trackNumbers: number[];
  blockCount: number;
  videoBlocks: number;
  audioBlocks: number;
  keyframes: number;
  firstVideoMs: number | null;
  lastVideoMs: number | null;
};

function readVint(bytes: Uint8Array, pos: number): { value: number; length: number } {
  const first = bytes[pos];
  if (first === undefined) throw new Error("EBML 데이터가 짧아요.");
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    length += 1;
    mask >>= 1;
  }
  if (length > 8) throw new Error("EBML vint가 올바르지 않아요.");
  let value = first & (mask - 1);
  for (let i = 1; i < length; i++) value = value * 256 + bytes[pos + i];
  return { value, length };
}

function readId(bytes: Uint8Array, pos: number): { id: number; length: number } {
  const first = bytes[pos];
  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    length += 1;
    mask >>= 1;
  }
  let id = 0;
  for (let i = 0; i < length; i++) id = id * 256 + bytes[pos + i];
  return { id, length };
}

function readUint(bytes: Uint8Array, pos: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + bytes[pos + i];
  return value;
}

/** muxWebm 결과를 다시 읽어 구조를 요약한다. (단위 테스트·검증용) */
export function readWebmSummary(bytes: Uint8Array): WebmSummary {
  const decoder = new TextDecoder();
  const summary: WebmSummary = {
    docType: "",
    codecs: [],
    width: 0,
    height: 0,
    durationMs: 0,
    trackNumbers: [],
    blockCount: 0,
    videoBlocks: 0,
    audioBlocks: 0,
    keyframes: 0,
    firstVideoMs: null,
    lastVideoMs: null,
  };
  const visit = (start: number, end: number, currentClusterMs: number): void => {
    let pos = start;
    while (pos < end) {
      const { id, length: idLen } = readId(bytes, pos);
      const sizeInfo = readVint(bytes, pos + idLen);
      const dataStart = pos + idLen + sizeInfo.length;
      const dataEnd = dataStart + sizeInfo.value;
      if (id === 0x4282) summary.docType = decoder.decode(bytes.subarray(dataStart, dataEnd));
      else if (id === 0x4489) summary.durationMs = new DataView(bytes.buffer, bytes.byteOffset + dataStart, 8).getFloat64(0, false);
      else if (id === 0x86) summary.codecs.push(decoder.decode(bytes.subarray(dataStart, dataEnd)));
      else if (id === 0xb0) summary.width = readUint(bytes, dataStart, sizeInfo.value);
      else if (id === 0xba) summary.height = readUint(bytes, dataStart, sizeInfo.value);
      else if (id === 0xd7) summary.trackNumbers.push(readUint(bytes, dataStart, sizeInfo.value));
      else if (id === 0xe7) currentClusterMs = readUint(bytes, dataStart, sizeInfo.value);
      else if (id === 0xa3) {
        const trackVint = readVint(bytes, dataStart);
        const rel = new DataView(bytes.buffer, bytes.byteOffset + dataStart + trackVint.length, 2).getInt16(0, false);
        const flags = bytes[dataStart + trackVint.length + 2];
        const track = trackVint.value;
        const timeMs = currentClusterMs + rel;
        summary.blockCount += 1;
        if (track === 1) {
          summary.videoBlocks += 1;
          if (flags & 0x80) summary.keyframes += 1;
          if (summary.firstVideoMs === null || timeMs < summary.firstVideoMs) summary.firstVideoMs = timeMs;
          if (summary.lastVideoMs === null || timeMs > summary.lastVideoMs) summary.lastVideoMs = timeMs;
        } else if (track === 2) summary.audioBlocks += 1;
      } else if (
        id === 0x1a45dfa3 ||
        id === 0x18538067 ||
        id === 0x1549a966 ||
        id === 0x1654ae6b ||
        id === 0xae ||
        id === 0xe0 ||
        id === 0xe1 ||
        id === 0x1f43b675
      ) {
        visit(dataStart, dataEnd, currentClusterMs);
      }
      pos = dataEnd;
    }
  };
  visit(0, bytes.length, 0);
  return summary;
}
