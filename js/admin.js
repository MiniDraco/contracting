/* =========================================================================
 * Field-Flow · admin.js
 * Dispatcher hub. Same shared store as the contractor app — the only
 * difference is which views it renders. Cross-tab updates flow via the
 * adapter's subscribe channel (storage event for localStorage, snapshot
 * listener for Firestore), so an action taken in the contractor tab shows
 * up here within a second or two.
 *
 * Pages (selected from sidebar):
 *   overview   – KPIs + active job strip + recent activity
 *   jobs       – filterable table of every job; click to open a detail panel
 *   create     – form to add a new job (with one-click address geocoding)
 *   prices     – price book editor (price changes broadcast via events)
 *   contractors – list of crew members
 *   feed       – full event log
 *
 * As with contractor.js, key handlers are exposed on `window` so the smoke
 * test can drive the page without going through the DOM.
 * ========================================================================= */
(function () {
  const { utils, seed, store: storeNs, stateHelpers, identity, photos, geocode, pdf } = window.CFF;
  const { fmt$, formatDuration, relativeTime, escapeHtml, $, $$, toast, initialsOf } = utils;

  let store = null;
  let page = 'overview';
  let openJobId = null;     // job-detail drawer
  let jobsFilter = 'all';   // all | pending | active | invoiced
  let timerInterval = null;

  /* -------------------------------------------------------------------- */
  /* Boot                                                                  */
  /* -------------------------------------------------------------------- */

  async function boot() {
    store = await storeNs.create(seed.initialState());
    paintConnectionPill();
    store.subscribe(onState);
    bindNav();
    bindHeader();
    ensureIdentity();
  }

  function paintConnectionPill() {
    const pill = $('#conn-pill');
    const text = $('#conn-text');
    if (window.CFF_FIREBASE_CONFIG) {
      pill.classList.add('firestore');
      text.textContent = 'Firestore · live';
    } else {
      text.textContent = 'Local · synced';
    }
  }

  function ensureIdentity() {
    const state = store.get();
    const actor = identity.actorFromState(state);
    if (actor) { identity.hidePicker(); render(state); return; }
    identity.showPicker(state, () => render(store.get()), async (fields) => {
      await store.update((s) => stateHelpers.addContractor(s, fields));
      return store.get().contractors.find((c) => c.name === fields.name) || null;
    });
  }

  function onState(state) {
    if (identity.get() && !state.contractors.find((c) => c.id === identity.get())) {
      identity.clear();
      ensureIdentity();
      return;
    }
    if (identity.get()) render(state);
  }

  /* -------------------------------------------------------------------- */
  /* Sidebar / topbar                                                      */
  /* -------------------------------------------------------------------- */

  function bindNav() {
    $$('.nav-item').forEach((b) => {
      b.addEventListener('click', () => {
        page = b.dataset.page;
        openJobId = null;
        render(store.get());
      });
    });
  }

  function bindHeader() {
    $('#who-chip').addEventListener('click', () => {
      identity.clear();
      ensureIdentity();
    });
    $('#bell').addEventListener('click', async () => {
      page = 'feed';
      await store.update((s) => stateHelpers.markAllEventsRead(s));
    });
  }

  function paintHeaderIdentity(actor, state) {
    if (!actor) return;
    const c = state.contractors.find((x) => x.id === actor.contractor_id);
    const av = $('#who-av');
    av.textContent = initialsOf(actor.contractor);
    av.style.background = c?.color || 'var(--accent)';
    $('#who-name').textContent = actor.contractor;
  }

  function paintNavCounts(state) {
    const pending = stateHelpers.availableJobs(state).length;
    const navJobs = $('#nav-jobs-count');
    if (pending > 0) { navJobs.textContent = pending; navJobs.style.display = ''; }
    else navJobs.style.display = 'none';

    const unread = (state.events || []).filter((e) => !e.read).length;
    const navFeed = $('#nav-feed-count');
    const bell = $('#bell-count');
    if (unread > 0) {
      navFeed.textContent = bell.textContent = unread;
      navFeed.style.display = ''; bell.style.display = '';
    } else {
      navFeed.style.display = 'none'; bell.style.display = 'none';
    }
  }

  /* -------------------------------------------------------------------- */
  /* Master render                                                         */
  /* -------------------------------------------------------------------- */

  function render(state) {
    const actor = identity.actorFromState(state);
    paintHeaderIdentity(actor, state);
    paintNavCounts(state);
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));

    if (openJobId) return renderJobDetail(state, openJobId);

    switch (page) {
      case 'overview':    return renderOverview(state);
      case 'jobs':        return renderJobs(state);
      case 'create':      return renderCreate(state);
      case 'prices':      return renderPrices(state);
      case 'contractors': return renderContractors(state);
      case 'feed':        return renderFeed(state);
    }
  }

  /* -------------------------------------------------------------------- */
  /* Overview                                                              */
  /* -------------------------------------------------------------------- */

  function renderOverview(state) {
    const pending  = stateHelpers.availableJobs(state).length;
    const active   = stateHelpers.activeJobsAcrossAll(state).length;
    const invoiced = state.invoices.length;
    const revenue  = state.invoices.reduce((sum, i) => sum + (i.total || 0), 0);
    const liveJobs = state.jobs.filter((j) => stateHelpers.activeSegment(j));

    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Overview</h1>
        <span class="sub">Real-time pulse for your crew.</span>
        <span class="spacer"></span>
        <button class="btn primary" id="newJobBtn">+ New job</button>
      </div>
      <div class="grid-4" style="margin-bottom:18px;">
        ${kpiHtml('Pending', pending, 'awaiting accept')}
        ${kpiHtml('Active', active, 'on the clock', active > 0 ? 'up' : '')}
        ${kpiHtml('Invoiced', invoiced, 'jobs closed')}
        ${kpiHtml('Revenue', fmt$(revenue), 'invoiced total')}
      </div>

      <div class="grid-2">
        <div>
          <div class="active-strip" style="margin-bottom:18px;">
            <h2><span class="live-dot"></span> Live activity</h2>
            ${liveJobs.length === 0
              ? `<div class="empty"><h3>No one's clocked in</h3><p>Activity will appear here as soon as a contractor starts work.</p></div>`
              : liveJobs.map((j) => activeJobRowHtml(state, j)).join('')}
          </div>
          <div class="card">
            <div class="section-head">
              <h2>Recent jobs</h2>
              <span class="spacer"></span>
              <button class="btn sm" id="goJobs">View all</button>
            </div>
            ${jobsTableHtml(state, state.jobs.slice(0, 6))}
          </div>
        </div>
        <div class="card">
          <div class="section-head"><h2>Activity</h2></div>
          <div class="event-feed">${eventListHtml(state, (state.events || []).slice(0, 18))}</div>
        </div>
      </div>
    `;

    $('#newJobBtn').addEventListener('click', () => { page = 'create'; render(store.get()); });
    $('#goJobs').addEventListener('click', () => { page = 'jobs'; render(store.get()); });
    bindJobsTable();
    startTimerLoopIfNeeded(state);
  }

  function kpiHtml(label, value, delta, deltaClass = '') {
    return `
      <div class="kpi">
        <div class="label">${escapeHtml(label)}</div>
        <div class="value">${escapeHtml(String(value))}</div>
        <div class="delta ${deltaClass}">${escapeHtml(delta)}</div>
      </div>
    `;
  }

  function activeJobRowHtml(state, job) {
    const c = state.contractors.find((x) => x.id === job.acceptedBy);
    const elapsed = stateHelpers.totalMsOnJob(job);
    const hours = Math.max(0.001, elapsed / 3.6e6);
    const dph = job.labor_fixed_price / hours;
    return `
      <div class="active-job" data-active-job="${job.job_id}">
        <span class="av" style="background:${c?.color || 'var(--accent)'};">${escapeHtml(initialsOf(c?.name || job.acceptedBy))}</span>
        <div>
          <div class="who">${escapeHtml(c?.name || '—')}</div>
          <div class="what">${job.job_id} · ${escapeHtml(job.client_details.name)} · ${escapeHtml(job.trade)}</div>
        </div>
        <span class="timer mono" data-timer="${job.job_id}">${formatDuration(elapsed)}</span>
        <span style="text-align:right;">
          <div class="price">${fmt$(job.labor_fixed_price)}</div>
          <div class="hourly">~${fmt$(dph)}/hr</div>
        </span>
        <button class="btn sm" data-active-open="${job.job_id}">Open</button>
      </div>
    `;
  }

  function startTimerLoopIfNeeded(state) {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (page !== 'overview') return;
    timerInterval = setInterval(() => {
      const live = state.jobs.filter((j) => stateHelpers.activeSegment(j));
      live.forEach((j) => {
        const el = document.querySelector(`[data-timer="${j.job_id}"]`);
        if (el) el.textContent = formatDuration(stateHelpers.totalMsOnJob(j));
      });
    }, 1000);
  }

  /* -------------------------------------------------------------------- */
  /* Jobs page (table + filter)                                            */
  /* -------------------------------------------------------------------- */

  function renderJobs(state) {
    const all = state.jobs;
    let filtered;
    if      (jobsFilter === 'pending')  filtered = all.filter((j) => j.status === 'pending');
    else if (jobsFilter === 'active')   filtered = all.filter((j) => ['accepted', 'in_progress', 'paused'].includes(j.status));
    else if (jobsFilter === 'invoiced') filtered = all.filter((j) => j.status === 'invoiced');
    else                                filtered = all;

    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Jobs</h1>
        <span class="sub">${all.length} total</span>
        <span class="spacer"></span>
        <div class="filter-tabs">
          ${['all', 'pending', 'active', 'invoiced'].map((f) => `
            <button data-filter="${f}" class="${jobsFilter === f ? 'active' : ''}">${f}</button>
          `).join('')}
        </div>
        <button class="btn primary" id="newJobBtn">+ New job</button>
      </div>
      <div class="card tight">${jobsTableHtml(state, filtered)}</div>
    `;
    $$('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      jobsFilter = b.dataset.filter;
      render(store.get());
    }));
    $('#newJobBtn').addEventListener('click', () => { page = 'create'; render(store.get()); });
    bindJobsTable();
  }

  function jobsTableHtml(state, jobs) {
    if (!jobs.length) return `<div class="empty"><h3>No jobs to show</h3></div>`;
    return `
      <table class="jobs-table">
        <thead>
          <tr><th>Job</th><th>Client</th><th>Trade</th><th>Assigned</th><th>Price</th><th>Status</th><th></th></tr>
        </thead>
        <tbody>
          ${jobs.map((j) => {
            const c = state.contractors.find((x) => x.id === j.acceptedBy);
            return `
              <tr class="clickable" data-open-job="${j.job_id}">
                <td><span class="job-id">${j.job_id}</span></td>
                <td>${escapeHtml(j.client_details.name)}</td>
                <td>${escapeHtml(j.trade)}</td>
                <td>
                  ${c ? `
                    <div class="who-stack">
                      <span class="av" style="background:${c.color}">${escapeHtml(initialsOf(c.name))}</span>
                      <span class="name">${escapeHtml(c.name)}</span>
                    </div>` : `<span class="muted">—</span>`}
                </td>
                <td>${fmt$(j.labor_fixed_price)}</td>
                <td><span class="sbadge ${j.status}">${j.status.replace('_', ' ')}</span></td>
                <td style="text-align:right;"><button class="btn sm" data-open-job="${j.job_id}">Open</button></td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    `;
  }

  function bindJobsTable() {
    $$('[data-open-job]').forEach((el) => el.addEventListener('click', (e) => {
      e.stopPropagation();
      openJobId = el.dataset.openJob;
      render(store.get());
    }));
    $$('[data-active-open]').forEach((el) => el.addEventListener('click', () => {
      openJobId = el.dataset.activeOpen;
      render(store.get());
    }));
  }

  /* -------------------------------------------------------------------- */
  /* Job detail panel (timeline + photos)                                  */
  /* -------------------------------------------------------------------- */

  function renderJobDetail(state, jobId) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) { openJobId = null; render(state); return; }
    const c = state.contractors.find((x) => x.id === job.acceptedBy);
    const elapsed = stateHelpers.totalMsOnJob(job);
    const matTotal = stateHelpers.materialsTotal(state, job);
    const timeline = stateHelpers.timelineFor(state, jobId);
    const inv = state.invoices.find((i) => i.job_id === jobId);

    $('#main').innerHTML = `
      <div class="page-head">
        <button class="btn ghost sm" id="backBtn">‹ Back</button>
        <h1>${job.job_id}</h1>
        <span class="sub">${escapeHtml(job.client_details.name)}</span>
        <span class="spacer"></span>
        <span class="sbadge ${job.status}">${job.status.replace('_', ' ')}</span>
      </div>

      <div class="grid-2" style="margin-bottom:18px;">
        <div class="card">
          <div class="section-head"><h2>Job</h2></div>
          <p style="margin:0 0 14px;">${escapeHtml(job.description)}</p>
          <div class="grid-3">
            <div class="kpi"><div class="label">Trade</div><div class="value" style="font-size:18px;">${escapeHtml(job.trade)}</div></div>
            <div class="kpi"><div class="label">Labor</div><div class="value" style="font-size:18px;">${fmt$(job.labor_fixed_price)}</div></div>
            <div class="kpi"><div class="label">Time</div><div class="value mono" style="font-size:18px;">${formatDuration(elapsed)}</div></div>
          </div>
          <div style="margin-top:14px;">
            <div class="muted" style="font-size:11px; letter-spacing:.8px; text-transform:uppercase;">Assigned</div>
            ${c ? `
              <div class="who-stack" style="margin-top:6px;">
                <span class="av" style="background:${c.color}">${escapeHtml(initialsOf(c.name))}</span>
                <span class="name">${escapeHtml(c.name)} · ${escapeHtml(c.trade)}</span>
              </div>` : `<div class="muted" style="margin-top:6px;">Not yet accepted.</div>`}
          </div>
          <div class="btn-row" style="margin-top:14px; display:flex; gap:8px;">
            <button class="btn" id="mapsBtn">📍 ${escapeHtml(job.client_details.address)}</button>
            ${job.status === 'pending'  ? `<button class="btn danger" id="deleteJobBtn">Delete job</button>` : ''}
            ${inv ? `<button class="btn primary" id="downloadPdfBtn">⬇ Invoice PDF</button>` : ''}
          </div>
        </div>
        <div class="card">
          <div class="section-head"><h2>Materials</h2><span class="sub">${fmt$(matTotal)}</span></div>
          ${(job.materials || []).length === 0
            ? `<div class="muted">None added.</div>`
            : `<table class="jobs-table">
                <tbody>
                  ${job.materials.map((m) => {
                    const it = state.materialDb.find((x) => x.sku === m.sku);
                    return `<tr>
                      <td>${escapeHtml(it?.description || m.sku)}</td>
                      <td style="text-align:right;">${m.qty}</td>
                      <td style="text-align:right;">${fmt$((it?.local_price || 0) * m.qty)}</td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>`}
        </div>
      </div>

      <div class="detail-grid">
        <div class="detail-panel">
          <h3>Timeline</h3>
          ${timeline.length === 0
            ? `<div class="muted">No activity yet.</div>`
            : `<div class="timeline">${timeline.map((e) => timelineItemHtml(state, e)).join('')}</div>`}
        </div>
        <div class="detail-panel">
          <h3>Photos · ${(job.photos || []).length}</h3>
          ${(job.photos || []).length === 0
            ? `<div class="muted">No photos uploaded.</div>`
            : `<div class="photo-gallery">
                ${job.photos.map((p) => `
                  <div class="pg-tile" data-show-photo="${p.id}">
                    <img src="${p.data_url}" alt="${escapeHtml(p.caption)}" />
                  </div>
                `).join('')}
              </div>`}
        </div>
      </div>
    `;

    $('#backBtn').addEventListener('click', () => { openJobId = null; render(store.get()); });
    $('#mapsBtn').addEventListener('click', () => {
      const { lat, lng } = job.client_details.coords || {};
      window.open(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, '_blank');
    });
    const del = $('#deleteJobBtn');
    if (del) del.addEventListener('click', () => deleteJob(jobId));
    const pdfBtn = $('#downloadPdfBtn');
    if (pdfBtn) pdfBtn.addEventListener('click', async () => {
      try {
        toast('Building PDF…');
        const fn = await pdf.generateInvoicePDF(inv, job, c || { contractor: inv.contractor });
        toast(`Saved ${fn}`);
      } catch (e) {
        toast(e.message || 'PDF failed', 'error');
      }
    });
    $$('[data-show-photo]').forEach((tile) => tile.addEventListener('click', () => {
      const id = tile.dataset.showPhoto;
      const p = (job.photos || []).find((x) => x.id === id);
      if (p) showPhoto(p.data_url);
    }));
  }

  /* -------------------------------------------------------------------- */
  /* Create job (with one-click geocode)                                   */
  /* -------------------------------------------------------------------- */

  function renderCreate(state) {
    $('#main').innerHTML = `
      <div class="page-head">
        <h1>New job</h1>
        <span class="sub">Posts to the queue. Any contractor can accept.</span>
      </div>
      <div class="card" style="max-width:760px;">
        <div class="form-grid">
          <div><label>Client name</label><input id="cfName" placeholder="Jane Smith" /></div>
          <div><label>Phone (optional)</label><input id="cfPhone" placeholder="(478) 555-0100" /></div>
          <div class="full">
            <label>Address</label>
            <div class="geo-row">
              <input id="cfAddr" placeholder="456 Oak Ave, Macon, GA" />
              <button class="btn sm" id="cfGeo">📍 Locate</button>
            </div>
            <div class="geo-status muted" id="cfGeoStatus" style="margin-top:6px;">Address will geocode automatically.</div>
          </div>
          <div><label>Lat</label><input id="cfLat" placeholder="32.8407" /></div>
          <div><label>Lng</label><input id="cfLng" placeholder="-83.6324" /></div>
          <div><label>Trade</label>
            <select id="cfTrade">
              ${['Plumbing','Electrical','Drywall','Concrete','Carpentry','Painting','HVAC','General'].map((t) => `<option>${t}</option>`).join('')}
            </select>
          </div>
          <div><label>Fixed labor price</label><input id="cfPrice" placeholder="750" type="number" min="0" step="1" /></div>
          <div class="full"><label>Description</label><textarea id="cfDesc" placeholder="What does the contractor need to do?"></textarea></div>
        </div>
        <div class="btn-row" style="margin-top:18px; display:flex; gap:8px;">
          <button class="btn" id="cfClear">Clear</button>
          <button class="btn primary" id="cfSubmit">Post job</button>
        </div>
      </div>
    `;

    const addr = $('#cfAddr');
    const status = $('#cfGeoStatus');
    const lat = $('#cfLat'), lng = $('#cfLng');
    const debounced = utils.debounce(async () => {
      const v = addr.value.trim();
      if (v.length < 6) { status.className = 'geo-status muted'; status.textContent = 'Address will geocode automatically.'; return; }
      status.className = 'geo-status busy';
      status.textContent = 'Looking up coordinates…';
      const r = await geocode(v);
      if (r) {
        lat.value = r.lat.toFixed(6);
        lng.value = r.lng.toFixed(6);
        status.className = 'geo-status ok';
        status.textContent = '✓ ' + r.display_name;
      } else {
        status.className = 'geo-status fail';
        status.textContent = '⚠ No match — set lat/lng manually if needed.';
      }
    }, 700);
    addr.addEventListener('input', debounced);
    $('#cfGeo').addEventListener('click', debounced);

    $('#cfClear').addEventListener('click', () => {
      ['cfName','cfPhone','cfAddr','cfLat','cfLng','cfPrice','cfDesc'].forEach((id) => $('#' + id).value = '');
      status.className = 'geo-status muted';
      status.textContent = 'Address will geocode automatically.';
    });

    $('#cfSubmit').addEventListener('click', () => {
      const fields = {
        name:        $('#cfName').value,
        phone:       $('#cfPhone').value,
        address:     $('#cfAddr').value,
        lat:         $('#cfLat').value,
        lng:         $('#cfLng').value,
        trade:       $('#cfTrade').value,
        price:       $('#cfPrice').value,
        description: $('#cfDesc').value,
      };
      createJob(fields);
    });
  }

  async function createJob(fields) {
    const actor = identity.actorFromState(store.get());
    if (!actor) { toast('No contractor selected.', 'error'); return null; }
    let job = null;
    try {
      await store.update((s) => { job = stateHelpers.createJob(s, fields, actor); });
    } catch (e) {
      toast(e.message || 'Could not create.', 'error');
      return null;
    }
    toast(`Job ${job.job_id} posted.`);
    page = 'jobs'; jobsFilter = 'pending';
    render(store.get());
    return job;
  }

  async function deleteJob(jobId) {
    const actor = identity.actorFromState(store.get());
    if (!confirm('Delete this pending job?')) return;
    try {
      await store.update((s) => stateHelpers.deleteJob(s, jobId, actor || {}));
    } catch (e) {
      toast(e.message || 'Cannot delete.', 'error');
      return;
    }
    openJobId = null;
    page = 'jobs';
    render(store.get());
    toast('Job removed.');
  }

  /* -------------------------------------------------------------------- */
  /* Price book                                                            */
  /* -------------------------------------------------------------------- */

  function renderPrices(state) {
    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Price book</h1>
        <span class="sub">Live across all field tabs</span>
        <span class="spacer"></span>
        <button class="btn primary" id="addMatBtn">+ Add material</button>
      </div>
      <div class="card tight">
        <div class="pb-row head">
          <div class="pb-sku">SKU</div>
          <div>Description</div>
          <div class="pb-unit">Unit</div>
          <div>Price</div>
          <div></div>
        </div>
        ${state.materialDb.map((m) => `
          <div class="pb-row" data-sku="${m.sku}">
            <div class="pb-sku mono muted">${m.sku}</div>
            <div><input data-edit="description" value="${escapeHtml(m.description)}" /></div>
            <div class="pb-unit"><input data-edit="unit" value="${escapeHtml(m.unit)}" /></div>
            <div><input data-edit="local_price" value="${m.local_price}" type="number" step="0.01" min="0" /></div>
            <div style="text-align:right;"><button class="btn sm danger" data-del="${m.sku}">×</button></div>
          </div>
        `).join('')}
      </div>
    `;

    $$('.pb-row[data-sku] input').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const sku = inp.closest('.pb-row').dataset.sku;
        const field = inp.dataset.edit;
        await store.update((s) => stateHelpers.updateMaterialInDb(s, sku, field, inp.value));
        if (field === 'local_price') toast('Price updated — broadcast to crew.');
      });
    });
    $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Remove this material from the price book?')) return;
      await store.update((s) => stateHelpers.deleteMaterialFromDb(s, b.dataset.del));
    }));
    $('#addMatBtn').addEventListener('click', openAddMaterialModal);
  }

  function openAddMaterialModal() {
    const host = $('#modal-host');
    host.innerHTML = `
      <div class="modal-backdrop open" id="addMatModal">
        <div class="modal">
          <h3>Add material</h3>
          <p class="sub">Will get the next sequential MAT-* SKU.</p>
          <div class="form-grid">
            <div class="full"><label>Description</label><input id="amDesc" /></div>
            <div><label>Unit</label><input id="amUnit" placeholder="each / sheet / gallon…" /></div>
            <div><label>Price</label><input id="amPrice" type="number" step="0.01" min="0" /></div>
          </div>
          <div class="btn-row" style="margin-top:18px; display:flex; gap:8px; justify-content:flex-end;">
            <button class="btn ghost" id="amCancel">Cancel</button>
            <button class="btn primary" id="amSave">Save</button>
          </div>
        </div>
      </div>
    `;
    const close = () => { host.innerHTML = ''; };
    $('#amCancel').addEventListener('click', close);
    $('#amSave').addEventListener('click', async () => {
      try {
        await store.update((s) => stateHelpers.addMaterialToDb(s, {
          description: $('#amDesc').value,
          unit:        $('#amUnit').value,
          local_price: $('#amPrice').value,
        }));
        close();
        toast('Material added.');
      } catch (e) { toast(e.message || 'Failed.', 'error'); }
    });
  }

  /* -------------------------------------------------------------------- */
  /* Contractors                                                           */
  /* -------------------------------------------------------------------- */

  function renderContractors(state) {
    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Contractors</h1>
        <span class="sub">${state.contractors.length} on the roster</span>
        <span class="spacer"></span>
        <button class="btn primary" id="addCtrBtn">+ Add contractor</button>
      </div>
      <div class="card tight">
        <table class="jobs-table">
          <thead><tr><th></th><th>Name</th><th>Trade</th><th>Active jobs</th><th>Invoiced</th><th></th></tr></thead>
          <tbody>
            ${state.contractors.map((c) => {
              const open = state.jobs.filter((j) => j.acceptedBy === c.id && j.status !== 'invoiced').length;
              const closed = state.invoices.filter((i) => i.contractor_id === c.id).length;
              return `
                <tr>
                  <td><span class="who-stack"><span class="av" style="background:${c.color}">${escapeHtml(initialsOf(c.name))}</span></span></td>
                  <td>${escapeHtml(c.name)}</td>
                  <td>${escapeHtml(c.trade)}</td>
                  <td>${open}</td>
                  <td>${closed}</td>
                  <td style="text-align:right;"><button class="btn sm" data-as="${c.id}">Sign in as</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
    $('#addCtrBtn').addEventListener('click', openAddContractorModal);
    $$('[data-as]').forEach((b) => b.addEventListener('click', () => {
      identity.set(b.dataset.as);
      render(store.get());
      toast('Identity switched.');
    }));
  }

  function openAddContractorModal() {
    const host = $('#modal-host');
    host.innerHTML = `
      <div class="modal-backdrop open" id="addCtr">
        <div class="modal">
          <h3>Add contractor</h3>
          <div class="form-grid">
            <div class="full"><label>Name</label><input id="acName" /></div>
            <div><label>Trade</label><input id="acTrade" placeholder="e.g. Plumbing" /></div>
            <div><label>Color</label><input id="acColor" type="color" value="#ff8a3d" /></div>
          </div>
          <div class="btn-row" style="margin-top:18px; display:flex; gap:8px; justify-content:flex-end;">
            <button class="btn ghost" id="acCancel">Cancel</button>
            <button class="btn primary" id="acSave">Save</button>
          </div>
        </div>
      </div>
    `;
    const close = () => { host.innerHTML = ''; };
    $('#acCancel').addEventListener('click', close);
    $('#acSave').addEventListener('click', async () => {
      try {
        await store.update((s) => stateHelpers.addContractor(s, {
          name:  $('#acName').value,
          trade: $('#acTrade').value,
          color: $('#acColor').value,
        }));
        close();
        toast('Contractor added.');
      } catch (e) { toast(e.message || 'Failed.', 'error'); }
    });
  }

  /* -------------------------------------------------------------------- */
  /* Event feed                                                            */
  /* -------------------------------------------------------------------- */

  function renderFeed(state) {
    const events = state.events || [];
    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Event feed</h1>
        <span class="sub">${events.length} events</span>
        <span class="spacer"></span>
        <button class="btn sm" id="markRead">Mark all read</button>
      </div>
      <div class="card tight">
        <div class="event-feed" style="max-height:none;">${eventListHtml(state, events)}</div>
      </div>
    `;
    $('#markRead').addEventListener('click', async () => {
      await store.update((s) => stateHelpers.markAllEventsRead(s));
      toast('Marked read.');
    });
  }

  function eventListHtml(state, events) {
    if (!events.length) return `<div class="empty"><h3>Nothing yet</h3><p>Crew activity will appear here.</p></div>`;
    return events.map((e) => {
      const c = state.contractors.find((x) => x.id === e.contractor_id);
      const who = c ? c.name : (e.contractor || 'system');
      let icon, msg;
      switch (e.type) {
        case 'job_created':       icon = '＋'; msg = `created <span class="job-id">${e.job_id}</span>${e.client ? ' for ' + escapeHtml(e.client) : ''}`; break;
        case 'accepted':          icon = '✓'; msg = `accepted <span class="job-id">${e.job_id}</span>`; break;
        case 'clock_in':          icon = '▶'; msg = `clocked in on <span class="job-id">${e.job_id}</span>`; break;
        case 'clock_out':         icon = '⏸'; msg = `clocked out (${formatDuration(e.elapsed_ms || 0)}) on <span class="job-id">${e.job_id}</span>`; break;
        case 'material_added':    icon = '+'; msg = `added ${e.qty}× ${e.sku}`; break;
        case 'material_removed':  icon = '−'; msg = `removed ${e.sku}`; break;
        case 'photo_added':       icon = '📷'; msg = `added a photo to <span class="job-id">${e.job_id}</span>`; break;
        case 'invoiced':          icon = '$'; msg = `invoiced ${fmt$(e.total || 0)} on <span class="job-id">${e.job_id}</span>`; break;
        case 'job_removed':       icon = '×'; msg = `removed <span class="job-id">${e.job_id}</span>`; break;
        case 'price_updated':     icon = '$'; msg = `updated ${e.sku} to ${fmt$(e.new_price)}`; break;
        default:                  icon = '·'; msg = e.type;
      }
      return `
        <div class="event ${e.read ? '' : 'unread'}">
          <div class="ico ${e.type}">${icon}</div>
          <div class="content">
            <div class="msg"><span class="who">${escapeHtml(who)}</span> ${msg}</div>
            <div class="time">${relativeTime(e.created_at)}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function timelineItemHtml(state, e) {
    const c = state.contractors.find((x) => x.id === e.contractor_id);
    const who = c ? c.name : (e.contractor || 'system');
    let msg;
    switch (e.type) {
      case 'job_created':      msg = 'Job created'; break;
      case 'accepted':         msg = 'Accepted'; break;
      case 'clock_in':         msg = 'Clocked in'; break;
      case 'clock_out':        msg = `Clocked out (${formatDuration(e.elapsed_ms || 0)})`; break;
      case 'material_added': {
        const m = state.materialDb.find((x) => x.sku === e.sku);
        msg = `Added ${e.qty}× ${m?.description || e.sku}`; break;
      }
      case 'material_removed': {
        const m = state.materialDb.find((x) => x.sku === e.sku);
        msg = `Removed ${m?.description || e.sku}`; break;
      }
      case 'photo_added':      msg = 'Added a photo'; break;
      case 'invoiced':         msg = `Invoiced ${fmt$(e.total || 0)}`; break;
      default:                 msg = e.type;
    }
    return `
      <div class="tl-item ${e.type}">
        <div class="tl-msg"><span class="tl-who">${escapeHtml(who)}</span> · ${escapeHtml(msg)}</div>
        <div class="tl-time">${relativeTime(e.created_at)}</div>
      </div>
    `;
  }

  /* -------------------------------------------------------------------- */
  /* Photo viewer                                                          */
  /* -------------------------------------------------------------------- */

  function showPhoto(dataUrl) {
    const v = $('#photo-viewer');
    v.querySelector('img').src = dataUrl;
    v.classList.add('open');
    if (!v._bound) {
      v.querySelector('.close').addEventListener('click', () => v.classList.remove('open'));
      v.addEventListener('click', (ev) => { if (ev.target === v) v.classList.remove('open'); });
      v._bound = true;
    }
  }

  /* -------------------------------------------------------------------- */
  /* Smoke-test hooks                                                      */
  /* -------------------------------------------------------------------- */

  window.createJob = createJob;
  window.deleteJob = deleteJob;
  window.getStore = () => store;
  window.getState = () => store.get();
  window.setIdentity = (id) => { identity.set(id); render(store.get()); };
  window.goPage = (p) => { page = p; render(store.get()); };

  document.addEventListener('DOMContentLoaded', boot);
})();
