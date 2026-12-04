"use client";

import { type FormEvent, useState } from "react";

import { GROUP_STYLE, PageViewer } from "@/components/page-viewer";
import type { DocumentInfo, IrField, MaskedFormIR } from "@/lib/api/documents";
import { userMessage } from "@/lib/api/errors";
import { useDocumentJob } from "@/lib/api/questions";
import { downloadOutput, type FieldEdit, useConfirmAll, useEditField, useRender } from "@/lib/api/review";
import {
  GROUP_ORDER,
  type ReviewGroup,
  bulkConfirmable,
  canConfirm,
  filledName,
  isMasked,
  isTick,
  notes,
  reviewGroup,
  shownValue,
  sourceLabel,
  typeName,
  typeSource,
  wontPrint,
} from "@/lib/api/review-state";

const inputClass =
  "w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none";
const primaryButton =
  "rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50";
const secondaryButton =
  "rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50";

const GROUP_HEADING: Record<ReviewGroup, string> = {
  suggested: "Suggested from your profile: check and confirm each one",
  check: "Needs a check: confirm or fix each one",
  ready: "Ready: confirm all at once",
  confirmed: "Confirmed: printed in the filled PDF, except any marked “Won’t print”",
  empty: "Empty: answer the questions above, or type a value",
  never: "Never filled by FormPilot",
};

/** Long groups start folded so the ones that need the user stay in view. */
const FOLDED: ReadonlySet<ReviewGroup> = new Set(["empty", "never"]);

function fieldTitle(field: IrField): string {
  return field.label_text || field.question_text || typeName(field);
}

function GroupBadge({ group }: { group: ReviewGroup }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
      <span className={`inline-block h-2 w-2 rounded-full ${GROUP_STYLE[group].swatch}`} />
      {GROUP_STYLE[group].name}
    </span>
  );
}

// --- the selected field --------------------------------------------------------------------

function FieldPanel({ documentId, field }: { documentId: string; field: IrField }) {
  const edit = useEditField(documentId);
  const group = reviewGroup(field);
  const value = shownValue(field);
  const masked = isMasked(field.value);
  // A masked value is never put back into the input: the user types the full value anew.
  const [draft, setDraft] = useState(masked || isTick(field) ? "" : (field.value ?? ""));
  const source = sourceLabel(field);
  const type = typeSource(field);
  const editable = group !== "never" && !isTick(field);

  function send(change: FieldEdit) {
    edit.mutate({ fieldId: field.id, edit: change });
  }

  function onSave(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) {
      send({ value: draft });
    }
  }

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4" aria-live="polite">
      <div>
        <h3 className="text-base font-semibold" lang="und">
          {fieldTitle(field)}
        </h3>
        {field.question_text && field.question_text !== fieldTitle(field) ? (
          <p className="mt-0.5 text-xs text-slate-500">{field.question_text}</p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <GroupBadge group={group} />
          {source ? (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium">{source}</span>
          ) : null}
          <span>Page {field.bbox.page + 1}</span>
        </div>
      </div>

      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Value</p>
        <p className={`mt-1 break-words text-sm ${value ? "font-medium" : "text-slate-400"}`}>
          {value ?? "No value yet"}
        </p>
        {type ? <p className="mt-1 text-xs text-slate-500">Field type: {type}</p> : null}
      </div>

      {notes(field).length ? (
        <ul className="space-y-1.5 text-xs">
          {notes(field).map((note) => (
            <li
              key={note.text}
              className={`rounded-md px-2.5 py-1.5 ${
                note.tone === "warning"
                  ? "border border-rose-200 bg-rose-50 text-rose-800"
                  : "bg-slate-50 text-slate-700"
              }`}
            >
              {note.text}
            </li>
          ))}
        </ul>
      ) : null}

      {group === "never" ? null : (
        <div className="space-y-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap gap-2">
            {canConfirm(field) ? (
              <button
                type="button"
                disabled={edit.isPending}
                onClick={() => send({ confirmed: true })}
                className={primaryButton}
              >
                {group === "suggested" ? "Accept suggestion" : "Confirm"}
              </button>
            ) : null}
            {field.status === "confirmed" ? (
              <button
                type="button"
                disabled={edit.isPending}
                onClick={() => send({ confirmed: false })}
                className={secondaryButton}
              >
                Unconfirm
              </button>
            ) : null}
            {value !== null ? (
              <button
                type="button"
                disabled={edit.isPending}
                onClick={() => send({ value: null })}
                className={secondaryButton}
              >
                {group === "suggested" ? "Reject suggestion" : "Clear"}
              </button>
            ) : null}
          </div>
          {editable ? (
            <form onSubmit={onSave} className="space-y-2">
              <label className="block text-xs text-slate-600" htmlFor={`edit-${field.id}`}>
                {value ? "Change the value" : "Type a value"}
              </label>
              <input
                id={`edit-${field.id}`}
                autoComplete="off"
                value={draft}
                placeholder={masked ? "Type the full value to replace it" : undefined}
                onChange={(event) => setDraft(event.target.value)}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={edit.isPending || !draft.trim()}
                className={secondaryButton}
              >
                Save
              </button>
            </form>
          ) : isTick(field) && value === null ? (
            <p className="text-xs text-slate-500">Answer the tick-box question above.</p>
          ) : null}
          {edit.isError ? (
            <p role="alert" className="text-xs text-red-700">
              {userMessage(edit.error)}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

// --- the list of fields --------------------------------------------------------------------

function FieldRow({
  documentId,
  field,
  selected,
  onSelect,
}: {
  documentId: string;
  field: IrField;
  selected: boolean;
  onSelect: () => void;
}) {
  const edit = useEditField(documentId);
  const value = shownValue(field);
  const suggested = reviewGroup(field) === "suggested";
  return (
    <li
      className={`flex items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm ${
        selected ? "bg-slate-100" : "hover:bg-slate-50"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="min-w-0 flex-1 text-left"
      >
        <span className="block truncate font-medium" lang="und">
          {fieldTitle(field)}
        </span>
        <span className="block truncate text-xs text-slate-500">
          Page {field.bbox.page + 1}
          {value ? ` · ${value}` : ""}
        </span>
      </button>
      {wontPrint(field) ? (
        <span className="shrink-0 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-800">
          Won&rsquo;t print
        </span>
      ) : null}
      {suggested ? (
        <button
          type="button"
          disabled={edit.isPending}
          onClick={() => edit.mutate({ fieldId: field.id, edit: { confirmed: true } })}
          className={secondaryButton}
        >
          Confirm
        </button>
      ) : null}
    </li>
  );
}

function FieldList({
  documentId,
  fields,
  selectedId,
  onSelect,
}: {
  documentId: string;
  fields: IrField[];
  selectedId: string | null;
  onSelect: (field: IrField) => void;
}) {
  return (
    <div className="space-y-3">
      {GROUP_ORDER.map((group) => {
        const members = fields.filter((f) => reviewGroup(f) === group);
        if (members.length === 0) {
          return null;
        }
        const rows = (
          <ul className="mt-1 space-y-0.5">
            {members.map((field) => (
              <FieldRow
                key={field.id}
                documentId={documentId}
                field={field}
                selected={field.id === selectedId}
                onSelect={() => onSelect(field)}
              />
            ))}
          </ul>
        );
        const heading = (
          <span className="flex items-center gap-2 text-sm font-semibold">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${GROUP_STYLE[group].swatch}`} />
            {GROUP_HEADING[group]} ({members.length})
          </span>
        );
        const frame =
          group === "suggested"
            ? "rounded-lg border border-amber-300 bg-amber-50 p-3"
            : "rounded-lg border border-slate-200 bg-white p-3";
        return FOLDED.has(group) ? (
          <details key={group} className={frame}>
            <summary className="cursor-pointer list-none">{heading}</summary>
            {rows}
          </details>
        ) : (
          <section key={group} className={frame} aria-label={GROUP_STYLE[group].name}>
            {heading}
            {rows}
          </section>
        );
      })}
    </div>
  );
}

// --- confirm all, print, download ----------------------------------------------------------

function ActionBar({
  documentId,
  document,
  fields,
}: {
  documentId: string;
  document: DocumentInfo;
  fields: IrField[];
}) {
  const confirmAll = useConfirmAll(documentId);
  const render = useRender(documentId);
  const [jobId, setJobId] = useState<string | null>(null);
  const job = useDocumentJob(documentId, jobId);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const ready = fields.filter(bulkConfirmable).length;
  const confirmed = fields.filter((f) => f.status === "confirmed").length;
  const skipped = fields.filter((f) => f.status === "confirmed" && wontPrint(f)).length;
  const rendering =
    document.status === "rendering" ||
    render.isPending ||
    (jobId !== null && (job.data?.status === "queued" || job.data?.status === "running"));

  async function onDownload() {
    setDownloadError(null);
    try {
      await downloadOutput(documentId, filledName(document.original_filename));
    } catch (error) {
      setDownloadError(userMessage(error));
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={ready === 0 || confirmAll.isPending || rendering}
          onClick={() => confirmAll.mutate()}
          className={primaryButton}
        >
          {ready ? `Confirm all ${ready} ready ${ready === 1 ? "field" : "fields"}` : "Confirm all"}
        </button>
        <button
          type="button"
          disabled={confirmed - skipped === 0 || rendering}
          onClick={() => render.mutate(undefined, { onSuccess: setJobId })}
          className={secondaryButton}
        >
          {rendering ? "Making the filled PDF…" : "Make the filled PDF"}
        </button>
        {document.status === "done" && !rendering ? (
          <button type="button" onClick={onDownload} className={secondaryButton}>
            Download filled PDF
          </button>
        ) : null}
      </div>
      <p className="text-xs text-slate-600">
        {confirmed - skipped} {confirmed - skipped === 1 ? "field is" : "fields are"} confirmed
        and will be printed.
        {skipped
          ? ` ${skipped} confirmed ${skipped === 1 ? "field" : "fields"} won’t be printed: too long for the box.`
          : ""}{" "}
        Confirm all never takes a suggestion, a value with a warning, or one split by AI: those
        are confirmed one by one.
      </p>
      {confirmAll.isSuccess ? (
        <p role="status" className="text-sm text-emerald-800">
          {confirmAll.data.changed === 0
            ? "Nothing to confirm in bulk."
            : `Confirmed ${confirmAll.data.changed} ${confirmAll.data.changed === 1 ? "field" : "fields"}.`}
        </p>
      ) : null}
      {[confirmAll.error, render.error].map((error, i) =>
        error ? (
          <p key={i} role="alert" className="text-sm text-red-700">
            {userMessage(error)}
          </p>
        ) : null,
      )}
      {job.data?.status === "failed" ? (
        <p role="alert" className="text-sm text-red-700">
          The filled PDF could not be made. Please try again.
        </p>
      ) : null}
      {downloadError ? (
        <p role="alert" className="text-sm text-red-700">
          {downloadError}
        </p>
      ) : null}
    </div>
  );
}

// --- the screen ----------------------------------------------------------------------------

export function ReviewScreen({
  documentId,
  document,
  ir,
}: {
  documentId: string;
  document: DocumentInfo;
  ir: MaskedFormIR;
}) {
  const fields = ir.fields ?? [];
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = fields.find((f) => f.id === selectedId) ?? null;

  function select(field: IrField) {
    setSelectedId(field.id);
    setPage(field.bbox.page);
  }

  return (
    <section aria-labelledby="review-heading" className="space-y-4">
      <h2 id="review-heading" className="text-lg font-semibold">
        Review and print
      </h2>
      <ActionBar documentId={documentId} document={document} fields={fields} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <PageViewer
          documentId={documentId}
          ir={ir}
          page={page}
          onPage={setPage}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
        <aside aria-label="Field details" className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          {selected ? (
            <FieldPanel key={`${selected.id}:${selected.value ?? ""}`} documentId={documentId} field={selected} />
          ) : (
            <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">
              Select a field on the page or in the list to see its value and confirm, change or
              clear it.
            </p>
          )}
        </aside>
      </div>
      <FieldList documentId={documentId} fields={fields} selectedId={selectedId} onSelect={select} />
    </section>
  );
}
