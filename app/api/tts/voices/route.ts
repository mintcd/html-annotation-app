import {
  buildTtsEndpointUrl,
  normalizeTtsVoices,
  parseServerConfig,
} from "@/src/plugins/read-aloud/tts";
import { syncSessionFromRequest } from "@/src/server/auth";
import {
  buildTtsAuthHeaders,
  resolveTtsServerTarget,
  TtsConfigError,
} from "@/src/server/tts";

export const runtime = "edge";

const VOICES_TIMEOUT_MS = 10_000;

export async function POST(request: Request): Promise<Response> {
  const session = syncSessionFromRequest(request);
  if (!session.authenticated) {
    return Response.json(
      { error: "Sign in to use Read aloud." },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  const parsedServer = parseServerConfig(
    body && typeof body === "object" && "server" in body
      ? (body as { server?: unknown }).server
      : body,
  );
  if (!parsedServer.ok) {
    return Response.json(
      { error: parsedServer.error },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const target = resolveTtsServerTarget(parsedServer.value);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VOICES_TIMEOUT_MS);

    try {
      const upstream = await fetch(buildTtsEndpointUrl(target.baseUrl, "voices"), {
        method: "GET",
        headers: buildTtsAuthHeaders(target.apiKey, {
          accept: "application/json",
        }),
        signal: controller.signal,
      });

      if (!upstream.ok) {
        return Response.json(
          { error: `TTS voice service returned HTTP ${upstream.status}.` },
          {
            status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
            headers: { "cache-control": "no-store" },
          },
        );
      }

      const payload: unknown = await upstream.json();
      const voices = normalizeTtsVoices(payload);
      return Response.json(
        { voices },
        {
          status: 200,
          headers: { "cache-control": "no-store" },
        },
      );
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    if (error instanceof TtsConfigError) {
      return Response.json(
        { error: error.message },
        { status: error.status, headers: { "cache-control": "no-store" } },
      );
    }

    const message = error instanceof Error && error.name === "AbortError"
      ? "Timed out while loading TTS voices."
      : "Failed to load TTS voices.";
    return Response.json(
      { error: message },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
