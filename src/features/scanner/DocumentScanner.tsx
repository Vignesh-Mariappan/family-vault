import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Crop,
  FileImage,
  FileText,
  House,
  ImagePlus,
  Loader2,
  RotateCw,
  Save,
  Trash2,
  User,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IconPicker } from "@/features/categories/IconPicker";
import { CropEditor } from "./CropEditor";
import { usePageThumbnails } from "./usePageThumbnails";
import {
  CATEGORY_TITLE_MAX_LENGTH,
  normalizeCategoryTitle,
  validateCategoryTitle,
} from "@/services/categoryRules";
import {
  customCategoryOptions,
  DEFAULT_CATEGORY_OPTIONS,
  findCategoryOption,
} from "@/config/categories";
import { effectiveQuad, MAX_SCAN_PAGES, prefetchPages, type ScanOutputFormat, type ScanPage } from "./lib/scanPages";
import type { Quad } from "./lib/geometry";
import type { CustomCategory } from "@/types";
import { readLocal, STORAGE_KEYS, writeLocal } from "@/lib/localStore";
import { cn } from "@/lib/utils";

export type CategoryChoice =
  | { kind: "existing"; key: string }
  | { kind: "new"; title: string; icon: string };

export interface ScanSaveRequest {
  title: string;
  category: CategoryChoice;
  format: ScanOutputFormat;
  removeBackground: boolean;
  enhance: boolean;
}

export interface SaveStatus {
  label: string;
  /** 0..1, or null for an indeterminate step. */
  fraction: number | null;
}

export interface SaveCallbacks {
  onStatus: (status: SaveStatus) => void;
  /** Called once a new category exists, so a retry after a failed upload reuses it. */
  onCategoryCreated: (categoryKey: string) => void;
}

/** Where a scan is saved: the signed-in user's own vault or the family's Household. */
export type ScanDestination = "me" | "household";

const NEW_CATEGORY = "__new__";
export const DOCUMENT_TITLE_MAX_LENGTH = 100;

const PREF_REMOVE_BACKGROUND = STORAGE_KEYS.scannerRemoveBackground;
const PREF_ENHANCE = STORAGE_KEYS.scannerEnhance;
const PREF_FORMAT = STORAGE_KEYS.scannerOutputFormat;
const PREF_CATEGORY = STORAGE_KEYS.scannerLastCategory;

const DESTINATIONS = [
  { value: "me", label: "My vault", Icon: User },
  { value: "household", label: "Household", Icon: House },
] as const;

const readPref = readLocal;
const writePref = writeLocal;

export function DocumentScanner({
  open,
  pages,
  onPagesChange,
  addingPages,
  customCategories,
  destination,
  onDestinationChange,
  onTakePhoto,
  onChooseFromGallery,
  onSave,
  onDiscard,
}: {
  open: boolean;
  pages: ScanPage[];
  onPagesChange: (update: (pages: ScanPage[]) => ScanPage[]) => void;
  /** Photos are still being read. */
  addingPages: boolean;
  /** The chosen destination's custom categories. */
  customCategories: CustomCategory[];
  /** Null when there is no family yet (no Household to save to). */
  destination: ScanDestination | null;
  onDestinationChange: (destination: ScanDestination) => void;
  onTakePhoto: () => void;
  onChooseFromGallery: () => void;
  onSave: (request: ScanSaveRequest, callbacks: SaveCallbacks) => Promise<void>;
  /** Close and throw the scanned pages away. */
  onDiscard: () => void;
}) {
  const [removeBackground, setRemoveBackground] = useState(() => readPref(PREF_REMOVE_BACKGROUND) === "true");
  // On unless turned off: documents are the common case, and the preview shows the result.
  const [enhance, setEnhance] = useState(() => readPref(PREF_ENHANCE) !== "false");
  const [format, setFormat] = useState<ScanOutputFormat>(() => (readPref(PREF_FORMAT) === "images" ? "images" : "pdf"));
  const [title, setTitle] = useState("");
  const [categoryKey, setCategoryKey] = useState<string>(() => readPref(PREF_CATEGORY) ?? DEFAULT_CATEGORY_OPTIONS[0].key);
  const [newCategoryTitle, setNewCategoryTitle] = useState("");
  const [newCategoryIcon, setNewCategoryIcon] = useState<string | null>(null);
  const [cropping, setCropping] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<SaveStatus | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const saving = status !== null;
  const thumbnails = usePageThumbnails(pages, removeBackground, enhance);

  // Process pages in the background while the user reviews and types, so
  // Save mostly just uploads. Debounced: a burst of edits costs one run.
  useEffect(() => {
    const timer = setTimeout(() => prefetchPages(open ? pages : [], removeBackground, enhance), open ? 700 : 0);
    return () => clearTimeout(timer);
  }, [open, pages, removeBackground, enhance]);

  // A remembered category that is unknown (deleted, or custom categories
  // still loading) shows as the first one. Derived rather than written back,
  // so it comes back once the categories have loaded.
  const selectedKey =
    categoryKey === NEW_CATEGORY || findCategoryOption(categoryKey, customCategories)
      ? categoryKey
      : DEFAULT_CATEGORY_OPTIONS[0].key;

  // Fresh form for each new scan.
  useEffect(() => {
    if (!open) {
      setTitle("");
      setTouched(false);
      setSaveError(null);
      setCropping(null);
      setNewCategoryTitle("");
      setNewCategoryIcon(null);
      if (categoryKey === NEW_CATEGORY) setCategoryKey(DEFAULT_CATEGORY_OPTIONS[0].key);
    }
    // Only when opening/closing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const customOptions = useMemo(() => customCategoryOptions(customCategories), [customCategories]);
  const isNewCategory = selectedKey === NEW_CATEGORY;

  const trimmedTitle = title.trim();
  const titleError = !trimmedTitle
    ? "Enter a document name."
    : trimmedTitle.length > DOCUMENT_TITLE_MAX_LENGTH
      ? `Use at most ${DOCUMENT_TITLE_MAX_LENGTH} characters.`
      : null;
  const newCategoryError = isNewCategory
    ? validateCategoryTitle(newCategoryTitle, customCategories) ?? (newCategoryIcon ? null : "Choose an icon for the new category.")
    : null;
  const pagesError = pages.length === 0 ? "Add at least one page." : null;
  const canSave = !titleError && !newCategoryError && !pagesError && !addingPages && !saving;

  const updatePage = (id: string, patch: Partial<ScanPage>) =>
    onPagesChange((all) => all.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const movePage = (index: number, delta: -1 | 1) =>
    onPagesChange((all) => {
      const target = index + delta;
      if (target < 0 || target >= all.length) return all;
      const next = [...all];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const handleRemoveBackground = (on: boolean) => {
    setRemoveBackground(on);
    writePref(PREF_REMOVE_BACKGROUND, String(on));
  };

  const handleEnhance = (on: boolean) => {
    setEnhance(on);
    writePref(PREF_ENHANCE, String(on));
  };

  const handleFormat = (value: ScanOutputFormat) => {
    setFormat(value);
    writePref(PREF_FORMAT, value);
  };

  const requestClose = () => {
    if (saving) return; // the upload is running; closing would hide its progress
    if (pages.length > 0 && !window.confirm(`Discard ${pages.length === 1 ? "this scanned page" : `these ${pages.length} scanned pages`}?`)) return;
    onDiscard();
  };

  const handleSave = async () => {
    setTouched(true);
    if (!canSave) return;
    setSaveError(null);
    setStatus({ label: "Preparing…", fraction: null });
    const category: CategoryChoice = isNewCategory
      ? { kind: "new", title: normalizeCategoryTitle(newCategoryTitle), icon: newCategoryIcon! }
      : { kind: "existing", key: selectedKey };
    try {
      await onSave(
        { title: trimmedTitle, category, format, removeBackground, enhance },
        {
          onStatus: setStatus,
          onCategoryCreated: (key) => {
            setCategoryKey(key);
            writePref(PREF_CATEGORY, key);
          },
        }
      );
      if (!isNewCategory) writePref(PREF_CATEGORY, selectedKey);
    } catch (error) {
      setSaveError(error instanceof Error && error.message ? error.message : "Saving failed. Please try again.");
    } finally {
      setStatus(null);
    }
  };

  const croppingPage = cropping ? pages.find((p) => p.id === cropping) : undefined;
  const pagesWithoutEdge = removeBackground ? pages.filter((p) => !p.manualQuad && !p.detected).length : 0;
  const full = pages.length >= MAX_SCAN_PAGES;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && requestClose()}>
      <DialogContent
        showCloseButton={false}
        className="inset-0 top-0 left-0 translate-x-0 translate-y-0 max-w-none sm:max-w-none w-full h-[100dvh] max-h-none overflow-visible rounded-none border-0 p-0 gap-0 flex flex-col bg-background data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100"
        onInteractOutside={(e) => e.preventDefault()}
      >
        <div className="flex items-center gap-2 border-b pt-safe-2 pr-safe-2 pb-2 pl-safe-2">
          <Button variant="ghost" size="icon" className="cursor-pointer" onClick={requestClose} disabled={saving} aria-label="Close scanner">
            <X />
          </Button>
          <div className="min-w-0">
            <DialogTitle className="text-base">Scan document</DialogTitle>
            <DialogDescription className="text-xs">
              {pages.length} {pages.length === 1 ? "page" : "pages"} · saved to your vault
            </DialogDescription>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto py-4 pr-safe-4 pl-safe-4 space-y-6">
          {/* ---------------------------------------------------- pages */}
          <section aria-label="Pages" className="space-y-3">
            <ol className="grid grid-cols-2 gap-3">
              {pages.map((page, index) => (
                <li key={page.id} className="rounded-2xl border bg-black/20 overflow-hidden flex flex-col">
                  <div className="relative aspect-[3/4] flex items-center justify-center bg-black/40">
                    {thumbnails[page.id] ? (
                      <img src={thumbnails[page.id]} alt={`Page ${index + 1}`} className="max-h-full max-w-full object-contain" />
                    ) : (
                      <Loader2 className="h-6 w-6 animate-spin opacity-60" aria-label="Loading preview" />
                    )}
                    <span className="absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 text-xs tabular-nums">{index + 1}</span>
                    {removeBackground && !effectiveQuad(page, true) && (
                      <span className="absolute bottom-1.5 left-1.5 right-1.5 rounded bg-ember px-1.5 py-0.5 text-[10px] leading-tight text-white text-center">
                        {page.manualQuad ? "Not cropped" : "Edges not found: tap Crop"}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between p-1">
                    <Button variant="ghost" size="icon" className="size-8 cursor-pointer" aria-label={`Move page ${index + 1} earlier`} disabled={index === 0 || saving} onClick={() => movePage(index, -1)}>
                      <ArrowLeft />
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8 cursor-pointer" aria-label={`Rotate page ${index + 1}`} disabled={saving} onClick={() => updatePage(page.id, { rotation: ((page.rotation + 90) % 360) as ScanPage["rotation"] })}>
                      <RotateCw />
                    </Button>
                    {removeBackground && (
                      <Button variant="ghost" size="icon" className="size-8 cursor-pointer" aria-label={`Crop page ${index + 1}`} disabled={saving} onClick={() => setCropping(page.id)}>
                        <Crop />
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" className="size-8 cursor-pointer text-destructive" aria-label={`Remove page ${index + 1}`} disabled={saving} onClick={() => onPagesChange((all) => all.filter((p) => p.id !== page.id))}>
                      <Trash2 />
                    </Button>
                    <Button variant="ghost" size="icon" className="size-8 cursor-pointer" aria-label={`Move page ${index + 1} later`} disabled={index === pages.length - 1 || saving} onClick={() => movePage(index, 1)}>
                      <ArrowRight />
                    </Button>
                  </div>
                </li>
              ))}

              {addingPages && (
                <li className="rounded-lg border border-dashed aspect-[3/4] flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  Reading photo…
                </li>
              )}

              {!full && (
                <li className="rounded-lg border border-dashed flex flex-col items-stretch justify-center gap-2 p-3 min-h-40">
                  <Button className="cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90" onClick={onTakePhoto} disabled={saving}>
                    <Camera /> {pages.length ? "Add page" : "Take photo"}
                  </Button>
                  <Button variant="outline" className="cursor-pointer" onClick={onChooseFromGallery} disabled={saving}>
                    <ImagePlus /> Gallery
                  </Button>
                </li>
              )}
            </ol>
            {full && <p className="text-xs text-muted-foreground">A document can have up to {MAX_SCAN_PAGES} pages.</p>}
            {touched && pagesError && <p className="text-xs text-destructive">{pagesError}</p>}

            <label className="flex items-start gap-3 rounded-2xl border p-3 cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 cursor-pointer accent-[var(--primary)]"
                checked={removeBackground}
                disabled={saving}
                onChange={(e) => handleRemoveBackground(e.target.checked)}
              />
              <span className="text-sm">
                Remove background
                <span className="block text-xs text-muted-foreground">
                  Crops each photo to the document and straightens it. Tap <Crop className="inline h-3 w-3" /> on a page to adjust the corners.
                </span>
                {pagesWithoutEdge > 0 && (
                  <span className="block text-xs text-ember mt-1">
                    {pagesWithoutEdge === 1 ? "1 page needs" : `${pagesWithoutEdge} pages need`} the corners set by hand.
                  </span>
                )}
              </span>
            </label>

            <label className="flex items-start gap-3 rounded-2xl border p-3 cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 cursor-pointer accent-[var(--primary)]"
                checked={enhance}
                disabled={saving}
                onChange={(e) => handleEnhance(e.target.checked)}
              />
              <span className="text-sm">
                Enhance for documents
                <span className="block text-xs text-muted-foreground">
                  Whiter paper, no shadows, sharper text, and a much smaller file. Turn off for photos and
                  colourful cards, which it lightens.
                </span>
              </span>
            </label>
          </section>

          {/* -------------------------------------------------- details */}
          <section aria-label="Document details" className="space-y-4">
            <div className="space-y-1">
              <label htmlFor="scan-title" className="text-sm font-medium">Document name</label>
              <Input
                id="scan-title"
                placeholder="e.g. Aadhaar card, Car insurance 2026"
                value={title}
                maxLength={DOCUMENT_TITLE_MAX_LENGTH}
                enterKeyHint="done"
                autoComplete="off"
                disabled={saving}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => setTouched(true)}
                aria-invalid={touched && !!titleError}
              />
              {touched && titleError && <p className="text-xs text-destructive" role="alert">{titleError}</p>}
            </div>

            {destination && (
              <div className="space-y-1">
                <p id="scan-destination" className="text-sm font-medium">Save to</p>
                <div role="radiogroup" aria-labelledby="scan-destination" className="grid grid-cols-2 gap-1 rounded-full border p-1">
                  {DESTINATIONS.map(({ value, label, Icon }) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={destination === value}
                      disabled={saving}
                      onClick={() => onDestinationChange(value)}
                      className={cn(
                        "flex h-9 cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed",
                        destination === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden />
                      {label}
                    </button>
                  ))}
                </div>
                {destination === "household" && (
                  <p className="text-xs text-muted-foreground">Everyone in the family can see, change and delete it.</p>
                )}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="scan-category" className="text-sm font-medium">Category</label>
              <select
                id="scan-category"
                value={selectedKey}
                disabled={saving}
                onChange={(e) => setCategoryKey(e.target.value)}
                className="border-input dark:bg-input/30 h-9 w-full rounded-md border bg-transparent px-3 text-base md:text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&>*]:bg-background [&_option]:bg-background"
              >
                <optgroup label="Default categories">
                  {DEFAULT_CATEGORY_OPTIONS.map((o) => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </optgroup>
                {customOptions.length > 0 && (
                  <optgroup label={destination === "household" ? "Household categories" : "Your categories"}>
                    {customOptions.map((o) => (
                      <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                  </optgroup>
                )}
                <option value={NEW_CATEGORY}>+ Create a new category…</option>
              </select>
            </div>

            {isNewCategory && (
              <div className="space-y-3 rounded-2xl border p-3">
                <div className="space-y-1">
                  <label htmlFor="scan-new-category" className="text-sm font-medium">New category name</label>
                  <Input
                    id="scan-new-category"
                    placeholder="e.g. Vehicle"
                    value={newCategoryTitle}
                    maxLength={CATEGORY_TITLE_MAX_LENGTH}
                    autoComplete="off"
                    disabled={saving}
                    onChange={(e) => setNewCategoryTitle(e.target.value)}
                  />
                  <div className="flex justify-between text-xs">
                    <span className="text-destructive" role="alert">
                      {touched || newCategoryTitle ? validateCategoryTitle(newCategoryTitle, customCategories) ?? "" : ""}
                    </span>
                    <span className="text-muted-foreground">{newCategoryTitle.length}/{CATEGORY_TITLE_MAX_LENGTH}</span>
                  </div>
                </div>
                <IconPicker value={newCategoryIcon} onChange={setNewCategoryIcon} />
                {touched && !newCategoryIcon && <p className="text-xs text-destructive">Choose an icon for the new category.</p>}
              </div>
            )}

            <fieldset className="space-y-1" disabled={saving}>
              <legend className="text-sm font-medium mb-1">Save as</legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup">
                {([
                  ["pdf", FileText, "One PDF", "All pages in one file"],
                  ["images", FileImage, "Images", "One JPEG per page"],
                ] as const).map(([value, Icon, label, hint]) => (
                  <label
                    key={value}
                    className={`flex items-start gap-2 rounded-2xl border p-3 cursor-pointer ${format === value ? "border-primary bg-primary/10" : ""}`}
                  >
                    <input type="radio" name="scan-format" value={value} checked={format === value} onChange={() => handleFormat(value)} className="sr-only" />
                    <Icon className="h-5 w-5 shrink-0 mt-0.5" />
                    <span className="text-sm leading-tight">
                      {label}
                      <span className="block text-xs text-muted-foreground">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </section>
        </div>

        <div className="safe-bottom space-y-2 border-t pt-3 pr-safe-3 pl-safe-3">
          {status && (
            <div role="status" aria-live="polite">
              <div className="flex justify-between text-xs mb-1">
                <span>{status.label}</span>
                {status.fraction !== null && <span className="tabular-nums">{Math.floor(status.fraction * 100)}%</span>}
              </div>
              <div className="h-1 rounded bg-white/10 overflow-hidden">
                <div
                  className={`h-full bg-primary rounded-full transition-[width] duration-200 ${status.fraction === null ? "w-1/3 animate-pulse" : ""}`}
                  style={status.fraction !== null ? { width: `${Math.round(status.fraction * 100)}%` } : undefined}
                />
              </div>
            </div>
          )}
          {saveError && !status && <p className="text-xs text-destructive" role="alert">{saveError}</p>}
          {touched && !canSave && !saving && !addingPages && (titleError || newCategoryError || pagesError) && (
            <p className="text-xs text-destructive">{pagesError ?? titleError ?? newCategoryError}</p>
          )}
          <Button
            className="w-full h-11 cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90"
            onClick={handleSave}
            disabled={saving || addingPages || (touched && !canSave)}
          >
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
            {saving ? "Saving…" : saveError ? "Try again" : "Save to vault"}
          </Button>
        </div>

        {croppingPage && (
          <CropEditor
            page={croppingPage}
            onCancel={() => setCropping(null)}
            onApply={(quad: Quad) => {
              updatePage(croppingPage.id, { manualQuad: quad });
              setCropping(null);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
