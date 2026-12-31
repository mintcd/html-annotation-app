import assert from "node:assert/strict";
import test from "node:test";
import {
  FALLBACK_HIGHLIGHT_COLOR,
  FALLBACK_HIGHLIGHT_COLOR_ID,
  INITIAL_HIGHLIGHT_COLORS,
  annotationFromRow,
  buildAnnotationPatch,
  buildAnnotationValues,
  buildHighlightColorDeletePlan,
  highlightColorFromRow,
  highlightColorIdForHex,
  normalizeHexColor,
  resolveHighlightColor,
  resolveHighlightColorHex,
  selectLatestPageNote,
  siteIdForOrigin,
  validateHighlightColorInput,
} from "../src/core/domain/records.ts";
import {
  buildPageDeletePlan,
  composeLibraryPages,
  filterLibraryPages,
} from "../src/core/domain/library.ts";

test("normalizes 3- and 6-digit hex colors, validates inputs, and hydrates UUID highlight colors", () => {
  assert.equal(normalizeHexColor("#ABC"), "#aabbcc");
  assert.equal(normalizeHexColor(" 90EE90 "), "#90ee90");
  assert.equal(normalizeHexColor("not-a-color"), null);
  assert.deepEqual(validateHighlightColorInput({ color: "#abc", semantics: "  Note  " }), {
    ok: true,
    hex_code: "#aabbcc",
    semantics: "Note",
  });
  assert.equal(validateHighlightColorInput({ color: "#abc", semantics: "   " }).ok, false);

  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  for (const preset of INITIAL_HIGHLIGHT_COLORS) {
    assert.match(preset.id, uuidPattern);
    assert.equal(preset.id, highlightColorIdForHex(preset.color));
  }

  const hydrated = highlightColorFromRow({
    id: "11111111-2222-4333-8444-555555555555",
    values: { hex_code: "#ABC", semantics: "  Idea  " },
  });
  assert.deepEqual(hydrated, {
    id: "11111111-2222-4333-8444-555555555555",
    color: "#aabbcc",
    semantics: "Idea",
  });

  const editedPalette: HighlightColor[] = [
    { id: FALLBACK_HIGHLIGHT_COLOR_ID, color: "#112233", semantics: "Reference" },
    { id: "00000000-0000-4000-8000-00000090ee90", color: "#445566", semantics: "Confirmed" },
  ];
  assert.equal(
    resolveHighlightColor(FALLBACK_HIGHLIGHT_COLOR_ID, editedPalette)?.color,
    "#112233",
  );
  assert.equal(
    resolveHighlightColor("#445566", editedPalette)?.id,
    "00000000-0000-4000-8000-00000090ee90",
  );
  assert.equal(
    resolveHighlightColorHex("00000000-0000-4000-8000-00000090ee90", editedPalette),
    "#445566",
  );
  assert.equal(resolveHighlightColorHex("missing-id", editedPalette), "#112233");
  assert.equal(resolveHighlightColorHex("#ABCDEF", editedPalette), "#abcdef");
  assert.equal(resolveHighlightColorHex("missing-id", []), FALLBACK_HIGHLIGHT_COLOR);

  const deletePlan = buildHighlightColorDeletePlan(
    "00000000-0000-4000-8000-00000090ee90",
    editedPalette,
    [
      { id: "a1", color: "00000000-0000-4000-8000-00000090ee90" },
      { id: "a2", color: FALLBACK_HIGHLIGHT_COLOR_ID },
    ],
  );
  assert.deepEqual(deletePlan, {
    colorId: "00000000-0000-4000-8000-00000090ee90",
    replacementColorId: FALLBACK_HIGHLIGHT_COLOR_ID,
    annotationIds: ["a1"],
  });
  assert.equal(
    buildHighlightColorDeletePlan(FALLBACK_HIGHLIGHT_COLOR_ID, [editedPalette[0]], []),
    null,
  );
});

test("derives deterministic route-safe website slugs from origin", () => {
  assert.equal(siteIdForOrigin("https://Example.COM/foo"), "example-com");
  assert.equal(siteIdForOrigin("http://localhost:8080/docs"), "localhost-8080");
});

test("builds minimal field patches for annotations and detects no-op updates", () => {
  const existing = buildAnnotationValues({
    pageId: "p1",
    text: "hello",
    html: "<b>hello</b>",
    color: FALLBACK_HIGHLIGHT_COLOR_ID,
    comment: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    position: { version: 1, start: 0, end: 5, exact: "hello", prefix: "a ", suffix: " b" },
  });

  assert.equal(buildAnnotationPatch(existing, { color: FALLBACK_HIGHLIGHT_COLOR_ID }), null);
  assert.deepEqual(
    buildAnnotationPatch(existing, { comment: "important", updatedAt: "2026-01-02T00:00:00.000Z" }),
    { comment: "important", updatedAt: "2026-01-02T00:00:00.000Z" },
  );

  const hydrated = annotationFromRow({ id: "a1", values: existing });
  assert.equal(hydrated.position.start, 0);
  assert.equal(hydrated.position.end, 5);
  assert.equal(hydrated.color, FALLBACK_HIGHLIGHT_COLOR_ID);
  assert.equal(hydrated.comment, null);

  const defaulted = annotationFromRow({ id: "a2", values: { ...existing, color: "" } });
  assert.equal(defaulted.color, FALLBACK_HIGHLIGHT_COLOR_ID);
});

test("selects latest page note, filters library pages, and plans atomic page deletion", () => {
  const websites: Website[] = [
    { id: "example-com", origin: "https://example.com", title: "Example", created_at: "2026-01-01", updated_at: "2026-01-01" },
  ];
  const pages: Page[] = [
    { id: "p1", website_id: "example-com", url: "https://example.com/a", title: "Alpha", created_at: "2026-01-01", updated_at: "2026-01-02" },
    { id: "p2", website_id: "example-com", url: "https://example.com/b", title: "Beta", created_at: "2026-01-01", updated_at: "2026-01-05" },
  ];
  const annotations: Annotation[] = [
    {
      id: "a1",
      page_id: "p1",
      text: "categorical schema",
      comment: "great point",
      color: "#87ceeb",
      created_at: "2026-01-01",
      updated_at: "2026-01-01",
      position: { version: 1, start: 0, end: 18, exact: "categorical schema", prefix: "", suffix: "" },
    },
  ];
  const notes: PageNote[] = [
    { id: "n1", page_id: "p1", content: "old note", format: "plain_text", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
    { id: "n2", page_id: "p1", content: "latest summary", format: "plain_text", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
  ];

  assert.equal(selectLatestPageNote(notes, "p1")?.id, "n2");

  const library = composeLibraryPages({
    pages,
    annotations,
    pageNotes: notes,
    websites,
    siteMetadataByOrigin: {},
  });
  assert.equal(library[0].id, "p2");
  assert.equal(filterLibraryPages(library, "latest summary").map((p) => p.id).join(","), "p1");
  assert.equal(filterLibraryPages(library, "GREAT POINT").map((p) => p.id).join(","), "p1");

  const plan = buildPageDeletePlan("p1", annotations, notes);
  assert.deepEqual(plan, {
    pageId: "p1",
    annotationIds: ["a1"],
    pageNoteIds: ["n1", "n2"],
  });
});
