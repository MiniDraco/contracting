/* =========================================================================
 * Field-Flow · store.js
 * Storage abstraction. Two adapters ship in the box:
 *   - LocalStorageAdapter  (default; cross-tab via the `storage` event)
 *   - FirestoreAdapter     (activates when window.CFF_FIREBASE_CONFIG is set)
 *
 * The Store wraps an adapter and holds an in-memory cached copy of the state.
 * App code talks to Store; it never touches the adapter directly.
 *
 *   const store = await CFF.store.create(initialState);
 *   store.subscribe(state => render());
 *   store.update(state => { state.jobs.push(...); });
 *
 * To swap to Firestore, set window.CFF_FIREBASE_CONFIG = { ... } before
 * loading this script and ensure the Firebase v9-compat SDK is on the page.
 * See README.md for a step-by-step guide.
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});

  const STORAGE_KEY = 'cff-state-v2';

  /* ------------------------------------------------------------------------
   * Adapter contract (informal):
   *   async get()                  -> state object | null
   *   async set(state)             -> void
   *   subscribe(handler)           -> unsubscribe fn   (handler called with new state)
   * ------------------------------------------------------------------------ */

  class LocalStorageAdapter {
    constructor(key) { this.key = key; }

    async get() {
      try {
        const raw = localStorage.getItem(this.key);
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    }

    async set(state) {
      try { localStorage.setItem(this.key, JSON.stringify(state)); }
      catch (e) { console.warn('localStorage write failed:', e); }
    }

    subscribe(handler) {
      const fn = (e) => {
        if (e.key !== this.key || !e.newValue) return;
        try { handler(JSON.parse(e.newValue)); } catch {}
      };
      window.addEventListener('storage', fn);
      return () => window.removeEventListener('storage', fn);
    }
  }

  class FirestoreAdapter {
    /**
     * @param {object} config Firebase web config (apiKey, projectId, etc.)
     * @param {string} docPath e.g. "field-flow-state/main"
     */
    constructor(config, docPath = 'field-flow-state/main') {
      if (!window.firebase) {
        throw new Error('FirestoreAdapter: include the Firebase v9-compat SDK before this script.');
      }
      if (!firebase.apps.length) firebase.initializeApp(config);
      this.db = firebase.firestore();
      const [coll, doc] = docPath.split('/');
      this.ref = this.db.collection(coll).doc(doc);
    }

    async get() {
      const snap = await this.ref.get();
      return snap.exists ? snap.data() : null;
    }

    async set(state) {
      // Firestore docs have a 1MB limit. Photos in particular can balloon —
      // in production you'd push images to Firebase Storage and store URLs.
      // The prototype keeps photos inline for simplicity but warns above ~700KB.
      const json = JSON.stringify(state);
      if (json.length > 700 * 1024) {
        console.warn(`[FirestoreAdapter] state is ${(json.length/1024).toFixed(0)}KB — close to the 1MB doc limit. Consider moving photos to Firebase Storage.`);
      }
      await this.ref.set(state);
    }

    subscribe(handler) {
      return this.ref.onSnapshot((snap) => {
        if (snap.metadata.hasPendingWrites) return; // ignore our own writes
        const data = snap.data();
        if (data) handler(data);
      });
    }
  }

  /* ------------------------------------------------------------------------
   * Store: cached in-memory state + adapter persistence + subscribers.
   * ------------------------------------------------------------------------ */

  class Store {
    constructor(adapter, initialState) {
      this.adapter = adapter;
      this.state = initialState;
      this.listeners = new Set();
      this._unsub = null;
    }

    async init() {
      const stored = await this.adapter.get();
      if (stored && stored.schemaVersion === this.state.schemaVersion) {
        this.state = stored;
      } else {
        // First load (or schema bump) — seed the backend.
        await this.adapter.set(this.state);
      }
      this._unsub = this.adapter.subscribe((incoming) => {
        if (!incoming) return;
        this.state = incoming;
        this._notify();
      });
      return this;
    }

    get() { return this.state; }

    /**
     * Apply a mutator function to state and persist. The mutator can mutate
     * directly (state is the live object). Returns the resulting state.
     * Subscribers are notified after persistence completes.
     */
    async update(mutator) {
      try {
        mutator(this.state);
      } catch (e) {
        console.error('[store.update] mutator threw:', e);
        throw e;
      }
      await this.adapter.set(this.state);
      this._notify();
      return this.state;
    }

    /** Replace entire state (used by reset). */
    async replace(state) {
      this.state = state;
      await this.adapter.set(state);
      this._notify();
      return state;
    }

    subscribe(fn) {
      this.listeners.add(fn);
      // Fire immediately so subscribers get current state without a wait.
      try { fn(this.state); } catch (e) { console.error(e); }
      return () => this.listeners.delete(fn);
    }

    _notify() {
      for (const fn of this.listeners) {
        try { fn(this.state); } catch (e) { console.error('[store listener]', e); }
      }
    }

    dispose() {
      if (this._unsub) this._unsub();
      this.listeners.clear();
    }
  }

  /**
   * Factory: picks an adapter based on whether a Firebase config has been
   * provided. Returns an initialised Store ready for subscribe()/update().
   */
  async function create(initialState) {
    let adapter;
    if (window.CFF_FIREBASE_CONFIG) {
      try {
        adapter = new FirestoreAdapter(window.CFF_FIREBASE_CONFIG);
        console.log('[CFF] Using FirestoreAdapter');
      } catch (e) {
        console.warn('[CFF] FirestoreAdapter init failed, falling back to localStorage:', e.message);
        adapter = new LocalStorageAdapter(STORAGE_KEY);
      }
    } else {
      adapter = new LocalStorageAdapter(STORAGE_KEY);
    }
    const store = new Store(adapter, initialState);
    await store.init();
    return store;
  }

  CFF.store = { STORAGE_KEY, LocalStorageAdapter, FirestoreAdapter, Store, create };
})();
