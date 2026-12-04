// Run with `npm test` (Node's built-in test runner; no extra dependency).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bulkConfirmable,
  canConfirm,
  filledName,
  isMasked,
  notes,
  reviewGroup,
  shownValue,
  typeSource,
  wontPrint,
} from "./review-state.ts";
import type { components } from "./schema";

type Field = components["schemas"]["Field"];

function field(overrides: Partial<Field>): Field {
  return {
    id: "p0_f000",
    kind: "text",
    native_name: null,
    label_text: "Full name",
    context_text: null,
    bbox: { page: 0, x0: 10, y0: 10, x1: 200, y1: 24 },
    semantic_type: "full_name",
    semantic_confidence: 0.95,
    semantic_method: "rule",
    value: "Asha Verma",
    value_source: "profile",
    validations: [{ validator: "fits_box", ok: true, message: null }],
    status: "filled",
    uppercase: false,
    ...overrides,
  };
}

const warning = [{ validator: "fits_box", ok: false, message: "The value is too long." }];

test("confirm all takes filled fields whose checks passed and whose value is not the AI's", () => {
  assert.equal(bulkConfirmable(field({})), true);
  assert.equal(bulkConfirmable(field({ status: "suggested" })), false);
  assert.equal(bulkConfirmable(field({ validations: warning })), false);
  assert.equal(bulkConfirmable(field({ value_source: "llm_inferred" })), false);
  assert.equal(bulkConfirmable(field({ no_fill_reason: "signature" })), false);
});

test("each field falls in one review group", () => {
  assert.equal(reviewGroup(field({})), "ready");
  assert.equal(reviewGroup(field({ status: "suggested" })), "suggested");
  assert.equal(reviewGroup(field({ status: "needs_review", validations: warning })), "check");
  assert.equal(reviewGroup(field({ value_source: "llm_inferred" })), "check");
  assert.equal(reviewGroup(field({ status: "confirmed" })), "confirmed");
  assert.equal(reviewGroup(field({ status: "needs_input", value: null })), "empty");
  assert.equal(reviewGroup(field({ status: "skipped", no_fill_reason: "office_use" })), "never");
});

test("masked values are recognised and explained", () => {
  const pan = field({ semantic_type: "pan", value: "XXXX234A" });
  assert.equal(isMasked("XXXX234A"), true);
  assert.equal(isMasked("XXXX"), true);
  assert.equal(isMasked("Asha Verma"), false);
  assert.ok(notes(pan).some((n) => n.text.includes("masked")));
});

test("ticks read as words, and an unanswered tick box has nothing to confirm", () => {
  const box = field({ kind: "checkbox", semantic_type: "other" });
  assert.equal(shownValue({ ...box, value: "yes" }), "Ticked");
  assert.equal(shownValue({ ...box, value: null, status: "filled" }), "Left empty");
  assert.equal(shownValue({ ...box, value: null, status: "needs_input" }), null);
  assert.equal(canConfirm({ ...box, value: null, status: "needs_input" }), false);
  assert.equal(canConfirm({ ...box, value: null, status: "filled" }), true);
});

test("notes say why a field is not printed and what its condition is", () => {
  const office = notes(field({ status: "skipped", value: null, no_fill_reason: "office_use" }));
  assert.deepEqual(office, [
    { tone: "info", text: "For office use: FormPilot never fills this field." },
  ]);
  const tooLong = notes(field({ status: "needs_review", validations: warning }));
  assert.equal(tooLong[0].text, "Won't be printed: The value is too long.");
  assert.equal(tooLong[0].tone, "warning");
  const conditional = notes(field({ condition: "(In case of minor)" }));
  assert.ok(conditional[0].text.includes("“(In case of minor)”"));
  assert.ok(notes(field({ status: "confirmed" })).every((n) => !n.text.includes("Not printed")));
});

test("a confirmed value that does not fit is still marked as not printed", () => {
  assert.equal(wontPrint(field({ status: "confirmed", validations: warning })), true);
  assert.equal(wontPrint(field({ status: "confirmed" })), false);
  const other = [{ validator: "pincode_format", ok: false, message: "Not a PIN code." }];
  assert.equal(wontPrint(field({ status: "confirmed", validations: other })), false);
});

test("the type source never shows a value", () => {
  assert.equal(typeSource(field({})), "Full name, from the form's label");
  assert.equal(
    typeSource(field({ semantic_method: "llm", semantic_confidence: 0.97 })),
    "Full name, by AI (97 % sure)",
  );
  assert.equal(typeSource(field({ semantic_type: "unknown" })), null);
});

test("the download name follows the API's rule", () => {
  assert.equal(filledName("application form.pdf"), "application form-filled.pdf");
  assert.equal(filledName("scan"), "scan-filled.pdf");
  assert.equal(filledName(".pdf"), ".pdf-filled.pdf");
});
