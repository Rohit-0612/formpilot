"""Validation pass (SPEC §6.6) and fit pass (SPEC §6.7). Values are synthetic."""

import uuid
from datetime import UTC, datetime
from itertools import pairwise

from app.ir.models import (
    BBox,
    Field,
    FieldKind,
    FieldStatus,
    FormIR,
    PageInfo,
    SourceKind,
    TextLayer,
    ValidationResult,
)
from app.ir.semantic_types import SemanticType as T
from app.passes import fit, validate
from app.passes.context import PassContext
from app.services.review import confirm_all

NOW = datetime(2026, 10, 27, 20, 0, tzinfo=UTC)  # already 28 Oct in India
CTX = PassContext(clock=lambda: NOW)


def _field(
    i: int,
    semantic_type: T,
    value: str | None,
    width: float = 200,
    height: float = 14,
    **extra: object,
) -> Field:
    return Field(
        id=f"p0_f{i:03d}",
        kind=extra.pop("kind", FieldKind.TEXT),  # type: ignore[arg-type]
        native_name=None,
        label_text=extra.pop("label", None),  # type: ignore[arg-type]
        context_text=None,
        bbox=BBox(page=0, x0=10, y0=10, x1=10 + width, y1=10 + height),
        semantic_type=semantic_type,
        value=value,
        status=FieldStatus.FILLED if value else FieldStatus.NEEDS_INPUT,
        **extra,  # type: ignore[arg-type]
    )


def _ir(*fields: Field, kind: SourceKind = SourceKind.FLAT_TEXT) -> FormIR:
    return FormIR(
        document_id=uuid.uuid4(),
        source_kind=kind,
        pages=[PageInfo(width=595, height=842, text_layer=TextLayer.OK)],
        fields=list(fields),
    )


def test_context_today_is_the_date_in_india() -> None:
    assert CTX.today().isoformat() == "2026-10-28"


# --- validate -----------------------------------------------------------------------------


def test_failures_need_review_and_the_trace_names_only_the_validator() -> None:
    ir = _ir(_field(0, T.PAN, "ABCDE12345"), _field(1, T.PAN, "ABCDE1234F"), _field(2, T.PAN, None))

    out = validate.run(ir, CTX)

    bad, good, empty = out.fields
    assert bad.status is FieldStatus.NEEDS_REVIEW
    assert [(r.validator, r.ok) for r in bad.validations] == [("pan_format", False)]
    assert good.status is FieldStatus.FILLED and good.validations[0].ok
    assert empty == ir.fields[2]
    assert [e.change for e in out.trace] == ["failed pan_format"]
    assert "ABCDE12345" not in out.model_dump_json(include={"trace"})


def test_validation_keeps_the_fit_result_and_replaces_its_own() -> None:
    old = [
        ValidationResult(validator="pan_format", ok=False, message="old"),
        ValidationResult(validator="fits_box", ok=True),
    ]
    out = validate.run(_ir(_field(0, T.PAN, "ABCDE1234F", validations=old)), CTX)

    assert [(r.validator, r.ok) for r in out.fields[0].validations] == [
        ("pan_format", True),
        ("fits_box", True),
    ]


def test_never_filled_fields_are_not_validated() -> None:
    field = _field(0, T.SIGNATURE, "x", no_fill_reason="signature")

    assert validate.run(_ir(field), CTX).fields[0] == field


def test_dob_in_the_future_uses_the_date_in_india() -> None:
    out = validate.run(_ir(_field(0, T.DATE_OF_BIRTH, "28/10/2026")), CTX)

    assert all(r.ok for r in out.fields[0].validations)  # 28 Oct is today in India


# --- fit ------------------------------------------------------------------------------------


def test_a_short_value_gets_the_default_size() -> None:
    out = fit.run(_ir(_field(0, T.FULL_NAME, "Asha Verma")), CTX)

    assert out.fields[0].font_size == 10.0
    assert out.fields[0].validations[-1] == ValidationResult(validator="fits_box", ok=True)


def test_a_long_value_shrinks_but_not_below_the_minimum() -> None:
    value = "Flat 12, Shanti Apartments, Near City Bus Stand"
    shrunk = fit.run(_ir(_field(0, T.CURRENT_ADDRESS_LINE1, value, width=200)), CTX).fields[0]
    too_long = fit.run(_ir(_field(0, T.CURRENT_ADDRESS_LINE1, value, width=90)), CTX).fields[0]

    assert shrunk.font_size is not None and 6.0 <= shrunk.font_size < 10.0
    assert shrunk.validations[-1].ok
    assert too_long.font_size == 6.0 and not too_long.validations[-1].ok
    assert too_long.status is FieldStatus.NEEDS_REVIEW


def test_a_low_box_caps_the_font_size() -> None:
    assert fit.run(_ir(_field(0, T.CURRENT_CITY, "Pune", height=10)), CTX).fields[0].font_size == 8


def test_comb_rows_are_measured_per_cell_on_flat_forms_only() -> None:
    comb = _field(0, T.CURRENT_PINCODE, "411001", width=60, max_chars=6)  # 10 pt cells

    assert fit.run(_ir(comb), CTX).fields[0].validations[-1].ok
    # the same box as an AcroForm field with /MaxLen 6: the whole text must fit
    whole = fit.run(_ir(comb, kind=SourceKind.FILLABLE), CTX).fields[0]
    assert whole.validations[-1].ok and whole.font_size is not None


def _cells(widths: list[float], height: float = 14) -> list[BBox]:
    edges = [10.0]
    for width in widths:
        edges.append(edges[-1] + width)
    return [BBox(page=0, x0=a, y0=10, x1=b, y1=10 + height) for a, b in pairwise(edges)]


def test_each_comb_character_is_measured_in_its_own_cell() -> None:
    """P5-D14: a narrow drawn cell shrinks the size, though the even share of the row would fit."""
    widths = [14.0, 5.0, 14.0]
    even = _field(0, T.CURRENT_PINCODE, "MWM", width=sum(widths), max_chars=3)
    drawn = _field(
        0, T.CURRENT_PINCODE, "MWM", width=sum(widths), max_chars=3, cells=_cells(widths)
    )

    as_even, as_drawn = fit.run(_ir(even), CTX).fields[0], fit.run(_ir(drawn), CTX).fields[0]

    assert as_even.font_size == 10.0
    assert as_drawn.font_size is not None and as_drawn.font_size < as_even.font_size


def test_devanagari_is_measured_shaped_and_fits(  # P5-D5
) -> None:
    out = fit.run(_ir(_field(0, T.FULL_NAME, "श्रीमती क्षमा द्विवेदी")), CTX).fields[0]
    narrow = fit.run(_ir(_field(0, T.FULL_NAME, "श्रीमती क्षमा द्विवेदी", width=40)), CTX).fields[0]

    assert out.validations[-1].ok and out.font_size == 10.0 and out.status is FieldStatus.FILLED
    assert not narrow.validations[-1].ok and narrow.font_size == 6.0


def test_devanagari_in_a_comb_row_and_other_scripts_are_written_by_hand() -> None:
    comb = fit.run(_ir(_field(0, T.FULL_NAME, "आशा", width=60, max_chars=6)), CTX).fields[0]
    tamil = fit.run(_ir(_field(0, T.FULL_NAME, "ஆஷா")), CTX).fields[0]

    assert comb.validations[-1].message == (
        "Devanagari cannot be written one letter per box; write it by hand."
    )
    assert tamil.validations[-1].message == (
        "The value uses characters the PDF font cannot show; write it by hand."
    )
    assert comb.status is tamil.status is FieldStatus.NEEDS_REVIEW


def test_checkboxes_and_empty_fields_are_left_alone() -> None:
    box = _field(0, T.DECLARATION_CHECKBOX, "/On", kind=FieldKind.CHECKBOX)
    empty = _field(1, T.FULL_NAME, None)

    assert fit.run(_ir(box, empty), CTX).fields == [box, empty]


# --- a value longer than its comb (P5-D29) ---------------------------------------------------


def test_a_value_with_more_characters_than_comb_cells_needs_review() -> None:
    """One character per cell: the rest would be lost, though each character fits its cell."""
    comb = _field(0, T.CURRENT_PINCODE, "4110012", width=60, max_chars=6)

    out = fit.run(_ir(comb), CTX).fields[0]

    assert out.validations[-1] == ValidationResult(
        validator="fits_box", ok=False, message=fit.COMB_OVERFLOW
    )
    assert out.status is FieldStatus.NEEDS_REVIEW


def test_confirm_all_never_confirms_a_value_longer_than_its_comb() -> None:
    comb = _field(0, T.CURRENT_PINCODE, "4110012", width=60, max_chars=6)
    fits = _field(1, T.CURRENT_PINCODE, "411001", width=60, max_chars=6)
    checked = fit.run(_ir(comb, fits), CTX)

    out, changes = confirm_all(checked, CTX)

    assert [c.field_id for c in changes] == ["p0_f001"]
    assert out.fields[0].status is FieldStatus.NEEDS_REVIEW
