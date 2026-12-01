import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import postcss from "postcss";
import autoprefixer from "autoprefixer";
import tailwindLegacy from "tailwindcss-legacy";
import { transform } from "lightningcss";
import type { Plugin } from "vite";

// Keep the modern stylesheet intact. E Ink browsers without cascade layers or
// modern colors receive a separately compiled Tailwind 3 stylesheet. Derive the
// brand colors/fonts and reader overrides from the same source as the main UI.
export async function compileLegacyStyles(root: string): Promise<string> {
  const source = postcss.parse(await fs.readFile(path.join(root, "client/src/index.css"), "utf8"));
  const colors: Record<string, string> = {};
  const fontFamily: Record<string, string[]> = {};
  source.walkAtRules("theme", rule => {
    rule.walkDecls(decl => {
      if (decl.prop.startsWith("--color-")) {
        const converted = transform({
          filename: "theme.css",
          code: Buffer.from(`a { color: ${decl.value}; }`),
          targets: { firefox: 78 << 16, chrome: 79 << 16 },
        }).code.toString();
        const firstRule = postcss.parse(converted).nodes.find(node => node.type === "rule");
        const declaration = firstRule?.nodes?.find(node => node.type === "decl" && node.prop === "color");
        if (!declaration || declaration.type !== "decl") throw new Error(`No legacy color for ${decl.prop}`);
        colors[decl.prop.slice(8)] = declaration.value;
      } else if (decl.prop.startsWith("--font-")) {
        fontFamily[decl.prop.slice(7)] = [decl.value];
      }
    });
    rule.remove();
  });
  source.walkAtRules(rule => {
    if (rule.name === "import" || rule.name === "custom-variant") rule.remove();
  });
  const input = `@tailwind base;\n@tailwind components;\n@tailwind utilities;\n${source.toString()}`;
  const result = await postcss([
    tailwindLegacy({
      content: [path.join(root, "client/src/**/*.{ts,tsx,js,jsx}"), path.join(root, "client/index.html")],
      darkMode: "class",
      theme: { extend: {
        colors,
        fontFamily,
        boxShadow: { xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)" },
      } },
      plugins: [],
    }),
    autoprefixer({ overrideBrowserslist: ["Firefox 78", "Chrome 79", "Safari 14"] }),
  ]).process(input, { from: path.join(root, "client/src/legacy.generated.css") });
  // Plain declarations and no layers are essential: an unsupported @layer causes
  // older engines to discard every utility (including logo size and display).
  if (/@layer\b|@property\b|oklch\(|color-mix\(/.test(result.css)) {
    throw new Error("Unsupported CSS leaked into the legacy reader stylesheet");
  }
  return result.css;
}

export function legacyStyleLoader(href: string): string {
  return `(function(){var c=window.CSS;if(c&&c.supports&&typeof c.registerProperty==='function'&&c.supports('color','oklch(0 0 0)')&&c.supports('color','color-mix(in srgb,black,white)')&&'CSSLayerBlockRule' in window)return;var l=document.createElement('link');l.rel='stylesheet';l.href=${JSON.stringify(href)};l.id='korealib-legacy-styles';document.head.appendChild(l);}());`;
}

export function legacyStylesPlugin(root: string): Plugin {
  let href = "";
  return {
    name: "korealib-legacy-reader-styles",
    apply: "build",
    async buildStart() {
      const css = await compileLegacyStyles(root);
      const hash = createHash("sha256").update(css).digest("hex").slice(0, 12);
      const fileName = `assets/legacy-reader-${hash}.css`;
      this.emitFile({ type: "asset", fileName, source: css });
      href = `/${fileName}`;
    },
    transformIndexHtml: {
      order: "post",
      handler() {
        return [{ tag: "script", children: legacyStyleLoader(href), injectTo: "head" }];
      },
    },
  };
}
