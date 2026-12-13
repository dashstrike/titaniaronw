-- Review and apply to a named Supabase project before publishing the YMIR tab.
-- Requires the existing Card/Accessory/Relic auction workflow, Discord-link upgrade,
-- and duck-race upgrade.
begin;
select pg_advisory_xact_lock(778811,1);

create table public.ymir_auction_registrations (
  id uuid primary key default gen_random_uuid(),
  member_id text not null, member_name text not null,
  ymir_id text not null check(ymir_id in ('11035024','11700035','11700034')),
  ducks integer not null default 1 check(ducks>=0),
  created_at timestamptz not null default now(),
  next_bidder boolean not null default false,
  unique(member_id,ymir_id)
);
create unique index ymir_one_next_bidder on public.ymir_auction_registrations(ymir_id) where next_bidder;
create table public.ymir_auction_history (
  registration_id uuid primary key, member_id text not null,
  ymir_id text not null check(ymir_id in ('11035024','11700035','11700034')),
  ducks integer not null check(ducks>=0), registered_at timestamptz not null,
  received_at timestamptz not null default now(), received_by uuid not null references auth.users(id)
);
create index ymir_auction_history_member_idx on public.ymir_auction_history(member_id,received_at desc);
create index ymir_auction_history_item_idx on public.ymir_auction_history(ymir_id,received_at desc);
alter table public.ymir_auction_registrations enable row level security;
alter table public.ymir_auction_history enable row level security;
revoke all on public.ymir_auction_registrations,public.ymir_auction_history from public,anon,authenticated;
alter table public.auction_bans drop constraint auction_bans_category_check;
alter table public.auction_bans add constraint auction_bans_category_check check(category in ('card','accessory','relic','ymir'));
alter table public.auction_duck_races drop constraint auction_duck_races_category_check;
alter table public.auction_duck_races add constraint auction_duck_races_category_check check(category in ('card','accessory','relic','ymir'));

create or replace function public.register_public_ymir_auction(p_member_id text,p_ymir_ids text[])
returns integer language plpgsql security definer set search_path='' as $$
declare player_name text; inserted_count integer;
begin
  if not exists(select 1 from public.member_discord_link_status ds where ds.member_id=p_member_id and ds.linked) then
    raise exception 'No Discord link. Link your Discord account before registering.';
  end if;
  perform pg_advisory_xact_lock(778811,1);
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

create or replace function public.get_public_ymir_auctions()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', m->>'id', 'name', m->>'name', 'cls', m->>'cls', 'discord_linked', exists(select 1 from public.member_discord_link_status ds where ds.member_id=m->>'id' and ds.linked)) order by lower(m->>'name'))
      from public.planner_state p cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
      where p.id=1 and nullif(m->>'id','') is not null and nullif(m->>'name','') is not null
        and lower(coalesce(m->>'status','active')) <> 'inactive'), '[]'::jsonb),
    'registrations', coalesce((select jsonb_agg(jsonb_build_object('id', r.id,
      'member_id', r.member_id, 'member_name', r.member_name, 'ymir_id', r.ymir_id, 'ducks', r.ducks, 'created_at', r.created_at) order by r.created_at)
      from public.ymir_auction_registrations r), '[]'::jsonb),
    'last_received', coalesce((select jsonb_object_agg(h.ymir_id,h.received_at)
      from (select ymir_id,max(received_at) as received_at from public.ymir_auction_history group by ymir_id) h), '{}'::jsonb)
  );
$$;

create or replace function public.get_member_ymir_history(p_member_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved) then
    raise exception 'Approved Titania access is required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(h) order by coalesce(h.received_at,h.registered_at) desc) from (
    select id as registration_id,ymir_id,ducks,created_at as registered_at,null::timestamptz as received_at,'registered'::text as status
      from public.ymir_auction_registrations where member_id=p_member_id
    union all
    select registration_id,ymir_id,ducks,registered_at,received_at,'received'::text
      from public.ymir_auction_history where member_id=p_member_id
  ) h),'[]'::jsonb);
end;
$$;
create or replace function private.auction_snapshot(p_category text,p_item text,p_member text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'cards',coalesce((select jsonb_agg(to_jsonb(r)) from public.card_auction_registrations r where (p_category='card' and card_id=p_item) or (p_category='ban' and member_id=p_member)),'[]'),
    'accessories',coalesce((select jsonb_agg(to_jsonb(r)) from public.accessory_auction_registrations r where (p_category='accessory' and accessory_id=p_item) or (p_category='ban' and member_id=p_member)),'[]'),
    'card_history',coalesce((select jsonb_agg(to_jsonb(r)) from public.card_auction_history r where p_category='card' and card_id=p_item),'[]'),
    'accessory_history',coalesce((select jsonb_agg(to_jsonb(r)) from public.accessory_auction_history r where p_category='accessory' and accessory_id=p_item),'[]'),
    'relics',coalesce((select jsonb_agg(to_jsonb(r)) from public.relic_auction_registrations r where (p_category='relic' and relic_id=p_item) or (p_category='ban' and member_id=p_member)),'[]'),
    'relic_history',coalesce((select jsonb_agg(to_jsonb(r)) from public.relic_auction_history r where p_category='relic' and relic_id=p_item),'[]'),
    'ymirs',coalesce((select jsonb_agg(to_jsonb(r)) from public.ymir_auction_registrations r where (p_category='ymir' and ymir_id=p_item) or (p_category='ban' and member_id=p_member)),'[]'),
    'ymir_history',coalesce((select jsonb_agg(to_jsonb(r)) from public.ymir_auction_history r where p_category='ymir' and ymir_id=p_item),'[]'),
    'bans',coalesce((select jsonb_agg(to_jsonb(r)) from public.auction_bans r where p_category='ban' and member_id=p_member),'[]')
  );
$$;

create or replace function public.get_public_auction_workflow(p_category text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare payload jsonb;
begin
  if p_category='card' then
    payload:=public.get_public_card_auctions();
    payload:=payload||jsonb_build_object('registrations',coalesce((select jsonb_agg(to_jsonb(r) order by created_at) from public.card_auction_registrations r),'[]'));
  elsif p_category='accessory' then
    payload:=public.get_public_accessory_auctions();
    payload:=payload||jsonb_build_object('registrations',coalesce((select jsonb_agg(to_jsonb(r) order by created_at) from public.accessory_auction_registrations r),'[]'));
  elsif p_category='relic' then
    payload:=public.get_public_relic_auctions();
    payload:=payload||jsonb_build_object('registrations',coalesce((select jsonb_agg(to_jsonb(r) order by created_at) from public.relic_auction_registrations r),'[]'));
  elsif p_category='ymir' then
    payload:=public.get_public_ymir_auctions();
    payload:=payload||jsonb_build_object('registrations',coalesce((select jsonb_agg(to_jsonb(r) order by created_at) from public.ymir_auction_registrations r),'[]'));
  else raise exception 'Invalid auction category.';
  end if;
  return payload||jsonb_build_object('revision',(select revision from public.auction_control where id=1),
    'server_time',now(),
    'bans',coalesce((select jsonb_agg(jsonb_build_object('id',id,'member_id',member_id,'member_name',member_name,'category',category,'banned_at',banned_at,'expires_at',expires_at,'active',expires_at>now()) order by banned_at desc) from public.auction_bans),'[]'));
end; $$;

create or replace function public.auction_admin_action(p_kind text,p_category text,p_registration uuid,p_revision bigint,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r jsonb; item_key text; snapshot jsonb; rev bigint; next_id uuid; outcome_time timestamptz;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_request is null then raise exception 'Missing request ID.'; end if;
  if exists(select 1 from public.auction_actions where id=p_request) then return p_request; end if;
  select revision into rev from public.auction_control where id=1;
  if p_revision is distinct from rev then raise exception 'The auction list changed. Refresh and review it before trying again.'; end if;
  if p_kind is null or p_kind not in ('carry_forward','outbid_again','received','clear_next','withdraw','add_duck','remove_duck') then raise exception 'Invalid auction action.'; end if;
  if p_category='card' then
    select to_jsonb(x) into r from public.card_auction_registrations x where id=p_registration;
    item_key:=r->>'card_id';
    select id into next_id from public.card_auction_registrations where card_id=item_key and next_bidder;
  elsif p_category='accessory' then
    select to_jsonb(x) into r from public.accessory_auction_registrations x where id=p_registration;
    item_key:=r->>'accessory_id';
    select id into next_id from public.accessory_auction_registrations where accessory_id=item_key and next_bidder;
  elsif p_category='relic' then
    select to_jsonb(x) into r from public.relic_auction_registrations x where id=p_registration;
    item_key:=r->>'relic_id';
    select id into next_id from public.relic_auction_registrations where relic_id=item_key and next_bidder;
  elsif p_category='ymir' then
    select to_jsonb(x) into r from public.ymir_auction_registrations x where id=p_registration;
    item_key:=r->>'ymir_id';
    select id into next_id from public.ymir_auction_registrations where ymir_id=item_key and next_bidder;
  else raise exception 'Invalid auction category.';
  end if;
  if r is null then raise exception 'This registration no longer exists.'; end if;
  if p_kind='carry_forward' and next_id is not null then raise exception 'This item already has a next bidder.'; end if;
  if p_kind in ('outbid_again','clear_next') and next_id is distinct from p_registration then raise exception 'Select the current next bidder.'; end if;
  if p_kind='received' and next_id is not null and next_id<>p_registration then raise exception 'The next bidder has priority for this item. Clear that status first if necessary.'; end if;
  if p_kind in ('add_duck','remove_duck') and next_id=p_registration then raise exception 'Clear NEXT BIDDER before changing this player''s ducks.'; end if;
  if p_kind='remove_duck' and (r->>'ducks')::integer<1 then raise exception 'This player has no ducks left to remove.'; end if;
  if p_kind='carry_forward' and (r->>'ducks')::integer<1 then raise exception 'A player with no ducks cannot be carried forward.'; end if;
  if p_kind in ('carry_forward','outbid_again','received') then
    outcome_time:=clock_timestamp();
  end if;
  snapshot:=private.auction_snapshot(p_category,item_key,r->>'member_id');
  if p_category='card' then
    if p_kind='received' then
      insert into public.card_auction_history(registration_id,member_id,card_id,ducks,registered_at,received_by)
      values(p_registration,r->>'member_id',item_key,(r->>'ducks')::integer,(r->>'created_at')::timestamptz,auth.uid());
    end if;
    if p_kind in ('received','withdraw') then delete from public.card_auction_registrations where id=p_registration;
    elsif p_kind='add_duck' then update public.card_auction_registrations set ducks=ducks+1 where id=p_registration;
    elsif p_kind='remove_duck' then update public.card_auction_registrations set ducks=ducks-1 where id=p_registration;
    else update public.card_auction_registrations set next_bidder=(p_kind<>'clear_next') where id=p_registration; end if;
    if p_kind in ('carry_forward','outbid_again','received') then update public.card_auction_registrations set ducks=ducks+1 where card_id=item_key and id<>p_registration; end if;
  elsif p_category='accessory' then
    if p_kind='received' then
      insert into public.accessory_auction_history(registration_id,member_id,accessory_id,ducks,registered_at,received_by)
      values(p_registration,r->>'member_id',item_key,(r->>'ducks')::integer,(r->>'created_at')::timestamptz,auth.uid());
    end if;
    if p_kind in ('received','withdraw') then delete from public.accessory_auction_registrations where id=p_registration;
    elsif p_kind='add_duck' then update public.accessory_auction_registrations set ducks=ducks+1 where id=p_registration;
    elsif p_kind='remove_duck' then update public.accessory_auction_registrations set ducks=ducks-1 where id=p_registration;
    else update public.accessory_auction_registrations set next_bidder=(p_kind<>'clear_next') where id=p_registration; end if;
    if p_kind in ('carry_forward','outbid_again','received') then update public.accessory_auction_registrations set ducks=ducks+1 where accessory_id=item_key and id<>p_registration; end if;
  elsif p_category='relic' then
    if p_kind='received' then
      insert into public.relic_auction_history(registration_id,member_id,relic_id,ducks,registered_at,received_by)
      values(p_registration,r->>'member_id',item_key,(r->>'ducks')::integer,(r->>'created_at')::timestamptz,auth.uid());
    end if;
    if p_kind in ('received','withdraw') then delete from public.relic_auction_registrations where id=p_registration;
    elsif p_kind='add_duck' then update public.relic_auction_registrations set ducks=ducks+1 where id=p_registration;
    elsif p_kind='remove_duck' then update public.relic_auction_registrations set ducks=ducks-1 where id=p_registration;
    else update public.relic_auction_registrations set next_bidder=(p_kind<>'clear_next') where id=p_registration; end if;
    if p_kind in ('carry_forward','outbid_again','received') then update public.relic_auction_registrations set ducks=ducks+1 where relic_id=item_key and id<>p_registration; end if;
  else
    if p_kind='received' then
      insert into public.ymir_auction_history(registration_id,member_id,ymir_id,ducks,registered_at,received_by)
      values(p_registration,r->>'member_id',item_key,(r->>'ducks')::integer,(r->>'created_at')::timestamptz,auth.uid());
    end if;
    if p_kind in ('received','withdraw') then delete from public.ymir_auction_registrations where id=p_registration;
    elsif p_kind='add_duck' then update public.ymir_auction_registrations set ducks=ducks+1 where id=p_registration;
    elsif p_kind='remove_duck' then update public.ymir_auction_registrations set ducks=ducks-1 where id=p_registration;
    else update public.ymir_auction_registrations set next_bidder=(p_kind<>'clear_next') where id=p_registration; end if;
    if p_kind in ('carry_forward','outbid_again','received') then update public.ymir_auction_registrations set ducks=ducks+1 where ymir_id=item_key and id<>p_registration; end if;
  end if;
  update public.auction_control set revision=revision+1 where id=1 returning revision into rev;
  insert into public.auction_actions(id,revision,kind,category,item_id,member_id,member_name,round_at,actor,before_state)
    values(p_request,rev,p_kind,p_category,item_key,r->>'member_id',r->>'member_name',outcome_time,auth.uid(),snapshot);
  return p_request;
end; $$;

create or replace function public.ban_auction_player(p_member_id text,p_category text,p_expires_at timestamptz,p_revision bigint,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare player_name text; rev bigint; snapshot jsonb;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then raise exception 'Auction admin access is required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_request is null then raise exception 'Missing request ID.'; end if;
  if exists(select 1 from public.auction_actions where id=p_request) then return p_request; end if;
  select revision into rev from public.auction_control where id=1;
  if p_revision is distinct from rev then raise exception 'The auction list changed. Refresh and review it before trying again.'; end if;
  if p_category is null or p_category not in ('card','accessory','relic','ymir') or p_expires_at is null or p_expires_at<=clock_timestamp() then raise exception 'Select a category and a future ban expiry date/time.'; end if;
  select m->>'name' into player_name from public.planner_state p cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]')) m where p.id=1 and m->>'id'=p_member_id limit 1;
  if player_name is null then raise exception 'Select a player from the roster.'; end if;
  if exists(select 1 from public.auction_bans where member_id=p_member_id and expires_at>clock_timestamp()) then raise exception 'This player is already banned.'; end if;
  snapshot:=private.auction_snapshot('ban',null,p_member_id);
  insert into public.auction_bans(member_id,member_name,category,expires_at,banned_by) values(p_member_id,player_name,p_category,p_expires_at,auth.uid());
  delete from public.card_auction_registrations where member_id=p_member_id;
  delete from public.accessory_auction_registrations where member_id=p_member_id;
  delete from public.relic_auction_registrations where member_id=p_member_id;
  delete from public.ymir_auction_registrations where member_id=p_member_id;
  update public.auction_control set revision=revision+1 where id=1 returning revision into rev;
  insert into public.auction_actions(id,revision,kind,category,member_id,member_name,actor,before_state) values(p_request,rev,'ban',p_category,p_member_id,player_name,auth.uid(),snapshot);
  return p_request;
end; $$;

create or replace function public.undo_auction_action(p_action uuid,p_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
declare a public.auction_actions%rowtype; rev bigint; scope text;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then raise exception 'Auction admin access is required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(778811,1);
  select * into a from public.auction_actions where id=p_action;
  if not found then raise exception 'Action not found.'; end if;
  if a.undone_at is not null then return; end if;
  select revision into rev from public.auction_control where id=1;
  if p_revision is distinct from rev or a.revision<>rev then raise exception 'Cannot undo: a newer registration or admin action exists. No changes were made.'; end if;
  if a.kind='ban' and exists(select 1 from public.auction_bans where member_id=a.member_id and expires_at<=clock_timestamp() and banned_at>=a.created_at) then raise exception 'Cannot undo an expired ban.'; end if;
  scope:=case when a.kind='ban' then 'ban' else a.category end;
  delete from public.card_auction_registrations where (scope='card' and card_id=a.item_id) or (scope='ban' and member_id=a.member_id);
  delete from public.accessory_auction_registrations where (scope='accessory' and accessory_id=a.item_id) or (scope='ban' and member_id=a.member_id);
  delete from public.card_auction_history where scope='card' and card_id=a.item_id;
  delete from public.accessory_auction_history where scope='accessory' and accessory_id=a.item_id;
  delete from public.relic_auction_registrations where (scope='relic' and relic_id=a.item_id) or (scope='ban' and member_id=a.member_id);
  delete from public.relic_auction_history where scope='relic' and relic_id=a.item_id;
  delete from public.ymir_auction_registrations where (scope='ymir' and ymir_id=a.item_id) or (scope='ban' and member_id=a.member_id);
  delete from public.ymir_auction_history where scope='ymir' and ymir_id=a.item_id;
  delete from public.auction_bans where scope='ban' and member_id=a.member_id;
  insert into public.card_auction_registrations select * from jsonb_populate_recordset(null::public.card_auction_registrations,a.before_state->'cards');
  insert into public.accessory_auction_registrations select * from jsonb_populate_recordset(null::public.accessory_auction_registrations,a.before_state->'accessories');
  insert into public.card_auction_history select * from jsonb_populate_recordset(null::public.card_auction_history,a.before_state->'card_history');
  insert into public.accessory_auction_history select * from jsonb_populate_recordset(null::public.accessory_auction_history,a.before_state->'accessory_history');
  insert into public.relic_auction_registrations select * from jsonb_populate_recordset(null::public.relic_auction_registrations,coalesce(a.before_state->'relics','[]'));
  insert into public.relic_auction_history select * from jsonb_populate_recordset(null::public.relic_auction_history,coalesce(a.before_state->'relic_history','[]'));
  insert into public.ymir_auction_registrations select * from jsonb_populate_recordset(null::public.ymir_auction_registrations,coalesce(a.before_state->'ymirs','[]'));
  insert into public.ymir_auction_history select * from jsonb_populate_recordset(null::public.ymir_auction_history,coalesce(a.before_state->'ymir_history','[]'));
  insert into public.auction_bans select * from jsonb_populate_recordset(null::public.auction_bans,a.before_state->'bans');
  update public.auction_actions set undone_at=clock_timestamp(),undone_by=auth.uid() where id=p_action;
  update public.auction_control set revision=revision+1 where id=1;
end; $$;

create or replace function public.auction_duck_race(p_action text,p_id uuid default null,p_category text default null,p_item text default null,p_name text default null,p_revision bigint default null,p_rerun boolean default false)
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
    if p_category is null or p_category not in ('card','accessory','relic','ymir') or nullif(trim(p_name),'') is null or length(p_name)>200 then raise exception 'Invalid auction item.'; end if;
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

create or replace function public.remove_ymir_auction_registration(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare rev bigint;
begin
  perform pg_advisory_xact_lock(778811,1);
  select revision into rev from public.auction_control where id=1;
  perform public.auction_admin_action('received','ymir',p_id,rev,gen_random_uuid());
end; $$;

revoke all on function public.register_public_ymir_auction(text,text[]),public.get_public_ymir_auctions(),public.get_member_ymir_history(text),public.remove_ymir_auction_registration(uuid) from public,anon,authenticated;
revoke all on function private.auction_snapshot(text,text,text) from public,anon,authenticated;
grant execute on function public.register_public_ymir_auction(text,text[]),public.get_public_ymir_auctions() to anon,authenticated;
grant execute on function public.get_member_ymir_history(text),public.remove_ymir_auction_registration(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
