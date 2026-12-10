import startupURL from "./startup.json?url";

const startupTimeout = 5_000;
const archiveTimeout = 30_000;

type Reply = { id: number; status: number; body: unknown; initializationFailed?: boolean };
type Pending = { resolve: (response: Response) => void; reject: (error: unknown) => void; cleanup: () => void };
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Intercept only the application's same-origin archive API calls.
export function installStaticArchive() {
  const nativeFetch = window.fetch.bind(window);
  let startup: Promise<Record<string, unknown> | null> | undefined;
  let worker: Worker | undefined;
  let next = 0;
  const pending = new Map<number, Pending>();

  function loadStartup() {
    startup ??= (async () => {
      const controller = new AbortController();
      const deadline = window.setTimeout(() => controller.abort(), startupTimeout);
      try {
        const response = await nativeFetch(startupURL, { signal: controller.signal });
        return response.ok ? await response.json() as Record<string, unknown> : null;
      } catch {
        return null;
      } finally {
        window.clearTimeout(deadline);
      }
    })();
    return startup;
  }

  function resetWorker(failed: Worker, error: Error) {
    if (worker !== failed) return;
    failed.terminate();
    worker = undefined;
    for (const request of pending.values()) {
      request.cleanup();
      request.reject(error);
    }
    pending.clear();
  }

  function getWorker() {
    if (worker) return worker;
    const active = new Worker(new URL("archive-worker.js", document.baseURI));
    worker = active;
    active.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (worker !== active) return;
      if (data.initializationFailed) {
        resetWorker(active, new Error("Arşiv açılamadı."));
        return;
      }
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      request.cleanup();
      request.resolve(jsonResponse(data.body, data.status));
    };
    active.onerror = () => resetWorker(active, new Error("Arşiv açılamadı."));
    active.onmessageerror = () => resetWorker(active, new Error("Arşiv yanıtı okunamadı."));
    return active;
  }

  window.fetch = async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return nativeFetch(input, init);
    const signal = init?.signal ?? request?.signal;
    const aborted = () => new DOMException("Aborted", "AbortError");
    if (signal?.aborted) throw aborted();
    if ((init?.method ?? request?.method ?? "GET").toUpperCase() === "GET") {
      const params = new URLSearchParams(url.search);
      params.sort();
      const query = params.toString();
      const key = url.pathname + (query ? "?" + query : "");
      const snapshot = await loadStartup();
      if (signal?.aborted) throw aborted();
      if (snapshot && Object.hasOwn(snapshot, key)) return jsonResponse(snapshot[key]);
    }

    const active = getWorker();
    const id = ++next;
    return new Promise<Response>((resolve, reject) => {
      const deadline = window.setTimeout(() => resetWorker(active, new Error("Arşiv yanıtı gecikti.")), archiveTimeout);
      const abort = () => {
        cleanup();
        pending.delete(id);
        reject(aborted());
      };
      const cleanup = () => {
        window.clearTimeout(deadline);
        signal?.removeEventListener("abort", abort);
      };
      signal?.addEventListener("abort", abort, { once: true });
      pending.set(id, { resolve, reject, cleanup });
      try {
        active.postMessage({ id, path: url.pathname.slice(5), params: Object.fromEntries(url.searchParams) });
      } catch (error) {
        cleanup();
        pending.delete(id);
        reject(error);
      }
    });
  };
}
