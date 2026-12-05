// The service worker's cache names (public/sw-rules.js CACHES), for the pages that read its caches themselves
// (components/table/OfflineDecks.tsx lists the kept deck pages). Imported from the worker's own rules file, so a
// VERSION bump there renames them here too. Tested in lib/__tests__/sw-rules.test.ts.
import rules from "../public/sw-rules.js";

export const SW_CACHES: { static: string; shell: string; pages: string } = rules.CACHES;
