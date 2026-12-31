import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Run the real admin-provision handler against an in-memory database.
const source = readFileSync('supabase/functions/admin-provision/index.ts', 'utf8')
  .replace(/^import .*supabase-js.*$/m, 'const createClient = globalThis.__createClient;');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;

const person = (id, phone, extra = {}) => ({ id, phone, nom: id, is_super_admin: false, is_suspended: false, must_change_password: false, ...extra });
let db, passwords, deletedAuth, handler;
function reset() {
  db = {
    platform_users: [person('ownerA', '221770000001'), person('ownerB', '221770000002'), person('staffA', '221770000003'), person('staffAB', '221770000004'), person('staffA2', '221770000007'), person('nobody', '221770000005'), person('super', '221770000006', { is_super_admin: true })],
    boutique_assignments: [
      { boutique_id: 'A', user_id: 'ownerA', role: 'owner' }, { boutique_id: 'A2', user_id: 'ownerA', role: 'owner' }, { boutique_id: 'B', user_id: 'ownerB', role: 'owner' },
      { boutique_id: 'A', user_id: 'staffA', role: 'employee' },
      { boutique_id: 'A', user_id: 'staffA2', role: 'manager' }, { boutique_id: 'A2', user_id: 'staffA2', role: 'employee' },
      { boutique_id: 'A', user_id: 'staffAB', role: 'employee' }, { boutique_id: 'B', user_id: 'staffAB', role: 'employee' },
      // The attack: owner A attached owner B to its own shop.
      { boutique_id: 'A', user_id: 'ownerB', role: 'employee' },
    ],
  };
  passwords = {}; deletedAuth = [];
}
function query(table) {
  const filters = []; let op = 'select', payload;
  const rows = () => db[table].filter(row => filters.every(([k, v]) => row[k] === v));
  const run = () => {
    if (op === 'update') { rows().forEach(row => Object.assign(row, payload)); return { error: null }; }
    if (op === 'upsert') {
      if (table === 'platform_users' && db[table].some(row => row.phone === payload.phone && row.id !== payload.id)) return { error: { code: '23505', message: 'platform_users_phone_key' } };
      db[table].push(payload); return { error: null };
    }
    return { data: rows(), count: db[table].length, error: null };
  };
  const api = {
    select: () => api, eq: (k, v) => (filters.push([k, v]), api),
    update: value => (op = 'update', payload = value, api), upsert: value => (op = 'upsert', payload = value, api),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }), single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (ok, ko) => Promise.resolve(run()).then(ok, ko),
  };
  return api;
}
globalThis.__createClient = () => ({
  from: query,
  auth: {
    getUser: async token => ({ data: { user: { id: token } }, error: null }),
    admin: {
      updateUserById: async (id, { password }) => (passwords[id] = password, { error: null }),
      createUser: async () => ({ data: { user: { id: 'fresh' } }, error: null }),
      deleteUser: async id => (deletedAuth.push(id), { error: null }),
    },
  },
});
globalThis.Deno = { env: { get: () => 'test' }, serve: fn => { handler = fn; } };
await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
async function call(caller, body) {
  const response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: `Bearer ${caller}` }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
const password = 'motdepasse-long';
const resetPassword = (caller, userId) => call(caller, { action: 'reset_password', userId, password });

for (const [caller, target, expected] of [
  ['ownerA', 'staffA', 200],   // own staff
  ['ownerA', 'staffA2', 200],  // staff of two shops with the same owner
  ['super', 'ownerB', 200],    // support
  ['ownerA', 'ownerB', 403],   // takeover of another owner
  ['ownerA', 'staffAB', 403],  // staff shared with another owner
  ['ownerA', 'nobody', 403],
  ['staffA', 'staffA2', 403],
  ['ownerA', 'super', 403],
]) {
  reset();
  assert.equal((await resetPassword(caller, target)).status, expected, `${caller} -> ${target}`);
  assert.equal(target in passwords, expected === 200, `password of ${target} set by ${caller}`);
}

// Creating a member with a number already in use reveals and changes nothing.
reset();
const before = structuredClone(db.platform_users);
const taken = await call('ownerA', { action: 'create_user', phone: '221770000002', fullName: 'Pirate', password, boutiqueId: 'A' });
assert.equal(taken.status, 409);
assert.ok(!('userId' in taken.body));
assert.deepEqual(db.platform_users, before);
assert.deepEqual(deletedAuth, ['fresh']);

reset();
assert.equal((await call('ownerA', { action: 'create_user', phone: '221770000099', fullName: 'Nouveau', password, boutiqueId: 'A' })).body.userId, 'fresh');
console.log('Account takeover guard: OK');
