import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * 접근성 자동 검사 (axe-core WCAG 2.0/2.1/2.2 A·AA)
 * 심각(serious)·치명(critical) 위반이 0건이어야 한다.
 * 배경(모달 뒤 흐린 화면)은 제외하지 않고 문서 전체를 검사한다.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoSeriousViolations(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const details = blocking
    .map((v) => `${v.id}(${v.impact}): ${v.nodes.map((node) => node.target.join(" ")).slice(0, 4).join(", ")}`)
    .join("\n");
  expect(blocking, `${label} 접근성 위반:\n${details}`).toEqual([]);
}

test.describe("접근성 검사 (axe)", () => {
  // 모달이 열리는 0.18초 동안의 반투명 입장 애니메이션은 axe가 배경과 섞인 색으로 계산해
  // 일시적인 대비 위반으로 잡는다. 모션 최소화 설정으로 입장 애니메이션을 끄고 최종 색을 검사한다.
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("홈·첫 방문 안내·템플릿 갤러리·수업 가이드", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".home-shell")).toBeVisible();
    await expectNoSeriousViolations(page, "홈");

    await page.getByTestId("open-template-gallery").click();
    await expect(page.locator("dialog[open] .gallery-dialog")).toBeVisible();
    await expectNoSeriousViolations(page, "템플릿 갤러리");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.locator(".home-nav button").first().click();
    await expect(page.locator("dialog[open] .guide-dialog")).toBeVisible();
    await expectNoSeriousViolations(page, "교사용 수업 가이드");
    await page.locator("#guide-teacher-tour").click();
    await expect(page.locator(".tour-shell")).toBeVisible();
    await expectNoSeriousViolations(page, "교사용 5분 둘러보기");
    await page.keyboard.press("Escape");
    await expect(page.locator(".tour-shell")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByTestId("open-storyboard").click();
    await expect(page.locator("#storyboard-form")).toBeVisible();
    await expectNoSeriousViolations(page, "스토리보드");
  });

  test("편집기·단축키·설정·공유·녹화·상영 모달", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("home-new-project").click();
    await expect(page.locator("#stage-canvas")).toBeVisible();
    await page.locator("#stage-canvas").focus();
    await page.keyboard.press("k");
    await expect(page.locator(".kf-marker:not(.kf-summary-marker)")).toHaveCount(1);
    await expectNoSeriousViolations(page, "편집기");

    await page.keyboard.press("?");
    await expect(page.locator("dialog[open] h2")).toHaveText("키보드 단축키");
    await expectNoSeriousViolations(page, "단축키 도움말");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.locator("#tab-direction").click();
    await expect(page.locator("#direction-bg-title")).toBeVisible();
    await expectNoSeriousViolations(page, "편집기 연출 탭");
    await page.locator("#tab-puppet").click();

    await page.locator("#btn-settings").click();
    await expect(page.locator("dialog[open] .settings-form")).toBeVisible();
    await expectNoSeriousViolations(page, "설정");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.getByTestId("export-poster").click();
    await expect(page.locator("#poster-download")).toBeVisible();
    await expectNoSeriousViolations(page, "포스터 내보내기");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await page.locator("#btn-share").click();
    await expect(page.locator("#share-link-input")).toBeVisible({ timeout: 10_000 });
    await expectNoSeriousViolations(page, "공연 공유");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    // 녹화(MediaRecorder + captureStream)를 지원하지 않는 브라우저(WebKit 등)에서는 녹화 버튼이 숨는다.
    const recordBtn = page.getByTestId("open-record");
    if ((await recordBtn.count()) > 0) {
      await recordBtn.click();
      await expect(page.locator("#record-canvas")).toBeVisible();
      await expectNoSeriousViolations(page, "영상 녹화");
      await page.keyboard.press("Escape");
      await expect(page.locator("dialog[open]")).toHaveCount(0);
    } else {
      await expect(page.locator("#record-unsupported")).toBeVisible();
    }

    await page.locator("#btn-present").click();
    await expect(page.locator("dialog.presentation-dialog[open]")).toBeVisible();
    await expectNoSeriousViolations(page, "상영 모드");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  });

  test("3분 튜토리얼 코치", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".home-shell")).toBeVisible();
    await page.getByTestId("start-tutorial").click();
    await expect(page.locator("#tutorial-coach")).toBeVisible();
    await expectNoSeriousViolations(page, "3분 튜토리얼");
  });
});
