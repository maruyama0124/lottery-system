import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const { usageSignals, voteRate, latestStartedMonth } = load('src/lib/usage-signals.ts');

const month = (over) => ({ year_month: '2027-01', gender: 'male', status: 'published',
  vote_starts_at: '2026-12-20T00:00:00Z', vote_ends_at: '2026-12-27T00:00:00Z', practices: 2, capacity: 28,
  voters: 40, votes: 60, eligible_now: 50, executions: 1, assigned: 28, manual: 0, zero_wins: 0, ...over });
const base = (over = {}) => ({
  generated_at: '2026-12-29T00:00:00Z',
  members: { active: 50, active_male: 50, active_female: 0, managers: 0, observers: 0, pending: 0,
    pending_oldest_days: null, withdrawn: 0, registered_30d: 0 },
  by_grade: [], open_mode: [], recency: [], push: { members_with_push: 40, members: 50 }, push_platform: [],
  deliveries: [], months: [month({})], vote_timing: [], votes_per_voter: [], assigned_via: [], inactive_voters: 0,
  ...over,
});
const texts = (d) => JSON.parse(JSON.stringify(usageSignals(d, Date.parse('2026-12-29T00:00:00Z'))));

test('healthy usage reports nothing to fix', () => {
  assert.deepEqual(texts(base()).map((s) => s.level), ['good']);
});

test('signals pending approvals, zero-win voters, failed notifications and low vote rate', () => {
  const s = texts(base({
    members: { ...base().members, pending: 2, pending_oldest_days: 3.4 },
    months: [month({ zero_wins: 11, voters: 20 })],
    deliveries: [{ kind: 'published', status: 'sent', n: 8 }, { kind: 'published', status: 'failed', n: 2 }],
  }));
  const byLevel = Object.fromEntries(s.map((x) => [x.level, x.text]));
  assert.match(byLevel.serious ?? '', /承認待ちが 2人（最長 3日）|通知の 20% が届いていない/);
  assert.ok(s.some((x) => x.level === 'critical' && /0回の人が延べ 11人/.test(x.text) && /2027-01 男子 11人/.test(x.detail)));
  assert.ok(s.some((x) => /通知の 20% が届いていない/.test(x.text)));
  assert.ok(s.some((x) => /2027-01 男子の投票率が 40%/.test(x.text)));
  assert.equal(s.some((x) => x.level === 'good'), false);
});

test('vote rate uses the current eligible members and the latest started month', () => {
  assert.equal(voteRate(month({ voters: 39, eligible_now: 48 })), 81.3);
  const d = base({ months: [month({}), month({ year_month: '2027-02', vote_starts_at: '2027-01-20T00:00:00Z' })] });
  assert.equal(latestStartedMonth(d, Date.parse('2026-12-29T00:00:00Z')).year_month, '2027-01');
});
