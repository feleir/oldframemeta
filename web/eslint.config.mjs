import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Scryfall card images are hotlinked unmodified (no Next.js image optimisation).
    rules: { "@next/next/no-img-element": "off" },
  },
  {
    // The site's fonts have no arrows, ≈, ≥, ⊘, ⓘ or change triangles (README, Design system): rendered
    // text draws them with components/ui/Glyph.tsx. Checked on JSX text and string literals written
    // directly in JSX; strings built elsewhere (template literals, lib/) stay a review item (withArrows).
    files: ["**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXText[value=/[→←↑↓↗≈≥⊘ⓘ▲▼■]/]",
          message: "The fonts lack this glyph: use components/ui/Glyph.tsx (<Arrow />, <Approx />, withArrows…) or ChangeChip.",
        },
        {
          selector: "JSXExpressionContainer > Literal[value=/[→←↑↓↗≈≥⊘ⓘ▲▼■]/]",
          message: "The fonts lack this glyph: use components/ui/Glyph.tsx (<Arrow />, <Approx />, withArrows…) or ChangeChip.",
        },
      ],
    },
  },
  {
    // The browser harnesses and their helpers (scripts/*.cjs, scripts/lib/*.cjs) are plain Node: CommonJS require.
    files: ["scripts/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
