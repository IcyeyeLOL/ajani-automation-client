alter table public.build_requests
  add column whop_checkout_id text unique,
  add column whop_checkout_url text,
  add column whop_checkout_amount_cents integer check (whop_checkout_amount_cents > 0);

alter table public.invoices add column whop_payment_id text unique;

-- A published checkout can still take money after the buyer leaves the portal.
create function public.guard_open_whop_checkout()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.whop_checkout_id is not null and old.paid_at is null
    and not (new.status = 'paid' and new.paid_at is not null) then
    raise exception 'whop_checkout_awaiting_payment';
  end if;
  return new;
end;
$$;

create trigger guard_open_whop_checkout before update of status on public.build_requests
  for each row when (old.status is distinct from new.status)
  execute function public.guard_open_whop_checkout();

revoke all on function public.guard_open_whop_checkout() from public, anon, authenticated;

create function public.attach_whop_checkout(p_build uuid, p_organization uuid, p_id text, p_url text, p_amount integer)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform 1 from public.build_requests
    where id = p_build and organization_id = p_organization and status = 'quoted'
      and paid_at is null and stripe_checkout_session_id is null
      and (whop_checkout_id is null or whop_checkout_id = p_id)
    for update;
  if not found then return false; end if;

  perform 1 from public.build_request_quotes
    where build_request_id = p_build and review_status = 'approved'
      and currency = 'usd' and amount_cents = p_amount
    for share;
  if not found then return false; end if;

  update public.build_requests
    set whop_checkout_id = p_id, whop_checkout_url = p_url, whop_checkout_amount_cents = p_amount
    where id = p_build and whop_checkout_id is null;
  return true;
end;
$$;

create function public.record_whop_build_payment(
  p_build uuid, p_payment text, p_checkout text, p_subtotal integer, p_total integer, p_paid_at timestamptz
)
returns boolean language plpgsql set search_path = '' as $$
declare
  build public.build_requests%rowtype;
begin
  select * into build from public.build_requests where id = p_build for update;
  if not found or build.whop_checkout_id is distinct from p_checkout then return false; end if;

  -- Whop can deliver the same successful payment more than once.
  if exists (select 1 from public.invoices where whop_payment_id = p_payment
      and organization_id = build.organization_id) then return true; end if;

  if build.status <> 'quoted' or build.paid_at is not null or build.stripe_checkout_session_id is not null
    or build.whop_checkout_amount_cents is distinct from p_subtotal or p_total < p_subtotal then
    return false;
  end if;

  perform 1 from public.build_request_quotes
    where build_request_id = p_build and review_status = 'approved'
      and currency = 'usd' and amount_cents = p_subtotal
    for share;
  if not found then return false; end if;

  insert into public.invoices (organization_id, whop_payment_id, amount_cents, currency, status, issued_at)
    values (build.organization_id, p_payment, p_total, 'usd', 'paid', p_paid_at);

  update public.build_requests set status = 'paid', paid_at = p_paid_at where id = p_build;
  insert into public.build_events (build_request_id, event_type, payload, created_at)
    values (p_build, 'payment_received', jsonb_build_object('provider', 'whop', 'amount_cents', p_total), p_paid_at);
  return true;
end;
$$;

revoke all on function public.attach_whop_checkout(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.record_whop_build_payment(uuid, text, text, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.attach_whop_checkout(uuid, uuid, text, text, integer) to service_role;
grant execute on function public.record_whop_build_payment(uuid, text, text, integer, integer, timestamptz) to service_role;

create function public.publish_whop_build_quote(p_build uuid, p_actor text, p_amount integer)
returns boolean language plpgsql set search_path = '' as $$
begin
  if p_amount is null or p_amount <= 0 then return false; end if;
  perform 1 from public.build_requests
    where id = p_build and status in ('in_review', 'quoted')
      and paid_at is null and stripe_checkout_session_id is null and whop_checkout_id is null
    for update;
  if not found then return false; end if;

  insert into public.profiles (id) values (p_actor) on conflict (id) do nothing;
  insert into public.build_request_quotes (
    build_request_id, tier, complexity_score, amount_cents, currency, review_status, reviewed_by, reviewed_at
  ) values (p_build, 'custom', 0, p_amount, 'usd', 'approved', p_actor, now())
  on conflict (build_request_id) do update set
    amount_cents = excluded.amount_cents, currency = excluded.currency,
    review_status = excluded.review_status, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at;

  update public.build_requests set status = 'quoted', quoted_amount_cents = p_amount where id = p_build;
  insert into public.build_events (build_request_id, event_type)
    values (p_build, 'quote_created');
  return true;
end;
$$;

revoke all on function public.publish_whop_build_quote(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.publish_whop_build_quote(uuid, text, integer) to service_role;
