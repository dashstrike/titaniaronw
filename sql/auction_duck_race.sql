-- Manual upgrade after auction workflow, Add Duck, and typed Relic upgrades.
-- No existing auction action or duck allocation is changed.
begin;

create table public.auction_duck_races (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('card','accessory','relic')),
  item_id text not null,
  item_name text not null,
  participants jsonb not null,
  revision bigint not null,
  status text not null default 'ready' check (status in ('ready','running','completed','cancelled')),
  winner jsonb,
  actor uuid not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);
create unique index auction_duck_races_active on public.auction_duck_races(category,item_id) where status in ('ready','running');
create index auction_duck_races_results on public.auction_duck_races(category,item_id,completed_at desc) where status='completed';
alter table public.auction_duck_races enable row level security;
revoke all on public.auction_duck_races from public,anon,authenticated;
grant select on public.auction_duck_races to authenticated;
create policy auction_duck_races_admin_read on public.auction_duck_races for select to authenticated
using (exists(select 1 from public.profiles where id=(select auth.uid()) and approved and role='admin'));

-- Definer is required: registration tables and race writes are deliberately
-- inaccessible to API roles. Every call validates the approved admin profile.
create function public.auction_duck_race(p_action text,p_id uuid default null,p_category text default null,p_item text default null,p_name text default null,p_revision bigint default null,p_rerun boolean default false)
returns public.auction_duck_races language plpgsql security definer set search_path='' as $$
declare r public.auction_duck_races; entries jsonb; rev bigint; total bigint; pick bigint; n bigint; entry jsonb; chosen jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  select revision into rev from public.auction_control where id=1;
  if p_action='enter' then
    if p_revision is distinct from rev then raise exception 'The auction changed. Refresh and review the participants.'; end if;
    if p_category is null or p_category not in ('card','accessory','relic') or nullif(trim(p_name),'') is null or length(p_name)>200 then raise exception 'Invalid auction item.'; end if;
    -- Identifiers are chosen only from the fixed category allowlist above.
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''id'',id,''member_id'',member_id,''member_name'',member_name,''ducks'',ducks,''next_bidder'',next_bidder) order by created_at,id),''[]''::jsonb) from public.%I where %I=$1',p_category||'_auction_registrations',p_category||'_id') into entries using p_item;
    if exists(select 1 from jsonb_array_elements(entries) e where (e->>'next_bidder')::boolean) then raise exception 'Resolve NEXT BIDDER priority before starting another race.'; end if;
    select coalesce(jsonb_agg(e),'[]'::jsonb),coalesce(sum((e->>'ducks')::bigint),0) into entries,total from jsonb_array_elements(entries) e where (e->>'ducks')::integer>0;
    if total<1 or total>10000 then raise exception 'A race requires between 1 and 10000 ducks.'; end if;
    -- Reopening an active race never draws a new winner.
    select * into r from public.auction_duck_races where category=p_category and item_id=p_item and status in ('ready','running') for update;
    if found then
      if r.status='running' or r.revision=rev then return r; end if;
      update public.auction_duck_races set status='cancelled' where id=r.id;
    end if;
    if not coalesce(p_rerun,false) and exists(select 1 from public.auction_duck_races where category=p_category and item_id=p_item and status='completed') then raise exception 'This item has a recorded winner. Confirm a new race first.'; end if;
    insert into public.auction_duck_races(category,item_id,item_name,participants,revision,actor)
      values(p_category,p_item,p_name,entries,rev,auth.uid()) returning * into r;
    return r;
  end if;
  select * into r from public.auction_duck_races where id=p_id for update;
  if not found then raise exception 'Enter a race from the auction page first.'; end if;
  if p_action='start' then
    if r.status in ('running','completed') then return r; end if;
    if r.status<>'ready' then raise exception 'This race is no longer available.'; end if;
    if r.revision is distinct from rev then raise exception 'The auction changed. Enter a new race from the auction page.'; end if;
    select sum((e->>'ducks')::bigint) into total from jsonb_array_elements(r.participants) e;
    -- Uniform 32 random bits from UUIDv4 (before version/variant bits), with
    -- rejection sampling to avoid modulo bias. Each duck has equal probability.
    loop
      n:=('x'||substr(replace(gen_random_uuid()::text,'-',''),1,8))::bit(32)::bigint;
      exit when n < 4294967296-(4294967296 % total);
    end loop;
    pick:=n % total;
    for entry in select value from jsonb_array_elements(r.participants) loop
      if pick<(entry->>'ducks')::bigint then chosen:=entry||jsonb_build_object('duck',pick+1); exit; end if;
      pick:=pick-(entry->>'ducks')::bigint;
    end loop;
    update public.auction_duck_races set status='running',winner=chosen,started_at=clock_timestamp() where id=r.id returning * into r;
  elsif p_action='finish' then
    if r.status='completed' then return r; end if;
    if r.status<>'running' or clock_timestamp()<r.started_at+interval '20 seconds' then raise exception 'The race has not finished yet.'; end if;
    update public.auction_duck_races set status='completed',completed_at=clock_timestamp() where id=r.id returning * into r;
  else raise exception 'Invalid race action.';
  end if;
  return r;
end; $$;
revoke all on function public.auction_duck_race(text,uuid,text,text,text,bigint,boolean) from public,anon,authenticated;
grant execute on function public.auction_duck_race(text,uuid,text,text,text,bigint,boolean) to authenticated;
create function public.auction_duck_results(p_category text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from (
    select distinct on (item_id) id,item_id,winner,completed_at
    from public.auction_duck_races where category=p_category and status='completed'
    order by item_id,completed_at desc,id
  ) x;
$$;
revoke all on function public.auction_duck_results(text) from public,anon,authenticated;
grant execute on function public.auction_duck_results(text) to authenticated;
notify pgrst,'reload schema';
commit;
