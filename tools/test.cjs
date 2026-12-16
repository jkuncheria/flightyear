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
  assert.equal(url.split('?')[0], './assets/cities.json');
  requests++;
  return { ok: true, json: () => JSON.parse(read(url.split('?')[0])) };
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

test('O’Hare spellings work in search and pasted routes', () => {
  const chicago = Cities.match('Chicago');
  for (const q of ['ohaire', 'ohare', 'O’Hare', "O'Hare", 'O Hare', 'O’Haire Airport',
                   'Chicago O’Hare Intl Airport', 'Chicago O’Hare International Airport (ORD)', 'ORD', 'ord']) {
    assert.equal(Cities.match(q), chicago, q);
    const [hit] = Cities.suggest(q);
    assert.equal(hit.city, chicago);
    assert.equal(hit.code, 'ORD');
    assert.match(hit.name, /O.Hare/);
    assert.equal(Cities.search(q).filter(c => c === chicago).length, 1);
  }
  assert.equal(Cities.match("O'Hare (LHR)"), null);
  assert.match(route('ohaire', 'ORD', 'Heathrow', 'Chicago Midway').summary, /2 stops.*2 countries/);
});

test('airport names and three-letter codes resolve to the same destination', () => {
  for (const [name,code] of [['Heathrow','LHR'],['London Heathrow Airport','LHR'],
    ['Dulles','IAD'],['LaGuardia','LGA'],['La Guardia Airport','LGA'],
    ['Charles de Gaulle','CDG'],['Schiphol','AMS'],['Haneda','HND'],
    ['John F. Kennedy International Airport','JFK'],['Midway Airport','MDW']]) {
    assert.equal(Cities.match(name), Cities.match(code), name);
  }
  assert.equal(Cities.match('NYC'), Cities.match('New York'));
  assert.equal(Cities.search('New')[0], Cities.match('New York'));
});

test('typos and partial names suggest airports without guessing on paste', () => {
  for (const q of ['Heathr', 'Heathrwo', 'Heathrw', 'Heathrxw', 'Heathrrow']) {
    assert.equal(Cities.suggest(q)[0]?.code, 'LHR', q);
    assert.equal(Cities.match(q), null);
  }
  assert.equal(Cities.suggest('ohai')[0].code, 'ORD');
  assert.equal(Cities.match('Alexandria International Airport'), null);
  const hits = Cities.suggest('Alexandria International Airport');
  assert.deepEqual(new Set(hits.map(h => h.code)), new Set(['HBE', 'AEX']));
  assert.equal(Cities.suggest('Alexandria International Airport', 1).length, 1);
});

test('every bundled airport name with its code resolves to the mapped city', () => {
  const { airports, airportNames } = JSON.parse(read('assets/cities.json'));
  for (const [code,id] of Object.entries(airports)) {
    const city = Cities.get(id);
    assert.ok(city, code);
    assert.equal(Cities.match(code), city, code);
    const name = airportNames[code];
    if (name) assert.equal(Cities.match(name + ' (' + code + ')'), city, name);
  }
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

test('a short trip and a full year both land on half-second beats', () => {
  const stops = ['Lisbon', 'Athens', 'Singapore', 'Auckland'];
  for (const trip of [route(...stops), route(...Array(9).fill(stops).flat())]) {
    assert.equal(trip.legs[0].start, 2);
    assert.equal(trip.duration, trip.end + 3.5);
    for (const leg of trip.legs) {
      assert.ok(Number.isInteger((leg.start + leg.length) * 2));
      assert.ok(leg.length >= 1);
    }
  }
});

test('camera follows through mid-flight and keeps the aircraft in view', () => {
  const trip = route('Lisbon', 'Athens', 'Tokyo', 'San Francisco', 'Reykjavík', 'Oslo', 'Stockholm');
  const delta = (a,b) => Math.hypot(...a.map((v,i) => v-b[i]));
  for (const leg of trip.legs) {
    const center = leg.start + leg.length / 2;
    const at = t => trip.frameAt(t).cam;
    assert.ok(delta(at(center-.02).eye, at(center+.02).eye) > .0001);
    assert.ok(delta(at(leg.start-.0001).eye, at(leg.start+.0001).eye) < .001);
    for (let i = 0; i < leg.length * 30; i++) {
      const {cam,progress} = trip.frameAt(leg.start + i / 30);
      const p = cam.project(leg.flight(progress));
      assert.ok(p && p.x > 50 && p.x < 670 && p.y > 180 && p.y < 1100);
    }
  }
});
