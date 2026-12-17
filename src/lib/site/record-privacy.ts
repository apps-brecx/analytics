// Pages that must never be session-recorded. The same pattern is inlined in public/p.js and
// public/rec-core.js (those files are served as plain scripts and cannot import this module).
// A locale prefix such as /en/ or /en-us/ is allowed. Search, cart and product pages are not in the list.
export const UNRECORDED_PATH_SOURCE = String.raw`^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:challenge|checkouts?|orders|account|tools|\d+\/(?:checkouts|orders|account))(?:\/|$)`;

export const UNRECORDED_PATH = new RegExp(UNRECORDED_PATH_SOURCE, "i");

/** True for account, checkout and the other pages the recorder must skip. Query strings are ignored. */
export function isUnrecordedPath(path: string | null | undefined): boolean {
  if (!path) return false;
  return UNRECORDED_PATH.test(path.split("?")[0].split("#")[0]);
}
