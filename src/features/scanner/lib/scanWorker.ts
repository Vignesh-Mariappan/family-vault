/// Scanner image work off the main thread, so the UI never freezes and
/// pages can be processed while earlier ones upload.
import { preparePage, processPage, type PreparedPage, type ProcessOptions } from "./imageOps";

export type ScanWorkerRequest =
  | { id: number; kind: "prepare"; file: Blob }
  | { id: number; kind: "process"; file: Blob; options: ProcessOptions };

export type ScanWorkerResponse =
  | { id: number; ok: true; kind: "prepare"; result: PreparedPage }
  | { id: number; ok: true; kind: "process"; result: Blob }
  | { id: number; ok: false; error: string; unsupported?: boolean };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<ScanWorkerRequest>) => void) | null;
  postMessage(message: ScanWorkerResponse): void;
};

scope.onmessage = async ({ data }) => {
  // iOS < 16.4 and some older browsers: workers but no OffscreenCanvas 2D.
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
    scope.postMessage({ id: data.id, ok: false, error: "unsupported", unsupported: true });
    return;
  }
  try {
    if (data.kind === "prepare") {
      scope.postMessage({ id: data.id, ok: true, kind: "prepare", result: await preparePage(data.file) });
    } else {
      scope.postMessage({ id: data.id, ok: true, kind: "process", result: await processPage(data.file, data.options) });
    }
  } catch (error) {
    scope.postMessage({ id: data.id, ok: false, error: String(error) });
  }
};
