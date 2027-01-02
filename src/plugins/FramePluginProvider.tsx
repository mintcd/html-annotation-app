"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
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
  readonly plugins: readonly FramePlugin<unknown>[];
  readonly pluginIds: ReadonlySet<string>;
  readonly store: PluginStateStore;
};

const FramePluginRegistryContext = createContext<FramePluginRegistryValue | null>(null);
const FrameHostReactContext = createContext<FrameHostContext | null>(null);

function hasPluginHook(plugin: FramePlugin<unknown>): plugin is Required<FramePlugin<unknown>> {
  return typeof plugin.usePlugin === "function";
}

function PluginRunner({
  plugin,
  host,
  store,
}: {
  readonly plugin: Required<FramePlugin<unknown>>;
  readonly host: FrameHostContext;
  readonly store: PluginStateStore;
}) {
  const state = plugin.usePlugin(host);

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

  const pluginIds = new Set(plugins.map((plugin) => plugin.id));

  const registryValue: FramePluginRegistryValue = { plugins, pluginIds, store };

  return (
    <FramePluginRegistryContext.Provider value={registryValue}>
      <FrameHostReactContext.Provider value={host}>
        {plugins.filter(hasPluginHook).map((plugin) => (
          <PluginRunner
            key={plugin.id}
            plugin={plugin}
            host={host}
            store={store}
          />
        ))}
        {children}
      </FrameHostReactContext.Provider>
    </FramePluginRegistryContext.Provider>
  );
}

export function useFrameHost(): FrameHostContext | null {
  return useContext(FrameHostReactContext);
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

  const getSnapshot = (): TState | undefined => {
    if (!registry || !registry.pluginIds.has(pluginId)) return undefined;
    return registry.store.get(pluginId) as TState | undefined;
  };

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
