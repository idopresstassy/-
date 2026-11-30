// Anchor to the text, because page numbers change when the display is resized.
export type ReadingAnchor = { sentenceId: string; offset: number };

export function captureReadingAnchor(root: HTMLElement | null, page: number, stride: number): ReadingAnchor | null {
  if (!root || stride <= 0) return null;
  const pageLeft = root.getBoundingClientRect().left + page * stride;
  for (const span of root.querySelectorAll<HTMLElement>("[data-audio-sentence-id]")) {
    const node = span.firstChild;
    if (!node || node.nodeType !== 3 || !node.textContent?.length) continue;
    if (!Array.from(span.getClientRects()).some(rect => rect.right > pageLeft + 1)) continue;
    const range = document.createRange();
    let low = 0, high = node.textContent.length - 1;
    // Column positions increase monotonically within each text node.
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      range.setStart(node, mid);
      range.setEnd(node, mid + 1);
      if (range.getBoundingClientRect().right <= pageLeft + 1) low = mid + 1;
      else high = mid;
    }
    return { sentenceId: span.dataset.audioSentenceId!, offset: low };
  }
  return null;
}

export function pageForReadingAnchor(root: HTMLElement | null, anchor: ReadingAnchor, stride: number): number | null {
  if (!root || stride <= 0 || !/^\d+$/.test(anchor.sentenceId)) return null;
  const node = root.querySelector(`[data-audio-sentence-id="${anchor.sentenceId}"]`)?.firstChild;
  if (!node || node.nodeType !== 3 || !node.textContent?.length) return null;
  const offset = Math.min(Math.max(0, anchor.offset), node.textContent.length - 1);
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return Math.max(0, Math.floor((range.getBoundingClientRect().left - root.getBoundingClientRect().left + 1) / stride));
}
