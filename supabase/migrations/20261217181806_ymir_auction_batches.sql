begin;
select pg_advisory_xact_lock(778811,1);

create table public.ymir_auction_batches (
  race_id uuid primary key references public.auction_duck_races(id),
  ymir_id text not null,
  copies integer not null check (copies between 1 and 10000),
  closed_at timestamptz
);
create unique index ymir_one_open_batch on public.ymir_auction_batches(ymir_id) where closed_at is null;
alter table public.ymir_auction_batches enable row level security;
revoke all on public.ymir_auction_batches from public, anon, authenticated;
alter table public.ymir_auction_history add column batch_id uuid references public.ymir_auction_batches(race_id);
create unique index ymir_batch_member_receipt on public.ymir_auction_history(batch_id, member_id);

-- The first duck across the line sets each player's position.
create function private.ymir_batch_order(p_race public.auction_duck_races)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e->>'id', 'name', e->>'member_name') order by first_place), '[]'::jsonb)
  from (
    select p->>'id' as id, min(place) as first_place
    from jsonb_array_elements((p_race).placements) with ordinality as entry(p, place)
    group by p->>'id'
  ) ranked
  join lateral jsonb_array_elements((p_race).participants) e on e->>'id'=ranked.id;
$$;
revoke all on function private.ymir_batch_order(public.auction_duck_races) from public, anon, authenticated;

create function public.ymir_auction_batch(p_action text, p_item text default null,
  p_copies integer default null, p_name text default null, p_revision bigint default null,
  p_race uuid default null, p_placements jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  batch public.ymir_auction_batches;
  race public.auction_duck_races;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  if p_action='list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'item', b.ymir_id, 'id', b.race_id, 'copies', b.copies, 'status', r.status,
        'order', private.ymir_batch_order(r),
        'received', coalesce((select jsonb_agg(h.registration_id) from public.ymir_auction_history h where h.batch_id=b.race_id), '[]'::jsonb)
      ))
      from public.ymir_auction_batches b join public.auction_duck_races r on r.id=b.race_id
      where b.closed_at is null
    ), '[]'::jsonb);
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_action='save_race' then
    if not exists(select 1 from public.ymir_auction_batches where race_id=p_race and closed_at is null) then
      raise exception 'Open Ymir batch not found.';
    end if;
    perform public.auction_duck_race('finish',p_race);
    perform public.save_auction_duck_placements(p_race,p_placements);
    select * into race from public.auction_duck_races where id=p_race;
    return to_jsonb(race);
  end if;
  if p_action='cancel' and exists(select 1 from public.ymir_auction_batches where race_id=p_race and closed_at is not null) then
    return '{}'::jsonb;
  end if;
  if p_revision is distinct from (select revision from public.auction_control where id=1) then
    raise exception 'The auction changed. Refresh and review the batch.';
  end if;
  if p_action='enter' then
    select * into batch from public.ymir_auction_batches where ymir_id=p_item and closed_at is null;
    if found then
      select * into race from public.auction_duck_races where id=batch.race_id;
      if race.status in ('running','completed') then return jsonb_build_object('id', race.id); end if;
      p_copies := batch.copies;
    end if;
    if p_copies is null or p_copies not between 1 and 10000 then raise exception 'Enter the number of copies available.'; end if;
    select * into race from public.auction_duck_race('enter',null,'ymir',p_item,p_name,p_revision,true);
    if batch.race_id is distinct from race.id then
      delete from public.ymir_auction_batches where race_id=batch.race_id;
      insert into public.ymir_auction_batches(race_id,ymir_id,copies) values(race.id,p_item,p_copies);
    end if;
    return jsonb_build_object('id', race.id);
  end if;
  if p_action is distinct from 'cancel' then raise exception 'Invalid batch action.'; end if;
  select * into batch from public.ymir_auction_batches where race_id=p_race and closed_at is null;
  if not found then raise exception 'Open batch not found.'; end if;
  select * into race from public.auction_duck_races where id=batch.race_id for update;
  if race.status='running' then raise exception 'Complete the race first.'; end if;
  if exists(select 1 from public.ymir_auction_history where batch_id=batch.race_id) then
    raise exception 'A batch with receipts cannot be cancelled.';
  end if;
  update public.ymir_auction_batches set closed_at=clock_timestamp() where race_id=batch.race_id;
  if race.status='ready' then update public.auction_duck_races set status='cancelled' where id=race.id; end if;
  update public.auction_control set revision=revision+1 where id=1;
  return '{}'::jsonb;
end; $$;
revoke all on function public.ymir_auction_batch(text,text,integer,text,bigint,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.ymir_auction_batch(text,text,integer,text,bigint,uuid,jsonb) to authenticated;

create or replace function public.auction_admin_action(p_kind text,p_category text,p_registration uuid,p_revision bigint,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r jsonb; item_key text; snapshot jsonb; rev bigint; next_id uuid; outcome_time timestamptz; batch public.ymir_auction_batches;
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
declare a public.auction_actions%rowtype; rev bigint; scope text; reopen_batch uuid;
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
  update public.auction_actions set undone_at=clock_timestamp(),undone_by=auth.uid() where id=p_action;
  update public.auction_control set revision=revision+1 where id=1;
end; $$;

notify pgrst,'reload schema';
commit;
