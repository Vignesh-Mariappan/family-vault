import { useState } from "react";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FileText, Send, UploadCloud, X } from "lucide-react";
import { DropZone, Field, SwitchRow } from "@/components/FormBits";
import { formatBytes } from "@/lib/format";

import { readCompressPreference, saveCompressPreference } from "./documentView";
import { MAX_FILES_PER_DOCUMENT, tooManyFilesMessage } from "@/config/documents";

export function UploadDrawer({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  /** Called as the drawer closes; the upload continues in the background. */
  onSubmit: (title: string, files: File[], compress: boolean) => unknown;
}) {
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [compress, setCompress] = useState(readCompressPreference);

  const handleCompressChange = (checked: boolean) => {
    setCompress(checked);
    saveCompressPreference(checked);
  };

  const fileCount = files?.length ?? 0;
  const tooMany = fileCount > MAX_FILES_PER_DOCUMENT;

  const handleSubmit = () => {
    void onSubmit(title, Array.from(files || []), compress);
    handleClose();
  };

  const handleClose = () => {
    setTitle("");
    setFiles(null);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files;
    if (selectedFiles && selectedFiles.length > 0) {
      setTitle(selectedFiles[0].name.split(".").slice(0, -1).join("."));
    }
    setFiles(selectedFiles);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DrawerContent>
        <DrawerHeader className="text-left">
          <p className="kicker">New document</p>
          <DrawerTitle>Upload Documents</DrawerTitle>
        </DrawerHeader>
        <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-2">
          <input type="file" id="file-upload" accept="image/*,.pdf" multiple onChange={handleFileChange} className="sr-only" />
          {files && files.length > 0 ? (
            <div className="flex flex-col gap-2">
              <ul className="flex max-h-44 flex-col gap-1.5 overflow-y-auto" aria-label="Selected files">
                {Array.from(files).map((file, index) => (
                  <li key={index} className="flex items-center gap-3 rounded-2xl bg-secondary/70 px-3 py-2 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-signal" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span className="figure shrink-0 text-xs text-muted-foreground">{formatBytes(file.size, 1)}</span>
                  </li>
                ))}
              </ul>
              <label htmlFor="file-upload" className="self-start cursor-pointer text-sm font-semibold text-signal hover:underline underline-offset-4">
                Choose different files
              </label>
            </div>
          ) : (
            <DropZone
              htmlFor="file-upload"
              icon={<UploadCloud className="h-5 w-5" aria-hidden />}
              title="Choose Files"
              hint="Photos or PDFs · pick several to keep them together"
            />
          )}

          {tooMany && (
            <p className="rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
              {tooManyFilesMessage(fileCount)}
            </p>
          )}

          <Field label="Title" htmlFor="upload-title">
            <Input id="upload-title" placeholder="Enter document title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>

          <SwitchRow
            checked={compress}
            onChange={handleCompressChange}
            title="Compress documents before uploading"
            description="Photos are resized to print quality, PDFs are compressed without any loss, and signed PDFs are never changed."
          />
        </div>
        <DrawerFooter className="flex-row gap-2">
          <Button className="flex-1 cursor-pointer" variant="ghost" onClick={handleClose}>
            <X />
            Cancel
          </Button>
          <Button className="flex-[2] cursor-pointer" onClick={handleSubmit} disabled={!title || fileCount === 0 || tooMany}>
            <Send />
            Submit
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
