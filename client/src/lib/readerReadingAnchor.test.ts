import { afterEach, describe, expect, it, vi } from "vitest";
import { captureReadingAnchor, pageForReadingAnchor } from "./readerReadingAnchor";

// Layout fixtures represent the character rectangles returned by CSS columns.
function fixture(columns: number[][]) {
  let left = -1200;
  let columnWidth = 300;
  const spans = columns.map((positions, index) => ({
    dataset: { audioSentenceId: String(index) },
    firstChild: { nodeType: 3, textContent: "가".repeat(positions.length), positions },
    getClientRects: () => [...new Set(positions)].map(column => ({ left: left + column * columnWidth, right: left + column * columnWidth + 250 })),
  }));
  vi.stubGlobal("document", { createRange: () => {
    let node: typeof spans[number]["firstChild"], offset = 0;
    return {
      setStart(n: typeof node, o: number) { node = n; offset = o; }, setEnd() {},
      getBoundingClientRect: () => ({ left: left + node.positions[offset] * columnWidth, right: left + node.positions[offset] * columnWidth + 12 }),
    };
  } });
  const root = { getBoundingClientRect: () => ({ left }), querySelectorAll: () => spans,
    querySelector: (selector: string) => spans.find(span => selector === `[data-audio-sentence-id="${span.dataset.audioSentenceId}"]`),
  } as unknown as HTMLElement;
  return { root, move: (x: number, width: number) => { left = x; columnWidth = width; } };
}
afterEach(() => vi.unstubAllGlobals());

describe("reading position across layout changes", () => {
  it("keeps the first visible character when a long paragraph spans pages", () => {
    const columns = [[0, 0], [0, 0, 1, 1, 2, 2], [2, 2]];
    const { root, move } = fixture(columns);
    const anchor = captureReadingAnchor(root, 1, 300);
    expect(anchor).toEqual({ sentenceId: "1", offset: 2 });
    columns[1].splice(0, 6, 0, 1, 2, 2, 3, 3); // larger text, same passage
    move(-640, 320);
    expect(pageForReadingAnchor(root, anchor!, 320)).toBe(2);
  });
  it("maps two-page spreads to a single page without relying on the old page number", () => {
    const { root } = fixture([[0, 0, 1], [1, 2, 2, 3], [4, 4]]);
    const anchor = captureReadingAnchor(root, 1, 600);
    expect(anchor).toEqual({ sentenceId: "1", offset: 1 });
    expect(pageForReadingAnchor(root, anchor!, 300)).toBe(2);
  });
  it("skips completed paragraphs and tolerates unavailable layout or missing text", () => {
    const { root } = fixture([[0, 0], [1, 1]]);
    expect(captureReadingAnchor(root, 1, 300)).toEqual({ sentenceId: "1", offset: 0 });
    expect(captureReadingAnchor(null, 0, 300)).toBeNull();
    expect(captureReadingAnchor(root, 0, 0)).toBeNull();
    expect(pageForReadingAnchor(root, { sentenceId: "9", offset: 0 }, 300)).toBeNull();
    expect(pageForReadingAnchor(root, { sentenceId: "1", offset: 90 }, 300)).toBe(1);
  });
});
