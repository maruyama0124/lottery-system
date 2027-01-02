import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(path) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require });
  return exports;
}
const { API_DOCS, SCREENS, IMPROVEMENTS, screenNumbers } = load('src/lib/api-catalog.ts');
const { matchesFilter, NO_FILTER } = load('src/lib/member-filter.ts');

/** backend/src/api の Router の定義から「メソッド パス」を全部取り出す */
function backendRoutes() {
  const dir = new URL('../../backend/src/api/', import.meta.url);
  const keys = new Set();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.py'))) {
    const src = readFileSync(new URL(file, dir), 'utf8');
    const prefix = src.match(/APIRouter\(prefix="([^"]*)"/)?.[1] ?? '';
    for (const m of src.matchAll(/@router\.(get|post|put|delete)\(\s*"([^"]*)"/g)) keys.add(`${m[1].toUpperCase()} ${prefix}${m[2]}`);
  }
  return keys;
}

test('every backend API has an explanation, and the catalog has no stale entries', () => {
  const backend = backendRoutes();
  assert.ok(backend.size >= 38);
  assert.deepEqual([...backend].filter((k) => !API_DOCS[k]), [], 'api-catalog.ts に解説を足す');
  assert.deepEqual(Object.keys(API_DOCS).filter((k) => !backend.has(k)), [], 'なくなった API の解説を消す');
  for (const [key, doc] of Object.entries(API_DOCS)) {
    assert.ok(doc.title && doc.what && doc.screens.length && doc.scale.text, key);
    for (const r of doc.risks ?? []) assert.ok(r.if && r.then && r.fix, key);
  }
});

test('screens and improvements only point at documented APIs', () => {
  for (const s of SCREENS) for (const c of s.waves.flat()) assert.ok(API_DOCS[c.api], `${s.name}: ${c.api}`);
  for (const x of IMPROVEMENTS) for (const k of x.apis) assert.ok(API_DOCS[k], `${x.title}: ${k}`);
  assert.equal(new Set(SCREENS.map((s) => s.name)).size, SCREENS.length);
});

test('screen comparison uses measured queries when recorded and code estimates otherwise', () => {
  const screen = {
    name: 't', who: '代表', browser: { requests: 2, note: '' }, verdict: { level: 'ok', text: '' },
    waves: [[{ api: 'GET /practice-months' }], [{ api: 'GET /practice-months/{pm_id}' }]],
    duplicates: [{ what: 'ログイン確認', times: 1 }, { what: '月', times: 1 }],
  };
  const route = (over) => ({ method: 'GET', route: '/practice-months', count: 5, db_count_median: 3, ...over });
  const measured = screenNumbers(screen, [route({}), route({ route: '/practice-months/{pm_id}', db_count_median: 6 })]);
  assert.deepEqual({ ...measured }, { calls: 2, waves: 2, now: 9, after: 7, saved: 2, estimated: false });
  const none = screenNumbers(screen, []);
  assert.equal(none.now, API_DOCS['GET /practice-months'].queries + API_DOCS['GET /practice-months/{pm_id}'].queries);
  assert.equal(none.estimated, true);
  const tiny = screenNumbers({ ...screen, duplicates: [{ what: 'x', times: 99 }] }, []);
  assert.equal(tiny.after, 1, 'まとめても1回は残る');
});

test('member filters combine open mode, notifications, kind, recency and latest month', () => {
  const now = Date.parse('2027-01-10T00:00:00Z');
  const person = (over) => ({
    name: '山田', grade: 2, gender: 'male', is_manager: false, is_observer: false, is_approved: true, role: 'member',
    created_at: '2026-09-01T00:00:00Z', last_opened_at: '2027-01-08T00:00:00Z', last_open_mode: 'ios_app', has_push: true,
    latest_month: '2027-01', latest_votes: 3, latest_assigned: 0, recent_months_voted: 1, recent_months: 3, ...over,
  });
  const f = (over) => ({ ...NO_FILTER, ...over });
  assert.ok(matchesFilter(person({}), NO_FILTER, now));
  assert.ok(matchesFilter(person({}), f({ openMode: 'ios_app', push: 'yes', opened: 'd7', latest: 'zero' }), now));
  assert.ok(!matchesFilter(person({}), f({ openMode: 'browser' }), now));
  assert.ok(!matchesFilter(person({}), f({ push: 'no' }), now));
  assert.ok(matchesFilter(person({ last_open_mode: null, last_opened_at: null }), f({ openMode: 'none', opened: 'never' }), now));
  assert.ok(matchesFilter(person({ last_opened_at: '2026-11-01T00:00:00Z' }), f({ opened: 'older' }), now));
  assert.ok(matchesFilter(person({ role: 'representative' }), f({ kind: 'representative' }), now));
  assert.ok(!matchesFilter(person({ role: 'representative' }), f({ kind: 'member' }), now));
  assert.ok(matchesFilter(person({ is_approved: false }), f({ kind: 'pending' }), now));
  assert.ok(matchesFilter(person({ latest_votes: 0 }), f({ latest: 'not_voted' }), now));
  assert.ok(matchesFilter(person({ recent_months_voted: 0 }), f({ inactive: true }), now));
  assert.ok(!matchesFilter(person({}), f({ inactive: true }), now));
});
