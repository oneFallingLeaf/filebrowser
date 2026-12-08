import type { NavItem } from "@likecoin/epub-ts";

export interface TocEntry {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly depth: number;
}

const VIRTUAL_ORIGIN = "https://epub.local";

function collapsePath(path: string): string {
  try {
    const resolved = new URL(path, `${VIRTUAL_ORIGIN}/`).pathname;
    return resolved.replace(/^\/+/, "");
  } catch {
    return path.replace(/^\/+/, "");
  }
}

/**
 * Normalizes an EPUB href for matching across spine and TOC entries:
 * strips any `#fragment`, decodes URI escapes, resolves `.` / `..`, and drops leading slashes.
 */
export function normalizeHref(href: string): string {
  const withoutHash = (href ?? "").split("#")[0]?.trim() ?? "";
  if (!withoutHash) return "";
  const collapsed = collapsePath(withoutHash);
  try {
    return decodeURIComponent(collapsed);
  } catch {
    return collapsed;
  }
}

/**
 * Flattens an EPUB `NavItem[]` hierarchy into a linear list with nesting depth
 * for rendering in the Table of Contents drawer.
 */
export function flattenToc(items: readonly NavItem[] | undefined): TocEntry[] {
  const entries: TocEntry[] = [];
  const usedIds = new Set<string>();

  function visit(list: readonly NavItem[] | undefined, depth: number) {
    if (!list?.length) return;
    for (const item of list) {
      const label = (item.label ?? "").replace(/\s+/g, " ").trim();
      const href = (item.href ?? "").trim();
      if (label) {
        const baseId = (item.id ?? "").trim() || `toc-${entries.length}`;
        let id = baseId;
        let suffix = 1;
        while (usedIds.has(id)) {
          id = `${baseId}-${suffix++}`;
        }
        usedIds.add(id);
        entries.push({ id, label, href, depth });
      }
      if (item.subitems?.length) {
        visit(item.subitems, depth + 1);
      }
    }
  }

  visit(items, 0);
  return entries;
}

function hrefsMatch(candidate: string, target: string): boolean {
  if (!candidate || !target) return false;
  return (
    candidate === target ||
    target.endsWith(`/${candidate}`) ||
    candidate.endsWith(`/${target}`)
  );
}

/**
 * Finds the active TOC entry for a given spine href.
 * Prefers an exact normalized match before falling back to a path-suffix match,
 * and respects a preferred entry id when multiple entries share the same file via fragments.
 */
export function findActiveTocEntry(
  entries: readonly TocEntry[],
  targetHref: string,
  preferredId?: string,
): TocEntry | undefined {
  if (!entries.length || !targetHref) return undefined;
  const normalizedTarget = normalizeHref(targetHref);
  if (!normalizedTarget) return undefined;

  if (preferredId) {
    const preferred = entries.find(
      (entry) =>
        entry.id === preferredId && hrefsMatch(normalizeHref(entry.href), normalizedTarget),
    );
    if (preferred) return preferred;
  }

  const exact = entries.find((entry) => normalizeHref(entry.href) === normalizedTarget);
  if (exact) return exact;

  return entries.find((entry) => hrefsMatch(normalizeHref(entry.href), normalizedTarget));
}

export function findTocLabel(entries: readonly TocEntry[], targetHref: string): string {
  return findActiveTocEntry(entries, targetHref)?.label ?? "";
}

function splitHrefAndFragment(href: string): { path: string; fragment: string } {
  const hashIndex = href.indexOf("#");
  if (hashIndex === -1) return { path: href.trim(), fragment: "" };
  return {
    path: href.slice(0, hashIndex).trim(),
    fragment: href.slice(hashIndex),
  };
}

/**
 * Resolves a TOC entry href into a spine-compatible display target (preserving `#fragment`).
 * Handles TOC links that are relative to a nested `nav.xhtml` / `toc.ncx` path or differ by
 * URL-encoding or directory prefixes from the OPF spine hrefs.
 */
export function resolveTocTarget(
  href: string,
  spineHrefs: readonly string[],
  navPath?: string,
): string {
  const trimmed = (href ?? "").trim();
  if (!trimmed) return "";

  const { path, fragment } = splitHrefAndFragment(trimmed);
  if (!path) return trimmed;

  const candidates: string[] = [path];
  if (navPath) {
    try {
      const base = new URL(navPath.replace(/^\/+/, ""), `${VIRTUAL_ORIGIN}/`);
      const resolved = new URL(path, base).pathname.replace(/^\/+/, "");
      if (resolved && !candidates.includes(resolved)) {
        candidates.push(resolved);
      }
    } catch {
      // Ignore malformed base/relative URLs and fall back to matching.
    }
  }

  for (const candidate of candidates) {
    if (spineHrefs.includes(candidate)) {
      return `${candidate}${fragment}`;
    }
  }

  const normalizedCandidates = candidates.map(normalizeHref).filter(Boolean);
  for (const normalizedCandidate of normalizedCandidates) {
    const exactMatch = spineHrefs.find(
      (spineHref) => normalizeHref(spineHref) === normalizedCandidate,
    );
    if (exactMatch) return `${exactMatch}${fragment}`;
  }

  for (const normalizedCandidate of normalizedCandidates) {
    const suffixMatch = spineHrefs.find((spineHref) =>
      hrefsMatch(normalizeHref(spineHref), normalizedCandidate),
    );
    if (suffixMatch) return `${suffixMatch}${fragment}`;
  }

  return `${candidates[candidates.length - 1]}${fragment}`;
}
