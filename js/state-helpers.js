/* =========================================================================
 * Field-Flow · state-helpers.js
 * Pure functions that compute over state. No persistence, no DOM.
 * Mutators take the state object and modify it in place — they are intended
 * to be called from inside `store.update(s => mutator(s, ...))`.
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});
  const { uid } = CFF.utils;

  /* ---------------- pure derivations ---------------- */

  function totalMsOnJob(job) {
    let total = 0;
    for (const seg of (job?.timeLog || [])) {
      const end = seg.end ?? Date.now();
      total += end - seg.start;
    }
    return total;
  }

  function activeSegment(job) {
    return (job?.timeLog || []).find((s) => s.end == null) || null;
  }

  function materialsTotal(state, job) {
    return (job?.materials || []).reduce((sum, m) => {
      const item = state.materialDb.find((x) => x.sku === m.sku);
      return sum + (item ? item.local_price * m.qty : 0);
    }, 0);
  }

  function nextJobId(state) {
    const nums = state.jobs
      .map((j) => parseInt((j.job_id || '').replace(/\D/g, ''), 10))
      .filter((n) => !isNaN(n));
    const max = nums.length ? Math.max(...nums) : 7780;
    return `CT-${max + 1}`;
  }

  function nextMaterialSku(state) {
    const nums = state.materialDb
      .map((m) => parseInt((m.sku || '').replace(/\D/g, ''), 10))
      .filter((n) => !isNaN(n));
    const max = nums.length ? Math.max(...nums) : 0;
    return `MAT-${String(max + 1).padStart(2, '0')}`;
  }

  /** Per-job timeline derived from state.events */
  function timelineFor(state, jobId) {
    return (state.events || [])
      .filter((e) => e.job_id === jobId)
      .slice()
      .sort((a, b) => a.created_at - b.created_at);
  }

  function jobsForContractor(state, contractorId) {
    if (!contractorId) return [];
    return state.jobs.filter((j) => j.acceptedBy === contractorId);
  }

  function availableJobs(state) {
    return state.jobs.filter((j) => j.status === 'pending');
  }

  function activeJobsAcrossAll(state) {
    return state.jobs.filter((j) => j.status === 'in_progress');
  }

  /* ---------------- mutators (use inside store.update) ---------------- */

  function pushEvent(state, type, job, extra = {}) {
    state.events = state.events || [];
    state.events.unshift({
      id: uid('ev'),
      type, // 'job_created' | 'accepted' | 'clock_in' | 'clock_out'
            // | 'material_added' | 'material_removed' | 'photo_added'
            // | 'invoiced' | 'job_removed' | 'price_updated'
      job_id: job?.job_id,
      contractor_id: extra.contractor_id ?? state._actor?.contractor_id ?? null,
      contractor:    extra.contractor    ?? state._actor?.contractor    ?? null,
      client:        job?.client_details?.name,
      created_at: Date.now(),
      read: false,
      ...extra,
    });
    if (state.events.length > 200) state.events.length = 200;
  }

  function acceptJob(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job || job.status !== 'pending') return null;
    job.status = 'accepted';
    job.acceptedAt = Date.now();
    job.acceptedBy = actor.contractor_id;
    pushEvent(state, 'accepted', job, actor);
    return job;
  }

  function clockIn(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    if (activeSegment(job)) return job;
    // Pause any other in-progress segments belonging to the same contractor
    state.jobs.forEach((j) => {
      const seg = activeSegment(j);
      if (seg && j.job_id !== jobId && j.acceptedBy === actor.contractor_id) {
        seg.end = Date.now();
        if (j.status === 'in_progress') j.status = 'paused';
      }
    });
    job.timeLog.push({ start: Date.now(), end: null });
    job.status = 'in_progress';
    pushEvent(state, 'clock_in', job, actor);
    return job;
  }

  function clockOut(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    const seg = activeSegment(job);
    if (seg) seg.end = Date.now();
    job.status = 'paused';
    pushEvent(state, 'clock_out', job, { ...actor, elapsed_ms: totalMsOnJob(job) });
    return job;
  }

  function addMaterial(state, jobId, sku, delta, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    let line = job.materials.find((m) => m.sku === sku);
    if (!line) {
      if (delta <= 0) return job;
      line = { sku, qty: 0 };
      job.materials.push(line);
    }
    const before = line.qty;
    line.qty = Math.max(0, line.qty + delta);
    if (line.qty === 0) {
      job.materials = job.materials.filter((m) => m.sku !== sku);
      pushEvent(state, 'material_removed', job, { ...actor, sku });
    } else if (delta > 0 && before === 0) {
      pushEvent(state, 'material_added', job, { ...actor, sku, qty: line.qty });
    }
    return job;
  }

  function addPhoto(state, jobId, photo, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    job.photos = job.photos || [];
    const entry = {
      id: uid('ph'),
      data_url: photo.data_url,     // base64 dataURL (or storage URL in production)
      caption: photo.caption || '',
      taken_at: photo.taken_at || Date.now(),
      by: actor.contractor_id,
    };
    job.photos.push(entry);
    pushEvent(state, 'photo_added', job, { ...actor, photo_id: entry.id });
    return entry;
  }

  function removePhoto(state, jobId, photoId) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    job.photos = (job.photos || []).filter((p) => p.id !== photoId);
    return job;
  }

  function generateInvoice(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job) return null;
    // Auto-close any open segment so the time matches the printed amount.
    const seg = activeSegment(job);
    if (seg) seg.end = Date.now();
    const matTotal = materialsTotal(state, job);
    const invoice = {
      job_id: job.job_id,
      client: { ...job.client_details },
      description: job.description,
      labor: job.labor_fixed_price,
      materials_total: matTotal,
      total: job.labor_fixed_price + matTotal,
      line_items: job.materials.map((m) => {
        const it = state.materialDb.find((x) => x.sku === m.sku);
        return {
          sku: m.sku,
          description: it?.description ?? m.sku,
          unit: it?.unit ?? '',
          qty: m.qty,
          unit_price: it?.local_price ?? 0,
          line_total: (it?.local_price ?? 0) * m.qty,
        };
      }),
      photo_ids: (job.photos || []).map((p) => p.id),
      time_worked_ms: totalMsOnJob(job),
      contractor_id: actor.contractor_id,
      contractor:    actor.contractor,
      generated_at: new Date().toISOString(),
    };
    state.invoices = state.invoices.filter((i) => i.job_id !== job.job_id);
    state.invoices.unshift(invoice);
    job.status = 'invoiced';
    pushEvent(state, 'invoiced', job, { ...actor, total: invoice.total });
    return invoice;
  }

  function createJob(state, fields, actor) {
    const lat = parseFloat(fields.lat);
    const lng = parseFloat(fields.lng);
    const price = parseFloat(fields.price);
    if (!fields.name || !fields.address || !fields.description || isNaN(price) || price <= 0) {
      throw new Error('Required: client name, address, description, and price > 0.');
    }
    const job = {
      job_id: nextJobId(state),
      client_details: {
        name: fields.name.trim(),
        address: fields.address.trim(),
        coords: { lat: isNaN(lat) ? 32.8407 : lat, lng: isNaN(lng) ? -83.6324 : lng },
        phone: (fields.phone || '').trim(),
      },
      description: fields.description.trim(),
      trade: fields.trade || 'General',
      labor_fixed_price: Math.round(price * 100) / 100,
      status: 'pending',
      acceptedBy: null,
      acceptedAt: null,
      timeLog: [],
      materials: [],
      photos: [],
      created_at: Date.now(),
    };
    state.jobs.unshift(job);
    pushEvent(state, 'job_created', job, actor);
    return job;
  }

  function deleteJob(state, jobId, actor) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job || job.status !== 'pending') {
      throw new Error('Only pending jobs can be removed.');
    }
    state.jobs = state.jobs.filter((j) => j.job_id !== jobId);
    pushEvent(state, 'job_removed', job, actor);
  }

  function updateJobPrice(state, jobId, newPrice) {
    const job = state.jobs.find((j) => j.job_id === jobId);
    if (!job || job.status !== 'pending') {
      throw new Error('Only pending jobs are editable.');
    }
    const n = parseFloat(newPrice);
    if (isNaN(n) || n <= 0) throw new Error('Invalid price.');
    job.labor_fixed_price = Math.round(n * 100) / 100;
  }

  function addMaterialToDb(state, fields) {
    if (!fields.description || isNaN(parseFloat(fields.local_price)) || !fields.unit) {
      throw new Error('Material requires description, price, and unit.');
    }
    state.materialDb.push({
      sku: nextMaterialSku(state),
      description: fields.description.trim(),
      local_price: parseFloat(fields.local_price),
      unit: fields.unit.trim(),
    });
  }

  function updateMaterialInDb(state, sku, field, value) {
    const m = state.materialDb.find((x) => x.sku === sku);
    if (!m) return;
    if (field === 'local_price') {
      const n = parseFloat(value);
      if (isNaN(n) || n < 0) return;
      m.local_price = Math.round(n * 100) / 100;
      pushEvent(state, 'price_updated', null, { sku, new_price: m.local_price });
    } else {
      m[field] = value;
    }
  }

  function deleteMaterialFromDb(state, sku) {
    state.materialDb = state.materialDb.filter((m) => m.sku !== sku);
  }

  function markAllEventsRead(state) {
    (state.events || []).forEach((e) => (e.read = true));
  }

  function addContractor(state, fields) {
    const id = 'c-' + (fields.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'c-' + uid('').slice(2, 8);
    if (state.contractors.find((c) => c.id === id)) {
      throw new Error('A contractor with that name already exists.');
    }
    const contractor = {
      id,
      name: fields.name.trim(),
      trade: fields.trade || 'General',
      color: fields.color || '#ff8a3d',
    };
    state.contractors.push(contractor);
    return contractor;
  }

  CFF.stateHelpers = {
    // derivations
    totalMsOnJob, activeSegment, materialsTotal, nextJobId, nextMaterialSku,
    timelineFor, jobsForContractor, availableJobs, activeJobsAcrossAll,
    // mutators
    pushEvent, acceptJob, clockIn, clockOut, addMaterial, addPhoto, removePhoto,
    generateInvoice, createJob, deleteJob, updateJobPrice,
    addMaterialToDb, updateMaterialInDb, deleteMaterialFromDb,
    markAllEventsRead, addContractor,
  };
})();
