#!/usr/bin/env node
/**
 * 배포 전 품질 게이트: 초기 로딩 예산과 외부 요청 검사
 * - dist/index.html 이 바로 불러오는 JS·CSS·HTML의 gzip 합계가 170KB 이하여야 한다.
 * - 배포 산출물(HTML·JS·CSS·SVG·webmanifest·sw.js)에 허용되지 않은 외부 URL이 없어야 한다.
 * 사용법: npm run build && npm run check:budget
 */
import { gzipSync } from "node:zlib";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const DIST = resolve(process.cwd(), "dist");
const BUDGET_BYTES = 170 * 1024;
const EXTERNAL_ALLOWLIST = [/^https?:\/\/www\.w3\.org\//i];

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)}KB`;
}

function gzipSize(buffer) {
  return gzipSync(buffer, { level: 9 }).length;
}

async function main() {
  let html;
  try {
    html = await readFile(join(DIST, "index.html"), "utf8");
  } catch {
    console.error("dist/index.html을 찾을 수 없어요. 먼저 `npm run build`를 실행해 주세요.");
    process.exit(1);
  }

  // index.html이 직접 불러오는 스크립트와 스타일시트만 '초기 로딩'으로 센다.
  const refs = new Set();
  for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)) refs.add(match[1]);
  for (const match of html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/gi)) refs.add(match[1]);
  for (const match of html.matchAll(/<link\b[^>]*\bhref="([^"]+)"[^>]*\brel="stylesheet"/gi)) refs.add(match[1]);

  const entries = [{ name: "index.html", bytes: Buffer.byteLength(html), gzip: gzipSize(Buffer.from(html)) }];
  for (const ref of [...refs].sort()) {
    if (/^(https?:)?\/\//i.test(ref)) {
      console.error(`초기 로딩 자원이 외부 URL을 가리켜요: ${ref}`);
      process.exitCode = 1;
      continue;
    }
    const clean = ref.replace(/^\.\//, "").replace(/^\//, "").split("?")[0];
    const filePath = join(DIST, clean);
    const buffer = await readFile(filePath);
    entries.push({ name: clean, bytes: buffer.length, gzip: gzipSize(buffer) });
  }

  const totalGzip = entries.reduce((sum, entry) => sum + entry.gzip, 0);
  console.log("초기 로딩 자원 (gzip):");
  for (const entry of entries) {
    console.log(`  ${entry.name.padEnd(42)} ${formatKb(entry.bytes).padStart(9)}  →  ${formatKb(entry.gzip).padStart(9)}`);
  }
  console.log(`  ${"합계".padEnd(40)} ${"".padStart(9)}     ${formatKb(totalGzip).padStart(9)} / 예산 ${formatKb(BUDGET_BYTES)}`);

  if (totalGzip > BUDGET_BYTES) {
    console.error(`\n용량 예산 초과: ${formatKb(totalGzip)} > ${formatKb(BUDGET_BYTES)} (${formatKb(totalGzip - BUDGET_BYTES)} 초과)`);
    process.exitCode = 1;
  }

  // 배포 산출물 전체에서 외부 URL 찾기
  const TEXT_EXT = /\.(html|js|mjs|css|svg|webmanifest|json|txt)$/i;
  const files = await readdir(DIST, { recursive: true, withFileTypes: true });
  const offenders = [];
  let scanned = 0;
  for (const entry of files) {
    if (!entry.isFile() || !TEXT_EXT.test(entry.name)) continue;
    const full = join(entry.parentPath ?? entry.path ?? DIST, entry.name);
    const text = await readFile(full, "utf8");
    scanned += 1;
    const found = text.match(/https?:\/\/[^\s"'`)<>\\]+/gi) ?? [];
    for (const url of found) {
      if (EXTERNAL_ALLOWLIST.some((pattern) => pattern.test(url))) continue;
      offenders.push(`${relative(DIST, full)} → ${url}`);
    }
  }
  // 파일 크기 확인(참고)
  await stat(join(DIST, "sw.js")).catch(() => undefined);

  if (offenders.length > 0) {
    console.error("\n외부 URL이 발견됐어요. (앱은 모든 기능이 로컬에서 동작해야 해요)");
    for (const line of [...new Set(offenders)].slice(0, 20)) console.error(`  ${line}`);
    process.exitCode = 1;
  } else {
    console.log(`외부 URL 검사: 텍스트 산출물 ${scanned}개에서 허용 목록(w3.org 네임스페이스) 외 외부 주소 0건`);
  }

  if (process.exitCode) {
    console.error("\n품질 게이트 실패");
  } else {
    console.log(`\n품질 게이트 통과: 초기 gzip ${formatKb(totalGzip)} (예산 ${formatKb(BUDGET_BYTES)} 이하)`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
