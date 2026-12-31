import { configureQzSecurity } from "./qzSecurity";
import { useState, useEffect } from "react";
import { signQZ } from "../../lib/api";
import type { Invoice, Boutique, Client, CaisseSession } from "../types";
import { lineDispQty, lineDispUnit, lineTotal } from "./inventory";
import { PAYMENT_METHODS, PM_ICON } from "../constants";
import { fmt } from "./formatting";
import { invoicePaidAmount, invoicePaymentEvents } from "./payments";

const GENERATED_DOC_CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; img-src data: blob:; media-src 'none'; object-src 'none'; frame-src 'none'; child-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; font-src data:";

function hardenGeneratedHtml(html: string): string {
  if (/http-equiv=[\"']Content-Security-Policy[\"']/i.test(html)) return html;
  const meta = `<meta http-equiv="Content-Security-Policy" content="${GENERATED_DOC_CSP}"/><meta name="referrer" content="no-referrer"/>`;
  return /<head>/i.test(html) ? html.replace(/<head>/i, `<head>${meta}`) : meta + html;
}

// ─── INVOICE MESSAGE ──────────────────────────────────────────────────────────

export function buildInvoiceMessage(inv: Invoice, boutique: Boutique): string {
  const isReturn = inv.type === "Retour";
  const reste = inv.montant - inv.acompte;
  const lines = inv.lines?.map(l => `  • ${l.nom} × ${lineDispQty(l)} ${lineDispUnit(l)} = ${fmt(lineTotal(l))}`).join("\n") ?? "";
  if (isReturn) {
    const refund=Number(inv.returnRefundAmount ?? invoicePaidAmount(inv));
    const receivable=Number(inv.returnReceivableReduction ?? 0);
    const restored=Number(inv.returnClientCreditAmount ?? inv.returnCreditRestore ?? 0);
    return `*AVOIR DE RETOUR ${inv.id}* — ${boutique.nom}\n` +
      (inv.returnOfInvoiceId ? `↩️ Retour sur facture ${inv.returnOfInvoiceId}\n` : "") +
      `📋 Client: ${inv.client}\n` +
      (lines ? `\n${lines}\n` : "") +
      `\n↩️ Valeur de l'avoir: ${fmt(inv.montant)}\n` +
      (refund>0 ? `💸 Remboursé: ${fmt(refund)}\n` : "") +
      (receivable>0 ? `🧾 Créance annulée: ${fmt(receivable)}\n` : "") +
      (restored>0 ? `🎟️ Avoir client créé: ${fmt(restored)}\n` : "") +
      (refund>0 && inv.paymentMethod ? `💳 Mode de remboursement: ${inv.paymentMethod}\n` : "") +
      `📅 ${inv.date}\nCet avoir atteste du retour de marchandise et de son règlement comptable.`;
  }
  return `*Facture ${inv.id}* — ${boutique.nom}\n📋 Client: ${inv.client}\n` +
    (lines ? `\n${lines}\n` : "") +
    `\n💰 Total: ${fmt(inv.montant)}\n` +
    (inv.acompte > 0 ? `✅ Acompte: ${fmt(inv.acompte)}\n` : "") +
    (reste > 0 ? `⏳ Reste: ${fmt(reste)}\n` : "") +
    `📅 ${inv.date}\nMerci pour votre confiance ! 🙏`;
}

// ─── INVOICE PDF ──────────────────────────────────────────────────────────────

export function buildInvoicePDFHtml(inv: Invoice, boutique: Boutique, clients: Client[]): string {
  const fmtN = (n: number) => new Intl.NumberFormat("fr-FR").format(n);
  const fmtF = (n: number) => fmtN(n) + " F";
  const isReturn = inv.type === "Retour";
  const clientRecord = inv.clientId != null
    ? clients.find(c => c.id === inv.clientId)
    : clients.find(c => c.nom === inv.client);
  const reste = isReturn ? 0 : Math.max(0, inv.montant - inv.acompte);
  const returnRefund = isReturn ? Number(inv.returnRefundAmount ?? invoicePaidAmount(inv)) : 0;
  const returnReceivable = isReturn ? Number(inv.returnReceivableReduction ?? 0) : 0;
  const returnCredit = isReturn ? Number(inv.returnClientCreditAmount ?? inv.returnCreditRestore ?? 0) : 0;
  const lines = inv.lines ?? [];
  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const accent = isReturn ? "#dc2626" : boutique.color;
  const paymentEvents = [...(inv.payments ?? [])].sort((a,b) => a.paidAt.localeCompare(b.paidAt));
  const rawPayments = paymentEvents.length
    ? paymentEvents.map(payment => ({ method:payment.paymentMethod, amount:payment.amount }))
    : inv.paymentSplit?.length
      ? inv.paymentSplit.map(payment => ({ method:payment.method, amount:payment.amount }))
      : inv.paymentMethod && inv.acompte > 0
        ? [{ method:inv.paymentMethod, amount:inv.acompte }]
        : [];
  const paymentByMethod = new Map<string,number>();
  for (const payment of rawPayments) paymentByMethod.set(payment.method, (paymentByMethod.get(payment.method) ?? 0) + payment.amount);
  const paymentRows = [...paymentByMethod.entries()].map(([method, amount]) => ({ method, amount }));
  const lastPayment = paymentEvents.length ? paymentEvents[paymentEvents.length - 1] : undefined;
  const cashier = lastPayment?.operatorName ?? null;
  const parsedPaidAt = lastPayment?.paidAt ? new Date(lastPayment.paidAt) : null;
  const paidAtFormatted = parsedPaidAt && !Number.isNaN(parsedPaidAt.getTime())
    ? parsedPaidAt.toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" })
    : null;

  const statusColor = isReturn ? "#dc2626" : reste <= 0 ? "#16a34a" : inv.acompte > 0 ? "#d97706" : "#dc2626";
  const statusBg    = isReturn ? "#fef2f2" : reste <= 0 ? "#f0fdf4" : inv.acompte > 0 ? "#fffbeb" : "#fef2f2";
  const statusBorder= isReturn ? "#dc2626" : reste <= 0 ? "#16a34a" : inv.acompte > 0 ? "#d97706" : "#dc2626";
  const statusLabel = isReturn ? "AVOIR"   : reste <= 0 ? "PAYÉ"     : inv.acompte > 0 ? "ACOMPTE VERSÉ" : "IMPAYÉ";
  const docLabel    = isReturn ? "Avoir de retour" : "Facture";

  const lineRows = lines.map(l => {
    const qtyDisp = l.sellQty ?? l.qty;
    const unitDisp = l.sellUnit ?? l.unit;
    const total = lineTotal(l);
    return `
      <tr>
        <td class="td-name">${l.nom}</td>
        <td class="td-center">${fmtN(qtyDisp)}</td>
        <td class="td-center">${unitDisp}</td>
        <td class="td-right">${fmtN(l.prixUnit)} F</td>
        <td class="td-right td-bold">${fmtN(total)} F</td>
      </tr>`;
  }).join("");

  const clientType = inv.clientTypeSnapshot ?? inv.clientType ?? clientRecord?.type;
  const clientTypeLabel = clientType === "B2B" ? "Client B2B (Grossiste)"
    : "Client B2C (Particulier)";
  const invoiceBoutiqueNom = inv.boutiqueNomSnapshot ?? boutique.nom;
  const invoiceBoutiqueVille = inv.boutiqueVilleSnapshot ?? boutique.ville;
  const invoiceBoutiqueAdresse = inv.boutiqueAdresseSnapshot ?? boutique.adresse;
  const invoiceBoutiqueTel = inv.boutiqueTelSnapshot ?? boutique.tel;
  const invoiceBoutiqueEmail = inv.boutiqueEmailSnapshot ?? boutique.email;
  const invoiceBoutiqueLogo = /^data:image\/(?:png|jpeg|webp);base64,/i.test(boutique.logo ?? "") ? boutique.logo : null;
  const invoiceClientAdresse = inv.clientAdresseSnapshot ?? clientRecord?.adresse;
  const invoiceClientEmail = inv.clientEmailSnapshot ?? clientRecord?.email;
  const invoiceClientVille = inv.clientVilleSnapshot ?? clientRecord?.ville;

  const parsedInvoiceDate = inv.dateRaw ? new Date(inv.dateRaw) : null;
  const dateFormatted = parsedInvoiceDate && !Number.isNaN(parsedInvoiceDate.getTime())
    ? parsedInvoiceDate.toLocaleDateString("fr-FR", { day:"2-digit", month:"long", year:"numeric" })
    : inv.date;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8"/>
<title>${docLabel} ${inv.id} — ${invoiceBoutiqueNom}</title>
<style>
  @page { size: A4; margin: 14mm 16mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 9.5pt; color: #1a1a1a; background: #fff; line-height: 1.5; }
  .page { width: 100%; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 8mm; border-bottom: 2px solid ${accent}; margin-bottom: 8mm; }
  .brand { display: flex; align-items: center; gap: 4mm; }
  .brand-logo { display: block; width: 21mm; height: 21mm; object-fit: contain; flex: 0 0 auto; }
  .brand-name { font-size: 18pt; font-weight: 900; color: ${accent}; letter-spacing: -0.5px; }
  .brand-meta { font-size: 8pt; color: #555; margin-top: 3px; line-height: 1.6; }
  .inv-meta { text-align: right; }
  .inv-id { font-size: 16pt; font-weight: 900; color: #1a1a1a; letter-spacing: 0.5px; }
  .inv-label { font-size: 7.5pt; font-weight: 700; color: #888; letter-spacing: 1px; text-transform: uppercase; }
  .inv-date { font-size: 8.5pt; color: #444; margin-top: 4px; }
  .status-badge { display: inline-block; font-size: 8pt; font-weight: 900; letter-spacing: 1.5px; padding: 3px 10px; border-radius: 4px; background: ${statusBg}; color: ${statusColor}; border: 1px solid ${statusBorder}; margin-top: 6px; }
  .parties { display: flex; gap: 12mm; margin-bottom: 8mm; }
  .party { flex: 1; }
  .party-label { font-size: 7pt; font-weight: 900; letter-spacing: 1.5px; color: #888; text-transform: uppercase; margin-bottom: 4px; border-bottom: 1px solid #e5e5e5; padding-bottom: 3px; }
  .party-name { font-size: 11pt; font-weight: 800; color: #1a1a1a; margin-bottom: 3px; }
  .party-detail { font-size: 8pt; color: #555; line-height: 1.6; }
  .party-type { display: inline-block; font-size: 7pt; font-weight: 700; color: #888; background: #f3f4f6; border-radius: 3px; padding: 1px 6px; margin-bottom: 3px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 6mm; }
  thead tr { background: #1a1a1a; color: #fff; }
  thead th { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.8px; text-transform: uppercase; padding: 5px 8px; text-align: left; }
  thead th.th-right { text-align: right; }
  thead th.th-center { text-align: center; }
  tbody tr:nth-child(even) { background: #fafafa; }
  tbody tr { border-bottom: 1px solid #eeeeee; }
  .td-name { padding: 6px 8px; font-size: 9pt; font-weight: 500; }
  .td-center { padding: 6px 8px; text-align: center; font-size: 9pt; color: #333; }
  .td-right { padding: 6px 8px; text-align: right; font-size: 9pt; color: #333; }
  .td-bold { font-weight: 700; color: #1a1a1a !important; }
  .totals-block { display: flex; justify-content: flex-end; margin-bottom: 8mm; }
  .totals-inner { width: 72mm; }
  .totals-row { display: flex; justify-content: space-between; padding: 3px 0; font-size: 9pt; color: #555; border-bottom: 1px solid #f0f0f0; }
  .totals-row:last-child { border-bottom: none; }
  .totals-total { display: flex; justify-content: space-between; padding: 6px 10px; margin-top: 4px; background: ${accent}10; border-radius: 4px; border-left: 3px solid ${accent}; }
  .totals-total-label { font-size: 10pt; font-weight: 900; color: #1a1a1a; }
  .totals-total-value { font-size: 11pt; font-weight: 900; color: ${accent}; }
  .totals-reste { display: flex; justify-content: space-between; padding: 5px 10px; margin-top: 4px; background: ${statusBg}; border-radius: 4px; border-left: 3px solid ${statusColor}; }
  .totals-reste-label { font-size: 9pt; font-weight: 700; color: ${statusColor}; }
  .totals-reste-value { font-size: 10pt; font-weight: 900; color: ${statusColor}; }
  .payment-block { margin: 0 0 8mm auto; width: 86mm; border: 1px solid #e5e7eb; border-radius: 6px; padding: 4mm; }
  .payment-title { font-size: 7pt; font-weight: 900; letter-spacing: 1.4px; color: #777; text-transform: uppercase; margin-bottom: 3px; }
  .payment-row { display: flex; justify-content: space-between; gap: 8mm; padding: 2px 0; font-size: 8.5pt; border-bottom: 1px solid #f2f2f2; }
  .payment-row:last-child { border-bottom: 0; }
  .payment-meta { margin-top: 3mm; padding-top: 2.5mm; border-top: 1px dashed #d1d5db; font-size: 7.8pt; color: #555; line-height: 1.7; }
  .footer { margin-top: 10mm; padding-top: 6mm; border-top: 1px solid #e0e0e0; display: flex; justify-content: space-between; align-items: flex-end; }
  .footer-note { font-size: 7.5pt; color: #888; max-width: 110mm; line-height: 1.6; }
  .footer-thanks { font-size: 8pt; font-weight: 700; color: ${accent}; }
  @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <div class="brand">
      ${invoiceBoutiqueLogo ? `<img class="brand-logo" src="${invoiceBoutiqueLogo}" alt=""/>` : ""}
      <div>
        <div class="brand-name">${invoiceBoutiqueNom}</div>
        <div class="brand-meta">
          ${invoiceBoutiqueAdresse ? invoiceBoutiqueAdresse + "<br/>" : ""}
          ${invoiceBoutiqueTel ? "Tél : " + invoiceBoutiqueTel + "<br/>" : ""}
          ${invoiceBoutiqueEmail ? invoiceBoutiqueEmail : ""}
        </div>
      </div>
    </div>
    <div class="inv-meta">
      <div class="inv-label">${docLabel}</div>
      <div class="inv-id">${inv.id}</div>
      <div class="inv-date">${dateFormatted}</div>
      <div><span class="status-badge">${statusLabel}</span></div>
    </div>
  </div>
  ${isReturn && inv.returnOfInvoiceId ? `<div style="margin:-3mm 0 5mm;text-align:right;font-size:8.5pt;font-weight:700;color:#555">Retour sur facture ${inv.returnOfInvoiceId}</div>` : ""}
  ${isReturn ? `<div style="text-align:center;margin:0 0 6mm;padding:4px 0;border:2px solid #dc2626;border-radius:4px;color:#dc2626;font-weight:900;letter-spacing:2px;font-size:11pt;">AVOIR DE RETOUR / AVOIR</div>` : ""}
  <div class="parties">
    <div class="party">
      <div class="party-label">Émetteur</div>
      <div class="party-name">${invoiceBoutiqueNom}</div>
      <div class="party-detail">
        ${invoiceBoutiqueAdresse ?? ""}<br/>
        ${invoiceBoutiqueVille ?? ""}<br/>
        ${invoiceBoutiqueTel ? "Tél : " + invoiceBoutiqueTel : ""}<br/>
        ${invoiceBoutiqueEmail ?? ""}
      </div>
    </div>
    <div class="party">
      <div class="party-label">Destinataire</div>
      <span class="party-type">${clientTypeLabel}</span>
      <div class="party-name">${inv.client}</div>
      <div class="party-detail">
        ${inv.clientTel ? "Tél : " + inv.clientTel : ""}<br/>
        ${invoiceClientAdresse ?? ""}<br/>
        ${invoiceClientVille ?? ""}<br/>
        ${invoiceClientEmail ?? ""}
      </div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:42%">Désignation</th>
        <th class="th-center" style="width:13%">Qté</th>
        <th class="th-center" style="width:13%">Unité</th>
        <th class="th-right" style="width:16%">Prix unit.</th>
        <th class="th-right" style="width:16%">Total</th>
      </tr>
    </thead>
    <tbody>
      ${lineRows}
    </tbody>
  </table>
  <div class="totals-block">
    <div class="totals-inner">
      ${lines.length > 1 ? `<div class="totals-row"><span>Sous-total</span><span>${fmtF(subtotal)}</span></div>` : ""}
      <div class="totals-total">
        <span class="totals-total-label">${isReturn ? "Valeur de l'avoir" : "Total facture"}</span>
        <span class="totals-total-value">${isReturn ? "- " : ""}${fmtF(inv.montant)}</span>
      </div>
      ${!isReturn && inv.acompte > 0 ? `<div class="totals-row" style="margin-top:4px;"><span>Total encaissé</span><span>${fmtF(inv.acompte)}</span></div>` : ""}
      ${isReturn && returnRefund>0 ? `<div class="totals-row" style="margin-top:4px;"><span>Remboursé</span><span>${fmtF(returnRefund)}</span></div>` : ""}
      ${isReturn && returnReceivable>0 ? `<div class="totals-row"><span>Créance annulée</span><span>${fmtF(returnReceivable)}</span></div>` : ""}
      ${isReturn && returnCredit>0 ? `<div class="totals-row"><span>Avoir client créé</span><span>${fmtF(returnCredit)}</span></div>` : ""}
      ${reste > 0 && inv.acompte > 0 ? `<div class="totals-reste"><span class="totals-reste-label">Reste dû</span><span class="totals-reste-value">${fmtF(reste)}</span></div>` : ""}
      ${reste > 0 && inv.acompte === 0 ? `<div class="totals-reste"><span class="totals-reste-label">Montant impayé</span><span class="totals-reste-value">${fmtF(reste)}</span></div>` : ""}
    </div>
  </div>
  ${(paymentRows.length > 0 || inv.operatorNom || cashier || paidAtFormatted) ? `
  <div class="payment-block">
    ${paymentRows.length > 0 ? `
      <div class="payment-title">${isReturn ? "Remboursement effectué" : paymentRows.length > 1 ? "Modes de paiement" : "Mode de paiement"}</div>
      ${paymentRows.map(payment => `<div class="payment-row"><span>${payment.method}</span><strong>${fmtF(payment.amount)}</strong></div>`).join("")}
    ` : ""}
    <div class="payment-meta">
      ${inv.operatorNom ? `<div><strong>Vendeur :</strong> ${inv.operatorNom}</div>` : ""}
      ${cashier ? `<div><strong>Caissier :</strong> ${cashier}</div>` : ""}
      ${paidAtFormatted ? `<div><strong>Dernier encaissement :</strong> ${paidAtFormatted}</div>` : ""}
    </div>
  </div>` : ""}
  <div class="footer">
    <div class="footer-note">
      Document régénéré depuis les données de la facture ${inv.id} — ${new Date().toLocaleDateString("fr-FR", { day:"2-digit", month:"long", year:"numeric" })}.<br/>
      ${isReturn ? "Ce document atteste du retour et de son règlement : remboursement, annulation de créance et/ou restauration d'avoir client selon le cas. Conservez-le pour vos archives." : "Ce document tient lieu de facture. Conservez-le pour vos archives."}
    </div>
    <div class="footer-thanks">Merci pour votre confiance.</div>
  </div>
</div>
</body>
</html>`;
}

export async function generateInvoicePDFBlob(inv: Invoice, boutique: Boutique, clients: Client[]): Promise<Blob> {
  const [{ jsPDF }, html2canvasModule] = await Promise.all([
    import("jspdf"),
    import("html2canvas"),
  ]);
  const html2canvas = html2canvasModule.default;
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;visibility:hidden;pointer-events:none;";
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) throw new Error("Préparation PDF impossible");
    doc.open();
    doc.write(hardenGeneratedHtml(buildInvoicePDFHtml(inv, boutique, clients)));
    doc.close();
    await new Promise(resolve => setTimeout(resolve, 120));
    await Promise.all(Array.from(doc.images).map((image) => image.complete
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
        const timeout = window.setTimeout(resolve, 1000);
        const settle = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        image.addEventListener("load", settle, { once:true });
        image.addEventListener("error", settle, { once:true });
      })));
    if (doc.fonts?.ready) await doc.fonts.ready;
    doc.body.style.width = "794px";
    doc.body.style.minHeight = "1123px";
    doc.body.style.padding = "53px 60px";
    doc.body.style.background = "#fff";

    const canvas = await html2canvas(doc.body, {
      scale: 1.5,
      useCORS: true,
      backgroundColor: "#ffffff",
      logging: false,
    });
    const pdf = new jsPDF({ orientation:"portrait", unit:"mm", format:"a4", compress:true });
    const pageWidth = 210;
    const pageHeight = 297;
    const imgHeight = canvas.height * pageWidth / canvas.width;
    const image = canvas.toDataURL("image/jpeg", 0.9);
    let position = 0;
    let remaining = imgHeight;
    pdf.addImage(image, "JPEG", 0, position, pageWidth, imgHeight, undefined, "FAST");
    remaining -= pageHeight;
    while (remaining > 0) {
      position -= pageHeight;
      pdf.addPage();
      pdf.addImage(image, "JPEG", 0, position, pageWidth, imgHeight, undefined, "FAST");
      remaining -= pageHeight;
    }
    return pdf.output("blob");
  } finally {
    iframe.remove();
  }
}

export type PaymentReceiptData = {
  id:number|string;
  invoiceId?:string;
  amount:number;
  paymentMethod:string;
  paidAt:string;
  operatorName:string;
  kind?:"invoice_payment"|"client_advance";
};

export function buildPaymentReceiptHtml(payment: PaymentReceiptData, inv: Invoice|null, client: Client, boutique: Boutique): string {
  const e=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]??c));
  const n=(v:number)=>new Intl.NumberFormat("fr-FR").format(v);
  const d=new Date(payment.paidAt);
  const paid=Number.isNaN(d.getTime())?payment.paidAt:d.toLocaleString("fr-FR",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
  const remaining=inv?Math.max(0,inv.montant-invoicePaidAmount(inv)):null;
  const accent=boutique.color||"#111827";
  const reference=inv?inv.id:`AVANCE-${payment.id}`;
  const nature=inv?"Versement affecté à une facture":"Versement client non affecté à une facture";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"/><title>Justificatif de versement ${e(reference)}</title><style>@page{size:A5;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#111827;background:#fff;margin:0}.wrap{max-width:620px;margin:auto}.head{border-bottom:2px solid ${accent};padding-bottom:18px}.brand{font-size:22px;font-weight:900;color:${accent}}.muted{font-size:12px;color:#6b7280}.title{font-size:18px;font-weight:900;margin-top:20px}.card{margin-top:16px;border:1px solid #e5e7eb;border-radius:14px;padding:16px}.row{display:flex;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px solid #f3f4f6}.row:last-child{border:0}.label{font-size:12px;color:#6b7280}.value{font-weight:800;text-align:right}.amount{font-size:27px;font-weight:900;color:#16a34a;margin-top:4px}.foot{font-size:11px;color:#6b7280;border-top:1px solid #e5e7eb;margin-top:24px;padding-top:14px}</style></head><body><div class="wrap"><div class="head"><div class="brand">${e(boutique.nom)}</div><div class="muted">${e(boutique.ville)}${boutique.tel?` · ${e(boutique.tel)}`:""}</div><div class="title">Justificatif de versement</div></div><div class="card"><div class="row"><span class="label">Client</span><span class="value">${e(client.nom)}</span></div><div class="row"><span class="label">Nature</span><span class="value">${e(nature)}</span></div>${inv?`<div class="row"><span class="label">Facture</span><span class="value">${e(inv.id)}</span></div>`:""}<div class="row"><span class="label">Date</span><span class="value">${e(paid)}</span></div><div class="row"><span class="label">Mode de paiement</span><span class="value">${e(payment.paymentMethod)}</span></div><div class="row"><span class="label">Enregistré par</span><span class="value">${e(payment.operatorName)}</span></div></div><div class="card"><div class="label">Montant versé</div><div class="amount">${n(payment.amount)} F</div>${remaining!==null?`<div class="row"><span class="label">Reste dû sur la facture</span><span class="value">${n(remaining)} F</span></div>`:""}</div><div class="foot">Ce document atteste de l'enregistrement du versement dans Tournal. Référence : ${e(reference)} / versement ${e(payment.id)}.</div></div></body></html>`;
}

export function openPaymentReceiptPreview(payment: PaymentReceiptData, inv: Invoice|null, client: Client, boutique: Boutique) {
  const w=window.open("","_blank","width=620,height=760");
  if(!w)return;
  w.document.open();
  w.document.write(hardenGeneratedHtml(buildPaymentReceiptHtml(payment,inv,client,boutique)));
  w.document.close();
  w.focus();
}

export async function generatePaymentReceiptPDFBlob(payment: PaymentReceiptData, inv: Invoice|null, client: Client, boutique: Boutique): Promise<Blob> {
  const [{jsPDF},m]=await Promise.all([import("jspdf"),import("html2canvas")]);
  const html2canvas=m.default;
  const frame=document.createElement("iframe");
  frame.style.cssText="position:fixed;left:-10000px;top:0;width:620px;height:880px;border:0;visibility:hidden";
  document.body.appendChild(frame);
  try{
    const doc=frame.contentDocument??frame.contentWindow?.document;
    if(!doc)throw new Error("Préparation du justificatif impossible");
    doc.open();doc.write(hardenGeneratedHtml(buildPaymentReceiptHtml(payment,inv,client,boutique)));doc.close();
    await new Promise(r=>setTimeout(r,100));
    if(doc.fonts?.ready)await doc.fonts.ready;
    doc.body.style.width="620px";doc.body.style.padding="36px";doc.body.style.background="#fff";
    const canvas=await html2canvas(doc.body,{scale:1.5,useCORS:true,backgroundColor:"#fff",logging:false});
    const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a5",compress:true});
    const w=148,h=canvas.height*w/canvas.width;
    pdf.addImage(canvas.toDataURL("image/jpeg",0.9),"JPEG",0,0,w,h,undefined,"FAST");
    return pdf.output("blob");
  }finally{frame.remove();}
}

export function openInvoicePDF(inv: Invoice, boutique: Boutique, clients: Client[]) {
  const html = buildInvoicePDFHtml(inv, boutique, clients);
  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) return;
  w.document.open();
  w.document.write(hardenGeneratedHtml(html));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 500);
}

export function openOrderDocument(inv: Invoice, boutique: Boutique, clients: Client[]) {
  const base = buildInvoicePDFHtml(inv, boutique, clients);
  const html = base
    .replace(`<title>Facture ${inv.id}`, `<title>Bon de commande ${inv.id}`)
    .replace('<div class="inv-label">Facture</div>', '<div class="inv-label">Bon de commande</div>');
  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) return;
  w.document.open();
  w.document.write(hardenGeneratedHtml(html));
  w.document.close();
  w.focus();
}

export function openReceiptPreview(inv: Invoice, boutique: Boutique, fallbackOperator?: string) {
  const w = window.open("", "_blank", "width=480,height=760");
  if (!w) return;
  w.document.open();
  w.document.write(hardenGeneratedHtml(buildReceiptHtml(inv, boutique, fallbackOperator, true)));
  w.document.close();
  w.focus();
}

// ─── SILENT PRINT ─────────────────────────────────────────────────────────────

export function silentPrint(html: string) {
  const iframe = document.createElement("iframe");
  iframe.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;";
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc) { document.body.removeChild(iframe); return; }
  doc.open(); doc.write(hardenGeneratedHtml(html)); doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => { try { document.body.removeChild(iframe); } catch {} }, 3000);
  }, 350);
}

// ─── QZ TRAY PRINT AGENT ─────────────────────────────────────────────────────

export const PA: {
  status: "idle"|"loading"|"connected"|"disconnected";
  qz: any; printers: string[]; printer: string; lastError: string|null;
  unreachable: boolean; listeners: Set<()=>void>;
} = { status:"idle", qz:null, printers:[], printer:"", lastError:null, unreachable:false, listeners: new Set() };

export function onPAChange(cb: ()=>void) { PA.listeners.add(cb); return () => { PA.listeners.delete(cb); }; }
export function notifyPA() { PA.listeners.forEach(cb=>cb()); }

export function usePAStatus() {
  const [, tick] = useState(0);
  useEffect(()=>{ const unsub = onPAChange(()=>tick(t=>t+1)); return unsub; }, []);
  return PA;
}

function qzErrorMessage(error: unknown) {
  const message = (error instanceof Error ? error.message : String(error || "")).replace(/\s+/g, " ").trim();
  if (!message || message === "load failed") return "Le module QZ Tray n’a pas pu être chargé. Réessayez dans quelques instants.";
  if (/connection|websocket|refused|closed|failed to connect/i.test(message)) {
    return "QZ Tray ne répond pas. Vérifiez qu’il est lancé sur ce poste, puis réessayez.";
  }
  return message.slice(0, 240);
}

// The printer belongs to the workstation, so its choice stays in this browser.
const QZ_STATION_KEY = "tournal.qz.enabled";

export function savedPrinter(boutiqueId: string): string {
  try { return localStorage.getItem(`tournal.printer.${boutiqueId}`) ?? ""; } catch { return ""; }
}

export function selectQzPrinter(boutiqueId: string, name: string) {
  PA.printer = name;
  try { localStorage.setItem(`tournal.printer.${boutiqueId}`, name); } catch {}
  notifyPA();
}

// QZ Tray only exists on computers. iPadOS reports itself as a Mac with a touch screen.
function isPhoneOrTablet() {
  const { userAgent = "", maxTouchPoints = 0 } = navigator;
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}

function usesQz(boutiqueId: string) {
  if (isPhoneOrTablet()) return false;
  try { return localStorage.getItem(QZ_STATION_KEY) === "1" || !!savedPrinter(boutiqueId); } catch { return false; }
}

let connecting: Promise<void> | null = null;

export function connectQZ(preferredPrinter?: string): Promise<void> {
  if (PA.status === "connected") return Promise.resolve();
  // Callers arriving during a connection wait for it instead of failing.
  connecting ??= openQZ(preferredPrinter).finally(() => { connecting = null; });
  return connecting;
}

async function openQZ(preferredPrinter?: string): Promise<void> {
  PA.status = "loading"; PA.lastError = null; PA.unreachable = false; notifyPA();
  try {
    if (!(window as any).qz) {
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/qz-tray@2.2.4/qz-tray.js";
        s.onload = ()=>resolve();
        s.onerror = ()=>reject(new Error("load failed"));
        document.head.appendChild(s);
      }).catch(error => { PA.unreachable = true; throw error; });
    }
    const qz = (window as any).qz;
    if (!qz) throw new Error("qz unavailable");
    configureQzSecurity(qz, signQZ);
    if (!qz.websocket.isActive()) {
      await qz.websocket.connect({
        host:"localhost",
        // The application is served over HTTPS.  Use QZ Tray's WSS endpoint
        // first; forcing ws:// here is blocked by modern browsers as mixed
        // content even when QZ Tray is correctly installed.
        port:{ secure:[8181,8282,8383,8484] },
        usingSecure: true, keepAlive: 60, retries: 2,
      }).catch((error: unknown) => {
        // "Block" in the QZ Tray dialog is an answer, not an outage.
        PA.unreachable = !/blocked|denied/i.test(error instanceof Error ? error.message : String(error));
        throw error;
      });
    }
    qz.websocket.setClosedCallbacks(()=>{
      PA.status="disconnected"; PA.qz=null; PA.printers=[]; PA.unreachable = true;
      PA.lastError = "La connexion à QZ Tray a été fermée.";
      notifyPA();
    });
    const found = await qz.printers.find();
    PA.printers = Array.isArray(found) ? found : (found ? [found] : []);
    if (preferredPrinter && PA.printers.includes(preferredPrinter)) PA.printer = preferredPrinter;
    else if (!PA.printer && PA.printers.length > 0) PA.printer = PA.printers[0];
    // Ready only once the printers are known, so a print never starts without one.
    PA.qz = qz; PA.status = "connected";
    try { localStorage.setItem(QZ_STATION_KEY, "1"); } catch {}
    notifyPA();
  } catch (error) {
    PA.status = "disconnected"; PA.qz = null; PA.printers = [];
    PA.lastError = qzErrorMessage(error);
    notifyPA();
  }
}

const QZ_RETRY_SECONDS = [3, 10, 30, 60, 60, 60];

/**
 * Keeps QZ Tray connected on a workstation that already uses it: after a page
 * refresh, a browser restart, or QZ Tray itself restarting. Only an unreachable
 * QZ Tray is retried; a request the user refused is never asked again.
 */
export function keepQzConnected(boutiqueId: string): () => void {
  if (!usesQz(boutiqueId)) {
    // A first manual connection turns this workstation on without a reload.
    let stop = () => {};
    const unsubscribe = onPAChange(() => {
      if (PA.status !== "connected") return;
      unsubscribe();
      if (usesQz(boutiqueId)) stop = keepQzConnected(boutiqueId);
    });
    return () => { unsubscribe(); stop(); };
  }
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  const connect = () => { cancel(); void connectQZ(savedPrinter(boutiqueId) || undefined); };
  const unsubscribe = onPAChange(() => {
    if (PA.status === "connected") { attempt = 0; cancel(); return; }
    if (PA.status !== "disconnected" || !PA.unreachable || timer || attempt >= QZ_RETRY_SECONDS.length) return;
    timer = setTimeout(connect, QZ_RETRY_SECONDS[attempt++] * 1000);
  });
  // Coming back to the page restarts the attempts once they are exhausted.
  const onVisible = () => {
    if (document.visibilityState !== "visible" || PA.status !== "disconnected" || !PA.unreachable) return;
    attempt = 0; connect();
  };
  document.addEventListener("visibilitychange", onVisible);
  const preferred = savedPrinter(boutiqueId);
  if (PA.status === "connected") {
    if (PA.printers.includes(preferred)) { PA.printer = preferred; notifyPA(); }
  } else connect();
  return () => { cancel(); unsubscribe(); document.removeEventListener("visibilitychange", onVisible); };
}

export async function agentPrint(
  html: string,
  printer?: string,
  allowBrowserFallback = true,
): Promise<"ok"|"fail"|"fallback"> {
  const target = printer || PA.printer;
  if (PA.status === "connected" && PA.qz && target) {
    try {
      const cfg = PA.qz.configs.create(target, { size:{width:72,height:null}, units:"mm", copies:1 });
      await PA.qz.print(cfg, [{ type:"pixel", format:"html", flavor:"plain", data:html }]);
      return "ok";
    } catch (error) {
      PA.lastError = qzErrorMessage(error);
      notifyPA();
      return "fail";
    }
  }
  if (!allowBrowserFallback) {
    PA.lastError = PA.status !== "connected"
      ? PA.lastError || "QZ Tray n’est pas connecté. Connectez QZ Tray avant de réimprimer ce ticket."
      : "Aucune imprimante QZ Tray n’est sélectionnée.";
    notifyPA();
    return "fail";
  }
  silentPrint(html);
  return "fallback";
}

// ─── RECEIPT HTML ─────────────────────────────────────────────────────────────

export function buildReceiptHtml(inv: Invoice, boutique: Boutique, fallbackOperator?: string, isDuplicate?: boolean): string {
  const isReturn = inv.type === "Retour";
  const reste = isReturn ? 0 : Math.max(0, inv.montant - inv.acompte);
  const returnRefund = isReturn ? Number(inv.returnRefundAmount ?? invoicePaidAmount(inv)) : 0;
  const returnReceivable = isReturn ? Number(inv.returnReceivableReduction ?? 0) : 0;
  const returnCredit = isReturn ? Number(inv.returnClientCreditAmount ?? inv.returnCreditRestore ?? 0) : 0;
  const lines = inv.lines ?? [];
  const paymentEvents = [...(inv.payments ?? [])].sort((a,b) => a.paidAt.localeCompare(b.paidAt));
  const lastPayment = paymentEvents.length ? paymentEvents[paymentEvents.length - 1] : undefined;
  const seller = inv.operatorNom ?? "—";
  const cashier = lastPayment?.operatorName ?? fallbackOperator ?? seller;
  const parsedSaleDate = inv.dateRaw ? new Date(inv.dateRaw) : null;
  const saleDateLabel = parsedSaleDate && !Number.isNaN(parsedSaleDate.getTime())
    ? parsedSaleDate.toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" })
    : inv.date;
  const parsedPaidAt = lastPayment?.paidAt ? new Date(lastPayment.paidAt) : null;
  const paidDateLabel = parsedPaidAt && !Number.isNaN(parsedPaidAt.getTime())
    ? parsedPaidAt.toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" })
    : null;
  const printedLabel = new Date().toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" });
  const paymentRows = paymentEvents.length
    ? paymentEvents.map(payment => ({ method:payment.paymentMethod, amount:payment.amount }))
    : inv.paymentSplit?.length
      ? inv.paymentSplit.map(payment => ({ method:payment.method, amount:payment.amount }))
      : inv.paymentMethod && inv.acompte > 0
        ? [{ method:inv.paymentMethod, amount:inv.acompte }]
        : [];
  const COL = 32;
  function pad(left: string, right: string, total = COL): string {
    const space = total - left.length - right.length;
    return left + (space > 0 ? " ".repeat(space) : " ") + right;
  }
  function fnum(n: number): string { return n.toLocaleString("fr-FR"); }

  const html = `<!DOCTYPE html>
<html><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width"/>
<title>${isReturn ? "Avoir de retour" : "Ticket"} ${inv.id}</title>
<style>
  @page { size: 80mm auto; margin: 4mm 4mm 8mm 4mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; color: #000 !important; }
  html, body { width: 72mm; font-family: 'Courier New', Courier, monospace; font-size: 9pt; line-height: 1.45; color: #000; background: #fff; font-weight: 700; }
  .center { text-align: center; }
  .right  { text-align: right; }
  .bold   { font-weight: 700; }
  .big    { font-size: 13pt; letter-spacing: 1.5px; }
  .small  { font-size: 7.5pt; color: #000; }
  .sep-solid { border-top: 1px solid #000; margin: 3mm 0; }
  .sep-dash  { border-top: 1px dashed #000; margin: 2.5mm 0; }
  pre { font-family: inherit; font-size: inherit; white-space: pre-wrap; word-break: break-all; }
  .row { display: flex; justify-content: space-between; margin: 0.8mm 0; }
  .row .label { flex: 1; }
  .row .value { font-weight: 700; text-align: right; padding-left: 2mm; }
  .total-block { margin: 2mm 0; padding: 1.5mm 0; border-top: 2px solid #000; border-bottom: 2px solid #000; }
  .total-block .row .value { font-size: 11pt; }
  .status { display: inline-block; border: 1px solid currentColor; border-radius: 2mm; padding: 0.5mm 2mm; font-size: 8pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; }
  .footer { font-size: 7.5pt; color: #000; text-align: center; margin-top: 3mm; }
</style>
</head><body>
<div class="center">
  <div class="bold big">${boutique.nom.toUpperCase()}</div>
  <div class="small">${boutique.ville}</div>
  ${boutique.adresse ? `<div class="small">${boutique.adresse}</div>` : ""}
  ${boutique.tel ? `<div class="small">Tél : ${boutique.tel}</div>` : ""}
  ${boutique.email ? `<div class="small">${boutique.email}</div>` : ""}
  ${isReturn ? `<div class="bold big" style="margin-top:2mm;border:2px solid #000;padding:1mm 2mm;">AVOIR DE RETOUR</div>` : ""}
  ${isDuplicate ? `<div class="bold" style="margin-top:2mm;border:2px solid #000;padding:1mm 2mm;letter-spacing:2px;">DUPLICATA</div>` : ""}
</div>
<div class="sep-solid"></div>
<div class="row"><span class="label">N°</span><span class="value">${inv.id}</span></div>
<div class="row"><span class="label">${isReturn ? "Retour" : "Commande"}</span><span class="value">${saleDateLabel}</span></div>
${isReturn && inv.returnOfInvoiceId ? `<div class="row"><span class="label">Facture source</span><span class="value">${inv.returnOfInvoiceId}</span></div>` : ""}
${paidDateLabel ? `<div class="row"><span class="label">Encaissement</span><span class="value">${paidDateLabel}</span></div>` : ""}
${isDuplicate ? `<div class="row"><span class="label">Réimpression</span><span class="value">${printedLabel}</span></div>` : ""}
<div class="row"><span class="label">Client</span><span class="value">${inv.client}${inv.clientTel ? " · " + inv.clientTel : ""}</span></div>
<div class="row"><span class="label">Vendeur</span><span class="value">${seller}</span></div>
${!isReturn && inv.acompte > 0 ? `<div class="row"><span class="label">Caissier</span><span class="value">${cashier}</span></div>` : ""}
<div class="sep-dash"></div>
${lines.length > 0 ? `
<div class="bold small" style="margin-bottom:1.5mm;">DÉSIGNATION&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;QTÉ&nbsp;&nbsp;&nbsp;&nbsp;TOTAL</div>
<div class="sep-dash"></div>
${lines.map(l => `
  <div style="margin:1.5mm 0;">
    <div class="bold" style="font-size:9pt;">${l.nom}</div>
    <div class="row small" style="margin-top:0.5mm;">
      <span>${fnum(lineDispQty(l))}&nbsp;${lineDispUnit(l)}&nbsp;×&nbsp;${fnum(l.prixUnit)}&nbsp;F</span>
      <span class="bold" style="color:#000;">${fnum(lineTotal(l))}&nbsp;F</span>
    </div>
  </div>`).join("")}
<div class="sep-dash"></div>
` : ""}
<div class="total-block">
  <div class="row">
    <span class="label bold">${isReturn ? "VALEUR DE L'AVOIR" : "TOTAL"}</span>
    <span class="value">${isReturn ? "- " : ""}${fnum(inv.montant)}&nbsp;F CFA</span>
  </div>
</div>
<div style="margin:2mm 0;">
  ${isReturn ? `
  ${returnRefund>0?`<div class="row"><span class="label">Remboursé</span><span class="value">${fnum(returnRefund)}&nbsp;F</span></div>`:""}
  ${returnReceivable>0?`<div class="row"><span class="label">Créance annulée</span><span class="value">${fnum(returnReceivable)}&nbsp;F</span></div>`:""}
  ${returnCredit>0?`<div class="row"><span class="label">Avoir client créé</span><span class="value">${fnum(returnCredit)}&nbsp;F</span></div>`:""}
  ${returnRefund>0&&inv.paymentMethod ? `<div class="row"><span class="label">Mode de remboursement</span><span class="value">${inv.paymentMethod}</span></div>` : ""}
  <div style="text-align:right;margin-top:1.5mm;"><span class="status">AVOIR</span></div>
  ` : `
  <div class="row">
    <span class="label">Total facture</span>
    <span class="value">${fnum(inv.montant)}&nbsp;F</span>
  </div>
  <div class="row">
    <span class="label">Total encaissé</span>
    <span class="value">${fnum(inv.acompte)}&nbsp;F</span>
  </div>
  <div class="row">
    <span class="label">Reste à payer</span>
    <span class="value">${fnum(reste)}&nbsp;F</span>
  </div>
  ${paymentRows.length > 0 ? `
  <div class="sep-dash"></div>
  <div class="bold small" style="margin-bottom:1mm;">PAIEMENTS</div>
  ${paymentRows.map(payment => `<div class="row"><span class="label">${payment.method}</span><span class="value">${fnum(payment.amount)}&nbsp;F</span></div>`).join("")}
  ` : ""}
  <div style="text-align:right;margin-top:1.5mm;">
    <span class="status">${inv.status.toUpperCase()}</span>
  </div>
  `}
</div>
<div class="sep-solid"></div>
<div class="footer">
  <div>Merci pour votre confiance !</div>
  <div style="margin-top:1mm;">Imprimé via Tournal</div>
</div>
</body></html>`;
  return html;
}

export async function printReceipt(
  inv: Invoice,
  boutique: Boutique,
  fallbackOperator?: string,
  isDuplicate?: boolean,
): Promise<"ok"|"fail"|"fallback"> {
  const html = buildReceiptHtml(inv, boutique, fallbackOperator, isDuplicate);
  if (isPhoneOrTablet()) {
    silentPrint(html);
    return "fallback";
  }
  const preferred = savedPrinter(boutique.id);
  if (PA.status !== "connected") await connectQZ(preferred || undefined);
  // On a computer, receipt duplicates must never open the browser print dialog.
  // Keep the browser fallback disabled here without changing other print flows.
  const printer = PA.printers.includes(preferred) ? preferred : undefined;
  return agentPrint(html, printer, false);
}

// ─── ORDER TICKET ─────────────────────────────────────────────────────────────

export function buildOrderTicketHtml(inv: Invoice, boutique: Boutique, operatorNom: string, isDuplicate?: boolean): string {
  const fnum = (n: number) => n.toLocaleString("fr-FR");
  const printedAt = new Date();
  const parsedCreatedAt = inv.dateRaw ? new Date(inv.dateRaw) : null;
  const hasCreatedAt = parsedCreatedAt != null && !Number.isNaN(parsedCreatedAt.getTime());
  const createdLabel = hasCreatedAt
    ? parsedCreatedAt!.toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" })
    : inv.date;
  const printedLabel = printedAt.toLocaleString("fr-FR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" });
  const lines = inv.lines ?? [];
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width"/>
<title>Bon ${inv.id}</title>
<style>
  @page { size: 80mm auto; margin: 4mm 4mm 8mm 4mm; }
  * { margin:0; padding:0; box-sizing:border-box; color:#000 !important; }
  html, body { width:72mm; font-family:'Courier New',Courier,monospace; font-size:9pt; line-height:1.45; color:#000; background:#fff; font-weight:700; }
  .center{text-align:center}.bold{font-weight:700}.big{font-size:13pt;letter-spacing:1.5px}.small{font-size:7.5pt;color:#000}
  .sep-solid{border-top:1px solid #000;margin:3mm 0}.sep-dash{border-top:1px dashed #000;margin:2.5mm 0}
  .row{display:flex;justify-content:space-between;margin:0.8mm 0}.row .value{font-weight:700;text-align:right;padding-left:2mm}
  .total-block{margin:2mm 0;padding:1.5mm 0;border-top:2px solid #000;border-bottom:2px solid #000}.total-block .value{font-size:11pt}
  .alert{text-align:center;border:1.5px solid #000;border-radius:1.5mm;padding:2mm;margin:2.5mm 0;font-weight:700;font-size:8pt;letter-spacing:0.5px}
  .footer{font-size:7.5pt;color:#000;text-align:center;margin-top:3mm}
</style></head><body>
<div class="center"><div class="bold big">${boutique.nom.toUpperCase()}</div><div class="small">${boutique.ville}</div>${boutique.adresse ? `<div class="small">${boutique.adresse}</div>` : ""}${boutique.tel ? `<div class="small">Tél: ${boutique.tel}</div>` : ""}${boutique.email ? `<div class="small">${boutique.email}</div>` : ""}</div>
<div class="sep-solid"></div>
<div class="center bold" style="font-size:10pt;">BON DE COMMANDE</div>
${isDuplicate ? '<div class="center bold" style="font-size:9pt;letter-spacing:2px;border:1.5px solid #000;padding:1.5mm 3mm;margin:2mm 0;">DUPLICATA</div>' : ""}
<div class="row"><span>N°</span><span class="value">${inv.id}</span></div>
<div class="row"><span>Créée le</span><span class="value">${createdLabel}</span></div>
${isDuplicate ? `<div class="row"><span>Réimprimée le</span><span class="value">${printedLabel}</span></div>` : ""}
<div class="row"><span>Client</span><span class="value">${inv.client}${inv.clientTel?" · "+inv.clientTel:""}</span></div>
<div class="row"><span>Vendeur</span><span class="value">${operatorNom}</span></div>
<div class="sep-dash"></div>
${lines.map(l=>`<div style="margin:1.5mm 0;"><div class="bold">${l.nom}</div><div class="row small" style="margin-top:0.5mm;"><span>${fnum(lineDispQty(l))}&nbsp;${lineDispUnit(l)}&nbsp;×&nbsp;${fnum(l.prixUnit)}&nbsp;F</span><span class="bold" style="color:#000;">${fnum(lineTotal(l))}&nbsp;F</span></div></div>`).join("")}
<div class="sep-dash"></div>
<div class="total-block"><div class="row"><span class="bold">TOTAL</span><span class="value">${fnum(inv.montant)}&nbsp;F CFA</span></div></div>
<div class="alert">⚠ NON PAYÉ — À RÉGLER EN CAISSE ⚠<br/>Ce bon n'est pas une preuve de paiement</div>
<div class="footer">Présentez ce bon au caissier · Tournal</div>
</body></html>`;
  return html;
}

export function printOrderTicket(inv: Invoice, boutique: Boutique, operatorNom: string, isDuplicate?: boolean) {
  silentPrint(buildOrderTicketHtml(inv, boutique, operatorNom, isDuplicate));
}

// ─── CAISSE REPORT ────────────────────────────────────────────────────────────

export function printCaisseReport(session: CaisseSession, boutique: Boutique, invoices: Invoice[]) {
  const todayStr = new Date().toISOString().split("T")[0];
  const todayPaid = invoicePaymentEvents(invoices).filter(payment => payment.paidAt.slice(0,10) === todayStr);
  const byMethod = PAYMENT_METHODS.map(m => ({
    m, total: todayPaid.filter(payment => payment.paymentMethod === m).reduce((sum, payment) => sum + payment.signedAmount, 0),
    count: todayPaid.filter(payment => payment.paymentMethod === m).length,
  }));
  const totalEnc = todayPaid.reduce((sum, payment) => sum + payment.signedAmount, 0);
  const totalCaisse = session.fondDeCaisse + byMethod.find(b => b.m === "Espèces")!.total;
  const now = new Date();
  const fnum = (n: number) => n.toLocaleString("fr-FR");
  const pad = (l: string, r: string, t = 32) => l + " ".repeat(Math.max(1, t - l.length - r.length)) + r;
  const rows = byMethod.filter(b => b.count > 0).map(b => `<div>${pad(`${PM_ICON[b.m]} ${b.m} (${b.count})`, fnum(b.total) + " F")}</div>`).join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Fermeture caisse</title>
<style>*{color:#000!important}body{font-family:'Courier New',monospace;font-size:12px;font-weight:700;padding:4mm 6mm;max-width:80mm;margin:0 auto;line-height:1.6;color:#000}.center{text-align:center}.bold{font-weight:900}.sep{border:none;border-top:1px dashed #000;margin:4px 0}.pre{white-space:pre-wrap}</style></head>
<body>
<div class="center bold">${boutique.nom}</div>
<div class="center">RAPPORT DE FERMETURE DE CAISSE</div>
<hr class="sep"/>
<div>Date : ${now.toLocaleDateString("fr-FR")}</div>
<div>Ouverture : ${new Date(session.openedAt).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})} — ${session.openedBy}</div>
<div>Fermeture : ${now.toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"})} — ${session.closedBy??""}</div>
<hr class="sep"/>
<div class="pre">${pad("Fond de caisse", fnum(session.fondDeCaisse) + " F")}</div>
<hr class="sep"/>
<div class="bold">Encaissements</div>
<div class="pre">${rows}</div>
<hr class="sep"/>
<div class="pre bold">${pad("TOTAL ENCAISSÉ", fnum(totalEnc) + " F")}</div>
<div class="pre bold">${pad("TOTAL EN CAISSE (espèces)", fnum(totalCaisse) + " F")}</div>
<hr class="sep"/>
<div>Transactions : ${new Set(todayPaid.map(payment => payment.invoiceId)).size}</div>
</body></html>`;
  silentPrint(html);
}
