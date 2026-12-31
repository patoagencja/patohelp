"use client";

import { useId, useMemo, useRef, useState, useTransition, type DragEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, FileSpreadsheet, FileUp, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  checkSettings,
  type NetProfitSettings,
  parsePctInput,
  pctInputValue,
  pctPl,
  pluralPl,
  type SettingKey,
} from "@/lib/net-profit/calc";
import {
  type MarginParse,
  type MarginRule,
  type MatchSummary,
  MAX_CSV_BYTES,
  parseMarginsCsv,
  pctText,
  templateCsv,
} from "@/lib/net-profit/margins";
import type { MarginsFileInfo } from "@/lib/net-profit/types";
import { decodeCsvBytes } from "@/lib/shop/parse";
import { cn } from "@/lib/utils";

export type NetProfitSaveResult =
  | { ok: true; message: string }
  | { ok: false; error: string; fields?: Partial<Record<SettingKey, string>> };

export type SettingsSaver = (payload: {
  client: string;
  marginPct: number | null;
  vatPct: number | null;
  feePct: number | null;
  returnPct: number | null;
}) => Promise<NetProfitSaveResult>;

export type MarginsSaver = (payload: { client: string; fileName: string | null; rules: MarginRule[] }) => Promise<NetProfitSaveResult>;

const FIELDS: Array<{ key: SettingKey; label: string; placeholder: string; hint: string }> = [
  {
    key: "marginPct",
    label: "Marża domyślna",
    placeholder: "np. 45",
    hint: "Średnia marża na sprzedaży netto, po koszcie towaru. Dla produktów spoza pliku i dni bez podziału na produkty. Ta sama marża liczy zysk na Przeglądzie.",
  },
  {
    key: "vatPct",
    label: "VAT w przychodzie",
    placeholder: "23",
    hint: "Sklep przesyła sprzedaż brutto, więc odejmujemy VAT. Wpisz 0, jeśli kwoty są netto.",
  },
  {
    key: "feePct",
    label: "Prowizje płatności",
    placeholder: "np. 1,5",
    hint: "Ile bierze operator płatności (np. PayU, Przelewy24) od zamówienia - zwykle 1-2,5%.",
  },
  {
    key: "returnPct",
    label: "Zwroty",
    placeholder: "np. 3",
    hint: "Jaka część sprzedaży wraca. Odliczamy marżę ze zwróconych zamówień - towar wraca na magazyn.",
  },
];

const INPUT =
  "h-11 w-full rounded-[14px] border border-transparent bg-chip pl-3 pr-8 text-sm tabular-nums text-foreground transition-[background-color,box-shadow] placeholder:text-ink-3 hover:bg-[var(--chip-hover)] focus-visible:border-line focus-visible:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:bg-[var(--chip-hover)]";

const dateLabel = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t)
    ? new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long", year: "numeric" }).format(t)
    : null;
};

const quoted = (names: string[], more: number) =>
  `${names.map((n) => `„${n}”`).join(", ")}${more > 0 ? ` i ${more} ${pluralPl(more, "inny", "inne", "innych")}` : ""}`;

function downloadText(text: string, fileName: string) {
  // The BOM makes Polish Excel read the file as UTF-8 (ą, ł, ż intact).
  const blob = new Blob([`\uFEFF${text}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function summaryLine(s: NetProfitSettings, file: MarginsFileInfo | null): string {
  const parts = [
    s.marginPct !== null ? `marża ${pctPl(s.marginPct, 2)}` : "marża nieustawiona",
    `VAT ${pctPl(s.vatPct)}`,
    s.feePct ? `prowizje ${pctPl(s.feePct, 2)}` : "bez prowizji",
    s.returnPct ? `zwroty ${pctPl(s.returnPct, 2)}` : "bez zwrotów",
  ];
  if (file) {
    const bits = [
      file.products ? `${file.products} ${pluralPl(file.products, "produkt", "produkty", "produktów")}` : null,
      file.categories ? `${file.categories} ${pluralPl(file.categories, "kategoria", "kategorie", "kategorii")}` : null,
    ].filter(Boolean);
    parts.push(`marże z pliku: ${bits.join(", ") || `${file.rules} wierszy`}`);
  }
  return parts.join(" · ");
}

// ----------------------------------------------------------------- rates

function RatesForm({
  clientSlug,
  settings,
  save,
}: {
  clientSlug: string;
  settings: NetProfitSettings;
  save?: SettingsSaver;
}) {
  const router = useRouter();
  const id = useId();
  const readOnly = !save;
  const initial = useMemo(
    () =>
      Object.fromEntries(FIELDS.map((f) => [f.key, pctInputValue(settings[f.key])])) as Record<SettingKey, string>,
    [settings]
  );
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<SettingKey, string>>>({});
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = FIELDS.some((f) => values[f.key].trim() !== initial[f.key]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!save) return;
    const parsed = Object.fromEntries(FIELDS.map((f) => [f.key, parsePctInput(values[f.key])])) as Record<SettingKey, number | null | undefined>;
    const checked = checkSettings(parsed);
    if (!checked.ok) {
      setErrors(checked.errors);
      setNote({ tone: "bad", text: "Popraw zaznaczone pola." });
      return;
    }
    setErrors({});
    startTransition(async () => {
      const res = await save({ client: clientSlug, ...checked.settings });
      if (!res.ok) {
        setErrors(res.fields ?? {});
        setNote({ tone: "bad", text: res.error });
        return;
      }
      setNote({ tone: "ok", text: res.message });
      toast.success(res.message);
      router.refresh();
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
        {FIELDS.map((f) => {
          const error = errors[f.key];
          return (
            <div key={f.key} className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-${f.key}`} className="text-sm font-medium text-foreground">
                {f.label}
              </label>
              <div className="relative">
                <input
                  id={`${id}-${f.key}`}
                  inputMode="decimal"
                  autoComplete="off"
                  readOnly={readOnly}
                  value={values[f.key]}
                  placeholder={f.placeholder}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={`${id}-${f.key}-hint`}
                  onChange={(e) => {
                    const v = e.target.value;
                    setValues((prev) => ({ ...prev, [f.key]: v }));
                    if (errors[f.key]) setErrors((prev) => ({ ...prev, [f.key]: undefined }));
                  }}
                  className={cn(INPUT, error && "border-negative ring-1 ring-negative", readOnly && "hover:bg-chip")}
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-3">
                  %
                </span>
              </div>
              <p id={`${id}-${f.key}-hint`} className={cn("text-xs leading-relaxed", error ? "text-negative" : "text-ink-3")}>
                {error ?? f.hint}
              </p>
            </div>
          );
        })}
      </div>
      {!readOnly ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="pill" disabled={pending || !dirty}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Zapisz stawki
          </Button>
          <p
            role="status"
            aria-live="polite"
            className={cn("text-sm", note?.tone === "bad" ? "text-negative" : note?.tone === "ok" ? "text-positive" : "text-ink-2")}
          >
            {note?.text ?? ""}
          </p>
        </div>
      ) : null}
    </form>
  );
}

// ------------------------------------------------------------ the file

const MAX_SHOWN_ERRORS = 8;
const PREVIEW_ROWS = 6;

function ParsePreview({
  fileName,
  parse,
  pending,
  onSave,
  onCancel,
  canSave,
}: {
  fileName: string;
  parse: MarginParse;
  pending: boolean;
  onSave: () => void;
  onCancel: () => void;
  canSave: boolean;
}) {
  const n = parse.rules.length;
  const bad = parse.errors.length;
  return (
    <div className="space-y-3 rounded-[20px] border border-line bg-card p-4" aria-live="polite">
      <div className="flex items-start gap-2.5">
        <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-foreground">{fileName}</p>
          <p className="text-[13px] text-ink-2">
            {parse.ok
              ? `${n} ${pluralPl(n, "marża gotowa", "marże gotowe", "marż gotowych")} do zapisania${bad ? ` · ${bad} ${pluralPl(bad, "wiersz", "wiersze", "wierszy")} z błędem pominiemy` : ""}`
              : "Tego pliku nie da się użyć."}
          </p>
        </div>
      </div>

      {parse.error ? (
        <p className="flex gap-2 rounded-[14px] bg-negative-soft px-3 py-2.5 text-[13px] leading-relaxed text-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-negative" aria-hidden />
          {parse.error}
        </p>
      ) : null}

      {bad ? (
        <div className="rounded-[14px] bg-negative-soft px-3 py-2.5">
          <p className="text-[13px] font-medium text-foreground">
            {bad} {pluralPl(bad, "wiersz", "wiersze", "wierszy")} z błędem{parse.ok ? " - popraw w pliku i wgraj go jeszcze raz albo zapisz bez nich" : ""}:
          </p>
          <ul className="mt-1.5 space-y-1 text-[13px] leading-snug text-ink-2">
            {parse.errors.slice(0, MAX_SHOWN_ERRORS).map((e) => (
              <li key={`${e.line}-${e.message}`}>
                <span className="font-medium tabular-nums text-foreground">Wiersz {e.line}:</span> {e.message}
              </li>
            ))}
          </ul>
          {bad > MAX_SHOWN_ERRORS ? <p className="mt-1 text-[12.5px] text-ink-3">…i {bad - MAX_SHOWN_ERRORS} więcej.</p> : null}
        </div>
      ) : null}

      {parse.warnings.map((w) => (
        <p key={w} className="flex gap-2 rounded-[14px] bg-warning-soft px-3 py-2.5 text-[13px] leading-relaxed text-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          {w}
        </p>
      ))}

      {n ? (
        // Two columns at every width: the category sits under the name, so
        // the margin never scrolls out of a phone screen.
        <div className="rounded-[14px] border border-line">
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">Pierwsze marże z pliku</caption>
            <thead className="text-xs text-ink-3">
              <tr className="border-b border-line">
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {parse.columns.includes("product") ? "Produkt" : parse.columns.includes("sku") ? "SKU" : "Kategoria"}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Marża
                </th>
              </tr>
            </thead>
            <tbody>
              {parse.rules.slice(0, PREVIEW_ROWS).map((r, i) => (
                <tr key={i} className="border-b border-line last:border-b-0">
                  <td className="break-words px-3 py-2 text-foreground [overflow-wrap:anywhere]">
                    {r.product ?? r.sku ?? r.category}
                    {r.product && r.sku ? <span className="ml-1.5 text-ink-3">{r.sku}</span> : null}
                    {r.product || r.sku ? (
                      r.category ? <span className="block text-[12px] text-ink-3">kategoria: {r.category}</span> : null
                    ) : (
                      <span className="block text-[12px] text-ink-3">marża całej kategorii</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums text-foreground">
                    {r.marginPct !== null ? pctText(r.marginPct) : <span className="text-ink-3">z kategorii</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {n > PREVIEW_ROWS ? <p className="border-t border-line px-3 py-2 text-[12.5px] text-ink-3">…i {n - PREVIEW_ROWS} więcej.</p> : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {parse.ok && canSave ? (
          <Button type="button" size="pill" onClick={onSave} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Zapisz {n} {pluralPl(n, "marżę", "marże", "marż")}
          </Button>
        ) : null}
        <Button type="button" variant="chip" size="pill" onClick={onCancel} disabled={pending}>
          {parse.ok ? "Anuluj" : "Wybierz inny plik"}
        </Button>
      </div>
    </div>
  );
}

function MarginsFile({
  clientSlug,
  file,
  products,
  save,
}: {
  clientSlug: string;
  file: MarginsFileInfo | null;
  products: MatchSummary | null;
  save?: MarginsSaver;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ fileName: string; parse: MarginParse } | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [pending, startTransition] = useTransition();
  const readOnly = !save;

  async function readFile(f: File) {
    setNote(null);
    setConfirmRemove(false);
    if (f.size > MAX_CSV_BYTES) {
      setPreview(null);
      setNote({ tone: "bad", text: `Plik ma ${(f.size / 1_000_000).toLocaleString("pl-PL", { maximumFractionDigits: 1 })} MB - mieści się do 1 MB (ok. 5000 produktów).` });
      return;
    }
    try {
      const text = decodeCsvBytes(new Uint8Array(await f.arrayBuffer()));
      setPreview({ fileName: f.name, parse: parseMarginsCsv(text) });
    } catch {
      setPreview(null);
      setNote({ tone: "bad", text: "Nie udało się odczytać pliku - zapisz go jako CSV i spróbuj jeszcze raz." });
    }
  }

  function pick() {
    inputRef.current?.click();
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f && !readOnly) void readFile(f);
  }

  function send(rules: MarginRule[], fileName: string | null) {
    if (!save) return;
    startTransition(async () => {
      const res = await save({ client: clientSlug, fileName, rules });
      if (!res.ok) {
        setNote({ tone: "bad", text: res.error });
        return;
      }
      setPreview(null);
      setConfirmRemove(false);
      setNote({ tone: "ok", text: res.message });
      toast.success(res.message);
      router.refresh();
    });
  }

  const template = () =>
    downloadText(templateCsv((products?.top ?? []).map((p) => p.name)), `marze-${clientSlug}.csv`);

  const uploaded = file ? dateLabel(file.uploadedAt) : null;
  const unmatchedShown = products && file ? products.unmatched.slice(0, 4) : [];
  const unmatchedMore = products && file ? products.productCount - products.matchedCount - unmatchedShown.length : 0;
  const unmatchedShare =
    products && file && products.productRevenue > 0
      ? Math.round(((products.productRevenue - products.matchedRevenue) / products.productRevenue) * 100)
      : 0;

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.txt,text/csv,text/plain"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void readFile(f);
        }}
      />

      {preview ? (
        <ParsePreview
          fileName={preview.fileName}
          parse={preview.parse}
          pending={pending}
          canSave={!readOnly}
          onSave={() => send(preview.parse.rules, preview.fileName)}
          onCancel={() => {
            setPreview(null);
            if (!preview.parse.ok) pick();
          }}
        />
      ) : file ? (
        <div className="space-y-3 rounded-[20px] bg-chip p-4">
          <div className="flex items-start gap-2.5">
            <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
            <div className="min-w-0 text-[13px] leading-relaxed">
              <p className="break-words text-sm font-medium text-foreground">{file.fileName ?? "Marże z pliku"}</p>
              <p className="text-ink-2">
                {[
                  file.products ? `${file.products} ${pluralPl(file.products, "produkt", "produkty", "produktów")}` : null,
                  file.categories ? `${file.categories} ${pluralPl(file.categories, "kategoria", "kategorie", "kategorii")}` : null,
                  uploaded ? `wgrano ${uploaded}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </div>
          {unmatchedShown.length ? (
            <p className="text-[13px] leading-relaxed text-ink-2">
              Bez marży z pliku w tym okresie ({unmatchedShare}% sprzedaży produktów): {quoted(unmatchedShown.map((p) => p.name), unmatchedMore)}.
              Liczymy je z marży domyślnej.
            </p>
          ) : products && file ? (
            <p className="text-[13px] text-positive">Każdy produkt sprzedany w tym okresie ma marżę z pliku.</p>
          ) : null}
          {!readOnly ? (
            confirmRemove ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-foreground">Usunąć marże z pliku? Wszędzie zostanie marża domyślna.</span>
                <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => send([], null)}>
                  {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  Tak, usuń
                </Button>
                <Button type="button" size="sm" variant="chip" disabled={pending} onClick={() => setConfirmRemove(false)}>
                  Nie
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="pill" variant="chip" onClick={pick}>
                  <FileUp aria-hidden />
                  Wgraj nowy plik
                </Button>
                {products?.top.length ? (
                  <Button type="button" size="pill" variant="ghost" onClick={template}>
                    <Download aria-hidden />
                    Lista produktów
                  </Button>
                ) : null}
                <Button type="button" size="pill" variant="ghost" className="text-negative hover:bg-negative-soft" onClick={() => setConfirmRemove(true)}>
                  Usuń
                </Button>
              </div>
            )
          ) : null}
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            if (readOnly) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "rounded-[20px] border border-dashed border-hairline p-4 transition-colors sm:p-5",
            dragging && "border-ring bg-lime-soft"
          )}
        >
          <p className="text-sm font-medium text-foreground">Marże produktów z pliku CSV (opcjonalnie)</p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
            Kolumny: <span className="font-medium text-foreground">produkt</span> (albo <span className="font-medium text-foreground">sku</span>,
            albo <span className="font-medium text-foreground">kategoria</span>) i <span className="font-medium text-foreground">marza</span>. Pierwszy
            wiersz to nagłówek. Nazwy produktów jak w sklepie - wtedy dopasujemy je do sprzedaży.
          </p>
          <pre className="mt-2.5 overflow-x-auto rounded-[12px] bg-chip px-3 py-2 font-mono text-[12px] leading-relaxed text-ink-2">
            {"produkt;marza\nKalendarz ścienny 2027;52\nKubek z nadrukiem;38,5"}
          </pre>
          {!readOnly ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" size="pill" variant="chip" onClick={pick}>
                <FileUp aria-hidden />
                Wybierz plik
              </Button>
              <Button type="button" size="pill" variant="ghost" onClick={template}>
                <Download aria-hidden />
                {products?.top.length ? "Pobierz listę produktów" : "Pobierz wzór"}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <p
        role="status"
        aria-live="polite"
        className={cn("text-sm", note?.tone === "bad" ? "text-negative" : note?.tone === "ok" ? "text-positive" : "text-ink-2", !note && "sr-only")}
      >
        {note?.text ?? ""}
      </p>
    </div>
  );
}

// ------------------------------------------------------------- the panel

/**
 * Margin, VAT, payment fee and return rate, and the margins file. Closed
 * to a one-line summary once net profit is set; open with an invitation
 * while it isn't. `saveSettings` absent = read-only (the demo).
 */
export function NetProfitSettingsPanel({
  clientSlug,
  settings,
  file,
  products,
  configured,
  saveSettings,
  saveMargins,
  readOnlyNote,
}: {
  clientSlug: string;
  settings: NetProfitSettings;
  file: MarginsFileInfo | null;
  products: MatchSummary | null;
  /** Net profit is showing (the default margin is set). */
  configured: boolean;
  saveSettings?: SettingsSaver;
  saveMargins?: MarginsSaver;
  readOnlyNote?: string;
}) {
  const [open, setOpen] = useState(!configured);
  const bodyId = useId();

  return (
    <div className={cn("rounded-tile", configured ? "bg-chip" : "glass animate-rise")} data-print-hide={configured ? true : undefined}>
      {configured ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-14 w-full items-center gap-3 rounded-tile px-5 py-3 text-left transition-colors hover:bg-[var(--chip-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-6"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-foreground">Marże, VAT, prowizje i zwroty</span>
            <span className="block truncate text-[13px] text-ink-3">{summaryLine(settings, file)}</span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn("h-4 w-4 shrink-0 text-ink-2 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")}
          />
        </button>
      ) : (
        <div className="px-5 pt-5 sm:px-6 sm:pt-6">
          <h3 className="kick">Zysk netto</h3>
          <p className="mt-2 text-balance text-[1.25rem] leading-snug tracking-[-0.02em] text-foreground">
            Ile naprawdę zostaje każdego dnia?
          </p>
          <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-ink-2">
            Podaj średnią marżę sklepu, a policzymy zysk po VAT, koszcie towaru, zwrotach, prowizjach i wszystkich reklamach - dzień po
            dniu i za cały okres. Marże poszczególnych produktów możesz dodać z pliku CSV.
          </p>
        </div>
      )}
      <div id={bodyId} hidden={!open} className="px-5 pb-5 pt-4 sm:px-6 sm:pb-6">
        {readOnlyNote ? <p className="mb-4 text-sm text-ink-2">{readOnlyNote}</p> : null}
        <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
          <div className="min-w-0">
            <h4 className="mb-3 text-[13px] font-medium text-ink-2">Stawki</h4>
            {/* Remounted when the saved numbers change, so the inputs show them as stored. */}
            <RatesForm key={JSON.stringify(settings)} clientSlug={clientSlug} settings={settings} save={saveSettings} />
          </div>
          <div className="min-w-0 border-t border-line pt-5 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
            <h4 className="mb-3 text-[13px] font-medium text-ink-2">Marże produktów i kategorii</h4>
            <MarginsFile clientSlug={clientSlug} file={file} products={products} save={saveMargins} />
          </div>
        </div>
      </div>
    </div>
  );
}
