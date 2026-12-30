import { syncSessionFromRequest } from "@/shell/server/auth";
import { readConfirmedWebsites } from "@/shell/server/d1";

export const runtime = "edge";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const session = syncSessionFromRequest(request);
  const rows = await readConfirmedWebsites(session);
  const filtered = id === null
    ? rows
    : rows.filter((row) => String(row.id) === id);

  return Response.json(filtered, {
    headers: {
      "cache-control": "no-store",
    },
  });
}
