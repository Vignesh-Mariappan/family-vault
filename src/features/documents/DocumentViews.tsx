import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { memo } from "react";
import { m } from "framer-motion";
import { formatBytes, formatDocumentDate, pluralize } from "@/lib/format";
import type { StoredDocument } from "@/types";
import { documentSize } from "./documentView";
import { FileImage, FileText, Files } from "lucide-react";
import { DocumentActions, type DocumentActionHandlers } from "./DocumentActions";

export type DocumentViewProps = { documents: StoredDocument[] } & DocumentActionHandlers;

const fileCountLabel = (d: StoredDocument) => pluralize(d.files?.length ?? 0, "file");

/** "Updated 3 Dec 2026" when edited, otherwise "Uploaded …". */
const dateLabel = (d: StoredDocument) => {
  const date = formatDocumentDate(d.updatedAt ?? d.uploadedAt);
  return date ? `${d.updatedAt ? "Updated" : "Uploaded"} ${date}` : "";
};

function DocumentIcon({ document, className }: { document: StoredDocument; className?: string }) {
  const files = document.files ?? [];
  const Icon =
    files.length > 1
      ? Files
      : files[0]?.type?.startsWith("image/")
        ? FileImage
        : FileText;
  return <Icon className={className} aria-hidden />;
}

export const DocumentTableView = memo(function DocumentTableView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="text-white">Document Name</TableHead>
          <TableHead className="text-white hidden sm:table-cell">Size</TableHead>
          <TableHead className="text-right text-white">Action</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="bg-transparent">
        {documents.map((doc) => (
          <m.tr
            key={doc.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5 }}
          >
            <TableCell className="text-md whitespace-normal break-words">{doc.title}</TableCell>
            <TableCell className="text-xs hidden sm:table-cell">{formatBytes(documentSize(doc))}</TableCell>
            <TableCell className="text-right">
              <DocumentActions document={doc} {...handlers} />
            </TableCell>
          </m.tr>
        ))}
      </TableBody>
    </Table>
  );
});

export const DocumentGridView = memo(function DocumentGridView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
      {documents.map((doc) => (
        <m.div
          key={doc.id}
          className="flex flex-col gap-3 rounded-xl border bg-card/60 backdrop-blur p-4 shadow-sm"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="rounded-lg bg-indigo-600/10 p-2.5 shrink-0">
              <DocumentIcon document={doc} className="h-6 w-6 text-indigo-600" />
            </div>
            <div className="min-w-0">
              <h3 className="font-medium break-words line-clamp-2" title={doc.title}>{doc.title}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {fileCountLabel(doc)} · {formatBytes(documentSize(doc), 1)}
              </p>
              {dateLabel(doc) && <p className="text-xs text-muted-foreground">{dateLabel(doc)}</p>}
            </div>
          </div>
          <div className="mt-auto pt-2 border-t">
            <DocumentActions document={doc} {...handlers} />
          </div>
        </m.div>
      ))}
    </div>
  );
});

export const DocumentListView = memo(function DocumentListView({ documents, ...handlers }: DocumentViewProps) {
  return (
    <ul className="divide-y rounded-xl border bg-card/40">
      {documents.map((doc) => (
        <m.li
          key={doc.id}
          className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3 }}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <DocumentIcon document={doc} className="h-5 w-5 shrink-0 text-indigo-600" />
            <div className="min-w-0">
              <p className="font-medium truncate" title={doc.title}>{doc.title}</p>
              <p className="text-xs text-muted-foreground truncate">
                {fileCountLabel(doc)} · {formatBytes(documentSize(doc), 1)}
                {dateLabel(doc) && ` · ${dateLabel(doc)}`}
              </p>
            </div>
          </div>
          <DocumentActions document={doc} {...handlers} />
        </m.li>
      ))}
    </ul>
  );
});
