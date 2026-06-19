/* =========================================================================
 * Field-Flow · utils.js
 * Pure helpers shared across contractor and admin apps. Attaches to
 * window.CFF.utils. No DOM mutation, no side effects.
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});

  const fmt$ = (n) => '$' + (Number(n) || 0).toFixed(2);

  function formatDuration(ms) {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':');
  }

  function relativeTime(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    const s = Math.floor(diff / 1000);
    if (s < 5) return 'just now';
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}d ago`;
    return new Date(ts).toLocaleDateString();
  }

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  // Generate a short pseudo-random id, prefixed for traceability
  function uid(prefix = 'id') {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  // Tiny querySelector wrappers
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // Lightweight toast helper; expects a #toast element to exist in the DOM.
  function toast(msg, type = '') {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = 'toast show' + (type ? ' ' + type : '');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => (t.className = 'toast'), 2400);
  }

  // Debounce: trailing-edge call after `wait` ms of quiet
  function debounce(fn, wait = 200) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  // Small deep-clone for simple JSON-shaped data (state, seeds)
  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // Make a "Picked initials" from a name. "Mike Torres" -> "MT". Single word -> first 2 chars.
  function initialsOf(name) {
    if (!name) return '?';
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  CFF.utils = { fmt$, formatDuration, relativeTime, escapeHtml, uid, $, $$, toast, debounce, clone, initialsOf };
})();
