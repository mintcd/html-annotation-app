export type AnnotatorPanel =
  | { type: "closed" }
  | { type: "toolbar" }
  | { type: "annotations" }
  | { type: "page-note" };

export type AnnotatorContextualOverlay =
  | { type: "none" }
  | { type: "selection" }
  | { type: "highlight"; annotationId: string }
  | { type: "resize"; annotationId: string }
  | { type: "comment"; annotationId: string }
  | { type: "color"; annotationId: string };

export type AnnotatorDialog =
  | { type: "none" }
  | { type: "plugin"; pluginId: string; payload?: unknown };

export type AnnotatorOverlayState = {
  panel: AnnotatorPanel;
  contextual: AnnotatorContextualOverlay;
  dialog: AnnotatorDialog;
};

export const INITIAL_ANNOTATOR_OVERLAY_STATE: AnnotatorOverlayState = {
  panel: { type: "closed" },
  contextual: { type: "none" },
  dialog: { type: "none" },
};

export type AnnotatorOverlayAction =
  | { type: "setPanel"; panel: AnnotatorPanel }
  | { type: "toggleToolbar" }
  | { type: "toggleAnnotations" }
  | { type: "setContextual"; contextual: AnnotatorContextualOverlay }
  | { type: "setDialog"; dialog: AnnotatorDialog }
  | { type: "closeTopmost" }
  | { type: "reset" };

export type OverlaySlice = "panel" | "contextual" | "dialog" | "all";

export type OverlayListener = () => void;

function samePanel(a: AnnotatorPanel, b: AnnotatorPanel): boolean {
  return a.type === b.type;
}

function sameContextual(
  a: AnnotatorContextualOverlay,
  b: AnnotatorContextualOverlay,
): boolean {
  if (a.type !== b.type) return false;
  if ("annotationId" in a && "annotationId" in b) {
    return a.annotationId === b.annotationId;
  }
  return true;
}

function sameDialog(a: AnnotatorDialog, b: AnnotatorDialog): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "plugin" && b.type === "plugin") {
    return a.pluginId === b.pluginId && Object.is(a.payload, b.payload);
  }
  return true;
}

export function annotatorOverlayReducer(
  state: AnnotatorOverlayState,
  action: AnnotatorOverlayAction,
): AnnotatorOverlayState {
  switch (action.type) {
    case "setPanel":
      return samePanel(state.panel, action.panel)
        ? state
        : { ...state, panel: action.panel };
    case "toggleToolbar":
      return {
        ...state,
        panel: state.panel.type === "closed"
          ? { type: "toolbar" }
          : { type: "closed" },
      };
    case "toggleAnnotations":
      return {
        ...state,
        panel: state.panel.type === "annotations"
          ? { type: "closed" }
          : { type: "annotations" },
      };
    case "setContextual":
      return sameContextual(state.contextual, action.contextual)
        ? state
        : { ...state, contextual: action.contextual };
    case "setDialog":
      return sameDialog(state.dialog, action.dialog)
        ? state
        : { ...state, dialog: action.dialog };
    case "closeTopmost":
      if (state.dialog.type !== "none") {
        return { ...state, dialog: { type: "none" } };
      }
      if (state.contextual.type !== "none") {
        return { ...state, contextual: { type: "none" } };
      }
      if (state.panel.type !== "closed") {
        return { ...state, panel: { type: "closed" } };
      }
      return state;
    case "reset":
      if (
        samePanel(state.panel, INITIAL_ANNOTATOR_OVERLAY_STATE.panel)
        && sameContextual(state.contextual, INITIAL_ANNOTATOR_OVERLAY_STATE.contextual)
        && sameDialog(state.dialog, INITIAL_ANNOTATOR_OVERLAY_STATE.dialog)
      ) {
        return state;
      }
      return INITIAL_ANNOTATOR_OVERLAY_STATE;
  }
}

export function createInitialOverlayState(
  initialState?: Partial<AnnotatorOverlayState>,
): AnnotatorOverlayState {
  return {
    panel: initialState?.panel ?? INITIAL_ANNOTATOR_OVERLAY_STATE.panel,
    contextual: initialState?.contextual ?? INITIAL_ANNOTATOR_OVERLAY_STATE.contextual,
    dialog: initialState?.dialog ?? INITIAL_ANNOTATOR_OVERLAY_STATE.dialog,
  };
}

export class AnnotatorOverlayStore {
  private state: AnnotatorOverlayState;
  private readonly listeners: Record<OverlaySlice, Set<OverlayListener>> = {
    panel: new Set(),
    contextual: new Set(),
    dialog: new Set(),
    all: new Set(),
  };

  public constructor(initialState?: Partial<AnnotatorOverlayState>) {
    this.state = createInitialOverlayState(initialState);
  }

  public getState(): AnnotatorOverlayState {
    return this.state;
  }

  public getPanel(): AnnotatorPanel {
    return this.state.panel;
  }

  public getContextual(): AnnotatorContextualOverlay {
    return this.state.contextual;
  }

  public getDialog(): AnnotatorDialog {
    return this.state.dialog;
  }

  public dispatch(action: AnnotatorOverlayAction): void {
    const prev = this.state;
    const next = annotatorOverlayReducer(prev, action);
    if (next === prev) return;
    this.state = next;

    if (prev.panel !== next.panel) this.emit("panel");
    if (prev.contextual !== next.contextual) this.emit("contextual");
    if (prev.dialog !== next.dialog) this.emit("dialog");
    this.emit("all");
  }

  public subscribe(slice: OverlaySlice, listener: OverlayListener): () => void {
    const bucket = this.listeners[slice];
    bucket.add(listener);
    return () => {
      bucket.delete(listener);
    };
  }

  private emit(slice: OverlaySlice): void {
    for (const listener of this.listeners[slice]) {
      listener();
    }
  }
}

export type AnnotatorOverlayActions = {
  readonly setPanel: (panel: AnnotatorPanel) => void;
  readonly openToolbar: () => void;
  readonly toggleToolbar: () => void;
  readonly openAnnotations: () => void;
  readonly openPageNote: () => void;
  readonly closePanel: () => void;
  readonly toggleAnnotations: () => void;
  readonly setContextual: (contextual: AnnotatorContextualOverlay) => void;
  readonly showSelection: () => void;
  readonly showHighlight: (annotationId: string) => void;
  readonly enterResizeMode: (annotationId: string) => void;
  readonly openCommentEditor: (annotationId: string) => void;
  readonly openColorPicker: (annotationId: string) => void;
  readonly clearContextual: () => void;
  readonly setDialog: (dialog: AnnotatorDialog) => void;
  readonly openPluginDialog: (pluginId: string, payload?: unknown) => void;
  readonly closeDialog: () => void;
  readonly closeTopmost: () => void;
  readonly resetOverlays: () => void;
};

export function createOverlayActions(store: AnnotatorOverlayStore): AnnotatorOverlayActions {
  return {
    setPanel: (panel) => store.dispatch({ type: "setPanel", panel }),
    openToolbar: () => store.dispatch({ type: "setPanel", panel: { type: "toolbar" } }),
    toggleToolbar: () => store.dispatch({ type: "toggleToolbar" }),
    openAnnotations: () => store.dispatch({ type: "setPanel", panel: { type: "annotations" } }),
    openPageNote: () => store.dispatch({ type: "setPanel", panel: { type: "page-note" } }),
    closePanel: () => store.dispatch({ type: "setPanel", panel: { type: "closed" } }),
    toggleAnnotations: () => store.dispatch({ type: "toggleAnnotations" }),
    setContextual: (contextual) => store.dispatch({ type: "setContextual", contextual }),
    showSelection: () => store.dispatch({ type: "setContextual", contextual: { type: "selection" } }),
    showHighlight: (annotationId) =>
      store.dispatch({ type: "setContextual", contextual: { type: "highlight", annotationId } }),
    enterResizeMode: (annotationId) =>
      store.dispatch({ type: "setContextual", contextual: { type: "resize", annotationId } }),
    openCommentEditor: (annotationId) =>
      store.dispatch({ type: "setContextual", contextual: { type: "comment", annotationId } }),
    openColorPicker: (annotationId) =>
      store.dispatch({ type: "setContextual", contextual: { type: "color", annotationId } }),
    clearContextual: () => store.dispatch({ type: "setContextual", contextual: { type: "none" } }),
    setDialog: (dialog) => store.dispatch({ type: "setDialog", dialog }),
    openPluginDialog: (pluginId, payload) =>
      store.dispatch({
        type: "setDialog",
        dialog: payload === undefined
          ? { type: "plugin", pluginId }
          : { type: "plugin", pluginId, payload },
      }),
    closeDialog: () => store.dispatch({ type: "setDialog", dialog: { type: "none" } }),
    closeTopmost: () => store.dispatch({ type: "closeTopmost" }),
    resetOverlays: () => store.dispatch({ type: "reset" }),
  };
}
