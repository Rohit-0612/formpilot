"use client";

import { useEffect, useRef } from "react";

import {
  type IrField,
  type MaskedFormIR,
  type PageInfo,
  usePageImage,
} from "@/lib/api/documents";
import { userMessage } from "@/lib/api/errors";
import { GROUP_ORDER, type ReviewGroup, reviewGroup } from "@/lib/api/review-state";

/**
 * What the viewer shows: the IR kind, plus "comb" for display only. The IR has no comb kind
 * (decision D8: a comb row is a text field with max_chars = its number of cells). On flat and
 * scanned documents max_chars only comes from comb rows; on fillable documents it comes from
 * /MaxLen, which is a text field with a length limit, not cells.
 */
type DisplayKind = IrField["kind"] | "comb";
type SourceKind = MaskedFormIR["source_kind"];

function displayKind(field: IrField, sourceKind: SourceKind): DisplayKind {
  return field.kind === "text" && field.max_chars && sourceKind !== "fillable" ? "comb" : field.kind;
}

const KIND_NAME: Record<DisplayKind, string> = {
  text: "Text",
  comb: "Comb",
  checkbox: "Checkbox",
  radio: "Radio group",
  choice: "Choice",
  date: "Date",
  signature: "Signature",
  unknown: "Unknown",
};

// Full class names (Tailwind only sees literal strings).
export const GROUP_STYLE: Record<ReviewGroup, { box: string; swatch: string; name: string }> = {
  suggested: { box: "border-amber-500 bg-amber-400/20", swatch: "bg-amber-500", name: "Suggested" },
  check: { box: "border-rose-600 bg-rose-500/15", swatch: "bg-rose-600", name: "Needs a check" },
  ready: { box: "border-blue-600 bg-blue-500/10", swatch: "bg-blue-600", name: "Ready to confirm" },
  confirmed: { box: "border-emerald-600 bg-emerald-500/15", swatch: "bg-emerald-600", name: "Confirmed" },
  empty: { box: "border-dashed border-slate-500 bg-transparent", swatch: "bg-slate-400", name: "Empty" },
  never: { box: "border-dotted border-slate-400 bg-slate-400/10", swatch: "bg-slate-300", name: "Never filled" },
};

function percent(value: number, total: number): string {
  return `${(100 * value) / total}%`;
}

/** Position of an IR box (points, top-left of the displayed page) over the page image. */
function boxStyle(bbox: IrField["bbox"], page: PageInfo) {
  return {
    left: percent(bbox.x0, page.width),
    top: percent(bbox.y0, page.height),
    width: percent(bbox.x1 - bbox.x0, page.width),
    height: percent(bbox.y1 - bbox.y0, page.height),
  };
}

/** The field's printed label, kind and review status; never its value. */
function describe(field: IrField, sourceKind: SourceKind): string {
  const kind = displayKind(field, sourceKind);
  let name = KIND_NAME[kind];
  if (kind === "comb") {
    name = `Comb (${field.max_chars} cells)`;
  } else if (kind === "text" && field.max_chars) {
    name = `Text, max ${field.max_chars} characters`;
  }
  const status = GROUP_STYLE[reviewGroup(field)].name;
  return [field.label_text, name, status].filter(Boolean).join(" · ");
}

function PageImage({ documentId, page }: { documentId: string; page: number }) {
  const image = usePageImage(documentId, page);
  const ref = useRef<HTMLImageElement>(null);

  // The object URL lives exactly as long as this effect: assigned through the ref (no state),
  // revoked on cleanup, so it is also correct when StrictMode runs effects twice.
  useEffect(() => {
    const element = ref.current;
    if (!image.data || !element) {
      return;
    }
    const url = URL.createObjectURL(image.data);
    element.src = url;
    return () => {
      element.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [image.data]);

  if (image.isError) {
    return (
      <p role="alert" className="absolute inset-0 flex items-center justify-center p-4 text-sm text-red-700">
        {userMessage(image.error)}
      </p>
    );
  }
  return (
    <>
      {image.isPending ? (
        <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">
          Loading page…
        </p>
      ) : null}
      {/* A blob URL from an authenticated fetch: next/image cannot load it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={ref} alt={`Page ${page + 1}`} className="absolute inset-0 h-full w-full" />
    </>
  );
}

export function PageViewer({
  documentId,
  ir,
  page,
  onPage,
  selectedId,
  onSelect,
}: {
  documentId: string;
  ir: MaskedFormIR;
  page: number;
  onPage: (page: number) => void;
  selectedId: string | null;
  onSelect: (fieldId: string) => void;
}) {
  const info = ir.pages[page];
  const fields = (ir.fields ?? []).filter((field) => field.bbox.page === page);
  const groups = GROUP_ORDER.filter((group) => fields.some((f) => reviewGroup(f) === group));

  return (
    <section aria-label="Page viewer">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPage(page - 1)}
            disabled={page === 0}
            className="rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100 disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {page + 1} of {ir.pages.length}
          </span>
          <button
            type="button"
            onClick={() => onPage(page + 1)}
            disabled={page >= ir.pages.length - 1}
            className="rounded-md border border-slate-300 px-3 py-1.5 font-medium hover:bg-slate-100 disabled:opacity-40"
          >
            Next
          </button>
        </div>
        <ul className="flex flex-wrap gap-3" aria-label="Legend">
          {groups.map((group) => (
            <li key={group} className="flex items-center gap-1.5">
              <span className={`inline-block h-3 w-3 rounded-sm ${GROUP_STYLE[group].swatch}`} />
              {GROUP_STYLE[group].name} ({fields.filter((f) => reviewGroup(f) === group).length})
            </li>
          ))}
        </ul>
      </div>

      {info.text_layer !== "ok" ? (
        <p role="status" className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This page has no usable text layer; its fields will be detected with OCR in a later
          version.
        </p>
      ) : fields.length === 0 ? (
        <p role="status" className="mb-3 text-sm text-slate-500">
          No fields were detected on this page.
        </p>
      ) : null}

      <div
        className="relative w-full overflow-hidden border border-slate-200 bg-white shadow-sm"
        style={{ aspectRatio: `${info.width} / ${info.height}` }}
      >
        <PageImage key={page} documentId={documentId} page={page} />
        {fields.map((field) => (
          <div key={field.id}>
            <button
              type="button"
              title={describe(field, ir.source_kind)}
              aria-label={describe(field, ir.source_kind)}
              aria-pressed={field.id === selectedId}
              onClick={() => onSelect(field.id)}
              className={`absolute border-2 ${GROUP_STYLE[reviewGroup(field)].box} ${
                field.id === selectedId ? "ring-2 ring-slate-900 ring-offset-1" : ""
              } cursor-pointer hover:brightness-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900`}
              style={boxStyle(field.bbox, info)}
            />
            {field.kind === "radio"
              ? (field.options ?? []).map((option) =>
                  option.bbox ? (
                    <div
                      key={option.value}
                      title={option.label ?? option.value}
                      className="pointer-events-none absolute border border-purple-800"
                      style={boxStyle(option.bbox, info)}
                    />
                  ) : null,
                )
              : null}
          </div>
        ))}
      </div>
    </section>
  );
}
