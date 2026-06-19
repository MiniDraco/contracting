# Field-Flow

A two-sided contractor dispatch prototype: a phone-shaped contractor field
app and a desktop dispatcher hub that share the same store. Built as a
static, framework-free HTML/CSS/JS bundle so it runs straight off the file
system or any static host.

```
contracting/
├─ index.html              ← launcher (pick a side)
├─ contractor.html         ← contractor field app shell
├─ admin.html              ← dispatcher hub shell
├─ smoke-test.html         ← in-browser end-to-end test
├─ css/
│  ├─ shared.css           ← tokens + primitives (buttons, badges, modal, toast)
│  ├─ contractor.css       ← phone shell, bottom nav, timer hero, photos
│  └─ admin.css            ← sidebar, KPI tiles, jobs table, event feed
└─ js/
   ├─ utils.js             ← pure helpers (fmt$, escapeHtml, toast, …)
   ├─ seed-data.js         ← seed contractors / jobs / materials
   ├─ store.js             ← Store + LocalStorage / Firestore adapters
   ├─ state-helpers.js     ← pure derivations + mutators
   ├─ identity.js          ← per-tab "current contractor" picker
   ├─ photos.js            ← file → compressed JPEG dataURL
   ├─ geocode.js           ← Nominatim address lookup
   ├─ pdf.js               ← jsPDF branded invoice export
   ├─ contractor.js        ← contractor app logic
   └─ admin.js             ← admin hub logic
```

## Running it

Open `index.html` in a Chromium-based browser (Chrome, Edge, Brave). For
the multi-tab demo, open the contractor side in one window and the
dispatcher hub in another — they share the same store, so changes
propagate within a second.

> **Firefox caveat.** Firefox treats every `file://` page as its own opaque
> origin, which prevents the cross-tab `localStorage` channel from working
> when files are opened directly. Use Chrome / Edge for the file-system
> demo, or serve the directory with any static server
> (`python3 -m http.server` works) to make Firefox happy too.

## Identity

There's no real auth in the prototype. On first load, each app shows a
contractor picker; the choice is saved to **sessionStorage**, which is
per-tab. That means two browser tabs on the same machine can pretend to be
two different contractors — handy for demoing the multi-contractor flow.

The header shows the current identity and a swap button, and the
"Contractors" page in the dispatcher hub has a "Sign in as" button on each
row.

To wire up real auth you'd swap `js/identity.js` to read from Firebase
Auth (or your IdP). The rest of the app only consumes
`actor: { contractor_id, contractor }` from `identity.actorFromState(state)`.

## Storage adapters

`js/store.js` exposes a small adapter contract:

```js
async get()                    // -> state | null
async set(state)               // -> void
subscribe(handler) -> unsubscribe
```

Two adapters ship in the box:

- `LocalStorageAdapter` (default) — persists to `localStorage` under
  `cff-state-v2` and broadcasts cross-tab via the `storage` event.
- `FirestoreAdapter` — persists to a single Firestore document and
  broadcasts via `onSnapshot`.

Pick the local adapter unless you set `window.CFF_FIREBASE_CONFIG` before
`store.js` loads. The factory then chooses the Firestore path automatically.

### Switching to Firestore

1. Create a Firebase project and add a web app. Note the web SDK config
   (apiKey, authDomain, projectId, …).

2. Enable Firestore in the console. Add a security rule to your taste —
   for a closed demo the simplest thing is:

   ```firestore
   rules_version = '2';
   service cloud.firestore {
     match /databases/{db}/documents {
       match /{document=**} {
         allow read, write: if request.auth != null;  // require login
       }
     }
   }
   ```

3. Add the v9-compat SDK + your config to `contractor.html` and
   `admin.html` **before** the `js/store.js` `<script>` tag:

   ```html
   <script src="https://www.gstatic.com/firebasejs/10.13.2/firebase-app-compat.js"></script>
   <script src="https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore-compat.js"></script>
   <script>
     window.CFF_FIREBASE_CONFIG = {
       apiKey: "…",
       authDomain: "…",
       projectId: "…",
       storageBucket: "…",
       messagingSenderId: "…",
       appId: "…",
     };
   </script>
   ```

4. Refresh both apps. The connection pill in the dispatcher topbar will
   read **"Firestore · live"**, and writes from one browser will propagate
   to other browsers/devices in real time.

The store keeps state in a single document at `field-flow-state/main` for
prototype simplicity. To shard it (per-job docs etc.) you'd extend
`FirestoreAdapter` — the rest of the codebase doesn't need to change.

### Photos and the 1MB document limit

Firestore caps each document at 1MB. The `photos.js` compressor lands each
photo around 100–200KB, so a job with a couple of photos is fine, but a
busy day across many jobs can drift toward the limit. The store warns in
the console when serialised state crosses 700KB.

For production, push photo originals to **Firebase Storage** and replace
the inline `data_url` with a download URL. The `addPhoto` mutator in
`state-helpers.js` is the only function that needs to learn about the
upload step.

## Design and code conventions

- **No bundler, no framework.** Plain script tags, ES2017+ syntax, the
  `window.CFF` namespace. This keeps the prototype runnable directly off
  the file system without a dev server.

- **Async-first store.** `store.update(state => mutate(state))` returns a
  promise even when the underlying adapter is synchronous, so swapping in
  Firestore later doesn't ripple through call sites.

- **Pure mutators.** Functions in `state-helpers.js` take the state object
  and modify it in place. They're meant to be called from inside
  `store.update`. They never touch the DOM, never call adapters, never
  rely on globals other than `Date.now()`.

- **Audit-log via events.** Every meaningful state change pushes an entry
  to `state.events`. Both the contractor timeline and the admin event feed
  read from this list — there's no separate logging path.

## Smoke test

`smoke-test.html` boots both apps in iframes, drives them through the
seven-step operational flow (post job → accept → clock-in → log materials
→ clock-out → invoice), and asserts on the resulting state. Run it after
any state-shape changes.

## What this isn't

- **Not auth-secured.** Anyone with the URL can read and write the demo
  store.
- **Not offline-capable.** No service worker; a refresh while offline
  loses any unflushed local mutations once Firestore is wired.
- **Not push-notification-aware.** The design doc mentions FCM; this
  prototype renders an in-app event feed instead. Real FCM would hook the
  `pushEvent` mutator in `state-helpers.js`.

These are all listed in the design doc's "tech requirements" section as
real-world followups; everything in `state-helpers.js` is structured to
make them additive rather than rewrites.
