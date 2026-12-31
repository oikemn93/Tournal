import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const stubs = {
  name: 'stubs', enforce: 'pre',
  resolveId(id) { return id.endsWith('lib/api') ? '\0api' : null; },
  load(id) { return id === '\0api' ? 'export const signQZ = async () => "signature";' : null; },
};
const output = await build({ configFile: false, logLevel: 'silent', plugins: [stubs], build: { ssr: 'src/app/utils/invoice.ts', write: false }, ssr: { noExternal: true } });
const dir = mkdtempSync(join(tmpdir(), 'tournal-qz-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let copy = 0;
// A fresh module is a fresh page: only localStorage survives, as in a browser.
async function openPage() {
  const file = join(dir, `page-${copy++}.mjs`);
  writeFileSync(file, output.output[0].code);
  return import(pathToFileURL(file).href);
}

const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
const visible = new Set();
globalThis.document = { visibilityState: 'visible', addEventListener: (_, fn) => visible.add(fn), removeEventListener: (_, fn) => visible.delete(fn) };
const device = userAgent => Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints: 0 }, configurable: true });
device('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');

let timers = [];
globalThis.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
globalThis.clearTimeout = t => { timers = timers.filter(x => x !== t); };
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const elapse = async () => { const [t] = timers.splice(0, 1); t.fn(); await settle(); return t.ms; };

const tray = { running: true, connects: 0, denied: false, blocked: false, onClosed: null };
globalThis.window = { qz: {
  security: { setCertificatePromise() {}, setSignatureAlgorithm() {}, setSignaturePromise() {} },
  websocket: {
    isActive: () => false,
    async connect() { tray.connects++; if (tray.blocked) throw new Error('Connection blocked by client'); if (!tray.running) throw new Error('Unable to establish connection with QZ'); },
    setClosedCallbacks(fn) { tray.onClosed = fn; },
  },
  printers: { find: async () => { if (tray.denied) throw new Error('Request blocked'); return ['Bureau', 'Ticket']; } },
} };
const reset = () => { timers = []; visible.clear(); Object.assign(tray, { running: true, connects: 0, denied: false, blocked: false }); };

// A workstation that never used QZ Tray is left alone.
let page = await openPage(); page.keepQzConnected('b1'); await settle();
assert.equal(tray.connects, 0);

// First manual connection and printer choice, then a refresh: back by itself on the same printer.
await page.connectQZ(); page.selectQzPrinter('b1', 'Ticket'); await settle();
reset(); page = await openPage(); page.keepQzConnected('b1'); await settle();
assert.equal(page.PA.status, 'connected'); assert.equal(page.PA.printer, 'Ticket'); assert.equal(tray.connects, 1);

// QZ Tray restarts while the page stays open.
tray.running = false; tray.onClosed(); await settle();
assert.equal(page.PA.status, 'disconnected');
assert.equal(await elapse(), 3000); assert.equal(page.PA.status, 'disconnected');
tray.running = true; assert.equal(await elapse(), 10000);
assert.equal(page.PA.status, 'connected'); assert.equal(page.PA.printer, 'Ticket'); assert.equal(timers.length, 0);

// The browser starts before QZ Tray: attempts are bounded, then resume when the page is used again.
reset(); tray.running = false; page = await openPage(); let stop = page.keepQzConnected('b1'); await settle();
while (timers.length) await elapse();
assert.equal(tray.connects, 7);
tray.running = true; for (const fn of visible) fn(); await settle();
assert.equal(page.PA.status, 'connected');
stop(); assert.equal(visible.size, 0);

// A refusal by the user is never asked again automatically.
for (const refusal of ['denied', 'blocked']) {
  reset(); tray[refusal] = true; page = await openPage(); page.keepQzConnected('b1'); await settle();
  assert.equal(page.PA.status, 'disconnected'); assert.equal(timers.length, 0); assert.equal(tray.connects, 1);
  for (const fn of visible) fn(); await settle(); assert.equal(tray.connects, 1);
}

// Simultaneous callers share one connection and all wait for it.
reset(); page = await openPage();
await Promise.all([page.connectQZ('Ticket'), page.connectQZ('Ticket')]);
assert.equal(tray.connects, 1); assert.equal(page.PA.status, 'connected');

// Leaving the shop or logging out cancels pending attempts.
reset(); tray.running = false; page = await openPage(); stop = page.keepQzConnected('b1'); await settle();
assert.equal(timers.length, 1); stop(); assert.equal(timers.length, 0);

// Phones never try.
reset(); device('Mozilla/5.0 (Linux; Android 14)'); page = await openPage(); page.keepQzConnected('b1'); await settle();
assert.equal(tray.connects, 0);

const app = readFileSync('src/app/App.tsx', 'utf8');
assert.ok(app.includes('return keepQzConnected(activeBoutiqueId);'), 'the application must keep QZ Tray connected');
console.log('QZ Tray automatic reconnection: OK');
