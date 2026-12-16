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
  const airportNames = new Map();
  const aliases = new Map();
  const exact = new Map();
  const provinces = { '01':'AB', '02':'BC', '03':'MB', '04':'NB', '05':'NL', '07':'NS',
    '08':'ON', '09':'PE', '10':'QC', '11':'SK', '12':'YT', '13':'NT', '14':'NU' };

  // Accept familiar spellings in both autocomplete and pasted itineraries.
  // Keep airport normalization separate so it never changes city names.
  function airportKey(query) {
    return query.replace(/\bo\s*hai?re\b/g, 'ohare')
      .replace(/\bla guardia\b/g, 'laguardia')
      .replace(/\bintl\b/g, 'international')
      .replace(/(?: international)? airport$| international$/, '');
  }

  function indexAirport(code, name, city) {
    const hit = {city, code, name};
    airport.set(code.toLowerCase(), hit);
    if (!name) return; // Metro codes can represent several airports.
    const full = normalize(name);
    const short = airportKey(full);
    const metro = normalize(city.name);
    const keys = new Set([full, short]);
    // "Chicago O'Hare International Airport" also matches "O'Hare".
    if (short.startsWith(metro + ' ')) {
      keys.add(short.slice(metro.length + 1).replace(/^airport /, ''));
    } else if (short !== metro) {
      keys.add(metro + ' ' + short);
    }
    for (const key of keys) {
      if (key.length < 4 && key !== full) continue;
      if (!airportNames.has(key)) airportNames.set(key, []);
      airportNames.get(key).push(hit);
    }
  }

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
      indexAirport(iata, data.airportNames[iata], byId.get(String(id)));
    }
  }

  function load() {
    if (!pending) {
      pending = fetch('./assets/cities.json?v=2').then(response => {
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

  function namedAirports(query) {
    const found = airportNames.get(query) || airportNames.get(airportKey(query));
    if (found) return found;
    // Accept an appended code only when the airport name also matches.
    const suffix = query.match(/^(.+) ([a-z]{3})$/);
    if (suffix) {
      const hits = airportNames.get(suffix[1]) || airportNames.get(airportKey(suffix[1]));
      return hits?.filter(hit => hit.code.toLowerCase() === suffix[2]) || [];
    }
    return [];
  }

  function match(text) {
    const query = normalize(text);
    if (!query) return null;
    const iata = airport.get(query);
    if (iata && /^[A-Z]{3}$/.test(String(text).trim())) return iata.city;
    const direct = aliases.get(query) || exact.get(query) || iata?.city;
    if (direct) return direct;
    const named = namedAirports(query);
    // Never choose between different destinations on a partial or ambiguous paste.
    if (named.length && named.every(hit => hit.city === named[0].city)) return named[0].city;
    return query.includes(' ') ? entries.find(entry => qualified(entry, query, false))?.city || null : null;
  }

  // One insertion, deletion, substitution or adjacent transposition. Only
  // autocomplete offers these guesses. Pasted lists require an exact match.
  function oneEdit(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a.length > b.length) [a,b] = [b,a];
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }

  function suggest(text, limit = 7) {
    const query = normalize(text);
    if (!query || limit < 1) return [];
    const results = new Map();
    function add(city, hit) {
      if (city && results.size < limit && !results.has(city)) results.set(city, hit || {city});
    }
    const direct = match(text);
    const code = airport.get(query);
    const named = namedAirports(query);
    const isCity = aliases.has(query) || exact.has(query);
    add(direct, code?.city === direct ? code : !isCity && named.find(hit => hit.city === direct));
    if (code) add(code.city, code);
    for (const hit of named) add(hit.city, hit);
    const prefixes = [], containing = [];
    // Rows arrive in population order, so ties are predictable.
    for (const entry of entries) {
      if (entry.key === query || qualified(entry, query, true)) add(entry.city);
      else if (prefixes.length < limit && entry.key.startsWith(query)) prefixes.push(entry.city);
      else if (containing.length < limit && entry.key.includes(' ' + query)) containing.push(entry.city);
      if (results.size >= limit) break;
    }
    // Keep ordinary city prefixes ahead of incidental airport word matches.
    for (const city of prefixes.slice(0, 3)) add(city);
    const key = airportKey(query).replace(/\bo\s*hai(r?)$/, 'oha$1');
    if (key.length >= 3 && results.size < limit) {
      const word = ' ' + key;
      for (const [name, hits] of airportNames) {
        if (name.startsWith(key) || name.includes(word)) {
          for (const hit of hits) {
            if (!normalize(hit.city.name).startsWith(key)) add(hit.city, hit);
          }
          if (results.size >= limit) break;
        }
      }
    }
    for (const city of prefixes) add(city);
    for (const [alias, city] of aliases) if (alias.startsWith(query)) add(city);
    for (const city of containing) add(city);
    if (!results.size && key.length >= 5) {
      for (const [name, hits] of airportNames) {
        if (oneEdit(key, name)) for (const hit of hits) add(hit.city, hit);
        if (results.size >= limit) break;
      }
    }
    return Array.from(results.values());
  }

  function search(text, limit) {
    return suggest(text, limit).map(hit => hit.city);
  }

  window.Cities = {load, search, suggest, match, get: id => byId.get(String(id)) || null};
})();
