import { OutboundFetchError, validateOutboundUrl } from "../core/frame/outboundPolicy.ts";
import {
  normalizeCustomTtsBaseUrl,
  type TtsServerConfig,
} from "../plugins/read-aloud/tts.ts";

export type ResolvedTtsTarget = {
  readonly baseUrl: string;
  readonly apiKey: string;
};

export class TtsConfigError extends Error {
  public readonly status: number;

  public constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * Validates a user-configured OpenAI-compatible TTS server URL for stateless
 * server-side CORS proxying. Rejects missing URLs, credentials in URLs, and
 * private/local hosts via `validateOutboundUrl`.
 */
export function resolveTtsServerTarget(
  server?: TtsServerConfig,
): ResolvedTtsTarget {
  if (!server?.baseUrl?.trim()) {
    throw new TtsConfigError(
      "Configure a TTS server URL in Read aloud settings first.",
      400,
    );
  }

  const normalized = normalizeCustomTtsBaseUrl(server.baseUrl);
  if (!normalized.ok) {
    throw new TtsConfigError(normalized.error, 400);
  }

  try {
    validateOutboundUrl(normalized.value);
  } catch (error) {
    const message = error instanceof OutboundFetchError
      ? error.message
      : "TTS server host is not allowed.";
    throw new TtsConfigError(message, 400);
  }

  return {
    baseUrl: normalized.value,
    apiKey: (server.apiKey ?? "").trim(),
  };
}

export function buildTtsAuthHeaders(
  apiKey: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return apiKey
    ? { ...extra, authorization: `Bearer ${apiKey}` }
    : { ...extra };
}
