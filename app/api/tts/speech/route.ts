import {
  buildTtsEndpointUrl,
  validateTtsSpeechRequest,
} from "@/src/plugins/read-aloud/tts";
import { syncSessionFromRequest } from "@/src/server/auth";
import {
  buildTtsAuthHeaders,
  resolveTtsServerTarget,
  TtsConfigError,
} from "@/src/server/tts";

export const runtime = "edge";

const SPEECH_TIMEOUT_MS = 30_000;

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

  const validated = validateTtsSpeechRequest(body);
  if (!validated.ok) {
    return Response.json(
      { error: validated.error },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const { server, ...speechPayload } = validated.value;
    const target = resolveTtsServerTarget(server);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    request.signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);

    try {
      const upstream = await fetch(buildTtsEndpointUrl(target.baseUrl, "speech"), {
        method: "POST",
        headers: buildTtsAuthHeaders(target.apiKey, {
          "content-type": "application/json",
          accept: "audio/mpeg, audio/*;q=0.9",
        }),
        body: JSON.stringify(speechPayload),
        signal: controller.signal,
      });

      if (!upstream.ok) {
        let detail = "";
        try {
          const text = (await upstream.text()).trim();
          if (text) detail = `: ${text.slice(0, 200)}`;
        } catch {
          // Ignore unreadable error bodies.
        }
        return Response.json(
          { error: `TTS service returned HTTP ${upstream.status}${detail}` },
          {
            status: upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502,
            headers: { "cache-control": "no-store" },
          },
        );
      }

      const contentType = upstream.headers.get("content-type") || "audio/mpeg";
      const audioBytes = await upstream.arrayBuffer();
      if (audioBytes.byteLength === 0) {
        return Response.json(
          { error: "TTS service returned empty audio." },
          { status: 502, headers: { "cache-control": "no-store" } },
        );
      }

      return new Response(audioBytes, {
        status: 200,
        headers: {
          "content-type": contentType,
          "cache-control": "no-store",
        },
      });
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
    }
  } catch (error) {
    if (error instanceof TtsConfigError) {
      return Response.json(
        { error: error.message },
        { status: error.status, headers: { "cache-control": "no-store" } },
      );
    }

    const message = error instanceof Error && error.name === "AbortError"
      ? "Timed out while synthesizing speech."
      : "Failed to synthesize speech.";
    return Response.json(
      { error: message },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}
