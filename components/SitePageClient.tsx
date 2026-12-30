"use client";

import { useEffect, useState } from "react";
import Annotator from "@/components/Annotator";
import Loader from "@/components/Loader";
import { useDatabase, useLiveQuery, useSyncStatus } from "@/lib/sync";
import { pageFromRow } from "@/src/core/domain/records";
import { useAuthSession } from "@/src/sync/AuthSyncProvider";
import { ensurePage } from "@/src/sync/syncWrites";

type SitePageClientProps = {
  pageUrl: string;
  proxiedUrl: string;
  frameSiteId: string;
  frameStoragePath: string;
  frameStorageSearch: string;
};

export default function SitePageClient(props: SitePageClientProps) {
  const auth = useAuthSession();
  if (!auth.sessionReady) return <Loader />;
  if (!auth.session.authenticated) {
    return <PageError message="Sign in before opening an annotated page." />;
  }
  return <AuthenticatedSitePageClient {...props} />;
}

function AuthenticatedSitePageClient({
  pageUrl,
  proxiedUrl,
  frameSiteId,
  frameStoragePath,
  frameStorageSearch,
}: SitePageClientProps) {
  const db = useDatabase();
  const { ready, status } = useSyncStatus();
  const pageQuery = useLiveQuery((q) =>
    q.from("Page").select().where("url", "=", pageUrl).limit(1),
  );
  const pageRow = pageQuery.rows[0] ? pageFromRow(pageQuery.rows[0]) : undefined;
  const [createError, setCreateError] = useState<{ url: string; message: string }>();
  const currentCreateError = createError?.url === pageUrl ? createError.message : undefined;

  useEffect(() => {
    let active = true;
    if (
      !ready
      || pageQuery.status !== "ready"
      || !pageQuery.complete
      || pageRow
      || status.state === "syncing"
    ) {
      return () => {
        active = false;
      };
    }

    void ensurePage(db, pageUrl, "").catch((error: unknown) => {
      if (!active) return;
      setCreateError({
        url: pageUrl,
        message: error instanceof Error ? error.message : String(error),
      });
    });

    return () => {
      active = false;
    };
  }, [db, pageQuery.complete, pageQuery.status, pageRow, pageUrl, ready, status.state]);

  if (!ready || pageQuery.status === "loading" || (!pageRow && (!pageQuery.complete || status.state === "syncing"))) {
    return <Loader />;
  }

  if (pageQuery.error) {
    return <PageError message={pageQuery.error.message} />;
  }

  if (currentCreateError) {
    return <PageError message={currentCreateError} />;
  }

  if (!pageRow) return <Loader />;

  return (
    <Annotator
      pageId={pageRow.id}
      pageUrl={pageUrl}
      iframeUrl={proxiedUrl}
      frameSiteId={frameSiteId}
      frameStoragePath={frameStoragePath}
      frameStorageSearch={frameStorageSearch}
      initialTitle={pageRow.title}
    />
  );
}

function PageError({ message }: { message: string }) {
  return (
    <main style={{ padding: "2rem", fontFamily: "sans-serif" }}>
      <h1>Unable to open annotated page</h1>
      <p>{message}</p>
    </main>
  );
}
