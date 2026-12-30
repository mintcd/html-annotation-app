
/**
 * Tracking/campaign query parameters that should be stripped from URLs
 * before using them as canonical keys for annotations.
 */
const TRACKING_PARAMS = [
  // Facebook
  'fbclid',
  // Google
  'gclid', 'gclsrc',
  // Google Analytics / UTM
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
  // Microsoft / Bing
  'msclkid',
  // HubSpot
  '_hsenc', '_hsmi', 'hsa_acc', 'hsa_cam', 'hsa_grp', 'hsa_ad', 'hsa_src', 'hsa_tgt', 'hsa_kw', 'hsa_mt', 'hsa_net', 'hsa_ver',
  // Mailchimp
  'mc_cid', 'mc_eid',
  // Twitter / X
  'twclid',
  // TikTok
  'ttclid',
  // LinkedIn
  'li_fat_id',
  // Pinterest
  'epik',
  // Snapchat
  'ScCid',
];

export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    // Remove trailing slash from pathname if present
    u.pathname = u.pathname.replace(/\/$/, '') || '/';
    // Strip known tracking/campaign parameters
    for (const param of TRACKING_PARAMS) {
      u.searchParams.delete(param);
    }
    return u.href;
  } catch {
    return url; // fallback for invalid URLs
  }
};

export function toAnnotatorPath(
  siteId: string,
  sourceUrl: string,
  canonicalUrl = normalizeUrl(sourceUrl),
): string {
  const source = new URL(sourceUrl);
  const canonical = new URL(canonicalUrl);
  const pathname = source.pathname === '/' ? '' : source.pathname;
  return `/${encodeURIComponent(siteId)}${pathname}${canonical.search}${source.hash}`;
}