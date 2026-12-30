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
import type { FrameHostContext, FramePlugin } from "./types.ts";

type Listener = () => void;

class PluginStateStore {
  private readonly states = new Map<string, unknown>();
  private readonly listeners = new Map<string, Set<Listener>>();

  public get(id: string): unknown {
    return this.states.get(id);
  }

  public set(id: string, value: unknown): void {
    if (this.states.has(id) && Object.is(this.states.get(id), value)) return;
    this.states.set(id, value);
    this.emit(id);
  }

  public delete(id: string): void {
    if (!this.states.has(id)) return;
    this.states.delete(id);
    this.emit(id);
  }

  public subscribe(id: string, listener: Listener): () => void {
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set?.size === 0) this.listeners.delete(id);
    };
  }

  private emit(id: string): void {
    const set = this.listeners.get(id);
    if (!set) return;
    for (const listener of set) listener();
  }
}

type FramePluginRegistryValue = {
  readonly host: FrameHostContext;
  readonly plugins: readonly FramePlugin<unknown>[];
  readonly pluginIds: ReadonlySet<string>;
  readonly store: PluginStateStore;
};

const FramePluginRegistryContext = createContext<FramePluginRegistryValue | null>(null);

function PluginRunner({
  plugin,
  host,
  store,
}: {
  readonly plugin: FramePlugin<unknown>;
  readonly host: FrameHostContext;
  readonly store: PluginStateStore;
}) {
  const state = plugin.usePlugin ? plugin.usePlugin(host) : undefined;

  useEffect(() => {
    store.set(plugin.id, state);
  }, [plugin.id, state, store]);

  useEffect(() => {
    return () => {
      store.delete(plugin.id);
    };
  }, [plugin.id, store]);

  return null;
}

export type FramePluginProviderProps = {
  readonly host: FrameHostContext;
  readonly plugins: readonly FramePlugin<unknown>[];
  readonly children: ReactNode;
};

export function FramePluginProvider({
  host,
  plugins,
  children,
}: FramePluginProviderProps) {
  const [store] = useState(() => new PluginStateStore());

  const pluginIds = useMemo(
    () => new Set(plugins.map((plugin) => plugin.id)),
    [plugins],
  );

  const value = useMemo<FramePluginRegistryValue>(
    () => ({ host, plugins, pluginIds, store }),
    [host, pluginIds, plugins, store],
  );

  return (
    <FramePluginRegistryContext.Provider value={value}>
      {plugins.map((plugin) => (
        <PluginRunner
          key={plugin.id}
          plugin={plugin}
          host={host}
          store={store}
        />
      ))}
      {children}
    </FramePluginRegistryContext.Provider>
  );
}

export function useFrameHost(): FrameHostContext | null {
  return useContext(FramePluginRegistryContext)?.host ?? null;
}

export function useHasFramePlugin(plugin: FramePlugin<unknown>): boolean {
  const registry = useContext(FramePluginRegistryContext);
  return Boolean(registry?.pluginIds.has(plugin.id));
}

export function useFramePlugin<TState>(plugin: FramePlugin<TState>): TState | undefined {
  const registry = useContext(FramePluginRegistryContext);
  const pluginId = plugin.id;

  const subscribe = useCallback(
    (onStoreChange: Listener) => {
      if (!registry) return () => undefined;
      return registry.store.subscribe(pluginId, onStoreChange);
    },
    [pluginId, registry],
  );

  const getSnapshot = useCallback((): TState | undefined => {
    if (!registry || !registry.pluginIds.has(pluginId)) return undefined;
    return registry.store.get(pluginId) as TState | undefined;
  }, [pluginId, registry]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function FramePluginFeedback() {
  const registry = useContext(FramePluginRegistryContext);
  if (!registry) return null;

  return (
    <>
      {registry.plugins.map((plugin) => {
        if (!plugin.Feedback) return null;
        const Feedback = plugin.Feedback;
        return <Feedback key={plugin.id} />;
      })}
    </>
  );
}

export function FramePluginDialogs() {
  const registry = useContext(FramePluginRegistryContext);
  if (!registry) return null;

  return (
    <>
      {registry.plugins.map((plugin) => {
        if (!plugin.Dialog) return null;
        const Dialog = plugin.Dialog;
        return <Dialog key={plugin.id} />;
      })}
    </>
  );
}

export function FramePluginToolbarActions() {
  const registry = useContext(FramePluginRegistryContext);
  if (!registry) return null;

  return (
    <>
      {registry.plugins.map((plugin) => {
        if (!plugin.ToolbarAction) return null;
        const Action = plugin.ToolbarAction;
        return <Action key={plugin.id} />;
      })}
    </>
  );
}
