# 그림자 인형극 스튜디오 (Shadow Puppet Studio)

도형 인형을 조립해 관절을 움직이고, 빛나는 막 위에서 짧은 그림자 인형극을 만들어 **영상(WebM)·포스터(PNG)·프로젝트(JSON)** 로 내려받는 정적 웹 앱(PWA)입니다. 서버·계정·외부 CDN·외부 폰트·외부 이미지가 없으며, 모든 작업은 브라우저 기기 안에서만 처리됩니다.

- 설계 문서: [`docs/design/shadow-puppet-studio.md`](docs/design/shadow-puppet-studio.md)
- 구현 계획: [`docs/implementation-plan.md`](docs/implementation-plan.md)
- 교사용 수업 가이드: [`docs/teacher-guide.md`](docs/teacher-guide.md)
- 업데이트 내역: [`docs/UPDATELOG.md`](docs/UPDATELOG.md)

## 주요 기능

| 영역 | 내용 |
| --- | --- |
| 인형 빌더 | 기본 도형 7종 + 소품 부품 8종(모자·귀·날개·꼬리·왕관·검·지팡이·배), 파츠 트리, 관절 각도·위치·치수·톤·반전, 복제·좌우 대칭 복제·삭제, 최대 24파츠 |
| 기본 인형·보관함 | 사람·토끼·새·나무 4종, 내 인형 보관함 최대 20개(프로젝트 간 재사용) |
| 무대 | 16:9(960×540 작업, 1280×720 고화질 렌더), 배경 톤 3종, 소품 8종 최대 12개(위치·크기·뒤집기·레이어), 인형 최대 5개, 실루엣 블러 |
| 타임라인 | 5~30초, 키프레임(인형별 12개) 저장(K)·덮어쓰기 확인·삭제·시각 이동(드래그+숫자+방향키), easeInOut/linear 보간, 최단 각도 회전 |
| 자막 | 최대 6개, 60자, 화자, 위/아래 위치, 기본/큰 글씨 스타일, 배경 농도 80~100%, 겹침 시 최대 2개 표시 |
| 효과음 | Web Audio 합성 5종(북·종·바람·빗소리·새소리), 최대 12개, 미리듣기, 음량·무음 |
| 공연 재생 | 0초부터 실시간 1배속 재생, 일시정지·이어서 재생, ±0.1초(Shift ±1초) 이동, 처음으로 |
| 저장 | IndexedDB 자동 저장(1초 디바운스, 최대 10개), 실행 취소/다시 실행 20단계, JSON 내보내기·가져오기 검증 |
| 내보내기 | 포스터 PNG(1280×720, 제목·자막 포함), WebM(또는 지원 시 MP4) 실시간 녹화(3·2·1 카운트다운, 선택적 마이크 내레이션, 효과음 포함), `shadow-puppet_YYYYMMDD.webm` |
| 템플릿 | `해와 달`(15초), `심청의 바다`(20초), `용감한 작은 새`(15초) — 창작 대사·포즈·자막·효과음 포함 |
| 수업 자료 | 40분 수업 가이드, 종이 도안 4종·스토리보드 4칸 인쇄(브라우저 인쇄 대화상자에서 PDF 저장) |
| PWA | 첫 방문 뒤 오프라인에서 전체 편집·재생·저장, 프로덕션 CSP, 외부 요청 0건 |

## 실행 방법

```bash
npm install
npm run dev       # 개발 서버 http://127.0.0.1:5173
npm run build     # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview   # 프로덕션 빌드 미리보기 http://127.0.0.1:4173
npm test          # Vitest 단위 테스트
npm run test:e2e  # 빌드 후 Playwright E2E (Playwright 브라우저 설치 필요)
```

- Node.js 20.19+ (개발 환경: Node 24)를 권장합니다.
- E2E를 처음 실행할 때는 `npx playwright install chromium`으로 브라우저를 준비합니다.
- 영상 녹화(MediaRecorder + `canvas.captureStream`)는 최신 Chrome·Edge·Firefox에서 동작합니다. Safari 등 미지원 브라우저에서는 녹화 버튼을 숨기고 안내 문장을 보여 줍니다.
- 마이크 권한은 HTTPS(또는 localhost)에서만 요청할 수 있습니다.

## 조작 요약

| 입력 | 동작 |
| --- | --- |
| 무대에서 인형 드래그 | 인형 이동(관절 핸들이 아닌 부분을 잡습니다) |
| 흰 관절 핀 드래그 | 관절 회전(5° 단위로 스크린리더 안내, Shift는 15° 스냅) |
| 캔버스 포커스 + `←`/`→` | 선택 파츠 1° 회전 (`Shift` 5°) |
| 캔버스 포커스 + `Delete` | 선택 파츠와 자식 파츠 삭제(확인 모달) |
| `K` | 현재 포즈를 키프레임으로 저장(현재 시각에 이미 있으면 덮어쓰기 확인) |
| `Space` | 공연 재생/일시정지 (입력칸·버튼 포커스 중에는 기본 동작 우선) |
| `←`/`→` | 타임라인 0.1초 이동 (`Shift` 1초) |
| `Ctrl/Cmd+Z`, `Shift+Ctrl/Cmd+Z` | 실행 취소 / 다시 실행 |
| 타임라인 키프레임 마커 드래그 | 키프레임 시각 이동, 마커 포커스 + `←`/`→`(0.1초, Shift 1초) |

관절을 드래그하기 어려운 경우 오른쪽 **인형 → 파츠 목록 → 각도 숫자 입력 / ±5° 버튼 / 위치·크기 입력**을 사용할 수 있습니다.

## 폴더 구조

```
shadow-puppet-studio/
├── index.html
├── public/                 # manifest, sw.js(자리표시자), 아이콘, favicon
├── scripts/make_icons.py   # PWA 아이콘 생성 스크립트
├── src/
│   ├── main.ts
│   ├── app/                # store(편집 상태·undo/redo), router
│   ├── domain/             # 타입, 변환·포즈·프로젝트·자막·타임라인 규칙
│   ├── render/             # renderFrame, 배경·소품, 인형 실루엣, 자막
│   ├── audio/effects.ts    # 효과음 5종 합성·예약·재생 플레이어
│   ├── export/             # 포스터 PNG, WebM 지원 감지·다운로드, JSON 검증
│   ├── data/               # 기본 인형 4종, 템플릿 3종, 수업 가이드
│   ├── storage/            # IndexedDB, localStorage
│   ├── ui/                 # 홈, 편집기, 무대 입력, 빌더, 타임라인, 패널, 모달
│   └── styles/main.css
├── tests/
│   ├── unit/               # Vitest 4개 파일
│   └── e2e/                # Playwright 명세
└── docs/
    ├── design/shadow-puppet-studio.md
    ├── implementation-plan.md
    ├── teacher-guide.md
    └── UPDATELOG.md
```

## 브라우저 동작 차이

- **실루엣 블러**: Canvas `filter`를 지원하지 않는 브라우저에서는 블러 없이 일반 합성으로 표시합니다.
- **영상 녹화**: `HTMLCanvasElement.captureStream`과 `MediaRecorder`가 모두 필요합니다. MIME은 `video/webm;codecs=vp9,opus` → `vp8,opus` → `video/webm` → `video/mp4` 순서로 지원 여부를 확인합니다. MP4로 녹화된 경우 파일 확장자는 `.mp4`가 됩니다.
- **PWA 오프라인**: 프로덕션 빌드에서만 서비스 워커를 등록합니다. 첫 방문 시 앱 셸 전체를 미리 캐시하므로 이후 오프라인에서도 편집·재생·저장이 동작합니다.
- **모션 최소화**: `prefers-reduced-motion`이면 장식 전환·펄스·홈 미리보기 애니메이션을 멈춥니다. 사용자가 누른 공연 재생은 그대로 동작합니다.

## 개인정보와 안전

- 계정·서버·분석 도구·외부 요청이 없습니다. 프로젝트는 이 브라우저 기기의 IndexedDB에만 저장됩니다.
- 마이크는 영상 녹화 모달에서 **내레이션 마이크 사용**을 켜고 **녹화 시작**을 눌렀을 때만 권한을 요청합니다. 녹화가 끝나거나 취소·실패하면 즉시 트랙을 정지하며 녹음 파일을 따로 저장하지 않습니다.
- 프로젝트 JSON은 1MB 이하만, 스키마·개수·문자 수·시간 범위 검증을 통과한 경우에만 가져옵니다. 잘못된 파일은 기존 공연을 건드리지 않습니다.
- 공연 제목·자막·화자에 이름, 학교, 연락처 같은 개인정보를 적지 않도록 안내하고 있습니다.

## 배포 (GitHub Pages)

- 배포 주소: https://wbmaker2.github.io/shadow-puppet-studio/
- 저장소: https://github.com/WBmaker2/shadow-puppet-studio

`base: "./"` 상대 경로로 빌드하므로 하위 경로(`https://<사용자>.github.io/<저장소>/`)에 그대로 배포할 수 있습니다.

1. 저장소를 GitHub에 푸시하고 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 설정합니다.
2. 포함된 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)이 `main` 브랜치 푸시마다 테스트·빌드 후 Pages에 배포합니다.
3. 마이크 권한은 HTTPS에서만 동작하며 GitHub Pages는 HTTPS를 제공합니다.

## 라이선스·출처

- 모든 아이콘·인형·소품·배경·효과음은 이 저장소의 코드로 직접 그리거나 합성합니다. 외부 이미지·음원·폰트를 사용하지 않습니다.
- 템플릿의 대사는 전래 이야기에서 영감을 받아 새로 쓴 창작 문장입니다.
