"use client";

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
import { Send, X } from "lucide-react";

import { COMPRESS_PREF_KEY } from "@/utils/compressFile";

export function UploadDrawer({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (title: string, files: File[], compress: boolean) => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [loading, setLoading] = useState(false);
  const [compress, setCompress] = useState(
    () => localStorage.getItem(COMPRESS_PREF_KEY) !== "false"
  );

  const handleCompressChange = (checked: boolean) => {
    setCompress(checked);
    localStorage.setItem(COMPRESS_PREF_KEY, String(checked));
  };

  const handleSubmit = () => {
    onSubmit(title, Array.from(files || []), compress);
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
      <DrawerContent className="max-w-3xl mx-auto bg-blur-image">
        <DrawerHeader>
          <DrawerTitle>Upload Documents</DrawerTitle>
        </DrawerHeader>
        <div className="p-4 space-y-4">
          <Input
            placeholder="Enter document title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <div className="flex items-center gap-2">
            <Input
              type="file"
              id="file-upload"
              accept="image/*,.pdf"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />
            <label htmlFor="file-upload">
              <Button asChild>
                <span>Choose Files</span>
              </Button>
            </label>
          </div>

          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 cursor-pointer"
              checked={compress}
              onChange={(e) => handleCompressChange(e.target.checked)}
            />
            <span>
              Compress documents before uploading
              <span className="block text-xs text-muted-foreground">
                Photos are resized to print quality, PDFs are compressed without
                any loss, and signed PDFs are never changed.
              </span>
            </span>
          </label>

          {files && files.length > 0 ? (
            <div className="mt-2">
              <div>Selected Files</div>
              <ul className="flex flex-col gap-1 max-h-40 overflow-y-auto border p-2 rounded">
                {Array.from(files).map((file, index) => (
                  <li className="text-xs" key={index}>
                    {file.name}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p>No files selected</p>
          )}
        </div>
        <DrawerFooter className="flex gap-4 flex-row">
          <Button
            className="cursor-pointer"
            onClick={handleSubmit}
            disabled={loading || !title || !files || files.length === 0}
            variant={"outline"}
          >
            <Send />
            {loading ? "Uploading..." : "Submit"}
          </Button>
          <Button
            className="cursor-pointer"
            variant="destructive"
            onClick={handleClose}
          >
            <X />
            Cancel
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
