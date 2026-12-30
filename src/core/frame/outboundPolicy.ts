export class OutboundFetchError extends Error {
  public readonly status: number;

  public constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const MAX_SAFE_PORT = 65535;

const BLOCKED_HOST_SUFFIXES = [
  ".corp",
  ".home",
  ".internal",
  ".intranet",
  ".lan",
  ".local",
  ".localhost",
];

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
]);

export function validateOutboundUrl(rawUrl: string | URL): URL {
  let url: URL;
  try {
    url = rawUrl instanceof URL ? new URL(rawUrl.href) : new URL(rawUrl);
  } catch {
    throw new OutboundFetchError("Invalid outbound URL.", 400);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new OutboundFetchError("Unsupported outbound URL protocol.", 400);
  }

  if (url.username || url.password) {
    throw new OutboundFetchError("Outbound URL credentials are not allowed.", 400);
  }

  if (!url.hostname) {
    throw new OutboundFetchError("Outbound URL host is required.", 400);
  }

  if (url.port && !isValidPort(url.port)) {
    throw new OutboundFetchError("Outbound URL port is invalid.", 400);
  }

  if (isBlockedHostname(url.hostname)) {
    throw new OutboundFetchError("Outbound URL host is not allowed.", 400);
  }

  return url;
}

function isValidPort(port: string): boolean {
  const parsed = Number(port);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= MAX_SAFE_PORT;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

  if (BLOCKED_HOSTS.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  if (!host.includes(".") && !host.includes(":")) return true;

  return isBlockedIpv4(host) || isBlockedIpv6(host);
}

function isBlockedIpv4(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (
    parts.length !== 4
    || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  const [first, second, third] = parts;
  return (
    first === 0
    || first === 10
    || first === 127
    || first >= 224
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 0 && third === 0)
    || (first === 192 && second === 0 && third === 2)
    || (first === 192 && second === 168)
    || (first === 198 && (second === 18 || second === 19))
    || (first === 198 && second === 51 && third === 100)
    || (first === 203 && second === 0 && third === 113)
  );
}

function isBlockedIpv6(host: string): boolean {
  if (!host.includes(":")) return false;

  const firstHextet = parseInt(host.split(":")[0] || "0", 16);
  if (!Number.isFinite(firstHextet)) return true;

  return (
    host === "::"
    || host === "::1"
    || host.startsWith("::ffff:")
    || (firstHextet & 0xfe00) === 0xfc00
    || (firstHextet & 0xffc0) === 0xfe80
    || (firstHextet & 0xff00) === 0xff00
  );
}
