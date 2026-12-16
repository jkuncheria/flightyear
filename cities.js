// Local lookup only. Data sources and rebuild steps in tools/build-cities.py.
(() => {
  'use strict';

  const normalize = text => String(text ?? '').trim().toLowerCase()
    .normalize('NFKD').replace(/\p{M}/gu, '')
    .replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .replace(/ı/g, 'i').replace(/['’.`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  let pending;
  let entries = [];
  const byId = new Map();
  const airport = new Map();
  const aliases = new Map();
  const exact = new Map();
  const provinces = { '01':'AB', '02':'BC', '03':'MB', '04':'NB', '05':'NL', '07':'NS',
    '08':'ON', '09':'PE', '10':'QC', '11':'SK', '12':'YT', '13':'NT', '14':'NU' };

  function index(data) {
    const regions = new Map();
    entries = data.cities.map(([id, name, place, lat, lon]) => {
      const [iso, state] = place.split('.');
      const region = data.regions[place] || '';
      const country = data.countries[iso];
      const city = Object.freeze({id:String(id), name, country, iso, region,
                                  lat:lat / 1000, lon:lon / 1000});
      byId.set(city.id, city);
      const key = normalize(name);
      if (!exact.has(key)) exact.set(key, city);
      if (!regions.has(place)) {
        const suffixes = [country, iso, region];
        if (iso === 'US') suffixes.push(state, 'USA');
        if (iso === 'CA') suffixes.push(provinces[state]);
        if (iso === 'GB') suffixes.push('UK');
        regions.set(place, suffixes.filter(Boolean).map(normalize));
      }
      return {city, key, suffixes:regions.get(place)};
    });
    for (const [name, id] of Object.entries(data.aliases)) {
      aliases.set(normalize(name), byId.get(String(id)));
    }
    for (const [iata, id] of Object.entries(data.airports)) {
      airport.set(iata.toLowerCase(), byId.get(String(id)));
    }
  }

  function load() {
    if (!pending) {
      pending = fetch('./assets/cities.json').then(response => {
        if (!response.ok) throw new Error('Could not load city data');
        return response.json();
      }).then(index).catch(error => {
        pending = null; // Let the next attempt retry a failed request.
        throw error;
      });
    }
    return pending;
  }

  function qualified(entry, query, prefix) {
    if (!query.startsWith(entry.key + ' ')) return false;
    const tail = query.slice(entry.key.length + 1);
    return entry.suffixes.some(s => prefix ? s.startsWith(tail) : s === tail);
  }

  function match(text) {
    const query = normalize(text);
    if (!query) return null;
    const iata = airport.get(query);
    if (iata && /^[A-Z]{3}$/.test(String(text).trim())) return iata;
    const direct = aliases.get(query) || exact.get(query) || iata;
    if (direct) return direct;
    if (!query.includes(' ')) return null;
    return entries.find(entry => qualified(entry, query, false))?.city || null;
  }

  function search(text, limit = 7) {
    const query = normalize(text);
    if (!query || limit < 1) return [];
    const results = new Set();
    function add(city) {
      if (city && results.size < limit) results.add(city);
    }
    add(match(text));
    add(airport.get(query));
    const prefixes = [], containing = [];
    // Rows arrive in population order, so ties are predictable.
    for (const entry of entries) {
      if (entry.key === query || qualified(entry, query, true)) add(entry.city);
      else if (prefixes.length < limit && entry.key.startsWith(query)) prefixes.push(entry.city);
      else if (containing.length < limit && entry.key.includes(' ' + query)) containing.push(entry.city);
      if (results.size >= limit) break;
    }
    prefixes.forEach(add);
    for (const [alias, city] of aliases) if (alias.startsWith(query)) add(city);
    containing.forEach(add);
    return Array.from(results);
  }

  window.Cities = {load, search, match, get: id => byId.get(String(id)) || null};
})();
