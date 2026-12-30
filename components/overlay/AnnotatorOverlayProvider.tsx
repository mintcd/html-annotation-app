"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  AnnotatorOverlayStore,
  createOverlayActions,
  type AnnotatorContextualOverlay,
  type AnnotatorDialog,
  type AnnotatorOverlayActions,
  type AnnotatorOverlayState,
  type AnnotatorPanel,
  type OverlayListener,
} from "./overlayStore";

export {
  AnnotatorOverlayStore,
  INITIAL_ANNOTATOR_OVERLAY_STATE,
  annotatorOverlayReducer,
  createInitialOverlayState,
  createOverlayActions,
  type AnnotatorContextualOverlay,
  type AnnotatorDialog,
  type AnnotatorOverlayAction,
  type AnnotatorOverlayActions,
  type AnnotatorOverlayState,
  type AnnotatorPanel,
  type OverlayListener,
  type OverlaySlice,
} from "./overlayStore";

const NOOP_SUBSCRIBE = () => () => undefined;
const GET_NULL = () => null;

type OverlayContextHandle = {
  readonly store: AnnotatorOverlayStore;
  readonly actions: AnnotatorOverlayActions;
};

const AnnotatorOverlayContext = createContext<OverlayContextHandle | null>(null);

export type AnnotatorOverlayProviderProps = {
  readonly children: ReactNode;
  readonly initialState?: Partial<AnnotatorOverlayState>;
  readonly dismissOnEscape?: boolean;
  readonly onStateChange?: (state: AnnotatorOverlayState) => void;
};

export function AnnotatorOverlayProvider({
  children,
  initialState,
  dismissOnEscape = true,
  onStateChange,
}: AnnotatorOverlayProviderProps) {
  const [store] = useState(() => new AnnotatorOverlayStore(initialState));
  const value = useMemo<OverlayContextHandle>(
    () => ({ store, actions: createOverlayActions(store) }),
    [store],
  );

  useEffect(() => {
    if (!onStateChange) return;
    onStateChange(store.getState());
    return store.subscribe("all", () => {
      onStateChange(store.getState());
    });
  }, [onStateChange, store]);

  useEffect(() => {
    if (!dismissOnEscape) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const current = store.getState();
      const hasOpenOverlay = current.dialog.type !== "none"
        || current.contextual.type !== "none"
        || current.panel.type !== "closed";
      if (!hasOpenOverlay) return;
      event.preventDefault();
      store.dispatch({ type: "closeTopmost" });
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [dismissOnEscape, store]);

  return (
    <AnnotatorOverlayContext.Provider value={value}>
      {children}
    </AnnotatorOverlayContext.Provider>
  );
}

function useRequiredOverlayHandle(hookName: string): OverlayContextHandle {
  const handle = useContext(AnnotatorOverlayContext);
  if (!handle) {
    throw new Error(`${hookName} must be used within an AnnotatorOverlayProvider`);
  }
  return handle;
}

export function useOverlayActions(): AnnotatorOverlayActions {
  return useRequiredOverlayHandle("useOverlayActions").actions;
}

export function useOverlayActionsOptional(): AnnotatorOverlayActions | null {
  return useContext(AnnotatorOverlayContext)?.actions ?? null;
}

export function useOverlayPanel(): AnnotatorPanel {
  const { store } = useRequiredOverlayHandle("useOverlayPanel");
  const subscribe = useCallback((listener: OverlayListener) => store.subscribe("panel", listener), [store]);
  const getSnapshot = useCallback(() => store.getPanel(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOverlayPanelOptional(): AnnotatorPanel | null {
  const handle = useContext(AnnotatorOverlayContext);
  const subscribe = useCallback(
    (listener: OverlayListener) => (handle ? handle.store.subscribe("panel", listener) : NOOP_SUBSCRIBE()),
    [handle],
  );
  const getSnapshot = useCallback(
    () => (handle ? handle.store.getPanel() : GET_NULL()),
    [handle],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOverlayContextual(): AnnotatorContextualOverlay {
  const { store } = useRequiredOverlayHandle("useOverlayContextual");
  const subscribe = useCallback((listener: OverlayListener) => store.subscribe("contextual", listener), [store]);
  const getSnapshot = useCallback(() => store.getContextual(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOverlayContextualOptional(): AnnotatorContextualOverlay | null {
  const handle = useContext(AnnotatorOverlayContext);
  const subscribe = useCallback(
    (listener: OverlayListener) => (handle ? handle.store.subscribe("contextual", listener) : NOOP_SUBSCRIBE()),
    [handle],
  );
  const getSnapshot = useCallback(
    () => (handle ? handle.store.getContextual() : GET_NULL()),
    [handle],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOverlayDialog(): AnnotatorDialog {
  const { store } = useRequiredOverlayHandle("useOverlayDialog");
  const subscribe = useCallback((listener: OverlayListener) => store.subscribe("dialog", listener), [store]);
  const getSnapshot = useCallback(() => store.getDialog(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useOverlayDialogOptional(): AnnotatorDialog | null {
  const handle = useContext(AnnotatorOverlayContext);
  const subscribe = useCallback(
    (listener: OverlayListener) => (handle ? handle.store.subscribe("dialog", listener) : NOOP_SUBSCRIBE()),
    [handle],
  );
  const getSnapshot = useCallback(
    () => (handle ? handle.store.getDialog() : GET_NULL()),
    [handle],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
