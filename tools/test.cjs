// Run from the project root with node --test tools/test.cjs
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const window = {};
let requests = 0;
async function fetch(url) {
  assert.equal(url, './assets/cities.json');
  requests++;
  return { ok: true, json: () => JSON.parse(read(url)) };
}
// globe.js creates its plane silhouette at load time. No drawing is needed here.
class Path2D {}
for (const file of ['cities.js', 'globe.js']) {
  runInNewContext(read(file), { window, fetch, Path2D }, { filename: file });
}
const { Cities, FlightGlobe } = window;
before(async () => {
  await Promise.all([Cities.load(), Cities.load()]);
  assert.equal(requests, 1);
});

test('aliases, accents and airports share a destination', () => {
  assert.equal(Cities.match('  sao paulo ').name, 'São Paulo');
  assert.equal(Cities.match('GRU'), Cities.match('São Paulo'));
  assert.equal(Cities.match('München'), Cities.match('MUC'));
  assert.equal(Cities.match('NRT'), Cities.match('HND'));
});

test('ambiguous cities can be qualified and partial names only suggest', () => {
  assert.equal(Cities.search('Paris')[0].iso, 'FR');
  assert.equal(Cities.match('Paris, TX').region, 'Texas');
  assert.equal(Cities.match('London ON').iso, 'CA');
  assert.equal(Cities.match('Lond'), null);
  assert.equal(Cities.search('Lond', 2).length, 2);
  assert.equal(Cities.match('NotARealCityXYZ'), null);
});

// Route calculation does not require creating a canvas or a WebGL context.
function route(...names) {
  const globe = Object.create(FlightGlobe.prototype);
  globe.setRoute(names.map(name => {
    const city = Cities.match(name);
    assert.ok(city, name);
    return city;
  }), '2026');
  return globe;
}

test('consecutive duplicates collapse while a return still draws a leg', () => {
  const trip = route('Tokyo', 'HND', 'Sydney', 'Melbourne', 'NRT');
  assert.equal(trip.points.length, 4);
  assert.equal(trip.legs.length, 3);
  assert.match(trip.summary, /3 stops.*2 countries/);
  assert.ok(trip.duration > 0 && Number.isFinite(trip.duration));
});

test('count countries once and avoid empty flights', () => {
  assert.match(route('Lisbon', 'Porto').summary, /2 stops.*1 country$/);
  assert.equal(route('Paris', 'CDG', 'ORY').duration, 0);
  assert.equal(route().legs.length, 0);
});
