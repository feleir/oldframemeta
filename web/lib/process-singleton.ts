// One value per Node process, kept on globalThis: module state that must outlive the module itself
// (dev-server reloads re-run modules; a build may bundle one module into several chunks), such as the
// database pools, the result and page caches, timers and once-only hooks. Unit-tested in
// lib/__tests__/process-singleton.test.ts.
//
//   const cache = processSingleton("premodernCache", () => ({ entries: new Map(), rows: 0 }));
//
// The value lives at globalThis.__<name>; `init` runs only when it is not there yet.

export function processSingleton<T>(name: string, init: () => T): T {
  const g = globalThis as unknown as Record<string, T | undefined>;
  return (g[`__${name}`] ??= init());
}
