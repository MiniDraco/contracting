/* =========================================================================
 * Field-Flow · identity.js
 * Per-tab "current contractor" identity. Stored in sessionStorage so two
 * browser tabs can pretend to be different contractors against the same
 * shared state — useful for demoing multi-contractor flows on one machine.
 *
 * In production this would be replaced by Firebase Auth (or your IdP). The
 * rest of the app only cares about `actor: { contractor_id, contractor }`.
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});
  const { initialsOf, escapeHtml } = CFF.utils;
  const SESSION_KEY = 'cff-current-contractor';

  // In-memory override that takes precedence over sessionStorage. This exists
  // for two reasons:
  //   1. It powers `?as=<contractor-id>` URL overrides used by the smoke test.
  //      Two same-origin iframes in one top-level browsing context share
  //      sessionStorage, so we can't pre-seed identity per iframe via storage —
  //      we read it from each iframe's own URL instead.
  //   2. It lets `set()` keep working synchronously even if sessionStorage is
  //      blocked (e.g. private browsing in some browsers).
  let memoryId = null;
  try {
    const params = new URLSearchParams(window.location.search);
    const asParam = params.get('as');
    if (asParam) memoryId = asParam;
  } catch {}

  function get() {
    if (memoryId) return memoryId;
    try { return sessionStorage.getItem(SESSION_KEY) || null; }
    catch { return null; }
  }

  function set(contractorId) {
    memoryId = contractorId || null;
    try { sessionStorage.setItem(SESSION_KEY, contractorId); } catch {}
  }

  function clear() {
    memoryId = null;
    try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  }

  function actorFromState(state) {
    const id = get();
    if (!id) return null;
    const c = state.contractors.find((x) => x.id === id);
    if (!c) return null;
    return { contractor_id: c.id, contractor: c.name, trade: c.trade, color: c.color };
  }

  /**
   * Show a modal asking the user to pick a contractor identity (or add a new
   * one). Calls onPick(contractorId) when chosen. The picker assumes a host
   * page already includes a #identity-overlay container in the DOM.
   *
   * @param {object} state         Current state (for the contractor list)
   * @param {function} onPick      Callback receiving the chosen contractor id
   * @param {function} onAdd       Optional callback to handle "add contractor"; receives a contractor object
   */
  function showPicker(state, onPick, onAdd) {
    let host = document.getElementById('identity-overlay');
    if (!host) {
      host = document.createElement('div');
      host.id = 'identity-overlay';
      document.body.appendChild(host);
    }
    host.innerHTML = `
      <div class="id-backdrop">
        <div class="id-card">
          <div class="id-head">
            <div class="id-mark">CF</div>
            <div>
              <h2>Who's working today?</h2>
              <p>Pick a contractor to load this tab as. You can switch later from the header.</p>
            </div>
          </div>
          <div class="id-list">
            ${state.contractors.map(c => `
              <button class="id-row" data-pick="${c.id}">
                <span class="id-av" style="background:${c.color}">${escapeHtml(initialsOf(c.name))}</span>
                <div class="id-info">
                  <div class="id-name">${escapeHtml(c.name)}</div>
                  <div class="id-trade">${escapeHtml(c.trade || '')}</div>
                </div>
                <span class="id-arrow">&rarr;</span>
              </button>
            `).join('')}
          </div>
          <div class="id-add">
            <details>
              <summary>+ Add new contractor</summary>
              <div class="id-form">
                <input id="idNewName" placeholder="Full name" />
                <input id="idNewTrade" placeholder="Primary trade (e.g. Plumbing)" />
                <button class="btn primary" id="idAddBtn">Add &amp; sign in</button>
              </div>
            </details>
          </div>
        </div>
      </div>
    `;
    host.style.display = '';
    host.querySelectorAll('[data-pick]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.pick;
        set(id);
        host.style.display = 'none';
        onPick(id);
      });
    });
    const addBtn = host.querySelector('#idAddBtn');
    if (addBtn) addBtn.addEventListener('click', async () => {
      const name = host.querySelector('#idNewName').value.trim();
      const trade = host.querySelector('#idNewTrade').value.trim() || 'General';
      if (!name) return;
      try {
        const created = await onAdd({ name, trade });
        if (created) {
          set(created.id);
          host.style.display = 'none';
          onPick(created.id);
        }
      } catch (e) { CFF.utils.toast(e.message || 'Failed to add contractor', 'error'); }
    });
  }

  function hidePicker() {
    const host = document.getElementById('identity-overlay');
    if (host) host.style.display = 'none';
  }

  CFF.identity = { get, set, clear, actorFromState, showPicker, hidePicker, SESSION_KEY };
})();
