import { effectPlayer } from "../audio/effects";
import {
  MAX_NARRATION_SECONDS,
  MAX_PROJECT_NARRATION_SECONDS,
  narrationClipId,
  type NarrationPlaybackItem,
} from "../audio/narration";
import { clamp } from "../domain/math";
import { deleteNarration, listNarration, putNarration } from "../storage/idb";
import type { NarrationClip, SubtitleCue } from "../domain/types";

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export function isNarrationRecordingSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

function pickAudioMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // 다음 후보
    }
  }
  return "";
}

export function narrationErrorMessage(error: unknown): string {
  const name = (error as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") {
    return "마이크 권한이 필요해요. 브라우저 주소창의 마이크 권한을 허용한 뒤 다시 눌러 주세요.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "이 기기에서 마이크를 찾지 못했어요. 마이크를 연결한 뒤 다시 시도해 주세요.";
  }
  if (name === "NotReadableError") {
    return "다른 앱이 마이크를 쓰고 있어요. 그 앱을 닫고 다시 시도해 주세요.";
  }
  return "마이크를 켜지 못했어요. 권한과 연결을 확인한 뒤 다시 시도해 주세요.";
}

/**
 * 자막(장면)별 사전 녹음 내레이션 관리자.
 * - IndexedDB에 클립을 저장하고 Web Audio 버퍼로 미리 디코딩해 재생·녹화·정밀 렌더에 바로 쓴다.
 * - 녹음은 버튼 클릭 안에서만 마이크 권한을 요청하고, 최대 20초에 자동 종료하며, 끝나면 트랙을 정지한다.
 */
export class NarrationManager {
  readonly projectId: string;
  private clips = new Map<string, NarrationClip>();
  private buffers = new Map<string, AudioBuffer>();
  private listeners = new Set<() => void>();
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private recordedChunks: Blob[] = [];
  private recordingCueId: string | null = null;
  private recordStartedAt = 0;
  private recordTimer = 0;
  private stopPromise: Promise<void> | null = null;
  private disposed = false;
  lastError: string | null = null;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** 저장된 클립을 불러오고 재생 준비를 위해 버퍼를 디코딩한다. */
  async init(): Promise<void> {
    try {
      const rows = await listNarration(this.projectId);
      if (this.disposed) return;
      for (const clip of rows) this.clips.set(clip.cueId, clip);
      this.emit();
      await Promise.all(rows.map((clip) => this.decodeClip(clip)));
      if (!this.disposed) this.emit();
    } catch {
      // 내레이션을 못 불러와도 나머지 편집 기능은 정상 동작한다.
    }
  }

  private async decodeClip(clip: NarrationClip): Promise<void> {
    if (this.buffers.has(clip.cueId)) return;
    const buffer = await effectPlayer.decodeAudioBlob(clip.blob);
    if (buffer && !this.disposed) {
      this.buffers.set(clip.cueId, buffer);
      this.emit();
    }
  }

  getClip(cueId: string): NarrationClip | undefined {
    return this.clips.get(cueId);
  }

  isRecording(cueId: string): boolean {
    return this.recordingCueId === cueId;
  }

  get recordingCue(): string | null {
    return this.recordingCueId;
  }

  get recordingElapsedSec(): number {
    if (!this.recordingCueId) return 0;
    return clamp((performance.now() - this.recordStartedAt) / 1000, 0, MAX_NARRATION_SECONDS);
  }

  totalDurationSec(): number {
    let total = 0;
    for (const clip of this.clips.values()) total += clip.durationSec;
    return total;
  }

  /** 자막 목록에 맞춰 재생·녹화·정밀 렌더에 넘길 내레이션 항목을 만든다. */
  playbackItems(cues: SubtitleCue[]): NarrationPlaybackItem[] {
    const items: NarrationPlaybackItem[] = [];
    for (const cue of cues) {
      const buffer = this.buffers.get(cue.id);
      if (buffer) items.push({ startSec: cue.startSec, buffer });
    }
    return items;
  }

  /** 녹음 시작: 마이크 권한 요청 → MediaRecorder 시작 → 최대 20초 자동 종료 */
  async startRecording(cueId: string): Promise<boolean> {
    if (this.recordingCueId) this.cancelRecording();
    this.lastError = null;
    if (!isNarrationRecordingSupported()) {
      this.lastError = "이 브라우저에서는 내레이션을 녹음할 수 없어요. (MediaRecorder·마이크 필요)";
      this.emit();
      return false;
    }
    const existingTotal = this.totalDurationSec() - (this.clips.get(cueId)?.durationSec ?? 0);
    if (existingTotal >= MAX_PROJECT_NARRATION_SECONDS) {
      this.lastError = `이 공연의 내레이션은 모두 ${MAX_PROJECT_NARRATION_SECONDS}초까지 녹음할 수 있어요. 쓰지 않는 내레이션을 지운 뒤 다시 시도해 주세요.`;
      this.emit();
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.disposed || this.recordingCueId) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }
      this.stream = stream;
      const mime = pickAudioMime();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      this.recorder = recorder;
      this.recordedChunks = [];
      this.recordingCueId = cueId;
      this.recordStartedAt = performance.now();
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) this.recordedChunks.push(event.data);
      };
      recorder.start();
      this.recordTimer = window.setTimeout(() => {
        if (this.recordingCueId === cueId) void this.stopRecording();
      }, MAX_NARRATION_SECONDS * 1000);
      this.emit();
      return true;
    } catch (error) {
      this.releaseStream();
      this.lastError = narrationErrorMessage(error);
      this.emit();
      return false;
    }
  }

  private releaseStream(): void {
    window.clearTimeout(this.recordTimer);
    this.recordTimer = 0;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // 이미 멈춘 트랙
        }
      }
      this.stream = null;
    }
  }

  /** 녹음을 멈추고 클립을 저장한다. (최소 0.15초 이상이어야 저장) */
  async stopRecording(): Promise<void> {
    const recorder = this.recorder;
    const cueId = this.recordingCueId;
    if (!recorder || !cueId) return;
    if (this.stopPromise) return this.stopPromise;
    const elapsed = clamp((performance.now() - this.recordStartedAt) / 1000, 0, MAX_NARRATION_SECONDS);
    const mime = recorder.mimeType || "audio/webm";
    this.stopPromise = new Promise<void>((resolve) => {
      let settled = false;
      const finish = async () => {
        if (settled) return;
        settled = true;
        this.recorder = null;
        this.recordingCueId = null;
        this.releaseStream();
        const chunks = this.recordedChunks;
        this.recordedChunks = [];
        const blob = new Blob(chunks, { type: mime });
        if (elapsed < 0.15 || blob.size === 0) {
          this.lastError = "녹음이 너무 짧아요. 버튼을 누르고 잠시 말한 뒤 멈춰 주세요.";
          this.stopPromise = null;
          this.emit();
          resolve();
          return;
        }
        const durationSec = Math.round(Math.max(0.15, elapsed) * 100) / 100;
        const clip: NarrationClip = {
          id: narrationClipId(this.projectId, cueId),
          projectId: this.projectId,
          cueId,
          blob,
          mime,
          durationSec,
          createdAt: Date.now(),
        };
        try {
          // 기존 클립 버퍼를 새로 디코딩하기 위해 비운다.
          this.buffers.delete(cueId);
          await putNarration(clip);
          this.clips.set(cueId, clip);
          await this.decodeClip(clip);
          this.lastError = null;
        } catch {
          this.lastError = "녹음은 됐지만 저장하지 못했어요. 기기 저장 공간을 확인한 뒤 다시 시도해 주세요.";
        }
        this.stopPromise = null;
        this.emit();
        resolve();
      };
      recorder.onstop = () => {
        void finish();
      };
      try {
        recorder.stop();
      } catch {
        void finish();
      }
    });
    return this.stopPromise;
  }

  /** 녹음을 취소하고 버린다. */
  cancelRecording(): void {
    const recorder = this.recorder;
    this.recorder = null;
    this.recordingCueId = null;
    this.recordedChunks = [];
    if (recorder) {
      recorder.onstop = null;
      try {
        if (recorder.state !== "inactive") recorder.stop();
      } catch {
        // 이미 멈춤
      }
    }
    this.releaseStream();
    this.emit();
  }

  /** 미리듣기: 디코딩된 버퍼를 재생한다. (아직이면 디코딩 후 재생) */
  async preview(cueId: string, volume: number): Promise<boolean> {
    const clip = this.clips.get(cueId);
    if (!clip) return false;
    if (!this.buffers.has(cueId)) await this.decodeClip(clip);
    const buffer = this.buffers.get(cueId);
    if (!buffer) {
      this.lastError = "녹음 파일을 재생하지 못했어요. 브라우저가 이 형식을 지원하지 않을 수 있어요.";
      this.emit();
      return false;
    }
    return effectPlayer.previewBuffer(buffer, volume);
  }

  async deleteClip(cueId: string): Promise<void> {
    if (this.recordingCueId === cueId) this.cancelRecording();
    this.clips.delete(cueId);
    this.buffers.delete(cueId);
    try {
      await deleteNarration(narrationClipId(this.projectId, cueId));
    } catch {
      // 저장소를 못 지워도 화면에서는 지운다.
    }
    this.emit();
  }

  /** 전체 백업용: 현재 프로젝트의 클립 목록 */
  allClips(): NarrationClip[] {
    return [...this.clips.values()];
  }

  destroy(): void {
    this.disposed = true;
    this.cancelRecording();
    this.listeners.clear();
  }
}
