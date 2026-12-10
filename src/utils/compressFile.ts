/**
 * Public entry point for pre-upload compression. Never throws and never
 * blocks the UI: work runs in a Web Worker, and any failure resolves to the
 * original file. See compressCore.ts for what is done to each file type.
 */
import {
  compressFileUnsafe,
  isCompressibleImage,
  isPdf,
  type CompressionResult,
} from "./compressCore";
import type { WorkerRequest, WorkerResponse } from "./compressFile.worker";

export type { CompressionResult };

/** localStorage key remembering the "Compress documents" checkbox (upload and edit). */
export const COMPRESS_PREF_KEY = "uploadCompressDocs";

/** A file taking longer than this is uploaded uncompressed (and the worker restarted). */
const WORKER_TIMEOUT_MS = 60_000;

const unchanged = (file: File): CompressionResult => ({
  file,
  originalSize: file.size,
  compressed: false,
});

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 0;
const pending = new Map<number, (response: WorkerResponse) => void>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./compressFile.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    };
    // The worker script failed to load or crashed: fail every pending job
    // and stop using workers for this session.
    worker.onerror = () => {
      workerBroken = true;
      resetWorker("worker failed");
    };
  } catch {
    workerBroken = true;
    return null;
  }
  return worker;
}

function resetWorker(reason: string) {
  worker?.terminate();
  worker = null;
  for (const [id, resolve] of pending) resolve({ id, ok: false, error: reason });
  pending.clear();
}

function runInWorker(w: Worker, file: File): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // A runaway job (pathological PDF): kill it so later files aren't stuck behind it.
      resetWorker("timeout");
    }, WORKER_TIMEOUT_MS);
    pending.set(id, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
    w.postMessage({ id, file } satisfies WorkerRequest);
  });
}

async function runOnMainThread(file: File): Promise<CompressionResult> {
  try {
    return await compressFileUnsafe(file);
  } catch (error) {
    console.warn(`Compression skipped for ${file.name}:`, error);
    return unchanged(file);
  }
}

export async function compressFile(file: File): Promise<CompressionResult> {
  if (!isPdf(file) && !isCompressibleImage(file)) return unchanged(file);

  const w = getWorker();
  if (!w) return runOnMainThread(file); // very old browser: brief freeze, but still works

  const response = await runInWorker(w, file);
  if (response.ok) {
    return { file: response.file, originalSize: response.originalSize, compressed: response.compressed };
  }

  console.warn(`Compression in worker failed for ${file.name}: ${response.error}`);
  // Older Safari has workers but no OffscreenCanvas: images can still be done
  // on the main thread. PDF failures (encrypted, corrupt, timeout) would fail
  // there too, so upload those unchanged instead of freezing the UI for nothing.
  if (response.error === "worker failed") return runOnMainThread(file); // same path as later files
  if (isCompressibleImage(file) && response.error !== "timeout") return runOnMainThread(file);
  return unchanged(file);
}
