import { useOnline } from "@/hooks/useOnline";
import { formatBytes } from "@/lib/format";
import type { FileUploadProgress } from "@/services/documents/fileUpload";

const statusLabel = (f: FileUploadProgress) => {
  switch (f.status) {
    case "waiting":
      return "Waiting";
    case "compressing":
      return "Compressing…";
    case "uploading":
      return `${formatBytes(f.bytesTransferred, 1)} / ${formatBytes(f.totalBytes, 1)}`;
    case "done":
      return "Done";
    case "failed":
      return "Failed";
  }
};

const fraction = (f: FileUploadProgress) => (f.status === "done" ? 1 : f.totalBytes ? f.bytesTransferred / f.totalBytes : 0);

/** Live per-file progress, rendered inside a sonner toast. */
export function UploadProgressToast({
  title,
  files,
  verb = "Uploading",
}: {
  title: string;
  files: FileUploadProgress[];
  /** First word of the heading, e.g. "Updating" when adding files to a document. */
  verb?: string;
}) {
  const online = useOnline();
  const total = files.reduce((sum, f) => sum + f.totalBytes, 0);
  const done = files.reduce((sum, f) => sum + fraction(f) * f.totalBytes, 0);
  const percent = total ? Math.floor((done / total) * 100) : 0;

  return (
    <div className="w-full min-w-0">
      <div className="flex justify-between gap-2 text-sm font-medium">
        <span className="truncate">
          {verb} “{title}”
        </span>
        <span className="tabular-nums">{percent}%</span>
      </div>
      {!online && <div className="text-xs text-ember mt-0.5">Waiting for connection… keep this tab open.</div>}
      <ul className="mt-2 space-y-1.5 max-h-40 overflow-y-auto pr-1">
        {files.map((f, i) => (
          <li key={i}>
            <div className="flex justify-between gap-2 text-xs">
              <span className="truncate">{f.name}</span>
              <span className={`shrink-0 tabular-nums ${f.status === "failed" ? "text-destructive" : "opacity-70"}`}>{statusLabel(f)}</span>
            </div>
            <div className="h-1 mt-0.5 rounded bg-black/10 overflow-hidden">
              <div
                className={`h-full rounded transition-[width] duration-200 ${f.status === "failed" ? "bg-destructive" : "bg-primary"}`}
                style={{ width: `${Math.round(fraction(f) * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
