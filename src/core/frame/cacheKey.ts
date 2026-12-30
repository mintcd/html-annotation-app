export const FRAME_CACHE_VERSION = "v2";
export const FRAME_CACHE_PREFIX = `annotation-frame-${FRAME_CACHE_VERSION}-`;

export function normalizeFrameUrl(
  frameUrl: string,
  base = "http://localhost",
): string {
  const url = new URL(frameUrl, base);
  url.hash = "";
  return url.href;
}

export function stableFrameId(value: string): string {
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;

  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193);
    right = Math.imul(right ^ code, 0x85ebca6b);
  }

  return `${(left >>> 0).toString(16).padStart(8, "0")}${(right >>> 0).toString(16).padStart(8, "0")}`;
}

export function frameCacheName(
  frameUrl: string,
  base = "http://localhost",
): string {
  const normalized = normalizeFrameUrl(frameUrl, base);
  return `${FRAME_CACHE_PREFIX}${stableFrameId(normalized)}`;
}
