import { defineConfig, type Plugin } from "vite";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * 프로덕션 빌드에만 CSP 메타 태그를 넣는다.
 * Vite 개발 서버는 CSS를 <style>로 주입하므로 개발 중에는 적용하지 않는다.
 */
function productionCspPlugin(): Plugin {
  return {
    name: "shadow-puppet-production-csp",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        return html.replace(
          "<!-- CSP_PLACEHOLDER -->",
          `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
        );
      },
    },
  };
}

/**
 * public/sw.js의 자리표시자를 빌드 산출물 목록과 캐시 버전으로 바꾼다.
 * 첫 방문 후 오프라인에서 앱 전체가 동작하도록 해시된 JS/CSS까지 precache한다.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: "shadow-puppet-service-worker",
    apply: "build",
    async closeBundle() {
      const outDir = join(process.cwd(), "dist");
      const swPath = join(outDir, "sw.js");
      let sw: string;
      try {
        sw = await readFile(swPath, "utf8");
      } catch {
        return;
      }
      const entries = await readdir(outDir, { recursive: true, withFileTypes: true });
      const files = entries
        .filter((entry) => entry.isFile())
        .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).split(sep).join("/"))
        .filter((file) => file !== "sw.js")
        .sort()
        .map((file) => `./${file}`);
      const version = `shadow-puppet-${Date.now()}`;
      sw = sw
        .replaceAll("__PRECACHE__", JSON.stringify(files))
        .replaceAll("__CACHE_VERSION__", JSON.stringify(version));
      await writeFile(swPath, sw, "utf8");
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [productionCspPlugin(), serviceWorkerPlugin()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    target: "es2022",
    cssCodeSplit: false,
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
