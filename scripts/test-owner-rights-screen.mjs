import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const js = ts.transpileModule(readFileSync('src/app/permissions.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { PERMISSION_KEYS, profileLabel, rightsOnly, rightsWithProfile } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const app = readFileSync('src/app/App.tsx', 'utf8');

// Every right the server knows can be granted or removed by the owner.
const screen = app.slice(app.indexOf('const permDefs = ['), app.indexOf('];', app.indexOf('const permDefs = [')));
for (const key of PERMISSION_KEYS) assert.match(screen, new RegExp(`id:"${key}"`), `${key} missing from the rights screen`);

// A profile survives a reload, and rows saved before this change keep their former label.
for (const profile of ['Vendeur', 'Vendeuse', 'Caissier', 'Livreur', 'Autre']) assert.equal(profileLabel('employee', rightsWithProfile({ vente: true }, profile)), profile);
assert.equal(profileLabel('manager', rightsWithProfile({}, 'Gérant')), 'Gérant');
assert.equal(profileLabel('employee', { vente: true }), 'Vendeur');
assert.equal(profileLabel('manager', null), 'Manager');

// The label can never pass for a higher role, nor end up among the rights.
assert.equal(profileLabel('employee', { _display_role: 'Propriétaire' }), 'Vendeur');
assert.equal(profileLabel('employee', { _display_role: 'Gérant' }), 'Vendeur');
assert.equal(profileLabel('owner', { _display_role: 'Caissier' }), 'Propriétaire');
assert.deepEqual(rightsOnly({ vente: true, stock: false, _display_role: 'Caissier' }), { vente: true, stock: false });
console.log('Owner rights screen: OK');
