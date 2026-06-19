/* =========================================================================
 * Field-Flow · contractor.js
 * Glue layer for the contractor field app. Subscribes to the shared store,
 * renders one of four tab views (available / mine / active / invoices), and
 * dispatches mutations through CFF.stateHelpers + store.update.
 *
 * The "actor" — whoever this tab is logged in as — is resolved from
 * sessionStorage via CFF.identity. Mutators that need attribution
 * (acceptJob, clockIn, generateInvoice, etc.) take this actor as a
 * parameter so audit events get the right contractor name attached.
 *
 * Most top-level functions in this file are deliberately attached to
 * `window` so the smoke test can drive them in an iframe context.
 * ========================================================================= */
(function () {
  const { utils, seed, store: storeNs, stateHelpers, identity, photos, geocode, pdf } = window.CFF;
  const { fmt$, formatDuration, relativeTime, escapeHtml, $, $$, toast, initialsOf } = utils;

  let store = null;
  let currentTab = 'available';
  let detailJobId = null;     // when set, render the detail screen for this job
  let viewingInvoice = null;  // when set, render the invoice screen for this invoice
  let timerInterval = null;

  /* -------------------------------------------------------------------- */
  /* Boot                                                                  */
  /* -------------------------------------------------------------------- */

  async function boot() {
    store = await storeNs.create(seed.initialState());
    store.subscribe(onState);
    bindHeader();
    bindTabs();
    bindDevFooter();
    bindPhotoViewer();
    ensureIdentity();
  }

  function ensureIdentity() {
    const state = store.get();
    const actor = identity.actorFromState(state);
    if (actor) {
      identity.hidePicker();
      render(state);
      return;
    }
    identity.showPicker(state, () => render(store.get()), async (fields) => {
      const created = await store.update((s) => stateHelpers.addContractor(s, fields));
      // Return the just-added contractor so the picker can flip the session to it.
      return store.get().contractors.find((c) => c.name === fields.name) || null;
    });
  }

  function onState(state) {
    // Re-pick identity if the current contractor was deleted (rare).
    if (identity.get() && !state.contractors.find((c) => c.id === identity.get())) {
      identity.clear();
      ensureIdentity();
      return;
    }
    if (identity.get()) render(state);
  }

  /* -------------------------------------------------------------------- */
  /* Header / tabs / footer                                                */
  /* -------------------------------------------------------------------- */

  function bindHeader() {
    $('#who-chip').addEventListener('click', () => {
      identity.clear();
      ensureIdentity();
    });
  }

  function bindTabs() {
    $$('.tab-btn').forEach((b) => {
      b.addEventListener('click', () => {
        currentTab = b.dataset.tab;
        detailJobId = null;
        viewingInvoice = null;
        render(store.get());
      });
    });
  }

  function bindDevFooter() {
    $('#devReset').addEventListener('click', async () => {
      if (!confirm('Reset all demo data? This wipes jobs, invoices, and events.')) return;
      await store.replace(seed.initialState());
      identity.clear();
      ensureIdentity();
      toast('Demo data reset.');
    });
    $('#devSwitch').addEventListener('click', () => {
      identity.clear();
      ensureIdentity();
    });
  }

  function bindPhotoViewer() {
    const v = $('#photo-viewer');
    v.querySelector('.close').addEventListener('click', () => v.classList.remove('open'));
    v.addEventListener('click', (e) => { if (e.target === v) v.classList.remove('open'); });
  }

  function showPhoto(dataUrl) {
    const v = $('#photo-viewer');
    v.querySelector('img').src = dataUrl;
    v.classList.add('open');
  }

  /* -------------------------------------------------------------------- */
  /* Master render                                                         */
  /* -------------------------------------------------------------------- */

  function render(state) {
    const actor = identity.actorFromState(state);
    paintHeader(actor, state);
    paintTabBadges(state, actor);
    paintTabActive();

    if (viewingInvoice) return renderInvoice(state, viewingInvoice);
    if (detailJobId)    return renderDetail(state, detailJobId, actor);

    if (currentTab === 'available') renderAvailable(state, actor);
    else if (currentTab === 'mine') renderMine(state, actor);
    else if (currentTab === 'active') renderActive(state, actor);
    else if (currentTab === 'invoices') renderInvoices(state, actor);

    startOrStopTimerLoop(state, actor);
  }

  function paintHeader(actor, state) {
    if (!actor) return;
    const c = state.contractors.find((x) => x.id === actor.contractor_id);
    const av = $('#who-av');
    av.textContent = initialsOf(actor.contractor);
    av.style.background = c?.color || 'var(--accent)';
    $('#who-name').textContent = actor.contractor;
    const hasActive = stateHelpers.jobsForContractor(state, actor.contractor_id)
      .some((j) => stateHelpers.activeSegment(j));
    const pill = $('#status-pill');
    pill.classList.toggle('on-clock', hasActive);
    $('#status-text').textContent = hasActive ? 'On the clock' : 'Off the clock';
  }

  function paintTabBadges(state, actor) {
    const avail = stateHelpers.availableJobs(state).length;
    const badge = $('#badge-available');
    if (avail > 0) {
      badge.textContent = avail;
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }

  function paintTabActive() {
    $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === currentTab));
  }

  /* -------------------------------------------------------------------- */
  /* View: Available jobs                                                  */
  /* -------------------------------------------------------------------- */

  function renderAvailable(state, actor) {
    const jobs = stateHelpers.availableJobs(state);
    const html = `
      <div class="view-title">Available work <span class="count">${jobs.length}</span></div>
      ${jobs.length === 0 ? emptyHtml('No open jobs', 'New jobs from dispatch will show up here.') : ''}
      ${jobs.map((j) => jobCardHtml(j)).join('')}
    `;
    $('#view').innerHTML = html;
    $$('[data-open-job]', $('#view')).forEach((el) => el.addEventListener('click', () => {
      detailJobId = el.dataset.openJob;
      render(store.get());
    }));
  }

  function jobCardHtml(j) {
    return `
      <div class="card clickable" data-open-job="${j.job_id}">
        <div class="card-row">
          <div style="min-width:0;">
            <div class="card-title">${escapeHtml(j.client_details.name)}</div>
            <div class="job-id">${j.job_id} · ${escapeHtml(j.trade)}</div>
          </div>
          <span class="price-chip">${fmt$(j.labor_fixed_price)}</span>
        </div>
        <p class="card-sub" style="margin-top:8px;">${escapeHtml(j.description)}</p>
        <div class="card-sub" style="margin-top:6px; font-size:12px;">
          ${escapeHtml(j.client_details.address)}
        </div>
      </div>
    `;
  }

  /* -------------------------------------------------------------------- */
  /* View: My jobs                                                         */
  /* -------------------------------------------------------------------- */

  function renderMine(state, actor) {
    if (!actor) return;
    const mine = stateHelpers.jobsForContractor(state, actor.contractor_id);
    const open = mine.filter((j) => j.status !== 'invoiced');
    const closed = mine.filter((j) => j.status === 'invoiced');
    const html = `
      <div class="view-title">My jobs <span class="count">${mine.length}</span></div>
      ${open.length === 0 && closed.length === 0
        ? emptyHtml('No accepted jobs yet', 'Tap a job in Available to accept it.')
        : ''}
      ${open.length ? `<div class="section-label">Open</div>` : ''}
      ${open.map((j) => mineCardHtml(j)).join('')}
      ${closed.length ? `<div class="section-label">Closed</div>` : ''}
      ${closed.map((j) => mineCardHtml(j)).join('')}
    `;
    $('#view').innerHTML = html;
    $$('[data-open-job]', $('#view')).forEach((el) => el.addEventListener('click', () => {
      detailJobId = el.dataset.openJob;
      render(store.get());
    }));
  }

  function mineCardHtml(j) {
    const elapsed = stateHelpers.totalMsOnJob(j);
    const isActive = !!stateHelpers.activeSegment(j);
    return `
      <div class="card clickable" data-open-job="${j.job_id}">
        <div class="card-row">
          <div style="min-width:0;">
            <div class="card-title">${escapeHtml(j.client_details.name)}</div>
            <div class="job-id">${j.job_id} · ${escapeHtml(j.trade)}</div>
          </div>
          <span class="sbadge ${j.status}">${j.status.replace('_', ' ')}</span>
        </div>
        <div class="card-sub" style="margin-top:6px;">
          <span class="${isActive ? 'mono' : 'mono muted'}">${formatDuration(elapsed)}</span>
          · ${fmt$(j.labor_fixed_price)} fixed
        </div>
      </div>
    `;
  }

  /* -------------------------------------------------------------------- */
  /* View: Job detail (used by both Available and My jobs)                 */
  /* -------------------------------------------------------------------- */

  function renderDetail(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) {
      detailJobId = null;
      render(state);
      return;
    }
    const isMine = job.acceptedBy === actor?.contractor_id;
    const isOpen = job.status === 'pending';
    const elapsed = stateHelpers.totalMsOnJob(job);
    const matTotal = stateHelpers.materialsTotal(state, job);
    const active = stateHelpers.activeSegment(job);
    const timeline = stateHelpers.timelineFor(state, jobId);

    $('#view').innerHTML = `
      <div class="back-bar"><button class="back" id="backBtn">‹ Back</button></div>
      <div class="card">
        <div class="card-row">
          <div>
            <div class="card-title">${escapeHtml(job.client_details.name)}</div>
            <div class="job-id">${job.job_id} · ${escapeHtml(job.trade)}</div>
          </div>
          <span class="sbadge ${job.status}">${job.status.replace('_', ' ')}</span>
        </div>
        <p class="card-sub" style="margin-top:10px;">${escapeHtml(job.description)}</p>

        <div class="meta-grid">
          <div class="meta-box">
            <div class="k">Address</div>
            <div class="v">${escapeHtml(job.client_details.address)}</div>
          </div>
          <div class="meta-box">
            <div class="k">Phone</div>
            <div class="v">${escapeHtml(job.client_details.phone || '—')}</div>
          </div>
          <div class="meta-box">
            <div class="k">Labor (fixed)</div>
            <div class="v">${fmt$(job.labor_fixed_price)}</div>
          </div>
          <div class="meta-box">
            <div class="k">Materials</div>
            <div class="v">${fmt$(matTotal)}</div>
          </div>
        </div>

        <div class="btn-row">
          <button class="btn" id="gpsBtn">📍 GPS</button>
          ${isOpen
            ? `<button class="btn primary" id="acceptBtn">Accept job</button>`
            : (isMine ? renderClockButtons(active) : '')}
        </div>
      </div>

      ${isMine && !isOpen ? `
        <div class="section-label">Materials</div>
        <div id="matList"></div>
        <button class="btn ghost sm" id="addMatBtn" style="margin-top:6px;">+ Browse catalog</button>

        <div class="section-label">Photos</div>
        <div id="photoSection"></div>

        ${job.status !== 'invoiced'
          ? `<div class="btn-row" style="margin-top:18px;">
               <button class="btn success" id="invBtn">Generate invoice</button>
             </div>`
          : `<div class="btn-row" style="margin-top:18px;">
               <button class="btn primary" id="viewInvBtn">View invoice</button>
             </div>`}
      ` : ''}

      <div class="section-label">Timeline</div>
      ${timeline.length === 0
        ? `<p class="card-sub" style="padding:10px 0;">No activity yet.</p>`
        : `<div class="timeline">
            ${timeline.map((e) => timelineItemHtml(state, e)).join('')}
          </div>`}
    `;

    $('#backBtn').addEventListener('click', () => {
      detailJobId = null;
      render(store.get());
    });
    $('#gpsBtn').addEventListener('click', () => gpsGo(job));

    if (isOpen) {
      $('#acceptBtn').addEventListener('click', () => acceptJob(job.job_id));
    } else if (isMine) {
      const inBtn = $('#clockInBtn');
      const outBtn = $('#clockOutBtn');
      if (inBtn) inBtn.addEventListener('click', () => clockIn(job.job_id));
      if (outBtn) outBtn.addEventListener('click', () => clockOut(job.job_id));
      const invBtn = $('#invBtn');
      if (invBtn) invBtn.addEventListener('click', () => doGenerateInvoice(job.job_id));
      const viewInv = $('#viewInvBtn');
      if (viewInv) viewInv.addEventListener('click', () => {
        const inv = state.invoices.find((i) => i.job_id === job.job_id);
        if (inv) { viewingInvoice = inv; render(store.get()); }
      });
      $('#addMatBtn').addEventListener('click', () => openMaterialsSheet(job));
      paintMaterials(state, job);
      paintPhotos(state, job, actor);
    }
  }

  function renderClockButtons(active) {
    return active
      ? `<button class="btn danger solid" id="clockOutBtn">⏸ Clock out</button>`
      : `<button class="btn success" id="clockInBtn">▶ Clock in</button>`;
  }

  function timelineItemHtml(state, e) {
    const c = state.contractors.find((x) => x.id === e.contractor_id);
    const who = c ? c.name : (e.contractor || 'system');
    const t = relativeTime(e.created_at);
    let msg;
    switch (e.type) {
      case 'job_created':       msg = `Job created`; break;
      case 'accepted':          msg = `Accepted`; break;
      case 'clock_in':          msg = `Clocked in`; break;
      case 'clock_out':         msg = `Clocked out (${formatDuration(e.elapsed_ms || 0)})`; break;
      case 'material_added': {
        const m = state.materialDb.find((x) => x.sku === e.sku);
        msg = `Added ${e.qty}× ${m?.description || e.sku}`;
        break;
      }
      case 'material_removed': {
        const m = state.materialDb.find((x) => x.sku === e.sku);
        msg = `Removed ${m?.description || e.sku}`;
        break;
      }
      case 'photo_added':       msg = `Added a photo`; break;
      case 'invoiced':          msg = `Invoiced ${fmt$(e.total || 0)}`; break;
      case 'job_removed':       msg = `Removed`; break;
      default:                  msg = e.type;
    }
    return `
      <div class="tl-item ${e.type}">
        <div class="tl-msg"><span class="tl-who">${escapeHtml(who)}</span> · ${escapeHtml(msg)}</div>
        <div class="tl-time">${t}</div>
      </div>
    `;
  }

  /* -------------------------------------------------------------------- */
  /* Materials drawer                                                      */
  /* -------------------------------------------------------------------- */

  function paintMaterials(state, job) {
    const host = $('#matList');
    if (!host) return;
    if (!job.materials.length) {
      host.innerHTML = `<p class="card-sub" style="padding:6px 2px;">None added yet.</p>`;
      return;
    }
    host.innerHTML = job.materials.map((m) => {
      const item = state.materialDb.find((x) => x.sku === m.sku);
      if (!item) return '';
      return `
        <div class="material-row">
          <div class="info">
            <div class="n">${escapeHtml(item.description)}</div>
            <div class="p">${fmt$(item.local_price)}/${escapeHtml(item.unit)} · line ${fmt$(item.local_price * m.qty)}</div>
          </div>
          <div class="qty-ctl">
            <button data-mat-minus="${m.sku}">−</button>
            <span>${m.qty}</span>
            <button data-mat-plus="${m.sku}">+</button>
          </div>
        </div>
      `;
    }).join('');
    $$('[data-mat-minus]', host).forEach((b) => b.addEventListener('click', () =>
      changeMaterial(job.job_id, b.dataset.matMinus, -1)));
    $$('[data-mat-plus]', host).forEach((b) => b.addEventListener('click', () =>
      changeMaterial(job.job_id, b.dataset.matPlus, +1)));
  }

  function openMaterialsSheet(job) {
    const state = store.get();
    const host = $('#sheet-host');
    host.innerHTML = `
      <div class="sheet-backdrop open" id="matSheet">
        <div class="sheet">
          <div class="sheet-handle"></div>
          <h3>Catalog</h3>
          <input class="search" id="matSearch" placeholder="Search materials…" />
          <div id="matCatalog"></div>
        </div>
      </div>
    `;
    const close = () => { host.innerHTML = ''; };
    host.querySelector('#matSheet').addEventListener('click', (e) => {
      if (e.target.id === 'matSheet') close();
    });
    const list = host.querySelector('#matCatalog');
    const search = host.querySelector('#matSearch');
    function paintCatalog(filter = '') {
      const f = filter.trim().toLowerCase();
      const items = state.materialDb.filter((m) =>
        !f || m.description.toLowerCase().includes(f) || m.sku.toLowerCase().includes(f));
      list.innerHTML = items.map((m) => `
        <div class="material-row">
          <div class="info">
            <div class="n">${escapeHtml(m.description)}</div>
            <div class="p">${m.sku} · ${fmt$(m.local_price)}/${escapeHtml(m.unit)}</div>
          </div>
          <button class="btn primary sm" data-add="${m.sku}">+ Add</button>
        </div>
      `).join('') || '<p class="card-sub">No matches.</p>';
      $$('[data-add]', list).forEach((b) => b.addEventListener('click', () => {
        changeMaterial(job.job_id, b.dataset.add, +1);
        close();
      }));
    }
    paintCatalog();
    search.addEventListener('input', utils.debounce((e) => paintCatalog(e.target.value), 120));
  }

  /* -------------------------------------------------------------------- */
  /* Photos                                                                */
  /* -------------------------------------------------------------------- */

  function paintPhotos(state, job, actor) {
    const host = $('#photoSection');
    if (!host) return;
    const tiles = (job.photos || []).map((p) => `
      <div class="photo-tile">
        <img src="${p.data_url}" alt="${escapeHtml(p.caption)}" data-show-photo="${p.id}" />
        <button class="rm" data-rm-photo="${p.id}" title="Remove">×</button>
        ${p.caption ? `<div class="cap">${escapeHtml(p.caption)}</div>` : ''}
      </div>
    `).join('');
    host.innerHTML = `
      <div class="photo-grid">
        ${tiles}
        <label class="photo-tile photo-add-tile" title="Add a photo">
          + Photo
          <input type="file" accept="image/*" capture="environment" id="photoInput" />
        </label>
      </div>
    `;
    $$('[data-show-photo]', host).forEach((img) => img.addEventListener('click', () => showPhoto(img.src)));
    $$('[data-rm-photo]', host).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      removePhoto(job.job_id, b.dataset.rmPhoto);
    }));
    host.querySelector('#photoInput').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        toast('Compressing…');
        const data_url = await photos.fileToDataURL(file);
        await store.update((s) =>
          stateHelpers.addPhoto(s, job.job_id, { data_url, caption: '' }, actor));
        toast(`Photo added (${(photos.dataUrlBytes(data_url)/1024).toFixed(0)} KB)`);
      } catch (err) {
        toast(err.message || 'Photo failed', 'error');
      }
    });
  }

  /* -------------------------------------------------------------------- */
  /* View: Active timer                                                    */
  /* -------------------------------------------------------------------- */

  function renderActive(state, actor) {
    if (!actor) return;
    const mine = stateHelpers.jobsForContractor(state, actor.contractor_id);
    const live = mine.find((j) => stateHelpers.activeSegment(j));
    if (!live) {
      // No active segment — show the most recently worked-on job as a quick resume target,
      // or the empty-state if nothing has been touched yet.
      const recent = mine
        .filter((j) => j.status !== 'invoiced')
        .sort((a, b) => stateHelpers.totalMsOnJob(b) - stateHelpers.totalMsOnJob(a))[0];
      $('#view').innerHTML = `
        <div class="view-title">Active</div>
        ${recent
          ? `<div class="card clickable" data-open-job="${recent.job_id}">
              <div class="card-row">
                <div>
                  <div class="card-title">${escapeHtml(recent.client_details.name)}</div>
                  <div class="job-id">${recent.job_id}</div>
                </div>
                <span class="sbadge ${recent.status}">${recent.status.replace('_', ' ')}</span>
              </div>
              <p class="card-sub" style="margin-top:8px;">Tap to open and clock in.</p>
            </div>`
          : emptyHtml('Not on the clock', 'Pick up a job from the Available tab.')}
      `;
      $$('[data-open-job]', $('#view')).forEach((el) => el.addEventListener('click', () => {
        detailJobId = el.dataset.openJob;
        render(store.get());
      }));
      return;
    }
    const elapsed = stateHelpers.totalMsOnJob(live);
    const matTotal = stateHelpers.materialsTotal(state, live);
    const ef = efficiency(elapsed, live.labor_fixed_price);
    $('#view').innerHTML = `
      <div class="view-title">Active</div>
      <div class="timer-hero">
        <div class="card-sub" style="font-size:11px; letter-spacing:1px; text-transform:uppercase;">${live.job_id} · ${escapeHtml(live.client_details.name)}</div>
        <div class="timer-display live" id="timerDisplay">${formatDuration(elapsed)}</div>
        <div class="timer-sub">Fixed bid ${fmt$(live.labor_fixed_price)} · ~${fmt$(ef.dollarsPerHour)}/hr</div>
        <div class="efficiency-bar"><div class="fill" style="width:${ef.barPct}%"></div></div>
        <div class="efficiency-legend"><span>$200/hr</span><span>$100/hr</span><span>$50/hr</span></div>
        <div class="ef-summary">
          <div class="ef-cell"><div class="k">Labor</div><div class="v">${fmt$(live.labor_fixed_price)}</div></div>
          <div class="ef-cell"><div class="k">Materials</div><div class="v">${fmt$(matTotal)}</div></div>
          <div class="ef-cell"><div class="k">Total</div><div class="v">${fmt$(live.labor_fixed_price + matTotal)}</div></div>
        </div>
        <div class="btn-row">
          <button class="btn" id="aDetail">Open job</button>
          <button class="btn danger solid" id="aClockOut">⏸ Clock out</button>
        </div>
      </div>
    `;
    $('#aDetail').addEventListener('click', () => {
      detailJobId = live.job_id;
      render(store.get());
    });
    $('#aClockOut').addEventListener('click', () => clockOut(live.job_id));
  }

  function efficiency(elapsedMs, fixedPrice) {
    const hours = Math.max(0.001, elapsedMs / 3.6e6);
    const dph = fixedPrice / hours;
    // Reverse-mapped bar fill: $200/hr -> 0%, $50/hr -> 100%
    const pct = Math.min(100, Math.max(0, ((200 - dph) / 150) * 100));
    return { dollarsPerHour: dph, barPct: pct };
  }

  function startOrStopTimerLoop(state, actor) {
    const live = actor ? stateHelpers.jobsForContractor(state, actor.contractor_id)
      .find((j) => stateHelpers.activeSegment(j)) : null;
    if (!live) {
      if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
      return;
    }
    if (timerInterval) return;
    timerInterval = setInterval(() => {
      const el = document.getElementById('timerDisplay');
      if (!el) return;
      el.textContent = formatDuration(stateHelpers.totalMsOnJob(live));
    }, 1000);
  }

  /* -------------------------------------------------------------------- */
  /* View: Invoices                                                        */
  /* -------------------------------------------------------------------- */

  function renderInvoices(state, actor) {
    if (!actor) return;
    const mine = state.invoices.filter((i) => i.contractor_id === actor.contractor_id);
    $('#view').innerHTML = `
      <div class="view-title">Invoices <span class="count">${mine.length}</span></div>
      ${mine.length === 0 ? emptyHtml('No invoices yet', 'Generate one from a job after clocking out.') : ''}
      ${mine.map((inv) => `
        <div class="card clickable" data-open-inv="${inv.job_id}">
          <div class="card-row">
            <div>
              <div class="card-title">${escapeHtml(inv.client.name)}</div>
              <div class="job-id">${inv.job_id}</div>
            </div>
            <span class="price-chip">${fmt$(inv.total)}</span>
          </div>
          <div class="card-sub" style="margin-top:6px;">${new Date(inv.generated_at).toLocaleString()}</div>
        </div>
      `).join('')}
    `;
    $$('[data-open-inv]', $('#view')).forEach((el) => el.addEventListener('click', () => {
      const inv = state.invoices.find((i) => i.job_id === el.dataset.openInv);
      if (inv) { viewingInvoice = inv; render(store.get()); }
    }));
  }

  function renderInvoice(state, inv) {
    const job = state.jobs.find((j) => j.job_id === inv.job_id);
    const contractor = state.contractors.find((c) => c.id === inv.contractor_id);
    $('#view').innerHTML = `
      <div class="back-bar"><button class="back" id="invBack">‹ Back</button></div>
      <div class="invoice-doc">
        <div class="logo-row">
          <div>
            <div class="brand-small"><span style="font-size:18px">FIELD-FLOW</span></div>
            <div class="muted">Contractor Services · Macon, GA</div>
          </div>
          <div style="text-align:right;">
            <h2>INVOICE</h2>
            <div class="muted">${inv.job_id}</div>
            <div class="muted">${new Date(inv.generated_at).toLocaleDateString()}</div>
          </div>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px;">
          <div>
            <div class="muted" style="font-size:10px; letter-spacing:.8px;">BILL TO</div>
            <div style="font-weight:700;">${escapeHtml(inv.client.name)}</div>
            <div class="muted">${escapeHtml(inv.client.address)}</div>
            ${inv.client.phone ? `<div class="muted">${escapeHtml(inv.client.phone)}</div>` : ''}
          </div>
          <div style="text-align:right;">
            <div class="muted" style="font-size:10px; letter-spacing:.8px;">PERFORMED BY</div>
            <div style="font-weight:700;">${escapeHtml(contractor?.name || inv.contractor || '')}</div>
            <div class="muted">${escapeHtml(contractor?.trade || '')}</div>
          </div>
        </div>
        <p style="margin-top:14px;">${escapeHtml(inv.description)}</p>
        <table>
          <thead>
            <tr><th>Description</th><th class="right">Qty</th><th class="right">Unit</th><th class="right">Total</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Labor (fixed)</td><td class="right">1</td>
              <td class="right">${fmt$(inv.labor)}</td><td class="right">${fmt$(inv.labor)}</td>
            </tr>
            ${inv.line_items.map((li) => `
              <tr>
                <td>${escapeHtml(li.description)}</td>
                <td class="right">${li.qty}</td>
                <td class="right">${fmt$(li.unit_price)}</td>
                <td class="right">${fmt$(li.line_total)}</td>
              </tr>
            `).join('')}
            <tr class="total">
              <td colspan="3" class="right">TOTAL DUE</td>
              <td class="right">${fmt$(inv.total)}</td>
            </tr>
          </tbody>
        </table>
        <div class="muted" style="font-size:11px;">Time on site: ${formatDuration(inv.time_worked_ms)}</div>
      </div>
      <div class="btn-row">
        <button class="btn" id="invPrint">🖨 Print</button>
        <button class="btn primary" id="invPdf">⬇ PDF</button>
      </div>
    `;
    $('#invBack').addEventListener('click', () => {
      viewingInvoice = null;
      render(store.get());
    });
    $('#invPrint').addEventListener('click', () => window.print());
    $('#invPdf').addEventListener('click', async () => {
      try {
        toast('Building PDF…');
        const filename = await pdf.generateInvoicePDF(inv, job, contractor || { contractor: inv.contractor });
        toast(`Saved ${filename}`);
      } catch (e) {
        toast(e.message || 'PDF failed', 'error');
      }
    });
  }

  /* -------------------------------------------------------------------- */
  /* Empty state helper                                                    */
  /* -------------------------------------------------------------------- */

  function emptyHtml(title, body) {
    return `
      <div class="empty">
        <div class="icon">○</div>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(body)}</p>
      </div>
    `;
  }

  /* -------------------------------------------------------------------- */
  /* Mutations exposed globally for smoke tests                            */
  /* -------------------------------------------------------------------- */

  async function acceptJob(jobId) {
    const actor = identity.actorFromState(store.get());
    if (!actor) return;
    await store.update((s) => stateHelpers.acceptJob(s, jobId, actor));
    detailJobId = jobId;
    currentTab = 'mine';
    render(store.get());
    toast('Accepted.');
  }

  async function clockIn(jobId) {
    const actor = identity.actorFromState(store.get());
    if (!actor) return;
    await store.update((s) => stateHelpers.clockIn(s, jobId, actor));
    toast('Clocked in.');
  }

  async function clockOut(jobId) {
    const actor = identity.actorFromState(store.get());
    if (!actor) return;
    await store.update((s) => stateHelpers.clockOut(s, jobId, actor));
    toast('Clocked out.');
  }

  async function changeMaterial(jobId, sku, delta) {
    const actor = identity.actorFromState(store.get());
    if (!actor) return;
    await store.update((s) => stateHelpers.addMaterial(s, jobId, sku, delta, actor));
  }

  async function removePhoto(jobId, photoId) {
    if (!confirm('Remove this photo?')) return;
    await store.update((s) => stateHelpers.removePhoto(s, jobId, photoId));
    toast('Photo removed.');
  }

  async function doGenerateInvoice(jobId) {
    const actor = identity.actorFromState(store.get());
    if (!actor) return null;
    let inv = null;
    await store.update((s) => { inv = stateHelpers.generateInvoice(s, jobId, actor); });
    if (inv) {
      viewingInvoice = inv;
      currentTab = 'invoices';
      render(store.get());
      toast('Invoice generated.');
    }
    return inv;
  }

  function gpsGo(job) {
    if (!job?.client_details) return;
    const { lat, lng } = job.client_details.coords || {};
    const addr = encodeURIComponent(job.client_details.address);
    // geo: deep link is the OS's preferred handler. iOS will open Maps,
    // Android will open whatever the user has set. The https fallback runs
    // when the deep link is intercepted as a navigation we can override.
    const geoUrl = `geo:${lat},${lng}?q=${addr}`;
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    const w = window.open(geoUrl, '_blank');
    if (!w) window.open(mapsUrl, '_blank');
  }

  // Expose for smoke test / external drivers
  window.acceptJob = acceptJob;
  window.clockIn = clockIn;
  window.clockOut = clockOut;
  window.changeMaterial = changeMaterial;
  window.removePhoto = removePhoto;
  window.generateInvoice = doGenerateInvoice;
  window.gpsGo = gpsGo;
  window.getStore = () => store;
  window.getState = () => store.get();
  window.setIdentity = (id) => { identity.set(id); render(store.get()); };

  /* -------------------------------------------------------------------- */
  document.addEventListener('DOMContentLoaded', boot);
})();
