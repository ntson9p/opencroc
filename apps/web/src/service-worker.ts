/**
 * Keeps a copy of the app, so that it also works without a network. The build
 * fills in the files and a name that changes with every version.
 */
declare const __FILES__: readonly string[];
declare const __VERSION__: string;

interface Lasting extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface Fetching extends Lasting {
  readonly request: Request;
  respondWith(answer: Promise<Response>): void;
}
const scope = self as unknown as {
  readonly location: Location;
  readonly clients: { claim(): Promise<void> };
  addEventListener(name: "install" | "activate", listener: (event: Lasting) => void): void;
  addEventListener(name: "fetch", listener: (event: Fetching) => void): void;
};

/** The address of the page, without what follows. */
const PAGE = "./";
const FOLDER = new URL(PAGE, scope.location.href).pathname;
/** Copies of the app in other folders of the same site are not our business. */
const PREFIX = `app ${FOLDER} `;
const NAME = PREFIX + __VERSION__;

/**
 * There is no `skipWaiting`: a new version is only used once all tabs of the
 * old one are closed, so nothing ever changes during a lesson.
 */
scope.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(NAME).then((cache) =>
      cache.addAll(
        // Names in "assets" change with their content. Others may be out of date.
        __FILES__.map(
          (file) =>
            new Request(file, { cache: file.startsWith("assets/") ? "default" : "no-cache" }),
        ),
      ),
    ),
  );
});

scope.addEventListener("activate", (event) => {
  const clean = async () => {
    const names = await caches.keys();
    const old = names.filter((name) => name.startsWith(PREFIX) && name !== NAME);
    await Promise.all(old.map((name) => caches.delete(name)));
    // The very first visit should work without a network too.
    await scope.clients.claim();
  };
  event.waitUntil(clean());
});

scope.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.location.origin) return;
  const answer = async () => {
    const cache = await caches.open(NAME);
    const page =
      request.mode === "navigate" && [FOLDER, `${FOLDER}index.html`].includes(url.pathname);
    const found = await cache.match(page ? PAGE : request, {
      ignoreSearch: true,
      // Many hosts say that an answer depends on headers. For these files it never does.
      ignoreVary: true,
    });
    return found ?? fetch(request);
  };
  event.respondWith(answer());
});
