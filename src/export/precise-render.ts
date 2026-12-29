import { createEffectCompressor, scheduleEffect } from "../audio/effects";
import { scheduleBgm } from "../audio/bgm";
import { scheduleNarration, type NarrationPlaybackItem } from "../audio/narration";
import {
  RECORDING_BITRATES,
  type ExportAspect,
  type Project,
  type RecordingQuality,
  type Settings,
} from "../domain/types";
import { renderFrame } from "../render/render-frame";
import { EXPORT_SIZES, composeFramedStage } from "./frame-compose";
import { muxWebm, type WebmBlock, type WebmVideoCodecId } from "./webm-muxer";

export const PRECISE_FPS = 30;
const AUDIO_SAMPLE_RATE = 48_000;
const AUDIO_CHANNELS = 2;
const AUDIO_FRAME_SAMPLES = 960; // 20ms @ 48kHz (Opus)

export type PreciseRenderOptions = {
  project: Project;
  settings: Settings;
  aspect: ExportAspect;
  quality: RecordingQuality;
  /** 디코딩해 둔 사전 녹음 내레이션 (startSec = 자막 시작 시각) */
  narration?: NarrationPlaybackItem[];
  onProgress?: (doneFrames: number, totalFrames: number) => void;
  signal?: AbortSignal;
};

export type PreciseRenderResult = {
  blob: Blob;
  width: number;
  height: number;
  frameCount: number;
  fps: number;
  hasAudio: boolean;
};

type VideoEncoderCtor = {
  new (init: {
    output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
    error: (error: DOMException) => void;
  }): VideoEncoder;
  isConfigSupported(config: VideoEncoderConfig): Promise<VideoEncoderSupport>;
};
type AudioEncoderCtor = new (init: { output: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void; error: (error: DOMException) => void }) => AudioEncoder;

function getApi() {
  const w = window as unknown as {
    VideoEncoder?: VideoEncoderCtor;
    AudioEncoder?: AudioEncoderCtor;
    VideoFrame?: typeof VideoFrame;
    AudioData?: typeof AudioData;
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
  };
  const Offline = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  return {
    VideoEncoder: w.VideoEncoder,
    AudioEncoder: w.AudioEncoder,
    VideoFrame: w.VideoFrame,
    AudioData: w.AudioData,
    OfflineAudioContext: Offline,
  };
}

/** 이 브라우저에서 정밀 렌더(WebCodecs + OfflineAudioContext)를 쓸 수 있는지 */
export function isPreciseRenderSupported(): boolean {
  const api = getApi();
  return Boolean(api.VideoEncoder && api.AudioEncoder && api.VideoFrame && api.AudioData && api.OfflineAudioContext);
}

/** OpusHead(19바이트) 기본값 — AudioEncoder가 decoderConfig.description을 주지 않을 때 사용 */
function buildOpusHead(channels: number, sampleRate: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode("OpusHead"), 0);
  head[8] = 1; // version
  head[9] = channels;
  // pre-skip 312 samples (little endian)
  head[10] = 0x38;
  head[11] = 0x01;
  // input sample rate (little endian)
  head[12] = sampleRate & 0xff;
  head[13] = (sampleRate >>> 8) & 0xff;
  head[14] = (sampleRate >>> 16) & 0xff;
  head[15] = (sampleRate >>> 24) & 0xff;
  // output gain 0, mapping family 0
  return head;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException("렌더를 취소했어요.", "AbortError");
}

async function waitForQueue(encoder: { encodeQueueSize: number }, signal?: AbortSignal): Promise<void> {
  let guard = 0;
  while (encoder.encodeQueueSize > 6) {
    throwIfAborted(signal);
    await new Promise((resolve) => setTimeout(resolve, 4));
    guard += 1;
    if (guard > 2000) throw new Error("영상 인코더가 응답하지 않아요. 다시 시도해 주세요.");
  }
}

/** 효과음·BGM·내레이션을 OfflineAudioContext로 한 번에 렌더한다. */
async function renderMixedAudio(
  project: Project,
  settings: Settings,
  durationSec: number,
  narration: NarrationPlaybackItem[],
  OfflineCtor: typeof OfflineAudioContext,
): Promise<AudioBuffer | null> {
  const totalSamples = Math.max(1, Math.ceil(durationSec * AUDIO_SAMPLE_RATE));
  const ctx = new OfflineCtor(AUDIO_CHANNELS, totalSamples, AUDIO_SAMPLE_RATE);
  const comp = createEffectCompressor(ctx, ctx.destination);
  const volume = settings.volume;
  if (project.soundEnabled) {
    for (const fx of project.effects) {
      scheduleEffect(fx.kind, ctx, comp, Math.max(0.01, fx.timeSec), volume);
    }
    if (project.bgm !== "none") {
      scheduleBgm(ctx, comp, project.bgm, 0, 0, durationSec, { volume });
    }
  }
  if (narration.length > 0) {
    scheduleNarration(ctx, comp, narration, 0, 0, durationSec, { volume });
  }
  return ctx.startRendering();
}

async function encodeAudioBlocks(
  audioBuffer: AudioBuffer,
  AudioEncoderClass: AudioEncoderCtor,
  AudioDataClass: typeof AudioData,
  signal?: AbortSignal,
): Promise<{ blocks: WebmBlock[]; codecPrivate: Uint8Array }> {
  const blocks: WebmBlock[] = [];
  let codecPrivate: Uint8Array | null = null;
  let failure: Error | null = null;
  const encoder = new AudioEncoderClass({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      blocks.push({ track: 2, timestampMs: chunk.timestamp / 1000, keyframe: false, data });
      const description = meta?.decoderConfig?.description;
      if (!codecPrivate && description) {
        if (description instanceof ArrayBuffer) codecPrivate = new Uint8Array(description.slice(0));
        else if (ArrayBuffer.isView(description)) {
          codecPrivate = new Uint8Array(description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength));
        }
      }
    },
    error: (error) => {
      failure = error;
    },
  });
  encoder.configure({
    codec: "opus",
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS,
    bitrate: 128_000,
  });
  const channels: Float32Array[] = [];
  for (let c = 0; c < AUDIO_CHANNELS; c++) {
    channels.push(audioBuffer.numberOfChannels > c ? audioBuffer.getChannelData(c) : audioBuffer.getChannelData(0));
  }
  const totalSamples = audioBuffer.length;
  for (let offset = 0; offset < totalSamples; offset += AUDIO_FRAME_SAMPLES) {
    throwIfAborted(signal);
    if (failure) throw failure;
    const planar = new Float32Array(AUDIO_FRAME_SAMPLES * AUDIO_CHANNELS);
    for (let c = 0; c < AUDIO_CHANNELS; c++) {
      const src = channels[c];
      const available = Math.min(AUDIO_FRAME_SAMPLES, totalSamples - offset);
      planar.set(src.subarray(offset, offset + available), c * AUDIO_FRAME_SAMPLES);
      // 마지막 프레임의 남은 부분은 0으로 채운다. (이미 0 초기화)
    }
    const audioData = new AudioDataClass({
      format: "f32-planar",
      sampleRate: AUDIO_SAMPLE_RATE,
      numberOfFrames: AUDIO_FRAME_SAMPLES,
      numberOfChannels: AUDIO_CHANNELS,
      timestamp: Math.round((offset / AUDIO_SAMPLE_RATE) * 1_000_000),
      data: planar,
    });
    encoder.encode(audioData);
    audioData.close();
    if (encoder.encodeQueueSize > 24) await new Promise((resolve) => setTimeout(resolve, 2));
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  return { blocks, codecPrivate: codecPrivate ?? buildOpusHead(AUDIO_CHANNELS, AUDIO_SAMPLE_RATE) };
}

async function pickVideoCodec(
  VideoEncoderClass: VideoEncoderCtor,
  width: number,
  height: number,
  bitrate: number,
): Promise<{ codec: string; container: WebmVideoCodecId }> {
  const candidates: { codec: string; container: WebmVideoCodecId }[] = [
    { codec: "vp09.00.10.08", container: "V_VP9" },
    { codec: "vp8", container: "V_VP8" },
  ];
  for (const candidate of candidates) {
    try {
      const support = await VideoEncoderClass.isConfigSupported({
        codec: candidate.codec,
        width,
        height,
        bitrate,
        framerate: PRECISE_FPS,
      });
      if (support.supported) return candidate;
    } catch {
      // 다음 후보 시도
    }
  }
  throw new Error("이 브라우저에서는 정밀 렌더용 영상 인코더(VP9/VP8)를 쓸 수 없어요.");
}

/**
 * 프레임을 한 장씩 정확히 30fps로 렌더해 WebM(VP9/VP8 + Opus)으로 만든다.
 * 실시간 녹화와 달리 탭을 바꾸거나 기기가 느려도 프레임이 빠지지 않는다.
 */
export async function renderPreciseVideo(opts: PreciseRenderOptions): Promise<PreciseRenderResult> {
  const api = getApi();
  if (!api.VideoEncoder || !api.AudioEncoder || !api.VideoFrame || !api.AudioData || !api.OfflineAudioContext) {
    throw new Error("이 브라우저에서는 정밀 렌더를 지원하지 않아요.");
  }
  const { project, settings, aspect, quality } = opts;
  const { width, height } = EXPORT_SIZES[aspect];
  const duration = project.durationSec;
  const frameCount = Math.max(1, Math.round(duration * PRECISE_FPS));
  const bitrate = RECORDING_BITRATES[quality];
  const signal = opts.signal;

  throwIfAborted(signal);
  const { codec, container } = await pickVideoCodec(api.VideoEncoder, width, height, bitrate);

  // 1. 오디오: 효과음·BGM·내레이션을 오프라인으로 섞고 Opus로 인코딩
  const narration = opts.narration ?? [];
  const hasEffects = project.soundEnabled && (project.effects.length > 0 || project.bgm !== "none");
  const hasAudio = hasEffects || narration.length > 0;
  let audioBlocks: WebmBlock[] = [];
  let audioCodecPrivate: Uint8Array | null = null;
  if (hasAudio) {
    const mixed = await renderMixedAudio(project, settings, duration, narration, api.OfflineAudioContext);
    if (mixed) {
      const encoded = await encodeAudioBlocks(mixed, api.AudioEncoder, api.AudioData, signal);
      audioBlocks = encoded.blocks;
      audioCodecPrivate = encoded.codecPrivate;
    }
  }

  // 2. 영상: 무대 1280×720으로 그린 뒤 출력 비율에 맞춰 합성하고 한 프레임씩 인코딩
  const stageCanvas = document.createElement("canvas");
  stageCanvas.width = 1280;
  stageCanvas.height = 720;
  const stageCtx = stageCanvas.getContext("2d");
  if (!stageCtx) throw new Error("무대 캔버스를 만들지 못했어요.");
  let exportCanvas: HTMLCanvasElement = stageCanvas;
  let exportCtx: CanvasRenderingContext2D = stageCtx;
  if (aspect === "portrait") {
    exportCanvas = document.createElement("canvas");
    exportCanvas.width = width;
    exportCanvas.height = height;
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) throw new Error("출력 캔버스를 만들지 못했어요.");
    exportCtx = ctx;
  }

  const videoBlocks: WebmBlock[] = [];
  let failure: Error | null = null;
  const videoEncoder = new api.VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      videoBlocks.push({ track: 1, timestampMs: chunk.timestamp / 1000, keyframe: chunk.type === "key", data });
    },
    error: (error) => {
      failure = error;
    },
  });
  videoEncoder.configure({
    codec,
    width,
    height,
    bitrate,
    framerate: PRECISE_FPS,
    latencyMode: "quality",
  });

  const frameDurationUs = Math.round(1_000_000 / PRECISE_FPS);
  try {
    for (let i = 0; i < frameCount; i++) {
      throwIfAborted(signal);
      if (failure) throw failure;
      const t = i / PRECISE_FPS;
      renderFrame(project, t, stageCtx, {
        edit: false,
        subtitleStyle: settings.subtitleStyle,
        subtitleBgOpacity: settings.subtitleBgOpacity,
        subtitleOutline: settings.subtitleOutline,
      });
      if (aspect === "portrait") {
        composeFramedStage(exportCtx, stageCanvas, width, height, aspect);
      }
      const frame = new api.VideoFrame(exportCanvas, {
        timestamp: Math.round(i * 1_000_000 / PRECISE_FPS),
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: i % (PRECISE_FPS * 2) === 0 });
      frame.close();
      opts.onProgress?.(i + 1, frameCount);
      await waitForQueue(videoEncoder, signal);
    }
    await videoEncoder.flush();
  } catch (error) {
    try {
      if (videoEncoder.state !== "closed") videoEncoder.close();
    } catch {
      // 이미 닫힘
    }
    throw error;
  } finally {
    try {
      if (videoEncoder.state !== "closed") videoEncoder.close();
    } catch {
      // 이미 닫힘
    }
  }
  if (failure) throw failure;
  if (videoBlocks.length === 0) throw new Error("영상 프레임을 인코딩하지 못했어요.");

  // 3. WebM으로 묶기
  const blocks: WebmBlock[] = [...videoBlocks, ...audioBlocks];
  const bytes = muxWebm(
    {
      width,
      height,
      videoCodec: container,
      frameDurationMs: 1000 / PRECISE_FPS,
      durationMs: duration * 1000,
      audio: hasAudio && audioCodecPrivate
        ? { codecPrivate: audioCodecPrivate, sampleRate: AUDIO_SAMPLE_RATE, channels: AUDIO_CHANNELS }
        : undefined,
    },
    blocks,
  );
  const buffer = new Uint8Array(bytes).buffer;
  return {
    blob: new Blob([buffer], { type: "video/webm" }),
    width,
    height,
    frameCount,
    fps: PRECISE_FPS,
    hasAudio: Boolean(hasAudio && audioCodecPrivate),
  };
}
