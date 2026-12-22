import type { AttachmentRef } from "@open-bot/contracts";
import { Download, FileText } from "lucide-react";
import { useState } from "react";

import { cx, Dialog } from "../../components/ui.tsx";
import { normalizeUrl } from "@open-bot/client/rpc/settings";
import { useConnection } from "@open-bot/client/state/connection";
import { fileSize } from "@open-bot/client/lib/attachments";

export function MessageAttachments({
  files,
  threadId,
}: {
  files: readonly AttachmentRef[];
  threadId: string;
}) {
  const settings = useConnection((s) => s.settings);
  const [preview, setPreview] = useState<AttachmentRef | null>(null);
  if (!settings) return null;

  const base = `${normalizeUrl(settings.url)}/attachments/${encodeURIComponent(threadId)}`;
  const url = (file: AttachmentRef) =>
    `${base}/${encodeURIComponent(file.id)}?token=${encodeURIComponent(settings.token)}`;
  const images = files.filter((file) => file.kind === "image");

  return (
    <>
      {images.length ? (
        <div className={cx("grid gap-1.5", images.length > 1 && "grid-cols-2")}>
          {images.map((file) => (
            <button
              key={file.id}
              type="button"
              aria-label={`View ${file.name}`}
              className="min-w-0 overflow-hidden rounded-xl bg-card"
              onClick={() => setPreview(file)}
            >
              <img
                src={url(file)}
                alt={file.name}
                loading="lazy"
                referrerPolicy="no-referrer"
                className={cx(
                  "max-h-56 w-full bg-card object-contain",
                  images.length > 1 && "aspect-square",
                )}
              />
            </button>
          ))}
        </div>
      ) : null}
      {files
        .filter((file) => file.kind === "file")
        .map((file) => (
          <FileDownload key={file.id} file={file} url={url(file)} />
        ))}
      {preview ? (
        <Dialog title={preview.name} onClose={() => setPreview(null)} className="sm:max-w-[900px]">
          <img
            src={url(preview)}
            alt={preview.name}
            referrerPolicy="no-referrer"
            className="mx-auto max-h-[76dvh] max-w-full rounded-lg object-contain"
          />
        </Dialog>
      ) : null}
    </>
  );
}

function FileDownload({ file, url }: { file: AttachmentRef; url: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <div className="min-w-0">
      <a
        href={url}
        download={file.name}
        aria-label={`Download ${file.name}`}
        referrerPolicy="no-referrer"
        onClick={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(false);
          try {
            // Cross-origin PDF responses can be inline. A blob URL keeps the download in this window.
            const response = await fetch(url, { referrerPolicy: "no-referrer" });
            if (!response.ok) throw new Error("Download failed");
            const objectUrl = URL.createObjectURL(await response.blob());
            const link = document.createElement("a");
            link.href = objectUrl;
            link.download = file.name;
            link.click();
            setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
          } catch {
            setError(true);
          } finally {
            setBusy(false);
          }
        }}
        className="flex min-w-0 items-center gap-2.5 rounded-xl border border-ink-15 bg-panel px-3 py-2 text-ink hover:bg-inset"
      >
        <FileText className="size-5 shrink-0 text-ink-60" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px]" title={file.name}>
            {file.name}
          </span>
          <span className="block text-[13px] text-ink-60">
            {busy ? "Downloading…" : fileSize(file.size)}
          </span>
        </span>
        <Download className="size-4 shrink-0 text-ink-60" />
      </a>
      {error ? (
        <p role="status" className="mt-1 text-[13px] text-ink-60">
          Couldn’t download this file.
        </p>
      ) : null}
    </div>
  );
}
