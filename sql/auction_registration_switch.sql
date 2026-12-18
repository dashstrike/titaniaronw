begin;

alter table public.auction_control add column if not exists registration_open boolean not null default true;

create or replace function public.auction_registration_open()
returns boolean language sql stable security definer set search_path='' as $$
  select registration_open from public.auction_control where id=1;
$$;

create or replace function public.set_auction_registration_open(p_open boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  update public.auction_control set registration_open=p_open where id=1;
  if not found then raise exception 'Auction settings unavailable.'; end if;
  return p_open;
end; $$;

revoke all on function public.auction_registration_open(),public.set_auction_registration_open(boolean) from public,anon,authenticated;
grant execute on function public.auction_registration_open() to anon,authenticated;
grant execute on function public.set_auction_registration_open(boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.register_public_card_auction(p_member_id text, p_card_ids text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  if not exists(select 1 from public.member_discord_link_status ds where ds.member_id=p_member_id and ds.linked) then
    raise exception 'No Discord link. Link your Discord account before registering.';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if public.auction_registration_open() is not true then
    raise exception 'Registration is closed for all auction items.';
  end if;
  if exists(select 1 from public.auction_bans where member_id=p_member_id and expires_at>clock_timestamp()) then
    raise exception 'This player is banned from all auction registrations.';
  end if;
  n:=private.base_register_card(p_member_id,p_card_ids);
  if n>0 then update public.auction_control set revision=revision+1 where id=1; end if;
  return n;
end; $function$;

CREATE OR REPLACE FUNCTION public.register_public_accessory_auction(p_member_id text, p_accessory_ids text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  if not exists(select 1 from public.member_discord_link_status ds where ds.member_id=p_member_id and ds.linked) then
    raise exception 'No Discord link. Link your Discord account before registering.';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if public.auction_registration_open() is not true then
    raise exception 'Registration is closed for all auction items.';
  end if;
  if exists(select 1 from public.auction_bans where member_id=p_member_id and expires_at>clock_timestamp()) then
    raise exception 'This player is banned from all auction registrations.';
  end if;
  n:=private.base_register_accessory(p_member_id,p_accessory_ids);
  if n>0 then update public.auction_control set revision=revision+1 where id=1; end if;
  return n;
end; $function$;

CREATE OR REPLACE FUNCTION public.register_public_relic_auction(p_member_id text, p_relic_ids text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare player_name text; inserted_count integer;
begin
  if not exists(select 1 from public.member_discord_link_status ds where ds.member_id=p_member_id and ds.linked) then
    raise exception 'No Discord link. Link your Discord account before registering.';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if public.auction_registration_open() is not true then
    raise exception 'Registration is closed for all auction items.';
  end if;
  if p_relic_ids is null or cardinality(p_relic_ids) not between 1 and 12
    or exists(select 1 from unnest(p_relic_ids) s where s is null or s not in ('bane_str','bane_agi','bane_vit','bane_dex','bane_int','bane_luk','guard_str','guard_agi','guard_vit','guard_dex','guard_int','guard_luk')) then
    raise exception 'Select a valid relic type (Bane or Guard) and stat.';
  end if;
  if exists(select 1 from public.auction_bans where member_id=p_member_id and expires_at>clock_timestamp()) then
    raise exception 'This player is banned from all auction registrations.';
  end if;
  select m->>'name' into player_name from public.planner_state p
    cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
    where p.id=1 and m->>'id'=p_member_id and nullif(m->>'name','') is not null
      and lower(coalesce(m->>'status','active'))<>'inactive' limit 1;
  if player_name is null then raise exception 'Select a player from the active Titania roster.'; end if;
  insert into public.relic_auction_registrations(member_id,member_name,relic_id)
    select p_member_id,player_name,s from (select distinct unnest(p_relic_ids) s) stats
    on conflict(member_id,relic_id) do nothing;
  get diagnostics inserted_count=row_count;
  if inserted_count>0 then update public.auction_control set revision=revision+1 where id=1; end if;
  return inserted_count;
end; $function$;

create or replace function public.register_public_ymir_auction(p_member_id text,p_ymir_ids text[])
returns integer language plpgsql security definer set search_path='' as $$
declare player_name text; inserted_count integer;
begin
  if not exists(select 1 from public.member_discord_link_status ds where ds.member_id=p_member_id and ds.linked) then
    raise exception 'No Discord link. Link your Discord account before registering.';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if public.auction_registration_open() is not true then
    raise exception 'Registration is closed for all auction items.';
  end if;
  if p_ymir_ids is null or cardinality(p_ymir_ids) not between 1 and 3
    or exists(select 1 from unnest(p_ymir_ids) s where s is null or s not in ('11035024','11700035','11700034')) then
    raise exception 'Select a valid Ymir auction item.';
  end if;
  if exists(select 1 from public.auction_bans where member_id=p_member_id and expires_at>clock_timestamp()) then
    raise exception 'This player is banned from all auction registrations.';
  end if;
  select m->>'name' into player_name from public.planner_state p
    cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
    where p.id=1 and m->>'id'=p_member_id and nullif(m->>'name','') is not null
      and lower(coalesce(m->>'status','active'))<>'inactive' limit 1;
  if player_name is null then raise exception 'Select a player from the active Titania roster.'; end if;
  insert into public.ymir_auction_registrations(member_id,member_name,ymir_id)
    select p_member_id,player_name,s from (select distinct unnest(p_ymir_ids) s) items
    on conflict(member_id,ymir_id) do nothing;
  get diagnostics inserted_count=row_count;
  if inserted_count>0 then update public.auction_control set revision=revision+1 where id=1; end if;
  return inserted_count;
end; $$;

commit;
