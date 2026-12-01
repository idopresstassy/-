import { describe, expect, it } from "vitest";
import path from "node:path";
import vm from "node:vm";
import postcss from "postcss";
import { compileLegacyStyles, legacyStyleLoader } from "../scripts/legacyStyles";

function loadStyles(modern: boolean) {
  const links: Record<string, string>[] = [];
  vm.runInNewContext(legacyStyleLoader("/assets/legacy-reader-test.css"), {
    window: modern ? { CSS: { supports: () => true, registerProperty: () => {} }, CSSLayerBlockRule: function () {} } : { CSS: { supports: () => false } },
    document: { createElement: () => ({}), head: { appendChild: (link: Record<string, string>) => links.push(link) } },
  });
  return links;
}

describe("legacy E Ink stylesheet", () => {
  it("loads the compatibility stylesheet only when modern CSS is unavailable", () => {
    expect(loadStyles(true)).toEqual([]);
    expect(loadStyles(false)).toEqual([{ id: "korealib-legacy-styles", rel: "stylesheet", href: "/assets/legacy-reader-test.css" }]);
  });
  it("builds actual catalog, dialog, and reader layout without unsupported layers or colors", async () => {
    const css = await compileLegacyStyles(path.resolve(import.meta.dirname, ".."));
    expect(css).not.toMatch(/@layer\b|@property\b|oklch\(|color-mix\(/);
    const root = postcss.parse(css);
    function values(selector: string, property: string) {
      const result: string[] = [];
      root.walkRules(selector, rule => { rule.walkDecls(property, decl => { result.push(decl.value); }); });
      return result;
    }
    expect(values(".w-10", "width")).toContain("2.5rem");
    expect(values(".h-10", "height")).toContain("2.5rem");
    expect(values(".flex", "display")).toContain("flex");
    expect(values(".hidden", "display")).toContain("none");
    expect(values(".fixed", "position")).toContain("fixed");
    expect(values(".grid-cols-1", "grid-template-columns")).toContain("repeat(1, minmax(0, 1fr))");
    expect(values(".reader-shell", "height")).toContain("100vh");
    expect(values(".bg-background", "background-color").length).toBeGreaterThan(0);
    expect(values(".reader-eink button", "min-height")).toContain("44px");
  }, 30_000);
});
