-- 1. Read-only facades: owner-evaluated views bypass RLS, so nobody may write through them.
revoke all on public.invoices_app, public.products_app, public.stock_entries_app
  from public, anon, authenticated;
grant select on public.invoices_app, public.products_app, public.stock_entries_app to authenticated;

-- 2. Till sessions change only through open_caisse_session / close_caisse_session.
revoke insert, update, delete on public.caisse_sessions from public, anon, authenticated;

-- 3. Keep the staff profile label next to the rights (display only).
CREATE OR REPLACE FUNCTION public.update_boutique_assignment_permissions(p_boutique_id text, p_user_id uuid, p_role text, p_droits jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_caller uuid := auth.uid();
  v_is_super boolean := private.auth_is_super_admin();
  v_target_super boolean := false;
  v_target_suspended boolean := false;
  v_rights jsonb;
begin
  if v_caller is null then raise exception 'forbidden'; end if;
  if p_role not in ('owner','manager','employee') then raise exception 'invalid role'; end if;
  if not v_is_super and not private.auth_is_owner_of(p_boutique_id) then raise exception 'forbidden'; end if;
  select coalesce(is_super_admin,false),coalesce(is_suspended,false) into v_target_super,v_target_suspended
  from public.platform_users where id=p_user_id;
  if not found then raise exception 'user not found'; end if;
  if v_target_suspended then raise exception 'suspended user'; end if;
  if not v_is_super and (v_target_super or p_role='owner') then raise exception 'forbidden'; end if;

  v_rights := jsonb_build_object(
    'dashboard',coalesce((p_droits->>'dashboard')::boolean,false),
    'stock',coalesce((p_droits->>'stock')::boolean,false),
    'fournisseurs',coalesce((p_droits->>'fournisseurs')::boolean,false),
    'clients',coalesce((p_droits->>'clients')::boolean,false),
    'factures',coalesce((p_droits->>'factures')::boolean,false),
    'remboursement',coalesce((p_droits->>'remboursement')::boolean,false),
    'charges',coalesce((p_droits->>'charges')::boolean,false),
    'compta',coalesce((p_droits->>'compta')::boolean,false),
    'vente',coalesce((p_droits->>'vente')::boolean,false),
    'encaissement_vente',coalesce((p_droits->>'encaissement_vente')::boolean,false),
    'inventaire',coalesce((p_droits->>'inventaire')::boolean,false),
    'marges',coalesce((p_droits->>'marges')::boolean,false),
    'annulation_commande',coalesce((p_droits->>'annulation_commande')::boolean,false),
    'decaissement',coalesce((p_droits->>'decaissement')::boolean,false),
    'transferts',coalesce((p_droits->>'transferts')::boolean,false)
  );

  -- Profile label chosen by the owner. Display only: it never grants a right.
  if (p_role='manager' and p_droits->>'_display_role' in ('Gérant','Manager'))
     or (p_role='employee' and p_droits->>'_display_role' in ('Vendeur','Vendeuse','Caissier','Livreur','Autre')) then
    v_rights := v_rights || jsonb_build_object('_display_role',p_droits->>'_display_role');
  end if;

  insert into public.boutique_assignments(boutique_id,user_id,role,droits)
  values(p_boutique_id,p_user_id,p_role,v_rights)
  on conflict(boutique_id,user_id) do update set role=excluded.role,droits=excluded.droits;
  if p_role='owner' then update public.boutiques set owner_id=p_user_id where id=p_boutique_id; end if;
  return jsonb_build_object('ok',true);
end $function$
;

