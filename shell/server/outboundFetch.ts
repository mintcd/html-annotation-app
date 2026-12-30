import {
  OutboundFetchError,
  validateOutboundUrl,
} from "../../core/frame/outboundPolicy.ts";

export { OutboundFetchError, validateOutboundUrl };

type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type FetchOutboundUrlOptions = Omit<RequestInit, "redirect" | "signal"> & {
  readonly fetchImpl?: FetchLike;
  readonly maxRedirects?: number;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly allowedContentTypes?: readonly string[];
  readonly allowMissingContentType?: boolean;
};

export type OutboundFetchResult = {
  readonly response: Response;
  readonly finalUrl: URL;
};

const DEFAULT_TIMEOUT_MS = 10_000;

export async function fetchOutboundUrl(
  rawUrl: string | URL,
  options: FetchOutboundUrlOptions = {},
): Promise<OutboundFetchResult> {
  const {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects: _maxRedirects,
    maxBytes: _maxBytes,
    allowedContentTypes: _allowedContentTypes,
    allowMissingContentType: _allowMissingContentType,
    ...requestInit
  } = options;

  const currentUrl = validateOutboundUrl(rawUrl);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchOnce(fetchImpl, currentUrl, requestInit);
  } finally {
    clearTimeout(timeout);
  }

  // The runtime follows redirects automatically. Validate the final URL so
  // downstream relative-URL rewriting keeps final document path semantics.
  const finalUrl = response.url
    ? validateOutboundUrl(response.url)
    : currentUrl;

  return { response, finalUrl };
}

export async function readResponseArrayBuffer(
  response: Response,
  maxBytes: number,
): Promise<ArrayBuffer> {
  validateContentLength(response, maxBytes);

  if (!response.body) {
    const body = await response.arrayBuffer();
    if (body.byteLength > maxBytes) {
      throw new OutboundFetchError("Outbound response is too large.", 413);
    }
    return body;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new OutboundFetchError("Outbound response is too large.", 413);
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
}

export async function readResponseText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  const body = await readResponseArrayBuffer(response, maxBytes);
  return new TextDecoder().decode(body);
}

async function fetchOnce(
  fetchImpl: FetchLike,
  url: URL,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetchImpl(url.href, init);
  } catch (error) {
    if (isAbortError(error)) {
      throw new OutboundFetchError("Outbound request timed out.", 504);
    }
    throw new OutboundFetchError("Outbound request failed.", 502);
  }
}

function validateContentLength(response: Response, maxBytes: number): void {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) {
    throw new OutboundFetchError("Outbound response is too large.", 413);
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
