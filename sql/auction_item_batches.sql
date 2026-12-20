-- Apply after the Ymir batches and Duck Race placements upgrades.
begin;
select pg_advisory_xact_lock(778811,1);

create table public.auction_item_batches (
  race_id uuid primary key references public.auction_duck_races(id),
  category text not null check (category in ('card','accessory','relic')),
  item_id text not null,
  copies integer not null check (copies between 1 and 10000),
  closed_at timestamptz
);
create unique index auction_item_one_open_batch on public.auction_item_batches(category,item_id) where closed_at is null;
alter table public.auction_item_batches enable row level security;
revoke all on public.auction_item_batches from public,anon,authenticated;

-- Existing history RPCs and snapshots continue to use the category history tables.
alter table public.card_auction_history add column batch_id uuid references public.auction_item_batches(race_id), add column won_by_outbid boolean;
alter table public.accessory_auction_history add column batch_id uuid references public.auction_item_batches(race_id), add column won_by_outbid boolean;
alter table public.relic_auction_history add column batch_id uuid references public.auction_item_batches(race_id), add column won_by_outbid boolean;
create index card_auction_history_batch on public.card_auction_history(batch_id) where batch_id is not null;
create index accessory_auction_history_batch on public.accessory_auction_history(batch_id) where batch_id is not null;
create index relic_auction_history_batch on public.relic_auction_history(batch_id) where batch_id is not null;

create function public.auction_item_batch(p_action text,p_category text,p_item text default null,
  p_copies integer default null,p_name text default null,p_revision bigint default null,p_race uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare batch public.auction_item_batches; race public.auction_duck_races; result jsonb; receipt_count integer;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  if p_category is null or p_category not in ('card','accessory','relic') then raise exception 'Invalid auction category.'; end if;
  if p_action='list' then
    execute format($query$
      select coalesce(jsonb_agg(jsonb_build_object('item',b.item_id,'id',b.race_id,'copies',b.copies,
        'status',case when r.status='completed' and r.placements is null then 'running' else r.status end,
        'order',private.ymir_batch_order(r),'received',
        (select coalesce(jsonb_agg(h.registration_id),'[]'::jsonb) from public.%I h where h.batch_id=b.race_id))), '[]'::jsonb)
      from public.auction_item_batches b join public.auction_duck_races r on r.id=b.race_id
      where b.category=$1 and (($2 is null and b.closed_at is null) or b.race_id=$2)
    $query$,p_category||'_auction_history') into result using p_category,p_race;
    return result;
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_revision is distinct from (select revision from public.auction_control where id=1) then
    raise exception 'The auction changed. Refresh and review the batch.';
  end if;
  if p_action='enter' then
    select * into batch from public.auction_item_batches where category=p_category and item_id=p_item and closed_at is null;
    if found then
      select * into race from public.auction_duck_races where id=batch.race_id;
      if race.status in ('running','completed') then return jsonb_build_object('id',race.id); end if;
      p_copies:=batch.copies;
    end if;
    if p_copies is null or p_copies not between 1 and 10000 then raise exception 'Enter the number of copies available.'; end if;
    select * into race from public.auction_duck_race('enter',null,p_category,p_item,p_name,p_revision,true);
    if batch.race_id is distinct from race.id then
      delete from public.auction_item_batches where race_id=batch.race_id;
      insert into public.auction_item_batches(race_id,category,item_id,copies) values(race.id,p_category,p_item,p_copies);
    end if;
    return jsonb_build_object('id',race.id);
  end if;
  if p_action is distinct from 'cancel' then raise exception 'Invalid batch action.'; end if;
  select * into batch from public.auction_item_batches where race_id=p_race and category=p_category and closed_at is null;
  if not found then raise exception 'Open batch not found.'; end if;
  select * into race from public.auction_duck_races where id=batch.race_id for update;
  execute format('select count(*) from public.%I where batch_id=$1',p_category||'_auction_history') into receipt_count using p_race;
  if race.status='running' or receipt_count>0 then raise exception 'A running race or batch with receipts cannot be cancelled.'; end if;
  update public.auction_item_batches set closed_at=clock_timestamp() where race_id=p_race;
  if race.status='ready' then update public.auction_duck_races set status='cancelled' where id=p_race; end if;
  update public.auction_control set revision=revision+1 where id=1;
  return '{}'::jsonb;
end; $$;
revoke all on function public.auction_item_batch(text,text,text,integer,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.auction_item_batch(text,text,text,integer,text,bigint,uuid) to authenticated;

create function private.record_item_batch_receipt(p_race uuid,p_member text,p_registration uuid,p_revision bigint,p_request uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  batch public.auction_item_batches;
  race public.auction_duck_races;
  reg jsonb;
  player_name text;
  snapshot jsonb;
  receipt_count integer;
  revision_after bigint;
  awarded timestamptz;
  item_column text;
  registrations_table text;
  history_table text;
  other_priority boolean;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_request is null then raise exception 'Missing request ID.'; end if;
  if exists(select 1 from public.auction_actions where id=p_request) then return p_request; end if;
  if p_revision is distinct from (select revision from public.auction_control where id=1) then
    raise exception 'The auction changed. Refresh and review the winner.';
  end if;
  select * into batch from public.auction_item_batches where race_id=p_race and closed_at is null;
  if not found then raise exception 'Select an open batch.'; end if;
  select * into race from public.auction_duck_races where id=p_race and status='completed' and placements is not null;
  if not found then raise exception 'Complete the batch race before recording receipts.'; end if;
  item_column:=batch.category||'_id';
  registrations_table:=batch.category||'_auction_registrations';
  history_table:=batch.category||'_auction_history';
  execute format('select count(*) from public.%I where batch_id=$1',history_table) into receipt_count using p_race;
  if receipt_count>=batch.copies then raise exception 'All copies in this batch have already been recorded.'; end if;
  if p_registration is not null then
    if not exists(select 1 from jsonb_array_elements(race.participants) e where e->>'id'=p_registration::text and e->>'member_id'=p_member) then
      raise exception 'Use Record outbid winner for a player who did not enter the race.';
    end if;
    execute format('select exists(select 1 from public.%I where batch_id=$1 and member_id=$2)',history_table)
      into other_priority using p_race,p_member;
    if other_priority then raise exception 'This player already received a copy. Use Record outbid winner for another actual win.'; end if;
  end if;
  select m->>'name' into player_name from public.planner_state p cross join lateral jsonb_array_elements(p.state->'roster') m
    where p.id=1 and m->>'id'=p_member and nullif(m->>'name','') is not null
      and lower(coalesce(m->>'status','active'))<>'inactive' limit 1;
  if player_name is null then raise exception 'Select an active roster member.'; end if;
  execute format('select exists(select 1 from public.%I where %I=$1 and next_bidder and member_id<>$2)',registrations_table,item_column)
    into other_priority using batch.item_id,p_member;
  if other_priority then raise exception 'Clear NEXT BIDDER priority before recording another winner.'; end if;
  execute format('select to_jsonb(r) from public.%I r where %I=$1 and member_id=$2',registrations_table,item_column)
    into reg using batch.item_id,p_member;
  if p_registration is not null and (reg->>'id')::uuid is distinct from p_registration then
    raise exception 'This registration no longer exists.';
  end if;
  snapshot:=private.auction_snapshot(batch.category,batch.item_id,p_member);
  awarded:=clock_timestamp();
  execute format('insert into public.%I(registration_id,member_id,%I,ducks,registered_at,received_at,received_by,batch_id,won_by_outbid) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',history_table,item_column)
    using coalesce((reg->>'id')::uuid,gen_random_uuid()),p_member,batch.item_id,coalesce((reg->>'ducks')::integer,0),
      coalesce((reg->>'created_at')::timestamptz,awarded),awarded,auth.uid(),p_race,p_registration is null;
  execute format('delete from public.%I where id=$1',registrations_table) using (reg->>'id')::uuid;
  if receipt_count+1=batch.copies then
    execute format('update public.%I r set ducks=ducks+1 where %I=$1 and not exists(select 1 from public.%I h where h.batch_id=$2 and h.member_id=r.member_id)',registrations_table,item_column,history_table)
      using batch.item_id,p_race;
    update public.auction_item_batches set closed_at=awarded where race_id=p_race;
  end if;
  update public.auction_control set revision=revision+1 where id=1 returning revision into revision_after;
  insert into public.auction_actions(id,revision,kind,category,item_id,member_id,member_name,round_at,actor,before_state)
    values(p_request,revision_after,'received',batch.category,batch.item_id,p_member,player_name,awarded,auth.uid(),snapshot);
  return p_request;
end; $$;
revoke all on function private.record_item_batch_receipt(uuid,text,uuid,bigint,uuid) from public,anon,authenticated;

create function public.record_auction_item_outbid(p_race uuid,p_member text,p_revision bigint,p_request uuid)
returns uuid language sql security definer set search_path='' as $$
  select private.record_item_batch_receipt(p_race,p_member,null,p_revision,p_request);
$$;
revoke all on function public.record_auction_item_outbid(uuid,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.record_auction_item_outbid(uuid,text,bigint,uuid) to authenticated;

create or replace function public.auction_admin_action(p_kind text,p_category text,p_registration uuid,p_revision bigint,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r jsonb; item_key text; snapshot jsonb; rev bigint; next_id uuid; outcome_time timestamptz; batch public.ymir_auction_batches; item_batch uuid;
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
  if p_category in ('card','accessory','relic') then
    select race_id into item_batch from public.auction_item_batches
      where category=p_category and item_id=item_key and closed_at is null;
    if item_batch is not null and p_kind='received' then
      return private.record_item_batch_receipt(item_batch,r->>'member_id',p_registration,p_revision,p_request);
    elsif item_batch is not null and p_kind in ('carry_forward','outbid_again') then
      raise exception 'Finish the batch before using NEXT BIDDER actions.';
    end if;
  end if;
  if p_category='ymir' then
    select * into batch from public.ymir_auction_batches where ymir_id=item_key and closed_at is null;
    if p_kind='received' and batch.race_id is null then
      if exists(select 1 from public.ymir_auction_batches where ymir_id=item_key) then
        raise exception 'Open a Ymir batch and complete its race before recording receipts.';
      end if;
    elsif p_kind='received' then
      if not exists (
        select 1 from public.auction_duck_races race
        where race.id=batch.race_id and race.status='completed' and race.placements is not null
          and exists(select 1 from jsonb_array_elements(race.participants) e where e->>'id'=p_registration::text)
      ) then raise exception 'Complete the Ymir batch race before recording receipts for race participants.'; end if;
      if (select count(*) from public.ymir_auction_history where batch_id=batch.race_id)>=batch.copies then
        raise exception 'All copies in this batch have already been recorded.';
      end if;
    elsif batch.race_id is not null and p_kind in ('carry_forward','outbid_again') then
      raise exception 'Finish the Ymir batch before using NEXT BIDDER actions.';
    end if;
  end if;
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
      insert into public.ymir_auction_history(registration_id,member_id,ymir_id,ducks,registered_at,received_by,batch_id)
      values(p_registration,r->>'member_id',item_key,(r->>'ducks')::integer,(r->>'created_at')::timestamptz,auth.uid(),batch.race_id);
    end if;
    if p_kind in ('received','withdraw') then delete from public.ymir_auction_registrations where id=p_registration;
    elsif p_kind='add_duck' then update public.ymir_auction_registrations set ducks=ducks+1 where id=p_registration;
    elsif p_kind='remove_duck' then update public.ymir_auction_registrations set ducks=ducks-1 where id=p_registration;
    else update public.ymir_auction_registrations set next_bidder=(p_kind<>'clear_next') where id=p_registration; end if;
    if p_kind='received' and (select count(*) from public.ymir_auction_history where batch_id=batch.race_id)=batch.copies then
      update public.ymir_auction_registrations set ducks=ducks+1 where ymir_id=item_key
        and not exists(select 1 from public.ymir_auction_history h
          where h.batch_id=batch.race_id and h.member_id=ymir_auction_registrations.member_id);
      update public.ymir_auction_batches set closed_at=outcome_time where race_id=batch.race_id;
    end if;
    -- The old website can continue recording receipts until the first batch opens for the item.
    if p_kind in ('carry_forward','outbid_again') or (p_kind='received' and batch.race_id is null) then
      update public.ymir_auction_registrations set ducks=ducks+1 where ymir_id=item_key and id<>p_registration;
    end if;
  end if;
  update public.auction_control set revision=revision+1 where id=1 returning revision into rev;
  insert into public.auction_actions(id,revision,kind,category,item_id,member_id,member_name,round_at,actor,before_state)
    values(p_request,rev,p_kind,p_category,item_key,r->>'member_id',r->>'member_name',outcome_time,auth.uid(),snapshot);
  return p_request;
end; $$;


create or replace function public.undo_auction_action(p_action uuid,p_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
declare a public.auction_actions%rowtype; rev bigint; scope text; reopen_batch uuid; reopen_item_batch uuid;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then raise exception 'Auction admin access is required.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(778811,1);
  select * into a from public.auction_actions where id=p_action;
  if not found then raise exception 'Action not found.'; end if;
  if a.undone_at is not null then return; end if;
  select revision into rev from public.auction_control where id=1;
  if p_revision is distinct from rev or a.revision<>rev then raise exception 'Cannot undo: a newer registration or admin action exists. No changes were made.'; end if;
  if a.kind='ban' and exists(select 1 from public.auction_bans where member_id=a.member_id and expires_at<=clock_timestamp() and banned_at>=a.created_at) then raise exception 'Cannot undo an expired ban.'; end if;
  if a.category='ymir' and a.kind='received' then
    select b.race_id into reopen_batch
    from public.ymir_auction_batches b join public.ymir_auction_history h on h.batch_id=b.race_id
    where h.member_id=a.member_id and h.ymir_id=a.item_id and b.closed_at=a.round_at;
    if reopen_batch is not null and exists(
      select 1 from public.ymir_auction_batches where ymir_id=a.item_id and closed_at is null
    ) then raise exception 'Cancel the newer Ymir batch before undoing the final receipt.'; end if;
  end if;
  if a.category in ('card','accessory','relic') and a.kind='received' then
    select race_id into reopen_item_batch from public.auction_item_batches
      where category=a.category and item_id=a.item_id and closed_at=a.round_at;
    if reopen_item_batch is not null and exists(
      select 1 from public.auction_item_batches where category=a.category and item_id=a.item_id and closed_at is null
    ) then raise exception 'Cancel the newer batch before undoing the final receipt.'; end if;
  end if;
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
  update public.ymir_auction_batches set closed_at=null where race_id=reopen_batch;
  update public.auction_item_batches set closed_at=null where race_id=reopen_item_batch;
  update public.auction_actions set undone_at=clock_timestamp(),undone_by=auth.uid() where id=p_action;
  update public.auction_control set revision=revision+1 where id=1;
end; $$;

create or replace function public.get_public_auction_duck_results(p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.completed_at desc),'[]'::jsonb)
  from (
    select r.id,r.category,r.item_id,r.item_name,r.winner->>'member_name' as winner_name,
      (select m->>'cls' from public.planner_state p cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
       where p.id=1 and m->>'id'=r.winner->>'member_id' limit 1) as winner_class,
      (r.winner->>'duck')::integer as winner_duck,
      (select jsonb_agg(entry.value || jsonb_build_object('member_class',
        (select m->>'cls' from jsonb_array_elements(r.participants) participant
         cross join public.planner_state p
         cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
         where participant->>'id'=entry.value->>'id' and p.id=1 and m->>'id'=participant->>'member_id' limit 1)) order by entry.ordinality)
       from jsonb_array_elements(r.placements) with ordinality entry(value,ordinality)) as placements,
      jsonb_array_length(r.participants) as players,
      (select sum((participant->>'ducks')::integer) from jsonb_array_elements(r.participants) participant) as ducks,
      (select b.copies from public.auction_item_batches b where b.race_id=r.id) as batch_copies,
      r.completed_at
    from public.auction_duck_races r where r.status='completed' and (p_id is null or r.id=p_id)
    order by r.completed_at desc limit 100
  ) x;
$$;

notify pgrst,'reload schema';
commit;
