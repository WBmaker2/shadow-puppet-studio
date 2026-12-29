import { h } from "./dom";
import { openDialog, type DialogHandle } from "./dialogs";

type TourStep = { title: string; minutes: string; text: string; tips: string[] };

const STEPS: TourStep[] = [
  {
    title: "1. 수업 준비 — 템플릿과 스토리보드",
    minutes: "1분",
    text: "홈의 ‘템플릿 갤러리’에서 학년·교과로 걸러 6가지 이야기 중 하나를 고르고 ‘이 템플릿으로 시작’을 누르면 바로 편집기가 열려요.",
    tips: [
      "‘스토리보드로 시작’에 네 칸 장면을 적으면 16초 공연과 자막 4개 초안이 자동으로 만들어져요.",
      "갤러리 카드에는 연계 성취기준(2022 개정)과 ‘생각해 볼 질문’이 함께 보여요.",
    ],
  },
  {
    title: "2. 인형과 무대 만들기",
    minutes: "1분",
    text: "인형 탭에서 기본 인형 8종을 더하거나 인형 빌더로 직접 조립해요. 소품 탭의 ‘무대 세트’(달빛 숲·노을 바다·별빛 성)로 배경과 소품을 한 번에 꾸밀 수 있어요.",
    tips: [
      "무대에서 소품을 끌면 중앙선·바닥선에 자동으로 맞춰지고(Alt로 끄기), 소품 목록의 ⋮⋮ 손잡이로 앞뒤 순서를 바꿔요.",
      "Shift+클릭으로 인형 두세 개를 함께 골라 같은 방향으로 옮길 수 있어요.",
    ],
  },
  {
    title: "3. 포즈와 장면별 내레이션",
    minutes: "1분",
    text: "포즈를 만든 뒤 K로 저장하고, ‘동작 프리셋’(인사·손 흔들기·걷기·날갯짓·점프)으로 짧은 움직임을 바로 넣어 보세요.",
    tips: [
      "온전 스킨을 켜면 이전·다음 키프레임 포즈가 비쳐 보여요. 타임라인 눈금을 드래그하면 A–B 구간 반복으로 연습할 수 있어요.",
      "자막 탭에서 장면(자막)마다 ‘내레이션 녹음’을 누르면 미리 녹음한 목소리가 재생·녹화에 자동으로 섞여요.",
    ],
  },
  {
    title: "4. 수업 팩과 평가",
    minutes: "1분",
    text: "오른쪽 위 책 아이콘(수업 가이드)에서 학년·교과별 수업 팩 4종을 열고, ‘따라 만들기’ 추천 템플릿으로 바로 시작할 수 있어요.",
    tips: [
      "모둠 활동 관찰표를 화면에서 체크하면 이 기기에 저장되고, 그대로 인쇄할 수 있어요.",
      "루브릭·관찰표, 동료 피드백 슬립, English Kit(문장 틀·낱말 카드 포함)를 PDF로 저장할 수 있어요.",
    ],
  },
  {
    title: "5. 상영·공유·보관",
    minutes: "1분",
    text: "홈의 ‘상영 플레이리스트’로 여러 모둠 공연을 이어서 크게 상영하고, 박수 버튼으로 분위기를 살려요.",
    tips: [
      "공유 버튼으로 링크·QR 코드를 만들어 공연을 주고받고, 홈 데이터 관리에서 전체 백업·휴지통·이전 버전 되돌리기를 쓸 수 있어요.",
      "정밀 렌더는 프레임을 한 장씩 정확히 30fps로 만들어 세로형(9:16) 영상도 저장할 수 있어요.",
    ],
  },
];

/** 교사용 5분 둘러보기: 수업 준비부터 상영·보관까지 5단계 안내 */
export function openTeacherTour(): void {
  let index = 0;
  let handle: DialogHandle | null = null;
  const body = h("div", { class: "tour-body" });
  const progress = h("span", { class: "tour-progress", id: "tour-progress" });
  const prevBtn = h("button", { type: "button", id: "tour-prev", class: "btn btn-ghost btn-sm" }, "이전");
  const nextBtn = h("button", { type: "button", id: "tour-next", class: "btn btn-primary btn-sm btn-pulse" }, "다음 단계");
  const closeBtn = h("button", { type: "button", id: "tour-close", class: "btn btn-ghost btn-sm" }, "닫기");

  function render(): void {
    const step = STEPS[index];
    progress.textContent = `${index + 1} / ${STEPS.length} · 약 ${step.minutes}`;
    body.replaceChildren(
      h("span", { class: "tour-badge" }, "교사용 5분 둘러보기"),
      h("h3", { class: "tour-title", id: "tour-title" }, step.title),
      h("p", { class: "tour-text" }, step.text),
      h("ul", { class: "plain-list tour-tips" }, ...step.tips.map((tip) => h("li", {}, tip))),
    );
    prevBtn.toggleAttribute("disabled", index === 0);
    nextBtn.textContent = index === STEPS.length - 1 ? "마치기" : "다음 단계";
    nextBtn.classList.toggle("btn-pulse", true);
  }

  prevBtn.addEventListener("click", () => {
    if (index > 0) {
      index -= 1;
      render();
    }
  });
  nextBtn.addEventListener("click", () => {
    if (index < STEPS.length - 1) {
      index += 1;
      render();
    } else {
      handle?.close();
    }
  });
  closeBtn.addEventListener("click", () => handle?.close());

  handle = openDialog({
    title: "교사용 5분 둘러보기",
    subtitle: "수업 준비 → 인형·무대 → 포즈·내레이션 → 평가 → 상영·보관",
    size: "md",
    content: h("div", { class: "tour-shell" }, progress, body),
    footer: [closeBtn, prevBtn, nextBtn],
    className: "tour-dialog",
  });
  render();
}
