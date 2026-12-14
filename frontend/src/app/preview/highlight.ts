/**
 * Finds which text items of a PDF page hold the passages an answer used, so the preview can
 * highlight them. No Angular imports, so it can be checked in Node against real pages.
 *
 * The backend reads PDFs with pypdf and the browser with pdf.js, and the two split spaces,
 * line breaks, hyphens and ligatures differently. Both sides are compared as lowercase
 * letters and digits only, which hides those differences.
 */

const ANCHOR = 30; // characters matched at each end of a passage

export function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Indexes of the items (in page order) that a passage covers. Empty if it isn't found. */
export function itemsToHighlight(items: string[], passages: string[]): Set<number> {
  // The page as one normalized string, and for each of its characters the item it came from.
  let page = '';
  const itemOf: number[] = [];
  items.forEach((text, index) => {
    const part = normalize(text);
    page += part;
    for (let i = 0; i < part.length; i++) itemOf.push(index);
  });

  const marked = new Set<number>();
  for (const passage of passages.map(normalize)) {
    const start = findStart(page, passage);
    if (start < 0) continue;
    const end = findEnd(page, passage, start);
    if (end <= start) continue;
    for (let item = itemOf[start]; item <= itemOf[end - 1]; item++) marked.add(item);
  }
  return marked;
}

/** Where the passage begins on the page: its first ANCHOR characters, or a later window if those differ. */
function findStart(page: string, passage: string) {
  if (passage.length <= ANCHOR) return page.indexOf(passage);
  for (let offset = 0; offset + ANCHOR <= passage.length; offset += 10) {
    const found = page.indexOf(passage.slice(offset, offset + ANCHOR));
    if (found >= 0) return Math.max(0, found - offset);
  }
  return -1;
}

/** Where the passage ends: its last ANCHOR characters after start, or an earlier window. */
function findEnd(page: string, passage: string, start: number) {
  if (passage.length <= ANCHOR) return start + passage.length;
  for (let offset = passage.length - ANCHOR; offset >= 0; offset -= 10) {
    const found = page.indexOf(passage.slice(offset, offset + ANCHOR), start);
    if (found >= 0) return Math.min(page.length, found + ANCHOR + (passage.length - ANCHOR - offset));
  }
  return -1;
}
