import { createDatabase } from "@mintcd/sync-engine/database";
import { D1RemoteStorage, type D1DatabaseLike } from "@mintcd/sync-engine/storage";
import { schema } from "../../sync.config.ts";
import type { SyncSession } from "../../core/auth/syncIdentity.ts";
import { websiteFromRow } from "../../core/domain/records.ts";
import { getEnv } from "./env.ts";

export function createRemoteStorage(db?: D1DatabaseLike): D1RemoteStorage {
  return new D1RemoteStorage(db ?? (getEnv().DB as unknown as D1DatabaseLike), schema);
}

export function createServerDatabase(scope: string, db?: D1DatabaseLike) {
  return createDatabase(schema, createRemoteStorage(db).driver(scope));
}

export async function readConfirmedWebsites(
  session: SyncSession,
  db?: D1DatabaseLike,
): Promise<Website[]> {
  if (!session.authenticated) return [];
  const database = createServerDatabase(session.streamId, db);
  const result = await database.from("Website").select().exec();
  return result.rows.map(websiteFromRow);
}

export async function findConfirmedWebsite(
  session: SyncSession,
  siteId: string,
  db?: D1DatabaseLike,
): Promise<Website | null> {
  if (!session.authenticated) return null;
  const database = createServerDatabase(session.streamId, db);
  const result = await database.from("Website").select().whereId(siteId).exec();
  const row = result.rows[0];
  return row ? websiteFromRow(row) : null;
}

export async function findConfirmedSiteCookie(
  session: SyncSession,
  siteId: string,
  db?: D1DatabaseLike,
): Promise<string | null> {
  if (!session.authenticated) return null;
  const database = createServerDatabase(session.streamId, db);
  const result = await database.from("SiteCookie").select().whereId(siteId).exec();
  const row = result.rows[0];
  return row ? row.values.cookie : null;
}
