import { memo } from "react";
import { FileImage, FileText, Files } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBytes, formatDocumentDate, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { StoredDocument } from "@/types";
import { DocumentActions, type DocumentActionHandlers } from "./DocumentActions";
import { documentSize } from "./documentView";

export type DocumentViewProps = { documents: StoredDocument[] } & DocumentActionHandlers;

const fileCountLabel = (d: StoredDocument) => pluralize(d.files?.length ?? 0, "file");

/** "Updated 3 Dec 2026" when edited, otherwise "Uploaded …". */
const dateLabel = (d: StoredDocument) => {
  const date = formatDocumentDate(d.updatedAt ?? d.uploadedAt);
  return date ? `${d.updatedAt ? "Updated" : "Uploaded"} ${date}` : "";
};

/** Rows and cards rise in one after another (capped, so long pages don't wait). */
const stagger = (index: number) => ({ animationDelay: `${Math.min(index, 8) * 35}ms` });

/** File-type glyph in a chip tinted by the page's category hue. */
function DocumentIcon({ document, className }: { document: StoredDocument; className?: string }) {
  const files = document.files ?? [];
  const Icon = files.length > 1 ? Files : files[0]?.type?.startsWith("image/") ? FileImage : FileText;
  return (
    <span className={cn("hue-chip grid shrink-0 place-items-center rounded-xl", className)}>
      <Icon className="h-[45%] w-[45%]" aria-hidden />
    </span>
  );
}

export const DocumentTableView = memo(function DocumentTableView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <div className="panel overflow-hidden !rounded-[1.75rem] px-2 py-1">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Document</TableHead>
            <TableHead className="hidden sm:table-cell">Size</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {documents.map((doc, index) => (
            <TableRow key={doc.id} className="animate-rise border-foreground/[0.06] hover:bg-foreground/[0.03]" style={stagger(index)}>
              <TableCell className="whitespace-normal">
                <span className="flex items-center gap-3">
                  <DocumentIcon document={doc} className="h-9 w-9" />
                  <span className="font-medium break-words">{doc.title}</span>
                </span>
              </TableCell>
              <TableCell className="figure hidden text-xs text-muted-foreground sm:table-cell">{formatBytes(documentSize(doc))}</TableCell>
              <TableCell className="text-right">
                <DocumentActions document={doc} {...handlers} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
});

export const DocumentGridView = memo(function DocumentGridView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {documents.map((doc, index) => (
        <div
          key={doc.id}
          className="hue-tile group flex flex-col gap-4 rounded-[1.75rem] p-4 animate-rise transition-transform duration-300 hover:-translate-y-0.5"
          style={stagger(index)}
        >
          <div className="flex items-start justify-between gap-3">
            <DocumentIcon document={doc} className="h-12 w-12 rounded-2xl" />
            <span className="kicker rounded-full bg-background/50 px-2.5 py-1">{formatBytes(documentSize(doc), 1)}</span>
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-lg font-semibold tracking-tight break-words line-clamp-2" title={doc.title}>
              {doc.title}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {fileCountLabel(doc)}
              {dateLabel(doc) && ` · ${dateLabel(doc)}`}
            </p>
          </div>
          <div className="mt-auto border-t border-foreground/10 pt-3">
            <DocumentActions document={doc} {...handlers} />
          </div>
        </div>
      ))}
    </div>
  );
});

export const DocumentListView = memo(function DocumentListView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <ul className="flex flex-col gap-2">
      {documents.map((doc, index) => (
        <li
          key={doc.id}
          className="panel flex flex-col gap-3 !rounded-3xl px-3 py-3 animate-rise sm:flex-row sm:items-center sm:gap-4"
          style={stagger(index)}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DocumentIcon document={doc} className="h-11 w-11 rounded-2xl" />
            <div className="min-w-0">
              <p className="truncate font-semibold" title={doc.title}>
                {doc.title}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {fileCountLabel(doc)} · {formatBytes(documentSize(doc), 1)}
                {dateLabel(doc) && ` · ${dateLabel(doc)}`}
              </p>
            </div>
          </div>
          <DocumentActions document={doc} {...handlers} />
        </li>
      ))}
    </ul>
  );
});
