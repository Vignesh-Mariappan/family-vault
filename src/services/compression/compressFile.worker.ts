/// Runs compression off the main thread so the UI never freezes.
import { compressFileUnsafe } from "./compressCore";

export type WorkerRequest = { id: number; file: File };
export type WorkerResponse =
  | { id: number; ok: true; file: File; originalSize: number; compressed: boolean }
  | { id: number; ok: false; error: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
};

scope.onmessage = async ({ data: { id, file } }) => {
  try {
    const result = await compressFileUnsafe(file);
    scope.postMessage({ id, ok: true, ...result });
  } catch (error) {
    scope.postMessage({ id, ok: false, error: String(error) });
  }
};
