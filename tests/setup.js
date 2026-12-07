// Global test setup. The userscript needs Response/fetch (Node globals) and
// a DOM (provided by the jsdom environment). Fail loudly if the environment
// is missing something instead of producing confusing failures later.
if (typeof Response === 'undefined' || typeof fetch === 'undefined') {
  throw new Error('Node fetch/Response globals are unavailable in the test environment');
}
// jsdom exposes localStorage on window; make sure it's reachable as a global.
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  globalThis.__localStorageIsMock = true;
}
