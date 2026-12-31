import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

// Bundle the real print module and drive it with a fake QZ Tray.
const stubs = {
  name: 'stubs',
  enforce: 'pre',
  resolveId(id) { return id.endsWith('lib/api') ? '\0api' : null; },
  load(id) { return id === '\0api' ? 'export const signQZ = async () => "signature";' : null; },
};
const output = await build({
  configFile: false, logLevel: 'silent', plugins: [stubs],
  build: { ssr: 'src/app/utils/invoice.ts', write: false },
  ssr: { noExternal: true },
});
const code = output.output[0].code;

const storage = new Map();
let browserPrints = 0;
globalThis.localStorage = { getItem: key => storage.get(key) ?? null };
globalThis.document = {
  createElement(tag) { if (tag === 'iframe') browserPrints++; return { style: {} }; },
  body: { appendChild() {}, removeChild() {} },
  head: { appendChild(script) { queueMicrotask(() => script.onerror()); } },
};
globalThis.window = {};
function device(userAgent, maxTouchPoints = 0) { Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints }, configurable: true }); }
device('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10); // touch-screen PC: still a computer

// Each load is a fresh module instance, so the printer state starts clean.
const dir = mkdtempSync(join(tmpdir(), 'tournal-qz-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
let copy = 0;
async function load() {
  const file = join(dir, `invoice-${copy++}.mjs`);
  writeFileSync(file, code);
  return import(pathToFileURL(file).href);
}
function fakeQz({ printers = ['Defaut', 'Ticket'], refuse = false, printError } = {}) {
  const jobs = [];
  return {
    jobs, connects: 0,
    security: { setCertificatePromise() {}, setSignatureAlgorithm() {}, setSignaturePromise() {} },
    websocket: {
      isActive: () => false,
      async connect() { globalThis.window.qz.connects++; if (refuse) throw new Error('connection refused'); },
      setClosedCallbacks() {},
    },
    printers: { find: async () => printers },
    configs: { create: printer => ({ printer }) },
    async print(config, data) { if (printError) throw new Error(printError); jobs.push({ printer: config.printer, html: data[0].data }); },
  };
}
const invoice = { id: 'F-1', client: 'Awa', montant: 1000, acompte: 1000, status: 'payée', date: '31/12/2026', lines: [] };
const boutique = { id: 'b1', nom: 'Boutique', printerName: 'Defaut', clients: [], invoices: [] };

// Straight from the invoices, nothing connected yet: connect, then print on this station's printer.
storage.set('tournal.printer.b1', 'Ticket');
let qz = (window.qz = fakeQz());
let mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'ok');
assert.equal(qz.connects, 1);
assert.equal(qz.jobs.length, 1);
assert.equal(qz.jobs[0].printer, 'Ticket');
assert.match(qz.jobs[0].html, /duplicata/i);

// Already connected: no second connection.
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'ok');
assert.equal(qz.connects, 1);

// Every failure is reported and never opens the browser print dialog.
window.qz = fakeQz({ refuse: true }); mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'fail');
assert.match(mod.PA.lastError, /QZ Tray ne répond pas/);

window.qz = fakeQz({ printers: [] }); mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'fail');
assert.match(mod.PA.lastError, /Aucune imprimante/);

window.qz = fakeQz({ printError: 'paper out' }); mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'fail');
assert.match(mod.PA.lastError, /paper out/);

delete window.qz; mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'fail');
assert.equal(browserPrints, 0);

// Phones and tablets cannot run QZ Tray: they keep the browser print.
for (const [userAgent, touch] of [['Mozilla/5.0 (Linux; Android 14)', 5], ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 5], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5]]) {
  device(userAgent, touch);
  window.qz = fakeQz(); mod = await load();
  const before = browserPrints;
  assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'fallback');
  assert.equal(browserPrints, before + 1);
  assert.equal(window.qz.connects, 0);
}
device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0);
window.qz = fakeQz(); mod = await load();
assert.equal(await mod.printReceipt(invoice, boutique, 'Moussa', true), 'ok');

console.log('Duplicate receipt QZ printing: OK');
