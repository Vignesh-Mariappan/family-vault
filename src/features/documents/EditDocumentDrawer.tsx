import { useEffect, useRef, useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/FormBits";
import { Button } from "@/components/ui/button";
import { FilePlus2, RotateCcw, Save, Trash2, X } from "lucide-react";
import type { DocumentEdit } from "@/services/documents/documents.service";
import type { StoredDocument } from "@/types";
import { formatBytes } from "@/lib/format";
import { readCompressPreference, saveCompressPreference } from "./documentView";
import { MAX_FILES_PER_DOCUMENT, tooManyFilesMessage } from "@/config/documents";

/**
 * Bottom drawer to edit one document: rename it, remove some of its files
 * and add new ones; it must keep at least one file in total. Like the upload
 * drawer it closes on Save; progress and the result are shown in a toast.
 */
export function EditDocumentDrawer({
  open,
  document,
  onClose,
  onSubmit,
  editInProgress,
}: {
  open: boolean;
  /** The document as last seen; kept while the drawer animates closed. */
  document: StoredDocument | null;
  onClose: () => void;
  onSubmit: (edit: DocumentEdit, compress: boolean) => void;
  /** Another edit is still saving: Save is disabled until it finishes. */
  editInProgress: boolean;
}) {
  const [title, setTitle] = useState("");
  const [removedUrls, setRemovedUrls] = useState<Set<string>>(new Set());
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [compress, setCompress] = useState(readCompressPreference);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Start fresh every time the drawer opens (it stays mounted between uses).
  const documentId = document?.id;
  useEffect(() => {
    if (!open) return;
    setTitle(document?.title ?? "");
    setRemovedUrls(new Set());
    setNewFiles([]);
    setCompress(readCompressPreference());
    // Only on open / switching document: live updates of the same document
    // (e.g. from another tab) must not wipe what the user has typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, documentId]);

  if (!document) return null;

  const existing = document.files ?? [];
  // A removed URL that no longer exists (changed in another tab) doesn't count.
  const removedCount = existing.filter((f) => removedUrls.has(f.url)).length;
  const keptCount = existing.length - removedCount;
  const trimmedTitle = title.trim();
  const changed =
    trimmedTitle !== document.title || removedCount > 0 || newFiles.length > 0;
  const titleError = trimmedTitle ? "" : "Enter a document title.";
  // Kept existing files + new files: the document must never end up empty.
  const totalCount = keptCount + newFiles.length;
  const tooMany = totalCount > MAX_FILES_PER_DOCUMENT;
  const canSave = !titleError && totalCount > 0 && !tooMany && changed && !editInProgress;

  const toggleRemoved = (url: string) =>
    setRemovedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else if (totalCount > 1) next.add(url); // never remove the document's last file
      return next;
    });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    setNewFiles((prev) => [...prev, ...picked]);
    // Let the same file be picked again after removing it from the list.
    e.target.value = "";
  };

  const handleCompressChange = (checked: boolean) => {
    setCompress(checked);
    saveCompressPreference(checked);
  };

  const handleSubmit = () => {
    if (!canSave) return;
    onSubmit(
      {
        title: trimmedTitle,
        removeUrls: existing.filter((f) => removedUrls.has(f.url)).map((f) => f.url),
        newFiles,
      },
      compress
    );
    onClose();
  };

  return (
    <Drawer open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DrawerContent>
        <DrawerHeader className="text-left">
          <p className="kicker">Edit</p>
          <DrawerTitle>Edit Document</DrawerTitle>
          <DrawerDescription>
            Rename it, remove files or add new ones. It must keep at least one file.
          </DrawerDescription>
        </DrawerHeader>
        <form
          className="flex flex-col gap-4 overflow-y-auto px-4 pb-2"
          onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}
        >
          <div className="space-y-1">
            <Input
              placeholder="Enter document title"
              aria-label="Document title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-invalid={!!titleError}
            />
            {titleError && <p className="text-xs text-destructive" role="alert">{titleError}</p>}
          </div>

          <div>
            <div className="kicker mb-2">Files</div>
            <ul className="flex flex-col gap-1.5 max-h-52 overflow-y-auto" aria-label="Document files">
              {existing.map((file) => {
                const removed = removedUrls.has(file.url);
                const isLastFile = !removed && totalCount === 1;
                return (
                  <li key={file.url} className="flex items-center justify-between gap-2 rounded-2xl bg-secondary/70 py-1.5 pl-3 pr-1.5 text-sm">
                    <span className="truncate">
                      <span className={removed ? "line-through opacity-50" : ""}>{file.name}</span>
                      <span className="ml-2 text-xs opacity-60">{formatBytes(file.size || 0, 1)}</span>
                      {removed && <span className="ml-2 text-xs text-destructive">will be removed</span>}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 cursor-pointer"
                      disabled={isLastFile}
                      title={
                        removed
                          ? "Keep this file"
                          : isLastFile
                            ? "A document needs at least one file"
                            : "Remove this file"
                      }
                      aria-label={removed ? `Keep ${file.name}` : `Remove ${file.name}`}
                      onClick={() => toggleRemoved(file.url)}
                    >
                      {removed ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5 text-destructive" />}
                    </Button>
                  </li>
                );
              })}
              {newFiles.map((file, index) => (
                <li key={`new-${index}`} className="flex items-center justify-between gap-2 rounded-2xl border border-signal/30 bg-primary/10 py-1.5 pl-3 pr-1.5 text-sm">
                  <span className="truncate">
                    {file.name}
                    <span className="ml-2 text-xs opacity-60">{formatBytes(file.size, 1)}</span>
                    <span className="ml-2 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-foreground">new</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 cursor-pointer"
                    disabled={totalCount === 1}
                    title={totalCount === 1 ? "A document needs at least one file" : "Don't add this file"}
                    aria-label={`Don't add ${file.name}`}
                    onClick={() => setNewFiles((prev) => prev.filter((_, i) => i !== index))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
            {totalCount === 1 && (
              <p className="text-xs text-muted-foreground mt-1">
                A document needs at least one file. To replace this one, add the new file first, then remove it.
              </p>
            )}
            {totalCount === 0 && (
              <p className="text-xs text-destructive mt-1" role="alert">
                A document needs at least one file. Keep a file or add a new one.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf"
              multiple
              onChange={handleFileChange}
              className="hidden"
              aria-label="Add files"
            />
            <Button type="button" variant="outline" className="cursor-pointer" onClick={() => fileInputRef.current?.click()}>
              <FilePlus2 />
              Add Files
            </Button>
          </div>

          {newFiles.length > 0 && (
            <SwitchRow
              checked={compress}
              onChange={handleCompressChange}
              title="Compress new documents before uploading"
              description="Photos are resized to print quality, PDFs are compressed without any loss, and signed PDFs are never changed."
            />
          )}

          {tooMany && (
            <p className="rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
              {tooManyFilesMessage(totalCount)}
            </p>
          )}

          {editInProgress && (
            <p className="rounded-2xl bg-ember/10 px-3 py-2 text-xs text-ember" role="status">
              Another document is still being updated. You can save once it has finished.
            </p>
          )}
          {/* Lets Enter in the title field submit the form */}
          <button type="submit" hidden />
        </form>
        <DrawerFooter className="flex-row gap-2">
          <Button className="flex-1 cursor-pointer" variant="ghost" onClick={onClose}>
            <X />
            Cancel
          </Button>
          <Button className="flex-[2] cursor-pointer" onClick={handleSubmit} disabled={!canSave}>
            <Save />
            Save
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
