/*
 * 그림자 인형극 스튜디오 서비스 워커
 * 빌드 플러그인이 아래의 미리 캐시 목록과 캐시 버전 자리표시자를 실제 값으로 바꾼다.
 * 첫 방문 설치 시 앱 셸 전체를 캐시하고, 같은 출처의 GET 요청은 캐시 우선으로 응답한다.
 */
const CACHE_NAME = __CACHE_VERSION__;
const PRECACHE = __PRECACHE__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(PRECACHE);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("shadow-puppet-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // Vary 헤더(예: Origin)가 요청마다 달라도 미리 캐시한 응답을 찾도록 ignoreVary를 쓴다.
      // 검색어가 붙은 요청도 같은 파일로 응답하도록 ignoreSearch도 함께 쓴다.
      const matchOptions = { ignoreSearch: true, ignoreVary: true };
      const cached = await cache.match(request, matchOptions);
      if (cached) return cached;

      if (request.mode === "navigate") {
        const index = (await cache.match("./index.html", matchOptions)) || (await cache.match("./", matchOptions));
        if (index) return index;
      }

      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === "basic") {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      } catch (error) {
        if (request.mode === "navigate") {
          const index = (await cache.match("./index.html", matchOptions)) || (await cache.match("./", matchOptions));
          if (index) return index;
        }
        throw error;
      }
    })(),
  );
});
