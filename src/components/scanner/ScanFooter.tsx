import { useCallback, useMemo, useRef, useState, type ChangeEvent } from "react";
import { ScanLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuthState } from "react-firebase-hooks/auth";
import { toast } from "sonner";
import { auth } from "@/firebase/firebase";
import useGetUserData from "@/hooks/useGetUserData";
import { addCustomCategory } from "@/utils/customCategories";
import { uploadDocument } from "@/utils/uploadDocument";
import { formatBytes } from "@/utils/utils";
import { findCategoryOption } from "@/utils/scan/categoryOptions";
import { buildScanFiles, createScanPage, MAX_SCAN_PAGES, type ScanPage } from "@/utils/scan/scanPages";
import type { CustomCategory } from "@/utils/types";
import { DocumentScanner, type SaveCallbacks, type ScanSaveRequest } from "./DocumentScanner";

/** Messages we wrote ourselves are safe to show; Firebase internals are not. */
const readableMessage = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : "";
  return message && !/firebase|firestore|storage\//i.test(message) ? message : fallback;
};

/**
 * Bottom bar on phones with a PhonePe-style scan button. Tapping it opens the
 * camera straight away; the scanner screen then collects more pages, crops,
 * compresses and saves them to the signed-in user's own vault (Firestore
 * rules only let a user write their own record).
 */
export function ScanFooter() {
  const navigate = useNavigate();
  const [user] = useAuthState(auth);
  const { userData } = useGetUserData(user?.uid);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [adding, setAdding] = useState(0);
  // Categories created during this scan, until the live snapshot includes them.
  const [createdCategories, setCreatedCategories] = useState<CustomCategory[]>([]);
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const pageCount = useRef(0);
  pageCount.current = pages.length;
  // Bumped on discard/save, so photos still being read then don't land in the next scan.
  const session = useRef(0);

  const customCategories = useMemo(() => {
    const stored: CustomCategory[] = userData?.customCategories ?? [];
    return [...stored, ...createdCategories.filter((c) => !stored.some((s) => s.id === c.id))];
  }, [userData?.customCategories, createdCategories]);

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
    setCreatedCategories([]);
  };

  const handleSave = async (request: ScanSaveRequest, { onStatus, onCategoryCreated }: SaveCallbacks) => {
    const uid = user?.uid;
    if (!uid) throw new Error("You're signed out. Sign in again to save.");

    const files = await buildScanFiles(pages, {
      title: request.title,
      removeBackground: request.removeBackground,
      format: request.format,
      onProgress: ({ done, total }) =>
        onStatus({ label: done < total ? `Preparing page ${done + 1} of ${total}…` : "Finishing…", fraction: total ? done / total : null }),
    });

    let categoryKey: string;
    let categoryLabel: string;
    let route: string;
    if (request.category.kind === "new") {
      onStatus({ label: "Creating category…", fraction: null });
      let created: CustomCategory;
      try {
        created = await addCustomCategory(uid, request.category.title, request.category.icon);
      } catch (error) {
        throw new Error(readableMessage(error, "The category couldn't be created. Check your connection and try again."));
      }
      setCreatedCategories((all) => [...all, created]);
      onCategoryCreated(created.id);
      categoryKey = created.id;
      categoryLabel = created.title;
      route = `custom/${created.id}`;
    } else {
      const option = findCategoryOption(request.category.key, customCategories);
      if (!option) throw new Error("That category no longer exists. Choose another one.");
      categoryKey = option.key;
      categoryLabel = option.label;
      route = option.route;
    }

    const originalBytes = pages.reduce((sum, p) => sum + p.file.size, 0);
    const savedBytes = files.reduce((sum, f) => sum + f.size, 0);
    onStatus({ label: "Uploading…", fraction: 0 });
    try {
      // Files are already compressed: don't re-encode them a second time.
      await uploadDocument(uid, categoryKey, request.title, files, {
        compress: false,
        onProgress: (progress) => {
          const total = progress.reduce((s, f) => s + f.totalBytes, 0);
          const done = progress.reduce((s, f) => s + (f.status === "done" ? f.totalBytes : f.bytesTransferred), 0);
          onStatus({ label: "Uploading…", fraction: total ? done / total : 0 });
        },
      });
    } catch (error) {
      console.error("Scan upload failed:", error);
      throw new Error("Upload failed, nothing was saved. Check your connection and tap Try again.");
    }

    reset();
    toast.success(`“${request.title}” saved to ${categoryLabel}`, {
      description:
        originalBytes > savedBytes
          ? `${formatBytes(savedBytes, 1)} (compressed from ${formatBytes(originalBytes, 1)})`
          : undefined,
      action: { label: "View", onClick: () => navigate(`/categories/${uid}/${route}`) },
      duration: 6000,
    });
  };

  return (
    <>
      <footer className="relative z-10 border-t flex justify-center pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => cameraInput.current?.click()}
          className="-mt-6 flex flex-col items-center gap-0.5 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          aria-label="Scan a document"
        >
          <span className="h-14 w-14 rounded-full bg-indigo-600 shadow-lg shadow-indigo-900/50 flex items-center justify-center active:scale-95 transition-transform">
            <ScanLine className="h-7 w-7 text-white" />
          </span>
          <span className="text-xs font-medium">Scan</span>
        </button>
      </footer>

      {/* Opens the camera directly on phones; one photo per tap. */}
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={onFilesPicked} />
      <input ref={galleryInput} type="file" accept="image/*" multiple hidden onChange={onFilesPicked} />

      <DocumentScanner
        open={open}
        pages={pages}
        onPagesChange={setPages}
        addingPages={adding > 0}
        customCategories={customCategories}
        onTakePhoto={() => cameraInput.current?.click()}
        onChooseFromGallery={() => galleryInput.current?.click()}
        onSave={handleSave}
        onDiscard={reset}
      />
    </>
  );
}
