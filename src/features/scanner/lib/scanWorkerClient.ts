/**
 * Runs scanner image work in one background worker, one job at a time (two
 * 12 MP photos decoded at once can exhaust a phone's memory). Falls back to
 * the main thread when workers or OffscreenCanvas aren't available; a job
 * that fails inside the worker for another reason is retried there too, so
 * a worker quirk never costs the user a page.
 */
import { preparePage, processPage, type PreparedPage, type ProcessOptions } from "./imageOps";
import type { ScanWorkerRequest, ScanWorkerResponse } from "./scanWorker";

/** A single page taking longer than this is given up in the worker and redone on the main thread. */
const JOB_TIMEOUT_MS = 45_000;

let worker: Worker | null = null;
let useMainThread = typeof Worker === "undefined";
let nextId = 0;
const pending = new Map<number, (response: ScanWorkerResponse) => void>();

function getWorker(): Worker | null {
  if (useMainThread) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./scanWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<ScanWorkerResponse>) => {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    };
    worker.onerror = () => {
      useMainThread = true;
      failAll("worker failed");
    };
  } catch {
    useMainThread = true;
    return null;
  }
  return worker;
}

function failAll(reason: string) {
  worker?.terminate();
  worker = null;
  for (const [id, resolve] of pending) resolve({ id, ok: false, error: reason });
  pending.clear();
}

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

function run(request: WithoutId<ScanWorkerRequest>): Promise<ScanWorkerResponse> {
  const w = getWorker();
  if (!w) return Promise.resolve({ id: -1, ok: false, error: "no worker", unsupported: true });
  const id = nextId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => failAll("timeout"), JOB_TIMEOUT_MS);
    pending.set(id, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
    w.postMessage({ ...request, id } as ScanWorkerRequest);
  });
}

/**
 * One job at a time, worker or main thread. "high" jobs (reading a photo
 * just added, saving) run before "low" ones (processing pages ahead of time
 * while the user reviews), and a queued low job can be promoted.
 */
export type Priority = "high" | "low";

export interface Job<T> {
  result: Promise<T>;
  /** Move a still-queued job to the front. */
  promote: () => void;
  /** Drop a job that hasn't started (its result rejects); no effect once running. */
  cancel: () => void;
}

interface Queued {
  priority: Priority;
  start: () => void;
  abort: () => void;
}

const waiting: Queued[] = [];
let running = false;

const pump = () => {
  if (running) return;
  const index = waiting.findIndex((j) => j.priority === "high");
  const next = waiting.splice(index >= 0 ? index : 0, 1)[0];
  if (!next) return;
  running = true;
  next.start();
};

const enqueue = <T>(work: () => Promise<T>, priority: Priority): Job<T> => {
  let item!: Queued;
  const result = new Promise<T>((resolve, reject) => {
    item = {
      priority,
      start: () => {
        work()
          .then(resolve, reject)
          .finally(() => {
            running = false;
            pump();
          });
      },
      abort: () => reject(new Error("cancelled")),
    };
  });
  waiting.push(item);
  pump();
  return {
    result,
    promote: () => void (item.priority = "high"),
    cancel: () => {
      const index = waiting.indexOf(item);
      if (index >= 0) {
        waiting.splice(index, 1);
        item.abort();
      }
    },
  };
};

export const prepareInBackground = (file: Blob): Promise<PreparedPage> =>
  enqueue(async () => {
    const response = await run({ kind: "prepare", file });
    if (response.ok && response.kind === "prepare") return response.result;
    if (!response.ok && response.unsupported) useMainThread = true;
    return preparePage(file); // main thread: also surfaces the real error for undecodable files
  }, "high").result;

export const processInBackground = (file: Blob, options: ProcessOptions, priority: Priority = "high"): Job<Blob> =>
  enqueue(async () => {
    const response = await run({ kind: "process", file, options });
    if (response.ok && response.kind === "process") return response.result;
    if (!response.ok && response.unsupported) useMainThread = true;
    return processPage(file, options);
  }, priority);
