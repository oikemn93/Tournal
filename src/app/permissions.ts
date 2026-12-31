import type { Permission } from "./types";

export const PERMISSION_KEYS = [
  "dashboard", "stock", "fournisseurs", "clients", "factures", "remboursement",
  "charges", "compta", "vente", "encaissement_vente", "inventaire", "marges",
  "annulation_commande", "decaissement", "transferts",
] as const satisfies readonly Permission[];

export const ROLE_PRESETS: Record<string, Record<Permission, boolean>> = {
  "Gérant":   { dashboard:true, stock:true, fournisseurs:true, clients:true, factures:true, remboursement:true, charges:true, compta:true, vente:true, inventaire:true, marges:true, encaissement_vente:true, annulation_commande:false, transferts:true, decaissement:false },
  // Least privilege: a seller can consult the dashboard, customers and invoices
  // and create sales. Stock administration (including purchase-cost visibility)
  // and inter-boutique transfers must be granted explicitly when the job needs it.
  "Vendeur":  { dashboard:true, stock:false, fournisseurs:false, clients:true, factures:true, remboursement:false, charges:false, compta:false, vente:true, inventaire:false, marges:false, encaissement_vente:false, annulation_commande:false, transferts:false, decaissement:false },
  "Vendeuse": { dashboard:true, stock:false, fournisseurs:false, clients:true, factures:true, remboursement:false, charges:false, compta:false, vente:true, inventaire:false, marges:false, encaissement_vente:false, annulation_commande:false, transferts:false, decaissement:false },
  "Caissier": { dashboard:true, stock:false, fournisseurs:false, clients:true, factures:true, remboursement:false, charges:false, compta:false, vente:false, inventaire:false, marges:false, encaissement_vente:true, annulation_commande:false, transferts:false, decaissement:false },
  "Livreur":  { dashboard:false, stock:false, fournisseurs:false, clients:false, factures:true, remboursement:false, charges:false, compta:false, vente:false, inventaire:false, marges:false, encaissement_vente:false, annulation_commande:false, transferts:false, decaissement:false },
  "Autre":    { dashboard:false, stock:false, fournisseurs:false, clients:false, factures:false, remboursement:false, charges:false, compta:false, vente:false, inventaire:false, marges:false, encaissement_vente:false, annulation_commande:false, transferts:false, decaissement:false },
};

// The database only knows owner / manager / employee. The profile chosen by the
// owner travels beside the rights under this key and never grants anything.
export const PROFILE_KEY = "_display_role";
const MANAGER_PROFILES = ["Gérant", "Manager"];
const EMPLOYEE_PROFILES = ["Vendeur", "Vendeuse", "Caissier", "Livreur", "Autre"];

export function profileLabel(role: string, droits?: Record<string, unknown> | null): string {
  if (role === "owner") return "Propriétaire";
  const saved = String(droits?.[PROFILE_KEY] ?? "");
  if (role === "manager") return MANAGER_PROFILES.includes(saved) ? saved : "Manager";
  return EMPLOYEE_PROFILES.includes(saved) ? saved : "Vendeur";
}

export function rightsOnly(droits?: Record<string, unknown> | null): Record<Permission, boolean> {
  const { [PROFILE_KEY]: _profile, ...rights } = droits ?? {};
  return rights as Record<Permission, boolean>;
}

export function rightsWithProfile(droits: Record<string, boolean>, profile: string): Record<string, boolean | string> {
  return { ...droits, [PROFILE_KEY]: profile };
}
