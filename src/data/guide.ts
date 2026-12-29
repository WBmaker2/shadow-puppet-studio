export type GuideStep = {
  minutes: number;
  stage: string;
  activity: string;
  tip: string;
};

export const CLASS_GUIDE = {
  title: "교사용 수업 가이드",
  lead: "40분 한 차시로 스토리보드부터 그림자 인형극 한 편의 녹화·감상까지 완성합니다. 계정과 서버가 없어 모든 결과물은 학생의 기기에만 남습니다.",
  objectives: [
    "장면을 네 칸으로 나누어 시작·갈등·절정·마무리가 있는 짧은 이야기를 만든다.",
    "도형 파츠를 이어 인형을 조립하고, 관절의 회전을 이용해 인물의 감정과 움직임을 표현한다.",
    "키프레임 사이의 보간을 이해하고, 자막·효과음으로 장면의 분위기를 살린다.",
    "친구의 공연을 보고 좋은 점과 더 발전시킬 점을 구체적으로 말한다.",
  ],
  materials: [
    "학생당 태블릿·노트북 1대(최신 Chrome, Edge, Safari, Firefox)",
    "스토리보드 4칸 인쇄지와 연필(아래 ‘스토리보드 인쇄’ 버튼으로 출력)",
    "선택: 가위·종이 핀·인쇄한 종이 도안(아래 ‘종이 도안 인쇄·PDF 저장’ 버튼)",
    "선택: 내레이션 녹음용 마이크(내장 마이크 사용 가능)",
  ],
  flow: [
    {
      minutes: 5,
      stage: "스토리보드",
      activity: "4칸 종이에 장면을 나누고, 각 칸에 ‘누가·무엇을·어떤 자막’을 적는다. 인형은 1~2개, 공연은 15초 안팎으로 정한다.",
      tip: "“한 장면을 끝까지 보여 주기”를 목표로 대사를 세 문장 이내로 줄이게 한다.",
    },
    {
      minutes: 8,
      stage: "인형 조립",
      activity: "템플릿을 복사하거나 새 공연에서 인형 빌더를 연다. 기본 도형·소품 부품을 붙이고 관절 위치와 크기를 조절하며 무대에 배치한다.",
      tip: "관절 핀의 기본 위치는 선 끝·도형 위쪽이다. 관절 위치 X/Y 숫자로 미세 조정할 수 있다.",
    },
    {
      minutes: 7,
      stage: "포즈 연습",
      activity: "0초에 시작 포즈를 만들고 K로 저장한 뒤, 다른 시각으로 옮겨 두 번째·세 번째 포즈를 저장한다. 중간 시각으로 이동해 자동 보간을 확인한다.",
      tip: "키프레임은 인형별 12개까지다. 큰 움직임은 0.5~1초 간격, 작은 움직임은 0.2~0.3초 간격이 보기 좋다.",
    },
    {
      minutes: 12,
      stage: "자막·효과음·녹화",
      activity: "자막을 넣고, 현재 시각에 효과음을 배치한다. ▶ 공연 재생으로 확인한 뒤 영상 녹화를 눌러 3·2·1 카운트다운 후 1배속으로 녹화한다. 필요하면 마이크 내레이션을 켠다.",
      tip: "녹화 중에는 탭을 바꾸지 않는다. 탭을 바꾸면 녹화가 중지된다. 포스터 PNG와 프로젝트 JSON도 함께 내려받아 둔다.",
    },
    {
      minutes: 8,
      stage: "감상·나눔",
      activity: "모둠별로 영상을 상영하고, ‘인상 깊은 포즈·자막·소리’를 한 가지씩 말한다. 짝과 프로젝트 JSON을 주고받아 이어서 만들 수 있다.",
      tip: "공연 제목·자막에 친구 이름이나 학교 이름 같은 개인정보를 쓰지 않도록 미리 안내한다.",
    },
  ] satisfies GuideStep[],
  questions: [
    "인형의 어떤 관절 움직임이 인물의 기분을 가장 잘 보여 주었나요?",
    "자막과 효과음은 장면의 분위기를 어떻게 바꾸었나요?",
    "키프레임 사이를 천천히 움직이게 하려면 어떤 보간 방식을 골라야 할까요?",
    "다음 공연에서 더 키우고 싶은 점은 무엇인가요?",
  ],
  safety: [
    "마이크는 영상 녹화에서 ‘내레이션 마이크 사용’을 켰을 때만 권한을 요청하며, 녹화가 끝나면 바로 꺼집니다.",
    "공연 제목·자막·화자에는 이름, 학교, 연락처 같은 개인정보를 적지 않습니다.",
    "녹화 영상·포스터·프로젝트 파일은 기기에서만 만들어지고 서버로 전송되지 않습니다.",
  ],
  totalMinutes: 40,
} as const;

export type LessonPack = {
  id: string;
  subject: "국어" | "미술" | "음악" | "연극·창체";
  grade: string;
  title: string;
  summary: string;
  objectives: string[];
  flow: GuideStep[];
  assessment: string;
  /** 2022 개정 교육과정 연계 성취기준 (초등) — 연극·창체는 자율 편성 안내 */
  standards: { code: string; text: string }[];
  standardsNote?: string;
  /** 이 수업에 맞춰 바로 시작해 볼 추천 템플릿 */
  templateId: "sun-moon" | "simcheong-sea" | "brave-bird" | "cat-lantern" | "star-dragon" | "autumn-picnic";
  followAlong: string;
};

/** 학년·교과별 40분 수업 팩 4종 */
export const LESSON_PACKS: LessonPack[] = [
  {
    id: "korean",
    subject: "국어",
    grade: "초등 3~4학년",
    title: "인물의 마음을 관절로 표현하기",
    summary: "인물이 겪는 일과 마음을 네 장면으로 나누고, 인형의 자세와 움직임으로 감정을 드러냅니다.",
    objectives: [
      "사건의 처음·문제·절정·해결을 네 장면으로 정리한다.",
      "관절 각도와 움직임의 빠르기를 바꾸어 인물의 마음을 표현한다.",
      "자막과 대사를 짧고 분명하게 써서 장면을 이어 준다.",
    ],
    flow: [
      { minutes: 6, stage: "이야기 나누기", activity: "인물이 겪은 일을 네 칸으로 나누고, 장면마다 인물의 기분을 한 단어로 적는다.", tip: "기분 낱말을 몸짓·자세와 연결해 말하게 한다." },
      { minutes: 8, stage: "인형 고르기", activity: "템플릿에서 인형을 고르거나 빌더에서 표정 대신 자세로 마음을 보여 줄 인형을 만든다.", tip: "팔·고개·허리 관절 세 곳이면 충분하다." },
      { minutes: 9, stage: "마음 포즈", activity: "기쁨·걱정·결심 장면의 포즈를 만들고 K로 저장한다. 선형과 부드러운 보간의 차이를 비교한다.", tip: "빠른 변화는 선형, 천천히 번지는 마음은 부드럽게." },
      { minutes: 10, stage: "자막·효과·녹화", activity: "인물의 말과 나레이션을 넣고 효과음을 고른 뒤 10~15초 공연을 녹화한다.", tip: "자막은 60자 이내, 장면마다 한 문장." },
      { minutes: 7, stage: "감상", activity: "친구의 공연에서 마음이 잘 드러난 포즈를 찾아 말해 준다.", tip: "“어떤 관절 움직임이 그 마음을 보여 주었나요?”" },
    ],
    assessment: "포즈·자막·효과음이 인물의 마음 변화를 얼마나 잘 드러내는지 루브릭의 ‘이야기 구성·관절 움직임’ 기준으로 본다.",
    standards: [
      { code: "4국05-01", text: "인물과 이야기의 흐름을 중심으로 작품을 감상한다." },
      { code: "4국01-03", text: "상황에 적절한 준언어·비언어적 표현을 활용하여 듣고 말한다." },
    ],
    templateId: "sun-moon",
    followAlong: "‘해와 달’ 템플릿에서 토끼가 달님에게 인사하는 장면의 팔·고개 관절을 바꾸어 기쁨과 아쉬움을 비교해 보세요.",
  },
  {
    id: "art",
    subject: "미술",
    grade: "초등 5~6학년",
    title: "빛과 실루엣으로 만드는 종이 극장",
    summary: "도형을 이어 실루엣 인형을 조립하고, 빛나는 막과 소품으로 깊이 있는 무대를 꾸밉니다.",
    objectives: [
      "기본 도형과 소품 부품을 조합해 주제에 맞는 실루엣 인형을 만든다.",
      "배경 톤·소품 레이어·크기를 조절해 앞뒤 깊이를 표현한다.",
      "실루엣과 막의 명도 대비가 잘 드러나는 장면을 완성한다.",
    ],
    flow: [
      { minutes: 5, stage: "실루엣 관찰", activity: "그림자 인형의 특징(단순한 윤곽, 이어진 관절, 앞뒤 겹침)을 살펴보고 장면을 구상한다.", tip: "세부 묘사보다 큰 형태와 자세에 집중한다." },
      { minutes: 12, stage: "인형 조립", activity: "인형 빌더에서 파츠를 붙이고 관절 위치·치수·톤을 조절한다. 좌우 대칭 복제로 팔·날개를 만든다.", tip: "파츠는 8~14개가 보기 좋다." },
      { minutes: 9, stage: "무대 연출", activity: "무대 세트를 고르거나 배경 톤·소품 8종을 배치하고 레이어와 크기로 원근을 만든다.", tip: "뒤쪽 소품은 작고 흐리게, 앞쪽은 크게." },
      { minutes: 8, stage: "포즈와 포스터", activity: "대표 포즈 두세 개를 키프레임으로 저장하고, 포스터 PNG로 장면을 남긴다.", tip: "포스터 제목 배지와 자막 위치를 확인한다." },
      { minutes: 6, stage: "갤러리 감상", activity: "포스터와 짧은 공연을 돌아가며 보고, 실루엣·여백·겹침이 만든 느낌을 나눈다.", tip: "잘된 점과 한 가지 제안을 함께 말한다." },
    ],
    assessment: "인형의 조형성과 무대의 깊이, 실루엣 가독성을 루브릭의 ‘인형 조형·움직임’ 기준으로 평가한다.",
    standards: [
      { code: "6미02-01", text: "다양한 방법으로 아이디어를 연결하여 확장된 표현 주제로 발전시킬 수 있다." },
      { code: "6미02-03", text: "조형 요소의 어울림을 통해 조형 원리를 이해하고 주제 표현에 연결할 수 있다." },
    ],
    templateId: "cat-lantern",
    followAlong: "‘고양이와 등불’ 템플릿에서 소품 탭의 무대 세트(달빛 숲·별빛 성)를 바꾸어 빛과 그림자의 분위기를 비교해 보세요.",
  },
  {
    id: "music",
    subject: "음악",
    grade: "초등 4~6학년",
    title: "합성 효과음으로 장면의 분위기 만들기",
    summary: "북·종·바람·빗소리·새소리를 장면에 배치하고, 소리의 세기와 시각이 분위기에 주는 영향을 탐색합니다.",
    objectives: [
      "효과음의 음색과 길이를 듣고 장면에 어울리는 소리를 고른다.",
      "소리가 시작되는 시각과 음량을 조절해 사건의 분위기를 만든다.",
      "무음·효과음·내레이션의 조합을 비교하며 듣기 경험을 넓힌다.",
    ],
    flow: [
      { minutes: 5, stage: "소리 탐색", activity: "효과음 5종을 미리듣고 각 소리가 떠올리게 하는 장면을 말한다.", tip: "소리의 높낮이·길이·느낌을 낱말로 표현한다." },
      { minutes: 8, stage: "장면 연결", activity: "짧은 이야기나 템플릿을 고르고, 장면마다 어울리는 효과음을 하나씩 정한다.", tip: "효과음은 최대 12개, 장면당 1~2개가 적당하다." },
      { minutes: 12, stage: "소리 배치", activity: "타임라인에서 효과음 시각을 옮기고 음량을 조절한다. 무음과 켜기를 번갈아 들으며 차이를 비교한다.", tip: "사건이 일어나는 순간보다 살짝 앞이나 같은 시각에 둔다." },
      { minutes: 10, stage: "녹화·내레이션", activity: "효과음 포함으로 녹화하고, 선택적으로 마이크 내레이션을 더한다.", tip: "녹화 중에는 탭을 바꾸지 않는다." },
      { minutes: 5, stage: "소리 감상", activity: "효과음이 장면의 분위기를 어떻게 바꾸었는지 말한다.", tip: "같은 장면에 다른 효과음을 넣었을 때의 느낌을 비교한다." },
    ],
    assessment: "효과음 선택의 적절성, 시각·음량 조절, 무음과 소리의 대비를 루브릭의 ‘자막·효과음’ 기준으로 본다.",
    standards: [
      { code: "6음01-03", text: "소리의 어울림을 생각하며 다양한 방법으로 함께 표현한다." },
      { code: "6음03-01", text: "느낌과 아이디어를 떠올려 여러 매체나 방법으로 자신감 있게 표현한다." },
    ],
    templateId: "brave-bird",
    followAlong: "‘용감한 작은 새’ 템플릿에서 연출 탭의 배경 음악을 바꾸고, 같은 장면에 효과음을 달리 배치해 느낌을 비교해 보세요.",
  },
  {
    id: "theatre",
    subject: "연극·창체",
    grade: "중·고등학교",
    title: "모둠 그림자 인형극 만들기",
    summary: "모둠이 역할을 나누어 대본·인형·연출·소리를 협업으로 완성하고, 프로젝트 JSON으로 이어서 작업합니다.",
    objectives: [
      "모둠원이 역할을 나누어 제작 일정을 계획하고 수행한다.",
      "장면의 긴장과 해소를 키프레임·보간·자막으로 설계한다.",
      "프로젝트 파일을 주고받으며 협업 과정을 성찰한다.",
    ],
    flow: [
      { minutes: 5, stage: "역할·구상", activity: "연출·인형·소리·자막 역할을 나누고 네 장면의 핵심 사건을 정한다.", tip: "한 장면에 한 사건만 담는다." },
      { minutes: 9, stage: "인형·무대", activity: "각자 인형을 조립하고 무대 세트와 소품을 배치한 뒤 역할을 합친다.", tip: "인형은 2~5개, 이름을 분명히 붙인다." },
      { minutes: 10, stage: "장면 연출", activity: "키프레임 3개 이상으로 장면의 리듬을 만들고, 자막·효과음으로 호흡을 맞춘다.", tip: "정지·이동·강조의 리듬을 의식한다." },
      { minutes: 10, stage: "리허설·녹화", activity: "재생으로 리허설하고 15~20초 공연을 녹화한다. JSON을 내보내 다른 기기에서 이어 만들 준비를 한다.", tip: "녹화 전 저장 표시와 포스터를 확인한다." },
      { minutes: 6, stage: "공유·성찰", activity: "상영 후 역할별로 잘된 점과 다음 개선점을 한 가지씩 나눈다.", tip: "관찰표에 구체적으로 기록한다." },
    ],
    assessment: "협업 태도와 역할 수행, 완성도, 관객을 고려한 연출을 루브릭과 모둠 관찰표로 종합 평가한다.",
    standards: [],
    standardsNote: "중·고등학교 연극·창체는 학교가 교육과정을 자율 편성하므로, 성취기준 대신 역할 분담·협업 수행 기준으로 평가해요.",
    templateId: "star-dragon",
    followAlong: "‘별을 지키는 용’ 템플릿을 모둠별로 나누어 인형·소품·자막·소리를 맡고, 상영 플레이리스트로 이어서 발표해 보세요.",
  },
];

export type RubricCriterion = {
  name: string;
  levels: [string, string, string, string];
};

/** 4단계 평가 루브릭 (1 시작 ~ 4 빛남) */
export const RUBRIC: { title: string; scale: string[]; criteria: RubricCriterion[] } = {
  title: "그림자 인형극 루브릭",
  scale: ["1 · 시작", "2 · 발전", "3 · 완성", "4 · 빛남"],
  criteria: [
    {
      name: "이야기 구성",
      levels: [
        "장면이 한두 개이거나 이야기의 순서가 어색하다.",
        "처음과 끝은 있으나 문제와 해결이 분명하지 않다.",
        "네 장면으로 사건이 자연스럽게 이어지고 결말이 있다.",
        "장면마다 긴장과 반전이 살아 있고 관객의 마음을 움직인다.",
      ],
    },
    {
      name: "인형 조형",
      levels: [
        "파츠가 1~2개이거나 인형으로 알아보기 어렵다.",
        "기본 인형을 조금 바꾸었으나 주제나 특징이 약하다.",
        "도형·소품 부품을 조합해 인형의 특징이 분명하다.",
        "절제된 실루엣과 독창적 조형으로 장면의 주인공이 된다.",
      ],
    },
    {
      name: "관절 움직임",
      levels: [
        "포즈가 하나이거나 거의 움직이지 않는다.",
        "키프레임이 있으나 움직임이 갑자기 끊기거나 어색하다.",
        "키프레임과 보간을 활용해 감정과 동작이 자연스럽다.",
        "움직임의 속도·방향·리듬이 표정처럼 느껴질 만큼 표현력이 뛰어나다.",
      ],
    },
    {
      name: "자막·효과음",
      levels: [
        "자막과 효과음이 없거나 장면과 맞지 않는다.",
        "자막이나 효과음 중 하나만 있고 시각이 어긋난다.",
        "자막이 읽기 쉽고 효과음이 장면의 분위기를 살린다.",
        "자막·효과음·무음의 대비가 절묘해 장면의 의미를 키운다.",
      ],
    },
    {
      name: "협업·감상",
      levels: [
        "역할을 맡지 못하거나 감상에 참여하기 어렵다.",
        "역할을 수행했으나 친구의 작품을 구체적으로 설명하지 못한다.",
        "역할을 책임 있게 수행하고 좋은 점을 구체적으로 말한다.",
        "서로의 아이디어를 연결하고 절제된 제안으로 모둠을 성장시킨다.",
      ],
    },
  ],
};

export const OBSERVATION_CHECKLIST: string[] = [
  "이야기의 네 장면(시작·문제·절정·마무리)을 스스로 정리했는가?",
  "인형의 파츠와 관절을 조작해 의도한 포즈를 만들었는가?",
  "키프레임을 저장하고 중간 움직임을 확인했는가?",
  "자막의 시각·글자 수와 효과음 음량을 점검했는가?",
  "녹화 전후 저장 상태와 파일 이름을 확인했는가?",
  "친구의 공연에서 구체적인 좋은 점을 한 가지 이상 말했는가?",
];

export const ENGLISH_KIT = {
  title: "Shadow Puppet Studio · Quick Start & Storyboard",
  subtitle: "A 40-minute paper-theatre lesson. Everything stays on this device — no account, no server, no upload.",
  steps: [
    { time: "5 min", name: "Storyboard", text: "Plan four scenes: Beginning, Problem, Climax, Ending. Keep the show around 15 seconds with 1–2 puppets." },
    { time: "8 min", name: "Build a puppet", text: "Copy a template or open the Puppet Builder. Attach shapes, adjust joints and size, then place the puppet on stage." },
    { time: "7 min", name: "Practice poses", text: "Move to 0:00, pose the puppet and press K to save a keyframe. Move the playhead, make a new pose and press K again." },
    { time: "12 min", name: "Sound & record", text: "Add subtitles and synthesized sound effects. Press Play to rehearse, then Record — 3, 2, 1 — for an 1280×720 WebM video." },
    { time: "8 min", name: "Share & reflect", text: "Watch each show together. Name one memorable pose or sound and one idea for next time." },
  ],
  materials: [
    "Tablet or laptop (latest Chrome, Edge, Safari or Firefox)",
    "Printed storyboard sheet and a pencil",
    "Optional: scissors, paper fasteners and printed puppet patterns",
    "Optional: microphone for narration (asked only when recording starts)",
  ],
  safety: [
    "Do not write real names, school names or contact details in titles, subtitles or speaker fields.",
    "The microphone is requested only when “Use narration microphone” is checked and Record is pressed.",
    "Videos, posters and project files are created on this device and never uploaded.",
  ],
  panels: [
    { title: "1. Beginning", fields: ["Puppets:", "Subtitle:", "Sound:"] },
    { title: "2. Problem", fields: ["Puppets:", "Subtitle:", "Sound:"] },
    { title: "3. Climax", fields: ["Puppets:", "Subtitle:", "Sound:"] },
    { title: "4. Ending", fields: ["Puppets:", "Subtitle:", "Sound:"] },
  ],
  sentenceFrames: [
    { scene: "Beginning", frame: "Once upon a time, ______ was ______." },
    { scene: "Problem", frame: "Suddenly, ______ happened. ______ felt worried." },
    { scene: "Climax", frame: "______ decided to ______. With a deep breath, ______." },
    { scene: "Ending", frame: "In the end, ______ and ______ lived ______." },
    { scene: "Feelings", frame: "I feel ______ because ______." },
  ],
  wordCards: [
    { word: "puppet", meaning: "인형" },
    { word: "shadow", meaning: "그림자" },
    { word: "stage", meaning: "무대" },
    { word: "screen", meaning: "막·스크린" },
    { word: "joint", meaning: "관절" },
    { word: "keyframe", meaning: "키프레임" },
    { word: "subtitle", meaning: "자막" },
    { word: "sound effect", meaning: "효과음" },
    { word: "narrator", meaning: "해설자" },
    { word: "curtain", meaning: "커튼" },
    { word: "audience", meaning: "관객" },
    { word: "applause", meaning: "박수" },
  ],
};
