import { sanitizeUrl } from "@braintree/sanitize-url";

import { escapeDoubleQuotes } from "./utils";

export const normalizeLink = (link: string) => {
  link = link.trim();
  if (!link) {
    return link;
  }
  return sanitizeUrl(escapeDoubleQuotes(link));
};

export const isLocalLink = (link: string | null) => {
  return !!(link?.includes(location.origin) || link?.startsWith("/"));
};

/**
 * Returns URL sanitized and safe for usage in places such as
 * iframe's src attribute or <a> href attributes.
 */
export const toValidURL = (link: string) => {
  link = normalizeLink(link);

  // make relative links into fully-qualified urls
  if (link.startsWith("/")) {
    return `${location.origin}${link}`;
  }

  try {
    new URL(link);
  } catch {
    // if link does not parse as URL, assume invalid and return blank page
    return "about:blank";
  }

  return link;
};

/** the only schemes a text link (a range's `link`) is written or opened with */
const TEXT_LINK_PROTOCOLS: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "mailto:",
]);

/**
 * The URL a text link (a range's `link`, Tier 6) may be written as an
 * `href`, or opened as: `toValidURL`'s, when that is an http(s) or mailto
 * URL. Null for anything else (`javascript:`, `data:`, `file:`, a link that
 * doesn't parse), which is then never written nor opened.
 */
export const toSafeTextLinkHref = (link: string): string | null => {
  let url: string;
  let protocol: string;
  try {
    url = toValidURL(link);
    protocol = new URL(url).protocol;
  } catch {
    // (no `location` to resolve a relative link against, e.g. a server)
    return null;
  }
  return TEXT_LINK_PROTOCOLS.has(protocol) ? url : null;
};
