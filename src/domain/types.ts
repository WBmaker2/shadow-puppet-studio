/** 그림자 인형극 스튜디오 공용 데이터 모델 */

export const STAGE_W = 960;
export const STAGE_H = 540;
export const STAGE_CENTER_X = 480;
export const STAGE_FLOOR_Y = 462;
export const EXPORT_W = 1280;
export const EXPORT_H = 720;

export const MAX_PARTS = 24;
export const MAX_STAGE_PUPPETS = 5;
export const MAX_KEYFRAMES = 12;
export const MAX_SUBTITLES = 6;
export const MAX_EFFECTS = 12;
export const MAX_PROPS = 12;
export const MAX_PROJECTS = 10;
export const MAX_SAVED_PUPPETS = 20;
export const MIN_DURATION = 5;
export const MAX_DURATION = 30;
export const MAX_JSON_BYTES = 1_000_000;
export const MAX_SUBTITLE_CHARS = 60;
export const MAX_SPEAKER_CHARS = 12;
export const MAX_TITLE_CHARS = 30;
export const MAX_PUPPET_NAME_CHARS = 20;
export const MAX_PART_NAME_CHARS = 12;

export type MotifKind =
  | "hat"
  | "ear"
  | "wing"
  | "tail"
  | "crown"
  | "sword"
  | "staff"
  | "boat";

export type PartShape =
  | { kind: "circle"; radius: number }
  | { kind: "ellipse"; rx: number; ry: number }
  | { kind: "rect"; w: number; h: number; radius: number }
  | { kind: "capsule"; w: number; h: number }
  | { kind: "triangle"; w: number; h: number }
  | { kind: "line"; x2: number; y2: number; thickness: number }
  | { kind: "motif"; motif: MotifKind; size: number };

export type PartTone = "ink" | "deep" | "soft";

export type Part = {
  id: string;
  name: string;
  parentId: string | null;
  pivot: { x: number; y: number };
  angleDeg: number;
  shape: PartShape;
  tone: PartTone;
  /** 파츠 자체의 좌우 반전(대칭 복제·날개 등에 사용) */
  flipX?: boolean;
};

export type PuppetRoot = {
  x: number;
  y: number;
  scale: number;
  flipX: boolean;
};

export type Puppet = {
  id: string;
  name: string;
  parts: Part[];
  root: PuppetRoot;
};

export type PoseRoot = PuppetRoot;

export type PoseValue = {
  angles: Record<string, number>;
  root: PoseRoot;
  opacity: number;
};

export type Easing = "easeInOut" | "linear";

export type Keyframe = {
  id: string;
  timeSec: number;
  easing: Easing;
  pose: PoseValue;
};

export type PuppetTrack = {
  puppetId: string;
  keyframes: Keyframe[];
};

export type BackgroundTone = "warm" | "moon" | "sunset" | "forest" | "snow";

/** 오프닝 연출: 없음 / 타이틀 카드 / 커튼 열기 */
export type IntroKind = "none" | "title" | "curtain";
/** 엔딩 연출: 없음 / 커튼 닫기 */
export type OutroKind = "none" | "curtain";
/** 합성 배경 음악 */
export type BgmKind = "none" | "calm" | "playful" | "mystery";
/** 무대 카메라 프레이밍 (설계 좌표 기준) */
export type CameraSetting = { zoom: number; x: number; y: number };

export const CAMERA_MIN_ZOOM = 1;
export const CAMERA_MAX_ZOOM = 1.8;

export const INTRO_LABELS: Record<IntroKind, string> = {
  none: "없음",
  title: "타이틀 카드",
  curtain: "커튼 열기",
};

export const OUTRO_LABELS: Record<OutroKind, string> = {
  none: "없음",
  curtain: "커튼 닫기",
};

export const BGM_LABELS: Record<BgmKind, string> = {
  none: "없음",
  calm: "잔잔한 달빛",
  playful: "발랄한 장단",
  mystery: "신비로운 별빛",
};

export const INTRO_KINDS: IntroKind[] = ["none", "title", "curtain"];
export const OUTRO_KINDS: OutroKind[] = ["none", "curtain"];
export const BGM_KINDS: BgmKind[] = ["none", "calm", "playful", "mystery"];

export type PropKind =
  | "tree"
  | "house"
  | "moon"
  | "sun"
  | "cloud"
  | "grass"
  | "boat"
  | "mountain";

export type EffectKind = "drum" | "bell" | "wind" | "rain" | "bird";

export type Prop = {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  scale: number;
  flipX: boolean;
  layer: number;
};

export type EffectEvent = {
  id: string;
  timeSec: number;
  kind: EffectKind;
};

export type SubtitleCue = {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  position: "bottom" | "top";
  speaker?: string;
};

export type Project = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationSec: number;
  background: BackgroundTone;
  props: Prop[];
  puppets: Puppet[];
  tracks: PuppetTrack[];
  subtitles: SubtitleCue[];
  effects: EffectEvent[];
  soundEnabled: boolean;
  /** 연출(오프닝·엔딩·페이드·BGM·카메라) — v2에서 추가 */
  intro: IntroKind;
  outro: OutroKind;
  fadeEdges: boolean;
  bgm: BgmKind;
  camera: CameraSetting;
  version: 2;
};

export type ProjectExport = Project & { format: "shadow-puppet" };

export type SubtitleStyle = "basic" | "large";
export type SubtitleOutline = "normal" | "strong";
export type RecordingQuality = "standard" | "high";
export type PlaybackRate = 0.5 | 1;
export type ExportAspect = "landscape" | "portrait";

export const RECORDING_BITRATES: Record<RecordingQuality, number> = {
  standard: 3_000_000,
  high: 5_000_000,
};

export const RECORDING_QUALITY_LABELS: Record<RecordingQuality, string> = {
  standard: "표준 (3 Mbps · 작은 파일)",
  high: "고화질 (5 Mbps · 선명한 화면)",
};

export type Settings = {
  volume: number;
  defaultSoundEnabled: boolean;
  lastProjectId: string | null;
  subtitleStyle: SubtitleStyle;
  subtitleBgOpacity: number;
  showOnionSkin: boolean;
  recordingQuality: RecordingQuality;
  onboardingSeen: boolean;
  playbackRate: PlaybackRate;
  /** 마지막 전체 백업 시각 (기기 전용) */
  lastBackupAt: number | null;
  highContrast: boolean;
  largeText: boolean;
  subtitleOutline: SubtitleOutline;
  bilingual: boolean;
};

export type OnionSkin = {
  puppetId: string;
  pose: PoseValue;
  alpha: number;
};

/** 자막(장면)에 미리 녹음해 둔 내레이션 클립. 이 기기의 IndexedDB에만 저장된다. */
export type NarrationClip = {
  /** "projectId:cueId" */
  id: string;
  projectId: string;
  cueId: string;
  blob: Blob;
  mime: string;
  durationSec: number;
  createdAt: number;
};

/** 동작 프리셋 종류 */
export type MotionPresetId = "greet" | "wave" | "nod" | "walk" | "flap" | "jump";

export type SnapGuides = {
  vertical?: number | null;
  horizontal?: number | null;
};

/** 2D 아핀 변환: x' = a·x + c·y + e, y' = b·x + d·y + f */
export type WorldTransform = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

export type RenderOptions = {
  /** true면 선택 외곽선·관절 핸들을 그린다. 미리보기·녹화·내보내기에서는 false */
  edit: boolean;
  livePoses?: Record<string, PoseValue>;
  selectedPuppetId?: string | null;
  selectedPartId?: string | null;
  /** 함께 선택한 인형(외곽선을 함께 표시) */
  selectedPuppetIds?: string[];
  selectedPropId?: string | null;
  /** 온전 스킨: 이전·다음 키프레임 포즈를 반투명 실루엣으로 합성 */
  onionSkins?: OnionSkin[];
  /** 드래그 중 중앙선·바닥선 스냅 안내선 */
  guides?: SnapGuides | null;
  showTitle?: boolean;
  subtitleStyle?: SubtitleStyle;
  subtitleBgOpacity?: number;
  subtitleOutline?: SubtitleOutline;
  hideSubtitles?: boolean;
  /** 연출 오버레이(커튼·타이틀·페이드)를 끄고 장면만 그린다 (포스터·썸네일용) */
  hideDirection?: boolean;
};

export const SILHOUETTE_TONES: Record<PartTone, string> = {
  ink: "#17121f",
  deep: "#2a1f33",
  soft: "#3b2b45",
};

export const TONE_LABELS: Record<PartTone, string> = {
  ink: "먹빛 (가장 진함)",
  deep: "자줏빛 (중간)",
  soft: "연자줏빛 (옅음)",
};

export const BACKGROUND_LABELS: Record<BackgroundTone, string> = {
  warm: "따뜻한 노랑",
  moon: "달빛 파랑",
  sunset: "노을 주황",
  forest: "초록 숲",
  snow: "겨울 눈빛",
};

export const PROP_LABELS: Record<PropKind, string> = {
  tree: "나무",
  house: "집",
  moon: "달",
  sun: "해",
  cloud: "구름",
  grass: "풀",
  boat: "배",
  mountain: "산",
};

export const EFFECT_LABELS: Record<EffectKind, string> = {
  drum: "북",
  bell: "종",
  wind: "바람",
  rain: "빗소리",
  bird: "새소리",
};

export const MOTIF_LABELS: Record<MotifKind, string> = {
  hat: "모자",
  ear: "귀",
  wing: "날개",
  tail: "꼬리",
  crown: "왕관",
  sword: "검",
  staff: "지팡이",
  boat: "배",
};

export const PROP_KINDS: PropKind[] = [
  "tree",
  "house",
  "moon",
  "sun",
  "cloud",
  "grass",
  "boat",
  "mountain",
];

export const EFFECT_KINDS: EffectKind[] = ["drum", "bell", "wind", "rain", "bird"];
export const MOTIF_KINDS: MotifKind[] = [
  "hat",
  "ear",
  "wing",
  "tail",
  "crown",
  "sword",
  "staff",
  "boat",
];
export const BACKGROUND_TONES: BackgroundTone[] = ["warm", "moon", "sunset", "forest", "snow"];
