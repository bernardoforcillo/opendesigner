// Node 25+ ships its own `localStorage` global that is `undefined` unless the
// process starts with --localstorage-file. Vitest does not overwrite a global
// that already exists, so under jsdom the tests saw that undefined instead of
// jsdom's Storage and every test touching localStorage failed. Point the
// globals back at jsdom's Storage when the native one is unusable.
for (const name of ["localStorage", "sessionStorage"] as const) {
  let usable = false;
  try { usable = typeof globalThis[name]?.getItem === "function"; } catch { /* getter throws */ }
  if (usable) continue;
  const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
  const storage = dom?.window[name];
  if (storage) Object.defineProperty(globalThis, name, { value: storage, configurable: true, writable: true });
}

// Outside the tests every catalog but English is fetched when its language is chosen
// (docs/localization.md). Tests switch language and assert at once, and some read the
// catalogs directly, so all of them are loaded here: a switch stays synchronous.
// Imported after the storage fix above, since the language store reads localStorage.
// A test that calls vi.resetModules() gets a fresh `@/i18n` with English only and
// has to call loadAllCatalogs() itself if it needs another language.
const { loadAllCatalogs } = await import("@/i18n");
await loadAllCatalogs();
export {};
