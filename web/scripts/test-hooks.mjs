// Module hook for `npm test`: Node runs the .ts tests with --experimental-strip-types, which
// needs explicit file extensions on imports, while the lib modules import "./filters" style.
// This resolves extensionless relative imports to the .ts file next to the importer.
//
//   node --test --experimental-strip-types --import ./scripts/test-hooks.mjs "lib/**/*.test.ts"
import { existsSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

register(import.meta.url);

/** Loader hook (runs on the hooks thread): try `<specifier>.ts` / `.tsx` for bare relative paths. */
export async function resolve(specifier, context, next) {
  if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
    const base = new URL(specifier, context.parentURL);
    for (const ext of [".ts", ".tsx"]) {
      if (existsSync(fileURLToPath(base) + ext)) return next(base.href + ext, context);
    }
  }
  // Next.js's entry points (next/headers, next/navigation) have no exports map, so Node's ESM resolver
  // wants the file name: a module that imports one (lib/mode.ts) can then be loaded in a test, as long
  // as the test never calls what needs a request.
  if (/^next\/[a-z-]+$/.test(specifier)) return next(`${specifier}.js`, context);
  return next(specifier, context);
}
