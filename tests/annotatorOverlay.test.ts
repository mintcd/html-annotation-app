import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AnnotatorOverlayStore,
  INITIAL_ANNOTATOR_OVERLAY_STATE,
  annotatorOverlayReducer,
  createOverlayActions,
} from "../components/overlay/overlayStore.ts";

describe("annotatorOverlayReducer & AnnotatorOverlayStore", () => {
  it("notifies only listeners subscribed to the changed slice", () => {
    const store = new AnnotatorOverlayStore();
    const actions = createOverlayActions(store);

    let panelCalls = 0;
    let contextualCalls = 0;
    let dialogCalls = 0;
    let allCalls = 0;

    const unsubPanel = store.subscribe("panel", () => { panelCalls++; });
    const unsubContextual = store.subscribe("contextual", () => { contextualCalls++; });
    const unsubDialog = store.subscribe("dialog", () => { dialogCalls++; });
    const unsubAll = store.subscribe("all", () => { allCalls++; });

    actions.showSelection();
    assert.deepEqual(store.getContextual(), { type: "selection" });
    assert.equal(panelCalls, 0);
    assert.equal(contextualCalls, 1);
    assert.equal(dialogCalls, 0);
    assert.equal(allCalls, 1);

    actions.openAnnotations();
    assert.deepEqual(store.getPanel(), { type: "annotations" });
    assert.equal(panelCalls, 1);
    assert.equal(contextualCalls, 1);
    assert.equal(dialogCalls, 0);
    assert.equal(allCalls, 2);

    actions.openPluginDialog("href-click", { href: "https://example.com" });
    assert.deepEqual(store.getDialog(), {
      type: "plugin",
      pluginId: "href-click",
      payload: { href: "https://example.com" },
    });
    assert.equal(panelCalls, 1);
    assert.equal(contextualCalls, 1);
    assert.equal(dialogCalls, 1);
    assert.equal(allCalls, 3);

    unsubPanel();
    unsubContextual();
    unsubDialog();
    unsubAll();

    actions.resetOverlays();
    assert.equal(panelCalls, 1);
    assert.equal(contextualCalls, 1);
    assert.equal(dialogCalls, 1);
    assert.equal(allCalls, 3);
  });

  it("ignores structurally identical transitions without emitting notifications", () => {
    const store = new AnnotatorOverlayStore();
    const actions = createOverlayActions(store);

    let calls = 0;
    store.subscribe("all", () => { calls++; });

    actions.clearContextual();
    actions.closePanel();
    actions.closeDialog();
    actions.resetOverlays();
    assert.equal(calls, 0);

    actions.showHighlight("ann-1");
    assert.equal(calls, 1);
    actions.showHighlight("ann-1");
    assert.equal(calls, 1);

    actions.openColorPicker("ann-1");
    assert.equal(calls, 2);
    actions.openColorPicker("ann-1");
    assert.equal(calls, 2);

    actions.openAnnotations();
    assert.equal(calls, 3);
    actions.openAnnotations();
    assert.equal(calls, 3);
  });

  it("toggles toolbar and annotations panel via reducer actions without closing over state", () => {
    const store = new AnnotatorOverlayStore();
    const actions = createOverlayActions(store);

    assert.deepEqual(store.getPanel(), { type: "closed" });
    actions.toggleToolbar();
    assert.deepEqual(store.getPanel(), { type: "toolbar" });
    actions.openPageNote();
    assert.deepEqual(store.getPanel(), { type: "page-note" });
    actions.toggleToolbar();
    assert.deepEqual(store.getPanel(), { type: "closed" });

    actions.toggleAnnotations();
    assert.deepEqual(store.getPanel(), { type: "annotations" });
    actions.toggleAnnotations();
    assert.deepEqual(store.getPanel(), { type: "closed" });
  });

  it("dismisses overlays in topmost priority order: dialog -> contextual -> panel", () => {
    const store = new AnnotatorOverlayStore({
      panel: { type: "annotations" },
      contextual: { type: "comment", annotationId: "ann-42" },
      dialog: { type: "plugin", pluginId: "paste-html" },
    });
    const actions = createOverlayActions(store);

    let panelCalls = 0;
    let contextualCalls = 0;
    let dialogCalls = 0;
    store.subscribe("panel", () => { panelCalls++; });
    store.subscribe("contextual", () => { contextualCalls++; });
    store.subscribe("dialog", () => { dialogCalls++; });

    actions.closeTopmost();
    assert.deepEqual(store.getDialog(), { type: "none" });
    assert.deepEqual(store.getContextual(), { type: "comment", annotationId: "ann-42" });
    assert.deepEqual(store.getPanel(), { type: "annotations" });
    assert.equal(dialogCalls, 1);
    assert.equal(contextualCalls, 0);
    assert.equal(panelCalls, 0);

    actions.closeTopmost();
    assert.deepEqual(store.getContextual(), { type: "none" });
    assert.deepEqual(store.getPanel(), { type: "annotations" });
    assert.equal(contextualCalls, 1);
    assert.equal(panelCalls, 0);

    actions.closeTopmost();
    assert.deepEqual(store.getPanel(), { type: "closed" });
    assert.equal(panelCalls, 1);

    const before = store.getState();
    actions.closeTopmost();
    assert.equal(store.getState(), before);
    assert.equal(
      annotatorOverlayReducer(INITIAL_ANNOTATOR_OVERLAY_STATE, { type: "closeTopmost" }),
      INITIAL_ANNOTATOR_OVERLAY_STATE,
    );
  });
});
