"use client";

import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import type { AnnotationSession } from "../../src/browser/useAnnotationSession";

export type FrameSessionContextValue = {
  readonly session: AnnotationSession;
  readonly pageUrl: string;
  readonly title: string;
};

const FrameSessionContext = createContext<FrameSessionContextValue | null>(null);

export type FrameSessionProviderProps = {
  readonly children: ReactNode;
  readonly session: AnnotationSession;
  readonly pageUrl: string;
  readonly title?: string;
};

export function FrameSessionProvider({
  children,
  session,
  pageUrl,
  title,
}: FrameSessionProviderProps) {
  const resolvedTitle = title ?? session.title;
  const value = useMemo<FrameSessionContextValue>(
    () => ({
      session,
      pageUrl,
      title: resolvedTitle,
    }),
    [pageUrl, resolvedTitle, session],
  );

  return (
    <FrameSessionContext.Provider value={value}>
      {children}
    </FrameSessionContext.Provider>
  );
}

export function useFrameSession(): FrameSessionContextValue {
  const ctx = useContext(FrameSessionContext);
  if (!ctx) {
    throw new Error("useFrameSession must be used within a FrameSessionProvider");
  }
  return ctx;
}

export function useFrameSessionOptional(): FrameSessionContextValue | null {
  return useContext(FrameSessionContext);
}
