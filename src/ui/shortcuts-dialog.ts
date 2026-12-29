import { h } from "./dom";
import { openDialog } from "./dialogs";

type ShortcutGroup = {
  title: string;
  items: { keys: string[]; action: string }[];
};

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "공연과 포즈",
    items: [
      { keys: ["Space"], action: "공연 재생 / 일시정지 (입력칸·버튼에 포커스가 없을 때)" },
      { keys: ["K"], action: "현재 포즈를 키프레임으로 저장 (이미 있으면 덮어쓰기 확인)" },
      { keys: ["C"], action: "선택한 인형의 현재 포즈 복사" },
      { keys: ["V"], action: "복사한 포즈를 선택한 인형에 붙여넣기" },
    ],
  },
  {
    title: "무대와 타임라인",
    items: [
      { keys: ["←", "→"], action: "타임라인 0.1초 이동 (Shift와 함께 1초)" },
      { keys: ["캔버스 포커스", "←", "→"], action: "선택 파츠 1° 회전 (Shift와 함께 5°)" },
      { keys: ["캔버스 포커스", "방향키"], action: "선택한 소품 1px 이동 (Shift와 함께 10px)" },
      { keys: ["Shift", "클릭"], action: "다른 인형을 함께 선택 / 함께 선택에서 빼기" },
      { keys: ["Shift", "드래그"], action: "관절 회전을 15° 단위로 맞춤" },
      { keys: ["Alt", "드래그"], action: "인형·소품 스냅 가이드 잠시 끄기 · 키프레임 0.01초 정밀 이동" },
      { keys: ["Delete"], action: "캔버스 포커스 중 선택 파츠(또는 선택 소품) 삭제 확인" },
      { keys: ["["], action: "선택한 소품·인형을 한 단계 뒤로 (뒤 레이어/뒤 순서)" },
      { keys: ["]"], action: "선택한 소품·인형을 한 단계 앞으로 (앞 레이어/앞 순서)" },
      { keys: ["키프레임 마커", "←", "→"], action: "키프레임 0.1초 이동 (Shift와 함께 1초)" },
      { keys: ["Ctrl/⌘ 또는 Shift", "키프레임 클릭"], action: "타임라인에서 키프레임 여러 개 선택·해제" },
    ],
  },
  {
    title: "편집과 도움말",
    items: [
      { keys: ["Ctrl/Cmd", "Z"], action: "실행 취소" },
      { keys: ["Shift", "Ctrl/Cmd", "Z"], action: "다시 실행" },
      { keys: ["?"], action: "이 단축키 도움말 열기" },
      { keys: ["Esc"], action: "열린 모달 닫기" },
      { keys: ["상영 모드", "Space"], action: "재생 / 일시정지" },
      { keys: ["상영 모드", "←", "→"], action: "1초 이동 (Shift와 함께 5초)" },
      { keys: ["상영 모드", "R"], action: "처음으로" },
      { keys: ["상영 모드", "N", "P"], action: "플레이리스트 다음 / 이전 공연" },
    ],
  },
];

/** 단축키 도움말 모달 */
export function openShortcutsDialog(): void {
  const content = h(
    "div",
    { class: "shortcuts" },
    h(
      "p",
      { class: "shortcuts-lead" },
      "입력칸에 글자를 입력하는 중에는 단축키가 동작하지 않아요. 모달이 열려 있을 때도 편집 단축키는 잠시 멈춥니다.",
    ),
    ...SHORTCUT_GROUPS.map((group) =>
      h(
        "section",
        { class: "shortcut-group", "aria-labelledby": `shortcut-${group.title}` },
        h("h3", { id: `shortcut-${group.title}` }, group.title),
        h(
          "dl",
          { class: "shortcut-list" },
          ...group.items.flatMap((item) => [
            h(
              "dt",
              {},
              ...item.keys.map((key, index) =>
                h("span", { class: "shortcut-key-wrap" }, index > 0 ? h("span", { class: "shortcut-plus", "aria-hidden": "true" }, "+") : null, h("kbd", { class: "kbd" }, key)),
              ),
            ),
            h("dd", {}, item.action),
          ]),
        ),
      ),
    ),
  );
  const close = h("button", { type: "button", class: "btn btn-primary", onclick: () => handle.close() }, "닫기");
  const handle = openDialog({
    title: "키보드 단축키",
    subtitle: "마우스 없이도 인형을 움직이고 공연을 만들 수 있어요",
    size: "md",
    content,
    footer: [close],
    className: "shortcuts-dialog",
  });
  void handle;
}
