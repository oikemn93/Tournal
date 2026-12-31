-- Record the access-request e-mail definitions already live in production.
-- Running this on production changes nothing; it aligns a replay from Git.
alter table private.access_request_email_outbox enable row level security;
revoke all on private.access_request_email_outbox from public, anon, authenticated, service_role;

create or replace function private.enqueue_access_request_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.access_request_email_outbox(request_id) values (new.id);
  return new;
end;
$$;
revoke all on function private.enqueue_access_request_email() from public, anon, authenticated, service_role;

create or replace function public.access_email_complete(p_id uuid, p_lease uuid, p_success boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if p_success is null then raise exception 'success required'; end if;
  update private.access_request_email_outbox
  set sent_at = case when p_success then now() else null end,
      next_attempt_at = now() + make_interval(mins => least(60, (power(2, least(attempts, 6)))::integer)),
      last_error = case when p_success then null else 'send_failed' end,
      lease_token = null
  where request_id = p_id and lease_token = p_lease and sent_at is null;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;
revoke all on function public.access_email_complete(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.access_email_complete(uuid, uuid, boolean) to service_role;

create or replace function public.access_email_provider_config()
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'resend_key', (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'tournal_resend_api_key'
      limit 1
    ),
    'email_from', (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'tournal_access_request_email_from'
      limit 1
    ),
    'ops_url', coalesce((
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'tournal_access_request_ops_url'
      limit 1
    ), 'https://ops.tournal.org')
  );
$$;
revoke execute on function public.access_email_provider_config() from public, anon, authenticated;
grant execute on function public.access_email_provider_config() to service_role;
