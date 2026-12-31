"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileX2, Film, FolderOpen, Loader2, Send } from "lucide-react";
import { toast } from "sonner";

import { finalizeCreativeUpload, prepareCreativeUpload } from "@/app/(dashboard)/[clientSlug]/akceptacja/actions";
import { FIELD } from "@/components/dashboard/approvals/atoms";
import { putFile, putFileError } from "@/components/dashboard/approvals/put-file";
import { Button } from "@/components/ui/button";
import {
  ACCEPT_ATTR,
  CAPTION_MAX,
  LIMITS_HINT,
  TITLE_MAX,
  formatBytes,
  validateUploadFile,
  validateUploadMeta,
  type ApprovalItem,
} from "@/lib/approvals/rules";
import { cn } from "@/lib/utils";

type Picked = { file: File; url: string; kind: "image" | "video" | null; invalid: string | null };

/**
 * Agency only: "Wyślij poprawioną wersję" of a design the client sent back.
 * One replacement file, the title and ad text carried over (editable - the
 * client may have asked for a different headline). It goes up straight to
 * the bucket like a new design, then lands in the client's queue as
 * "Wersja N+1" next to the comment it answers.
 */
export function ReviseForm({
  item,
  clientSlug,
  onDone,
  onCancel,
  idPrefix,
}: {
  item: ApprovalItem;
  clientSlug: string;
  onDone: () => void;
  onCancel: () => void;
  idPrefix: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [title, setTitle] = useState(item.title);
  const [caption, setCaption] = useState(item.caption ?? "");
  const [phase, setPhase] = useState<"idle" | "uploading" | "saving">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const next = item.version + 1;
  const busy = phase !== "idle";

  // The preview's object URL goes with the file it shows.
  useEffect(() => () => {
    if (picked) URL.revokeObjectURL(picked.url);
  }, [picked]);

  // Leaving mid-upload loses the file: the browser asks first.
  useEffect(() => {
    if (!busy) return;
    const hold = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [busy]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    const check = validateUploadFile(file);
    setError(null);
    setPicked({
      file,
      url: URL.createObjectURL(file),
      kind: check.ok ? check.value.kind : null,
      invalid: check.ok ? null : check.error,
    });
  };

  const submit = async () => {
    if (!picked || picked.invalid || busy) return;
    const meta = { title, caption, placement: item.placement, batchName: null };
    const fields = validateUploadMeta(meta);
    if (!fields.ok) {
      setError(fields.error);
      return;
    }
    setError(null);
    setPhase("uploading");
    setProgress(0);
    const offline = { ok: false as const, error: "Brak połączenia z serwerem. Spróbuj ponownie." };
    const prep = await prepareCreativeUpload({
      clientSlug,
      parentId: item.id,
      file: { name: picked.file.name, type: picked.file.type, size: picked.file.size },
      meta,
    }).catch(() => offline);
    if (!prep.ok) {
      setPhase("idle");
      setError(prep.error);
      return;
    }
    try {
      await putFile(prep.signedUrl, picked.file.slice(0, picked.file.size, prep.mime), setProgress);
    } catch (err) {
      setPhase("idle");
      setError(putFileError(err));
      return;
    }
    setPhase("saving");
    const fin = await finalizeCreativeUpload({ clientSlug, path: prep.path, meta, parentId: item.id }).catch(() => offline);
    setPhase("idle");
    if (!fin.ok) {
      setError(fin.error);
      return;
    }
    toast.success(`Wysłano wersję ${next} „${fields.value.title}”`, {
      description: "Klient zobaczy ją obok poprzedniej, razem ze swoimi uwagami.",
    });
    onDone();
    router.refresh();
  };

  const thumb = "relative max-h-full max-w-full rounded-[5px] object-contain shadow-[0_4px_14px_-6px_rgb(0_0_0/0.35)]";

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!busy) pick(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "flex items-center gap-3 rounded-[20px] border-[1.5px] border-dashed p-3 transition-colors",
          dragOver ? "border-foreground/40 bg-[var(--chip-hover)]" : "border-foreground/[0.14] bg-chip"
        )}
      >
        <span className="relative grid h-[4.5rem] w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-[14px] bg-card/70 p-1.5 dark:bg-[var(--chip)]">
          {picked?.kind === "image" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL
            <img src={picked.url} alt="" className={thumb} />
          ) : picked?.kind === "video" ? (
            <>
              <Film aria-hidden className="absolute h-5 w-5 text-ink-3" strokeWidth={1.6} />
              <video src={`${picked.url}#t=0.1`} muted playsInline preload="metadata" aria-hidden className={thumb} />
            </>
          ) : picked ? (
            <FileX2 className="h-6 w-6 text-negative" strokeWidth={1.6} aria-hidden />
          ) : (
            <span className="text-[13px] font-medium tabular-nums text-ink-3">W{next}</span>
          )}
          {phase === "uploading" ? (
            <span className="absolute inset-x-1.5 bottom-1.5 h-1.5 overflow-hidden rounded-full bg-black/30" aria-hidden>
              <span
                className="block h-full rounded-full bg-white transition-[width] duration-200"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </span>
          ) : null}
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          {picked ? (
            <p className="line-clamp-2 text-[13px] leading-snug text-ink-2 [overflow-wrap:anywhere]">
              {picked.file.name} · {formatBytes(picked.file.size)}
              {phase === "uploading" ? ` · wysyłam ${Math.round(progress * 100)}%` : phase === "saving" ? " · zapisuję…" : ""}
            </p>
          ) : (
            <p className="text-[15px] font-medium leading-snug">Przeciągnij tutaj poprawiony plik</p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
          >
            <FolderOpen aria-hidden />
            {picked ? "Zmień plik" : "Wybierz z dysku"}
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="sr-only"
          tabIndex={-1}
          aria-label="Wybierz poprawiony plik"
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs leading-relaxed text-ink-3">{LIMITS_HINT}</p>

      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-tytul`} className="text-sm font-medium">
          Tytuł
        </label>
        <input
          id={`${idPrefix}-tytul`}
          value={title}
          maxLength={TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          disabled={busy}
          className={cn(FIELD, "h-11 py-0 font-medium")}
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${idPrefix}-tekst`} className="text-sm font-medium">
          Tekst reklamy <span className="font-normal text-ink-3">(opcjonalnie)</span>
        </label>
        <textarea
          id={`${idPrefix}-tekst`}
          value={caption}
          rows={3}
          maxLength={CAPTION_MAX}
          onChange={(e) => setCaption(e.target.value)}
          disabled={busy}
          className={cn(FIELD, "min-h-20 resize-y py-2.5 leading-snug")}
        />
      </div>

      {picked?.invalid || error ? (
        <p role="alert" className="text-[13px] leading-snug text-negative">
          {picked?.invalid ?? error}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="submit" size="pill" className="flex-1" disabled={busy || !picked || !!picked.invalid}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          {busy ? "Wysyłam…" : `Wyślij wersję ${next}`}
        </Button>
        <Button type="button" size="pill" variant="ghost" onClick={onCancel} disabled={busy}>
          Anuluj
        </Button>
      </div>
    </form>
  );
}
