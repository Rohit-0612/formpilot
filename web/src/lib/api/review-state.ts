import type { components } from "./schema";

type Field = components["schemas"]["Field"];

/**
 * Where a field stands in the review (SPEC §6.8). The groups follow the API's rules; the API
 * decides, these only sort and explain.
 * - suggested: a profile value FormPilot is not sure fits here (P5-D1); confirmed one by one;
 * - check: a value with a warning, or split by the AI from your text; confirmed one by one;
 * - ready: a value "Confirm all" takes (P5-D7);
 * - confirmed: printed in the filled PDF;
 * - empty: no value yet;
 * - never: FormPilot never fills it (office use, signature).
 */
export type ReviewGroup = "suggested" | "check" | "ready" | "confirmed" | "empty" | "never";

export const GROUP_ORDER: ReviewGroup[] = ["suggested", "check", "ready", "confirmed", "empty", "never"];

const TICK_KINDS = new Set<Field["kind"]>(["checkbox", "radio"]);
const FIT_VALIDATOR = "fits_box";

/** The API's "Confirm all" rule (P5-D7): filled, every check passed, not the AI's value. */
export function bulkConfirmable(field: Field): boolean {
  return (
    field.status === "filled" &&
    !field.no_fill_reason &&
    (field.validations ?? []).every((v) => v.ok) &&
    field.value_source !== "llm_inferred"
  );
}

export function reviewGroup(field: Field): ReviewGroup {
  if (field.no_fill_reason || field.status === "skipped") {
    return "never";
  }
  switch (field.status) {
    case "confirmed":
      return "confirmed";
    case "suggested":
      return "suggested";
    case "needs_review":
      return "check";
    case "filled":
      return bulkConfirmable(field) ? "ready" : "check";
    default:
      return "empty";
  }
}

export function isTick(field: Field): boolean {
  return TICK_KINDS.has(field.kind);
}

/** A value the renderer will skip: it does not fit its box (P5-D29), even once confirmed. */
export function wontPrint(field: Field): boolean {
  return (field.validations ?? []).some((v) => v.validator === FIT_VALIDATOR && !v.ok);
}

/** A value the API masked (SPEC §8): "XXXX" and at most the last 4 characters. */
export function isMasked(value: string | null | undefined): boolean {
  return typeof value === "string" && /^XXXX.{0,4}$/.test(value);
}

/** The value as the review shows it; null when there is none. Ticks read as words. */
export function shownValue(field: Field): string | null {
  if (isTick(field)) {
    if (field.value) {
      return "Ticked";
    }
    return field.status === "filled" || field.status === "confirmed" ? "Left empty" : null;
  }
  return field.value ?? null;
}

/** Whether there is something the user can confirm (a value, or a tick box answered "no"). */
export function canConfirm(field: Field): boolean {
  return !field.no_fill_reason && field.status !== "confirmed" && shownValue(field) !== null;
}

const SOURCE: Record<Field["value_source"], string | null> = {
  profile: "From your profile",
  derived: "Worked out from your profile",
  user_answer: "Your answer",
  user_edit: "Your edit",
  llm_inferred: "Split by AI from your text",
  none: null,
};

export function sourceLabel(field: Field): string | null {
  return SOURCE[field.value_source];
}

/** "full_name" -> "Full name". */
export function typeName(field: Field): string {
  const words = field.semantic_type.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** How the field's type was found; never a value. */
export function typeSource(field: Field): string | null {
  if (field.semantic_type === "unknown") {
    return null;
  }
  switch (field.semantic_method) {
    case "rule":
      return `${typeName(field)}, from the form's label`;
    case "llm":
      return `${typeName(field)}, by AI (${Math.round(field.semantic_confidence * 100)} % sure)`;
    case "user":
      return `${typeName(field)}, set by you`;
    default:
      return null;
  }
}

export type Note = { tone: "warning" | "info"; text: string };

/** What the user should know about a field: why it is not printed, its condition, warnings. */
export function notes(field: Field): Note[] {
  const out: Note[] = [];
  if (field.no_fill_reason === "office_use") {
    out.push({ tone: "info", text: "For office use: FormPilot never fills this field." });
  } else if (field.no_fill_reason === "signature") {
    out.push({ tone: "info", text: "A signature: sign it by hand on the printed form." });
  }
  if (field.condition) {
    out.push({
      tone: "info",
      text: `The form says “${field.condition}”: fill this field only if that applies to you.`,
    });
  }
  for (const v of field.validations ?? []) {
    if (v.ok || !v.message) {
      continue;
    }
    out.push({
      tone: "warning",
      text: v.validator === FIT_VALIDATOR ? `Won't be printed: ${v.message}` : v.message,
    });
  }
  const group = reviewGroup(field);
  if (group === "suggested" || group === "check" || group === "ready") {
    out.push({ tone: "info", text: "Not printed until you confirm it." });
  }
  if (field.uppercase && !isTick(field)) {
    out.push({ tone: "info", text: "Printed in capital letters, as the form asks." });
  }
  if (isMasked(field.value)) {
    out.push({ tone: "info", text: "Shown masked; the full value is printed." });
  }
  return out;
}

/** The download name the API gives the filled PDF: "<original stem>-filled.pdf". */
export function filledName(original: string): string {
  const base = original.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem || "form"}-filled.pdf`;
}
