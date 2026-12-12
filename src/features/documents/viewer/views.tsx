import { memo, useEffect, useRef, useState } from "react";
import { Download, FileWarning, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PdfDocument } from "@/lib/pdf";

export type StageSize = { width: number; height: number };

/** jsdom (and a stage not laid out yet) measures 0: lay out as if 800×600. */
const usable = ({ width, height }: StageSize) => ({ width: width || 800, height: height || 600 });


/** Centred message on the stage: loading, failures, unsupported files. */
export function StageMessage({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-secondary text-muted-foreground">{icon}</span>
      <p className="font-display text-lg font-semibold">{title}</p>
      {children}
    </div>
  );
}

// ---- images ---------------------------------------------------------------

/** Fitted into the stage (never upscaled) at zoom 1; `zoom` scales that. */
export const ImageView = memo(function ImageView({
  src,
  name,
  stage,
  zoom,
  onUnsupported,
}: {
  src: string;
  name: string;
  stage: StageSize;
  zoom: number;
  /** The browser can't decode it (e.g. HEIC outside Safari). */
  onUnsupported: () => void;
}) {
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const { width, height } = usable(stage);
  const pad = 16;
  const fit = natural ? Math.min((width - pad * 2) / natural.width, (height - pad * 2) / natural.height, 1) : 1;
  const size = natural ? { width: Math.max(1, natural.width * fit * zoom), height: Math.max(1, natural.height * fit * zoom) } : null;

  return (
    <div className="flex h-max min-h-full w-max min-w-full items-center justify-center p-4">
      <img
        src={src}
        alt={name}
        draggable={false}
        decoding="async"
        onLoad={(e) => setNatural({ width: e.currentTarget.naturalWidth || 1, height: e.currentTarget.naturalHeight || 1 })}
        onError={onUnsupported}
        className="block max-w-none select-none rounded-lg shadow-2xl"
        style={size ?? { maxWidth: width - pad * 2, maxHeight: height - pad * 2, opacity: 0 }}
      />
    </div>
  );
});

// ---- PDFs -----------------------------------------------------------------

type PdfState = { status: "loading" } | { status: "ready"; doc: PdfDocument } | { status: "error"; password: boolean };

/** Every page, top to bottom, fitted to the stage's width (max 1000 px) at zoom 1. */
export const PdfView = memo(function PdfView({
  file,
  stage,
  zoom,
  root,
  onDownload,
}: {
  file: File;
  stage: StageSize;
  zoom: number;
  /** The scrolling stage, for lazy rendering of the pages near the viewport. */
  root: HTMLElement | null;
  onDownload: () => void;
}) {
  const [state, setState] = useState<PdfState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    let opened: PdfDocument | null = null;
    setState({ status: "loading" });
    (async () => {
      try {
        const { openPdf } = await import("@/lib/pdf");
        const doc = await openPdf(await file.arrayBuffer());
        if (cancelled) return doc.destroy();
        opened = doc;
        setState({ status: "ready", doc });
      } catch (error) {
        if (cancelled) return;
        const password = (error as { name?: string } | null)?.name === "PdfPasswordError";
        if (!password) console.error("Error opening PDF:", error);
        setState({ status: "error", password });
      }
    })();
    return () => {
      cancelled = true;
      opened?.destroy();
    };
  }, [file]);

  if (state.status === "loading")
    return <StageMessage icon={<Loader2 className="h-6 w-6 animate-spin" />} title="Opening PDF…" />;
  if (state.status === "error")
    return (
      <StageMessage
        icon={state.password ? <Lock className="h-6 w-6" /> : <FileWarning className="h-6 w-6" />}
        title={state.password ? "This PDF is password-protected" : "Couldn't open this PDF"}
      >
        <p className="max-w-xs text-sm text-muted-foreground">Download it to open it in another app.</p>
        <DownloadButton onClick={onDownload} />
      </StageMessage>
    );

  const fitWidth = Math.min(usable(stage).width - 32, 1000);
  const cssWidth = fitWidth * zoom;
  // Render sharper only in steps, so pinching doesn't re-render on every frame.
  const detail = zoom <= 1.25 ? 1 : zoom <= 2.5 ? 2.5 : 5;
  const pixelWidth = Math.round(fitWidth * detail * Math.min(window.devicePixelRatio || 1, 3));
  const { pages } = state.doc;

  return (
    <div className="flex w-max min-w-full flex-col items-center gap-4 p-4">
      {pages.map((page, index) => (
        <PdfPage
          key={index}
          doc={state.doc}
          index={index}
          count={pages.length}
          width={cssWidth}
          height={(cssWidth * page.height) / page.width}
          pixelWidth={pixelWidth}
          root={root}
        />
      ))}
    </div>
  );
});

const hasIntersectionObserver = () => typeof IntersectionObserver !== "undefined";

/** One page: a white placeholder of the right size, rendered once it's near the viewport. */
const PdfPage = memo(function PdfPage({
  doc,
  index,
  count,
  width,
  height,
  pixelWidth,
  root,
}: {
  doc: PdfDocument;
  index: number;
  count: number;
  width: number;
  height: number;
  pixelWidth: number;
  root: HTMLElement | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(!hasIntersectionObserver());
  const [image, setImage] = useState<{ url: string; pixelWidth: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const label = `Page ${index + 1} of ${count}`;

  useEffect(() => {
    const el = ref.current;
    if (!el || !hasIntersectionObserver()) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root, rootMargin: "100% 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  const rendered = image?.pixelWidth ?? 0;
  useEffect(() => {
    if (!near || failed || rendered >= pixelWidth) return;
    // Scrolled away before its turn in the render queue: skip it.
    const ctrl = new AbortController();
    doc.renderPage(index, pixelWidth, ctrl.signal).then(
      (blob) => {
        if (ctrl.signal.aborted) return;
        setImage({ url: URL.createObjectURL(blob), pixelWidth });
      },
      (error) => {
        if (ctrl.signal.aborted) return;
        console.error(`Error rendering page ${index + 1}:`, error);
        setFailed(true);
      }
    );
    return () => ctrl.abort();
  }, [near, failed, rendered, pixelWidth, doc, index]);

  // Free each rendered image once it's replaced (sharper version) or the page goes away.
  const url = image?.url;
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  return (
    // White and black on purpose: a PDF page is paper in both themes.
    <div ref={ref} className="relative shrink-0 overflow-hidden rounded-md bg-white shadow-2xl" style={{ width, height }}>
      {url ? (
        <img src={url} alt={label} draggable={false} className="block h-full w-full select-none" />
      ) : (
        <span role="img" aria-label={failed ? `${label} couldn't be shown` : `Loading ${label.toLowerCase()}`} className="absolute inset-0 grid place-items-center text-black/35">
          {failed ? <FileWarning className="h-6 w-6" /> : <Loader2 className="h-6 w-6 animate-spin" />}
        </span>
      )}
    </div>
  );
});

export function DownloadButton({ onClick }: { onClick: () => void }) {
  return (
    <Button className="sheen mt-1 cursor-pointer" onClick={onClick}>
      <Download className="mr-2 h-4 w-4" />
      Download
    </Button>
  );
}
