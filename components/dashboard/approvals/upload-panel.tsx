"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, FileX2, Film, FolderOpen, Loader2, Send, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";

import { finalizeCreativeUpload, prepareCreativeUpload } from "@/app/(dashboard)/[clientSlug]/akceptacja/actions";
import { Button } from "@/components/ui/button";
import {
  ACCEPT_ATTR,
  BATCH_NAME_MAX,
  CAPTION_MAX,
  LIMITS_HINT,
  MAX_FILES_PER_BATCH,
  PLACEMENTS,
  PLACEMENT_LABEL,
  TITLE_MAX,
  formatBytes,
  guessPlacement,
  projectsCount,
  titleFromFileName,
  validateUploadFile,
  validateUploadMeta,
  type Placement,
} from "@/lib/approvals/rules";
import { cn } from "@/lib/utils";

const FIELD =
  "w-full rounded-[14px] border border-transparent bg-card/70 px-3.5 text-[15px] shadow-[0_1px_2px_rgb(0_0_0/0.03)] transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-card focus-visible:border-line focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 dark:bg-[var(--chip)] dark:hover:bg-[var(--chip-hover)] dark:focus-visible:bg-[var(--chip-hover)]";

type DraftState = "idle" | "uploading" | "saving" | "done" | "error";

interface Draft {
  key: string;
  file: File;
  previewUrl: string;
  kind: "image" | "video" | null;
  /** Why the file can't go up at all (format, size); null = it can. */
  invalid: string | null;
  title: string;
  caption: string;
  placement: Placement | "";
  /** The agency picked a placement itself: the shape guess stays out. */
  placementTouched: boolean;
  state: DraftState;
  progress: number;
  error: string | null;
}

let seq = 0;
const nextKey = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * Straight to Storage with the signed upload URL - the same request
 * supabase-js's uploadToSignedUrl makes, through XHR for the progress bar
 * a 50 MB video deserves.
 */
function putFile(signedUrl: string, body: Blob, onProgress: (share: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (key) {
      xhr.setRequestHeader("apikey", key);
      xhr.setRequestHeader("Authorization", `Bearer ${key}`);
    }
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(xhr.status === 413 || xhr.status === 400 ? "rejected" : `http-${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new Error("network"));
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", body);
    xhr.send(form);
  });
}

function DraftPreview({ draft, onShape }: { draft: Draft; onShape: (w: number, h: number) => void }) {
  // Same mat as the tab's thumbnails: the whole design, never cropped.
  const media = "relative max-h-full max-w-full rounded-[5px] object-contain shadow-[0_4px_14px_-6px_rgb(0_0_0/0.35)]";
  if (draft.kind === "video") {
    return (
      <span className="grid h-full w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center p-2">
        <Film aria-hidden className="absolute h-6 w-6 text-ink-3" strokeWidth={1.6} />
        <video
          src={`${draft.previewUrl}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          aria-hidden
          onLoadedMetadata={(e) => onShape(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
          className={media}
        />
      </span>
    );
  }
  if (draft.kind === "image") {
    return (
      <span className="grid h-full w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center p-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
        <img
          src={draft.previewUrl}
          alt=""
          onLoad={(e) => onShape(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
          className={media}
        />
      </span>
    );
  }
  return (
    <span className="grid h-full w-full place-items-center text-negative">
      <FileX2 className="h-6 w-6" strokeWidth={1.6} aria-hidden />
    </span>
  );
}

/**
 * Agency only: send one or more designs (a "zestaw") to the client for
 * approval. Each file gets a title (from its name), an optional ad text and
 * a placement (guessed from its shape). Files go up one by one, straight to
 * the private bucket; the client sees them in the tab right after.
 */
export function UploadPanel({ clientSlug }: { clientSlug: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [batchName, setBatchName] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [running, setRunning] = useState(false);
  const batchRef = useRef<string | null>(null);

  // Object URLs are freed with their row; these cover leaving the page.
  const live = useRef<Draft[]>([]);
  live.current = drafts;
  useEffect(() => () => live.current.forEach((d) => URL.revokeObjectURL(d.previewUrl)), []);

  // Leaving mid-upload loses the rest of the zestaw: the browser asks first.
  useEffect(() => {
    if (!running) return;
    const hold = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [running]);

  const patch = (key: string, p: Partial<Draft>) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...p } : d)));

  const add = (files: FileList | File[]) => {
    const incoming = Array.from(files);
    if (!incoming.length) return;
    const room = MAX_FILES_PER_BATCH - drafts.length;
    if (incoming.length > room) {
      toast.error(`Jeden zestaw to najwyżej ${MAX_FILES_PER_BATCH} plików - resztę wyślij w kolejnym.`);
    }
    const fresh = incoming.slice(0, Math.max(0, room)).map((file): Draft => {
      const check = validateUploadFile(file);
      return {
        key: nextKey(),
        file,
        previewUrl: URL.createObjectURL(file),
        kind: check.ok ? check.value.kind : null,
        invalid: check.ok ? null : check.error,
        title: titleFromFileName(file.name),
        caption: "",
        placement: "",
        placementTouched: false,
        state: "idle",
        progress: 0,
        error: null,
      };
    });
    setDrafts((list) => [...list, ...fresh]);
  };

  const remove = (key: string) =>
    setDrafts((list) => {
      const d = list.find((x) => x.key === key);
      if (d) URL.revokeObjectURL(d.previewUrl);
      return list.filter((x) => x.key !== key);
    });

  const clear = () => {
    drafts.forEach((d) => URL.revokeObjectURL(d.previewUrl));
    setDrafts([]);
    setBatchName("");
    batchRef.current = null;
  };

  const sendable = drafts.filter((d) => !d.invalid && d.state !== "done");

  const submit = async () => {
    if (running || !sendable.length) return;
    // Every field first: better to fix a title now than half a zestaw later.
    let blocked = false;
    for (const d of sendable) {
      const meta = validateUploadMeta({ title: d.title, caption: d.caption, placement: d.placement, batchName });
      if (!meta.ok) {
        patch(d.key, { state: "error", error: meta.error });
        blocked = true;
      }
    }
    if (blocked) return;

    setRunning(true);
    // A retry after a failed file joins the same zestaw.
    let batchId = batchRef.current;
    const doneKeys = new Set<string>();
    for (const d of sendable) {
      const meta = { title: d.title, caption: d.caption, placement: d.placement || null, batchName };
      patch(d.key, { state: "uploading", progress: 0, error: null });
      const prep = await prepareCreativeUpload({
        clientSlug,
        batchId,
        file: { name: d.file.name, type: d.file.type, size: d.file.size },
        meta,
      }).catch(() => ({ ok: false as const, error: "Brak połączenia z serwerem. Spróbuj ponownie." }));
      if (!prep.ok) {
        patch(d.key, { state: "error", error: prep.error });
        // Without the table or bucket nothing else will go either.
        if (/aktualizacji bazy|uprawnień|Sesja wygasła/.test(prep.error)) break;
        continue;
      }
      batchId = prep.batchId;
      batchRef.current = batchId;
      try {
        // The type Storage records is the one checked here, not whatever
        // the browser guessed (empty for some .mov files).
        await putFile(prep.signedUrl, d.file.slice(0, d.file.size, prep.mime), (p) => patch(d.key, { progress: p }));
      } catch (err) {
        patch(d.key, {
          state: "error",
          error:
            err instanceof Error && err.message === "rejected"
              ? "Serwer odrzucił plik - sprawdź format i rozmiar."
              : "Wysyłka przerwana - sprawdź połączenie i spróbuj ponownie.",
        });
        continue;
      }
      patch(d.key, { state: "saving", progress: 1 });
      const fin = await finalizeCreativeUpload({ clientSlug, path: prep.path, meta }).catch(() => ({
        ok: false as const,
        error: "Brak połączenia z serwerem. Spróbuj ponownie.",
      }));
      if (!fin.ok) {
        patch(d.key, { state: "error", error: fin.error });
        continue;
      }
      patch(d.key, { state: "done" });
      doneKeys.add(d.key);
    }
    setRunning(false);

    if (doneKeys.size) {
      toast.success(`Wysłano ${projectsCount(doneKeys.size)} do akceptacji`, {
        description: "Klient zobaczy je w zakładce „Do akceptacji”.",
      });
      // Sent rows leave the form; failed ones stay with their message.
      for (const d of live.current) if (doneKeys.has(d.key)) URL.revokeObjectURL(d.previewUrl);
      const rest = live.current.filter((d) => !doneKeys.has(d.key) && !d.invalid);
      setDrafts((list) => list.filter((d) => !doneKeys.has(d.key)));
      if (!rest.length) {
        setBatchName("");
        batchRef.current = null;
      }
      router.refresh();
    }
  };

  return (
    <section
      aria-labelledby="akceptacja-wyslij"
      className="glass rounded-glass p-4 animate-rise sm:p-6"
      style={{ "--d": ".08s" } as React.CSSProperties}
    >
      <div className="flex items-start gap-3.5">
        <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-chip text-ink-2">
          <UploadCloud className="h-5 w-5" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 space-y-0.5">
          <h2 id="akceptacja-wyslij" className="text-section-title">
            Wyślij projekty do akceptacji
          </h2>
          <p className="text-sm leading-relaxed text-ink-3">
            Klient zobaczy je w zakładce „Do akceptacji” i odpowie jednym kliknięciem. Ten panel widzi tylko agencja.
          </p>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!running) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (!running) add(e.dataTransfer.files);
        }}
        className={cn(
          "mt-5 flex flex-col items-center justify-center gap-2.5 rounded-[24px] border-[1.5px] border-dashed px-5 text-center transition-colors",
          drafts.length ? "py-5" : "py-9 sm:py-10",
          dragOver ? "border-foreground/40 bg-[var(--chip-hover)]" : "border-foreground/[0.14] bg-chip"
        )}
      >
        <p className="text-[15px] font-medium">
          {drafts.length ? "Dodaj kolejne pliki do zestawu" : "Przeciągnij tutaj grafiki albo filmy"}
        </p>
        <Button
          type="button"
          variant="outline"
          size="pill"
          onClick={() => inputRef.current?.click()}
          disabled={running || drafts.length >= MAX_FILES_PER_BATCH}
        >
          <FolderOpen aria-hidden />
          Wybierz z dysku
        </Button>
        <p className="text-xs leading-relaxed text-ink-3">
          {LIMITS_HINT} · do {MAX_FILES_PER_BATCH} plików naraz
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="sr-only"
          tabIndex={-1}
          aria-label="Wybierz pliki z dysku"
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {drafts.length ? (
        <div className="mt-6 space-y-5">
          <div className="grid gap-1.5 sm:max-w-md">
            <label htmlFor="akceptacja-zestaw" className="text-sm font-medium">
              Nazwa zestawu <span className="font-normal text-ink-3">(opcjonalnie)</span>
            </label>
            <input
              id="akceptacja-zestaw"
              value={batchName}
              maxLength={BATCH_NAME_MAX}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="np. Kampania wiosenna - odsłona 1"
              disabled={running}
              className={cn(FIELD, "h-11 bg-chip dark:bg-chip")}
            />
            <p className="text-xs text-ink-3">Pliki poniżej trafią do klienta razem, jako jeden zestaw.</p>
          </div>

          <ul className="space-y-3">
            {drafts.map((d) => {
              const busy = d.state === "uploading" || d.state === "saving";
              const locked = running || d.state === "done";
              return (
                <li key={d.key} className="relative rounded-[22px] bg-chip p-3 sm:p-4">
                  <button
                    type="button"
                    onClick={() => remove(d.key)}
                    disabled={running}
                    aria-label={`Usuń ${d.title || d.file.name}`}
                    className="absolute right-1.5 top-1.5 grid h-11 w-11 place-items-center rounded-full text-ink-2 transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 sm:right-2.5 sm:top-2.5"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                  {/* Phones: the preview with the file's line beside it, then
                      title, placement and ad text at full width. sm+: all of
                      it in the column next to the preview. */}
                  <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-x-4">
                    <div className="relative row-start-1 h-[4.5rem] w-[4.5rem] overflow-hidden rounded-[14px] bg-card/70 sm:row-span-3 sm:h-28 sm:w-28 sm:rounded-[16px] dark:bg-[var(--chip)]">
                      <DraftPreview
                        draft={d}
                        onShape={(w, h) => {
                          const guess = guessPlacement(w, h);
                          setDrafts((list) =>
                            list.map((x) =>
                              x.key === d.key && !x.placementTouched && !x.placement && guess ? { ...x, placement: guess } : x
                            )
                          );
                        }}
                      />
                      {busy ? (
                        <span className="absolute inset-x-2 bottom-2 h-1.5 overflow-hidden rounded-full bg-black/30" aria-hidden>
                          <span
                            className="block h-full rounded-full bg-white transition-[width] duration-200"
                            style={{ width: `${Math.round(d.progress * 100)}%` }}
                          />
                        </span>
                      ) : null}
                      {d.state === "done" ? (
                        <span className="absolute inset-0 grid place-items-center bg-black/35 text-white" aria-hidden>
                          <CircleCheck className="h-7 w-7" />
                        </span>
                      ) : null}
                    </div>

                    {/* The file: name, size, progress, and what went wrong. */}
                    <div className="col-start-2 row-start-1 min-w-0 space-y-1 self-center pr-10 sm:row-start-3 sm:self-start sm:pr-0">
                      {d.invalid ? <p className="truncate text-[15px] font-medium">{d.file.name}</p> : null}
                      <p className="line-clamp-2 text-xs text-ink-3 [overflow-wrap:anywhere] sm:line-clamp-1">
                        {d.invalid ? formatBytes(d.file.size) : `${d.file.name} · ${formatBytes(d.file.size)}`}
                        {d.state === "uploading"
                          ? ` · wysyłam ${Math.round(d.progress * 100)}%`
                          : d.state === "saving"
                            ? " · zapisuję…"
                            : d.state === "done"
                              ? " · wysłane"
                              : ""}
                      </p>
                      {d.invalid || d.error ? (
                        <p role="alert" className="text-[13px] leading-snug text-negative">
                          {d.invalid ?? d.error}
                        </p>
                      ) : null}
                    </div>

                    {d.invalid ? null : (
                      <>
                        <div className="col-span-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:pr-12">
                          <label htmlFor={`tytul-${d.key}`} className="sr-only">
                            Tytuł projektu
                          </label>
                          <input
                            id={`tytul-${d.key}`}
                            value={d.title}
                            maxLength={TITLE_MAX}
                            onChange={(e) => patch(d.key, { title: e.target.value, state: "idle", error: null })}
                            placeholder="Tytuł projektu"
                            disabled={locked}
                            className={cn(FIELD, "h-11 font-medium")}
                          />
                        </div>
                        <div className="col-span-2 row-start-3 grid gap-2 sm:col-span-1 sm:col-start-2 sm:row-start-2 sm:grid-cols-[14rem_minmax(0,1fr)]">
                          <div>
                            <label htmlFor={`miejsce-${d.key}`} className="sr-only">
                              Miejsce emisji
                            </label>
                            <select
                              id={`miejsce-${d.key}`}
                              value={d.placement}
                              onChange={(e) =>
                                patch(d.key, { placement: e.target.value as Placement | "", placementTouched: true })
                              }
                              disabled={locked}
                              className={cn(FIELD, "h-11 pr-9")}
                            >
                              <option value="">Miejsce emisji: dowolne</option>
                              {PLACEMENTS.map((p) => (
                                <option key={p} value={p}>
                                  {PLACEMENT_LABEL[p]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`tekst-${d.key}`} className="sr-only">
                              Tekst reklamy
                            </label>
                            <textarea
                              id={`tekst-${d.key}`}
                              value={d.caption}
                              rows={1}
                              maxLength={CAPTION_MAX}
                              onChange={(e) => patch(d.key, { caption: e.target.value, state: "idle", error: null })}
                              placeholder="Tekst reklamy (opcjonalnie)"
                              disabled={locked}
                              className={cn(FIELD, "block min-h-11 resize-y py-2.5 leading-snug")}
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-sm text-ink-3">
              {sendable.length
                ? `${projectsCount(sendable.length)} gotowe do wysłania`
                : "Brak plików, które można wysłać"}
              {drafts.length > sendable.length && drafts.some((d) => d.invalid)
                ? ` · pominięte: ${drafts.filter((d) => d.invalid).length}`
                : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" size="pill" onClick={clear} disabled={running}>
                Wyczyść
              </Button>
              <Button type="button" size="pill" onClick={submit} disabled={running || !sendable.length}>
                {running ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
                {running ? "Wysyłam…" : `Wyślij do akceptacji (${sendable.length})`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
