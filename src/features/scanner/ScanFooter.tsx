import { useCallback, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Camera, ImagePlus, ScanLine } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useAuthUser } from "@/hooks/useAuth";
import { useDocSelector, userPath } from "@/hooks/useFirestoreDoc";
import { useFamilyId } from "@/hooks/useFamily";
import { HOUSEHOLD_ROUTE_ID, householdOwner, vaultPath } from "@/lib/vault";
import { readLocal, STORAGE_KEYS, writeLocal } from "@/lib/localStore";
import { formatBytes } from "@/lib/format";
import { addCustomCategory } from "@/services/categories.service";
import { uploadDocument, type UploadSource } from "@/services/documents/documents.service";
import { findCategoryOption } from "@/config/categories";
import { createScanPage, MAX_SCAN_PAGES, pagesToPdf, ScanPageError, startPageFiles, type ScanPage } from "./lib/scanPages";
import type { CustomCategory, UserDoc } from "@/types";
import { DocumentScanner, type SaveCallbacks, type ScanDestination, type ScanSaveRequest } from "./DocumentScanner";

const NO_CATEGORIES: CustomCategory[] = [];
const NOTHING_CREATED: Record<ScanDestination, CustomCategory[]> = { me: [], household: [] };
const selectCustomCategories = (s: { data: UserDoc | null }) => s.data?.customCategories ?? NO_CATEGORIES;

/** Messages we wrote ourselves are safe to show; Firebase internals are not. */
const readableMessage = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : "";
  return message && !/firebase|firestore|storage\//i.test(message) ? message : fallback;
};

/**
 * The scan button in the middle of the phone dock. Tapping it offers
 * the camera or the gallery (several photos at once); the scanner screen then collects more pages, crops,
 * compresses and saves them to the signed-in user's own vault or to the
 * family's Household (the only two vaults the rules let them write).
 */
export default function ScanFooter() {
  const navigate = useNavigate();
  const user = useAuthUser();
  const { familyId } = useFamilyId();
  const [open, setOpen] = useState(false);
  const [chosenDestination, setChosenDestination] = useState<ScanDestination>(() =>
    readLocal(STORAGE_KEYS.scannerDestination) === "household" ? "household" : "me"
  );
  // No family (yet): there is no Household to save to.
  const destination: ScanDestination = familyId ? chosenDestination : "me";
  const toHousehold = destination === "household" && !!familyId;
  // The Household record is only listened to while the scanner is open on it.
  const storedCategories = useDocSelector(
    toHousehold ? (open ? vaultPath(householdOwner(familyId)) : null) : userPath(user?.uid),
    selectCustomCategories
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [adding, setAdding] = useState(0);
  // Categories created during this scan, until the live snapshot includes them.
  const [createdByDestination, setCreated] = useState(NOTHING_CREATED);
  const createdCategories = createdByDestination[destination];
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const pageCount = useRef(0);
  pageCount.current = pages.length;
  // Bumped on discard/save, so photos still being read then don't land in the next scan.
  const session = useRef(0);

  const customCategories = useMemo(
    () => [...storedCategories, ...createdCategories.filter((c) => !storedCategories.some((s) => s.id === c.id))],
    [storedCategories, createdCategories]
  );

  const addFiles = useCallback(async (files: File[]) => {
    if (!files.length) return;
    const current = session.current;
    setOpen(true);
    setAdding((n) => n + 1);
    try {
      for (const file of files) {
        if (session.current !== current) break;
        if (pageCount.current >= MAX_SCAN_PAGES) {
          toast.warning(`A document can have up to ${MAX_SCAN_PAGES} pages.`);
          break;
        }
        try {
          const page = await createScanPage(file);
          if (session.current !== current) break;
          pageCount.current++;
          setPages((all) => [...all, page]);
        } catch (error) {
          toast.error(readableMessage(error, `“${file.name}” couldn't be added.`));
        }
      }
    } finally {
      setAdding((n) => n - 1);
    }
  }, []);

  const onFilesPicked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // so picking the same photo again still fires change
    void addFiles(files);
  };

  const reset = () => {
    session.current++;
    pageCount.current = 0;
    setOpen(false);
    setPages([]);
    setCreated(NOTHING_CREATED);
  };

  const changeDestination = (next: ScanDestination) => {
    setChosenDestination(next);
    writeLocal(STORAGE_KEYS.scannerDestination, next);
  };

  const handleSave = async (request: ScanSaveRequest, { onStatus, onCategoryCreated }: SaveCallbacks) => {
    const uid = user?.uid;
    if (!uid) throw new Error("You're signed out. Sign in again to save.");
    // Captured once: the choice is locked while saving.
    const target = destination;
    const owner = toHousehold ? householdOwner(familyId) : uid;
    const routeId = toHousehold ? HOUSEHOLD_ROUTE_ID : uid;
    const total = pages.length;

    // Everything that doesn't depend on something else starts at once:
    // pages are processed in the background (one at a time) while the
    // category is created, and each page uploads as soon as it's ready.
    const pending = startPageFiles(pages, {
      title: request.title,
      removeBackground: request.removeBackground,
      enhance: request.enhance,
    });

    const categoryReady: Promise<{ key: string; label: string; route: string }> = (async () => {
      if (request.category.kind === "existing") {
        const option = findCategoryOption(request.category.key, customCategories);
        if (!option) throw new Error("That category no longer exists. Choose another one.");
        return { key: option.key, label: option.label, route: option.route };
      }
      let created: CustomCategory;
      try {
        created = await addCustomCategory(owner, request.category.title, request.category.icon);
      } catch (error) {
        throw new Error(readableMessage(error, "The category couldn't be created. Check your connection and try again."));
      }
      setCreated((all) => ({ ...all, [target]: [...all[target], created] }));
      onCategoryCreated(created.id);
      return { key: created.id, label: created.title, route: `custom/${created.id}` };
    })();

    let sources: UploadSource[];
    let category: Awaited<typeof categoryReady>;
    if (request.format === "pdf") {
      // A PDF needs every page first.
      let ready = 0;
      onStatus({ label: `Preparing page 1 of ${total}…`, fraction: 0 });
      const files = pending.map((p) =>
        p.file.then((f) => {
          ready++;
          onStatus({ label: ready < total ? `Preparing page ${ready + 1} of ${total}…` : "Creating PDF…", fraction: ready / total });
          return f;
        })
      );
      const [images, cat] = await Promise.all([Promise.all(files), categoryReady]);
      sources = [await pagesToPdf(images, request.title)];
      category = cat;
    } else {
      onStatus({ label: `Saving 0 of ${total} pages…`, fraction: 0 });
      category = await categoryReady;
      sources = pending.map((p) => ({ name: p.name, estimatedSize: p.estimatedSize, load: () => p.file }));
    }

    const savedFiles: File[] = [];
    try {
      // Pages are already compressed: don't re-encode them a second time.
      await uploadDocument(owner, category.key, request.title, sources, {
        compress: false,
        onProgress: (progress) => {
          const bytes = progress.reduce((s, f) => s + f.totalBytes, 0);
          const sent = progress.reduce((s, f) => s + (f.status === "done" ? f.totalBytes : f.bytesTransferred), 0);
          const done = progress.filter((f) => f.status === "done").length;
          onStatus({
            label: request.format === "pdf" ? "Uploading PDF…" : `Saving ${done} of ${total} pages…`,
            fraction: bytes ? sent / bytes : 0,
          });
        },
      });
      for (const s of sources) savedFiles.push(s instanceof File ? s : await s.load());
    } catch (error) {
      if (error instanceof ScanPageError) throw error;
      console.error("Scan upload failed:", error);
      throw new Error("Upload failed, nothing was saved. Check your connection and tap Try again.");
    }

    const originalBytes = pages.reduce((sum, p) => sum + p.file.size, 0);
    const savedBytes = savedFiles.reduce((sum, f) => sum + f.size, 0);
    reset();
    toast.success(`“${request.title}” saved to ${category.label}${toHousehold ? " in the Household" : ""}`, {
      description:
        originalBytes > savedBytes
          ? `${formatBytes(savedBytes, 1)} (compressed from ${formatBytes(originalBytes, 1)})`
          : undefined,
      action: { label: "View", onClick: () => navigate(`/categories/${routeId}/${category.route}`) },
      duration: 6000,
    });
  };

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="group relative mx-1 grid h-12 w-12 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background outline-none transition-transform active:scale-90 focus-visible:ring-4 focus-visible:ring-signal/30"
            aria-label="Scan a document"
          >
            <span className="absolute inset-0 rounded-full border-2 border-primary/70 animate-pulse-ring" aria-hidden />
            <ScanLine className="h-5 w-5 transition-transform group-hover:scale-110" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" sideOffset={14} className="w-64 p-2">
          <p className="kicker px-3 pt-1 pb-2">New scan</p>
          {/* The file picker must open inside the tap itself, or browsers block it. */}
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-sm font-medium cursor-pointer hover:bg-accent"
            onClick={() => {
              setMenuOpen(false);
              cameraInput.current?.click();
            }}
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Camera className="h-4.5 w-4.5" />
            </span>
            Take photo
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-sm font-medium cursor-pointer hover:bg-accent"
            onClick={() => {
              setMenuOpen(false);
              galleryInput.current?.click();
            }}
          >
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-secondary text-foreground">
              <ImagePlus className="h-4.5 w-4.5" />
            </span>
            Choose from gallery
          </button>
        </PopoverContent>
      </Popover>

      {/* Opens the camera directly on phones; one photo per tap. */}
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={onFilesPicked} />
      <input ref={galleryInput} type="file" accept="image/*" multiple hidden onChange={onFilesPicked} />

      <DocumentScanner
        open={open}
        pages={pages}
        onPagesChange={setPages}
        addingPages={adding > 0}
        customCategories={customCategories}
        destination={familyId ? destination : null}
        onDestinationChange={changeDestination}
        onTakePhoto={() => cameraInput.current?.click()}
        onChooseFromGallery={() => galleryInput.current?.click()}
        onSave={handleSave}
        onDiscard={reset}
      />
    </>
  );
}
