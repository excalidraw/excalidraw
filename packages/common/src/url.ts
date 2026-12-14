import { sanitizeUrl } from "@braintree/sanitize-url";

import { escapeDoubleQuotes } from "./utils";

export const normalizeLink = (link: string) => {
  link = link.trim();
  if (!link) {
    return link;
  }
  return sanitizeUrl(escapeDoubleQuotes(link));
};

/**
 * Whether `link` is a link to this app's own origin (opened in this tab): a
 * path (`/…`) or an absolute URL, judged by the origin it parses to, not by
 * what it contains (`https://evil.example/?<origin>` isn't local, nor is
 * the protocol-relative `//evil.example`).
 */
export const isLocalLink = (link: string | null) => {
  if (!link) {
    return false;
  }
  try {
    const url = link.startsWith("/")
      ? new URL(link, location.origin)
      : new URL(link);
    return url.origin === location.origin;
  } catch {
    return false;
  }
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

/**
 * The link a user typed for a text link, as it is stored, or null when it
 * can't be one (see `toSafeTextLinkHref`). A bare address gets a scheme:
 * `name@example.com` becomes a mailto link, `example.com/a` an https one.
 */
export const parseTextLinkInput = (input: string): string | null => {
  let link = input.trim();
  if (!link) {
    return null;
  }
  // (a host and port, `localhost:3000`, isn't a scheme)
  if (!/^[a-z][a-z\d+-]*:(?!\d)/i.test(link) && !link.startsWith("/")) {
    link = /^[^\s/@:]+@[^\s/@:]+\.[^\s/@:]+$/.test(link)
      ? `mailto:${link}`
      : `https://${link}`;
  }
  return toSafeTextLinkHref(link);
};
