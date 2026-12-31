import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(file, 'utf8');
const keys = read('src/app/utils/formKeys.ts'), modal = read('src/app/components/Modal.tsx'), pos = read('src/app/screens/POSView.tsx');
const invoices = read('src/app/screens/FacturesView.tsx'), clients = read('src/app/screens/ClientsView.tsx'), print = read('src/app/utils/invoice.ts');

assert.match(keys, /event\.key === "Enter" && event\.repeat/, 'a held Enter key must never confirm a sale');
assert.match(modal, /onKeyDownCapture=\{keyboard \? ignoreHeldEnter/, 'keyboard windows must filter the held Enter key');
assert.ok(keys.indexOf('event.preventDefault();\n  const fields') > 0, 'the arrows must not change a quantity or a price');
assert.match(keys, /if \(main\) main\.click\(\);/, 'Enter must validate the window from any field');
assert.match(modal, /event\.key !== "Escape" \|\| event\.repeat/, 'Escape must close one window at a time');
assert.match(pos, /onEscape=\{closeCheckout\}/, 'Escape must keep the articles of the order');

for (const [name, source, title] of [['quick add', pos, 'title={addModal.nom}'], ['express sale', pos, '"Vente express" : "Commande express"} — '], ['order', pos, '"Nouvelle commande"} color'], ['payment', invoices, 'title={`Encaisser ·'], ['client payment', clients, 'title="Versement client"']]) {
  const start = source.indexOf(title);
  assert.ok(start > 0, `${name} window not found`);
  const end = source.indexOf('</Modal>', start), body = source.slice(start, end);
  assert.match(source.slice(start, source.indexOf('\n', start)), /\bkeyboard\b/, `${name} must be usable with the keyboard`);
  assert.match(body, /data-main|<SubmitBtn[^>]*\bmain\b/, `${name} needs a main button`);
}
assert.equal((pos.match(/<button[^\n]*data-product/g) ?? []).length, 3, 'every product list must support the arrows');
assert.match(pos, /onKeyDown=\{onSearchKeys\}/);
assert.match(print, /focused\?\.focus/, 'browser printing must give the focus back to the sale');
console.log('Sale keyboard navigation: OK');
