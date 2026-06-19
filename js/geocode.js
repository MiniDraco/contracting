/* =========================================================================
 * Field-Flow · geocode.js
 * Free address-to-coords lookup via OpenStreetMap's Nominatim service.
 * No API key required. Rate-limit per their TOS: 1 req/sec, must include a
 * descriptive User-Agent (browsers send their own, but Nominatim asks apps
 * to set a referer header which the browser does automatically).
 *
 * Usage:
 *   const result = await CFF.geocode('456 Oak Ave, Macon, GA');
 *   // -> { lat: 32.84, lng: -83.63, display_name: '...' } or null
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});

  const ENDPOINT = 'https://nominatim.openstreetmap.org/search';

  // Trivial in-memory cache so repeated lookups during a session are free.
  const cache = new Map();
  let lastCallAt = 0;

  async function geocode(address, opts = {}) {
    if (!address || !address.trim()) return null;
    const key = address.trim().toLowerCase();
    if (cache.has(key)) return cache.get(key);

    // Respect the 1 req/sec courtesy limit.
    const wait = Math.max(0, lastCallAt + 1100 - Date.now());
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCallAt = Date.now();

    const url = new URL(ENDPOINT);
    url.searchParams.set('q', address);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '1');
    if (opts.country) url.searchParams.set('countrycodes', opts.country);

    try {
      const r = await fetch(url.toString(), { headers: { 'Accept': 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (!Array.isArray(data) || data.length === 0) return null;
      const hit = data[0];
      const result = {
        lat: parseFloat(hit.lat),
        lng: parseFloat(hit.lon),
        display_name: hit.display_name,
      };
      cache.set(key, result);
      return result;
    } catch (e) {
      console.warn('[geocode] failed:', e.message);
      return null;
    }
  }

  CFF.geocode = geocode;
})();
