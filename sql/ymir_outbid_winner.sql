begin;

-- Old undo snapshots omit won_by_outbid. NULL has the same meaning as false.
alter table public.ymir_auction_history add column won_by_outbid boolean;
alter table public.ymir_auction_history alter column registered_at drop not null;

create function public.record_ymir_outbid(p_race uuid, p_member text, p_revision bigint, p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  batch public.ymir_auction_batches;
  reg public.ymir_auction_registrations;
  snapshot jsonb;
  player_name text;
  rev bigint;
  awarded timestamptz;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(778811,1);
  if p_request is null then raise exception 'Missing request ID.'; end if;
  if exists(select 1 from public.auction_actions where id=p_request) then return p_request; end if;
  select revision into rev from public.auction_control where id=1;
  if rev is distinct from p_revision then raise exception 'The auction changed. Refresh and review the winner.'; end if;
  select b.* into batch from public.ymir_auction_batches b join public.auction_duck_races r on r.id=b.race_id
    where b.race_id=p_race and b.closed_at is null and r.status='completed' and r.placements is not null;
  if not found then raise exception 'Select an open batch with a completed race.'; end if;
  if exists(select 1 from public.ymir_auction_history where batch_id=p_race and member_id=p_member) then
    raise exception 'This player already received a copy in this batch.';
  end if;
  select m->>'name' into player_name from public.planner_state p cross join lateral jsonb_array_elements(p.state->'roster') m
    where p.id=1 and m->>'id'=p_member and nullif(m->>'name','') is not null
      and lower(coalesce(m->>'status','active'))<>'inactive' limit 1;
  if player_name is null then raise exception 'Select an active roster member.'; end if;
  if exists(select 1 from public.ymir_auction_registrations where ymir_id=batch.ymir_id and next_bidder and member_id<>p_member) then
    raise exception 'Clear NEXT BIDDER priority before recording another winner.';
  end if;
  select * into reg from public.ymir_auction_registrations where member_id=p_member and ymir_id=batch.ymir_id;
  snapshot:=private.auction_snapshot('ymir',batch.ymir_id,p_member);
  awarded:=clock_timestamp();
  insert into public.ymir_auction_history(registration_id,member_id,ymir_id,ducks,registered_at,received_at,received_by,batch_id,won_by_outbid)
    values(coalesce(reg.id,gen_random_uuid()),p_member,batch.ymir_id,coalesce(reg.ducks,0),reg.created_at,awarded,auth.uid(),p_race,true);
  delete from public.ymir_auction_registrations where id=reg.id;
  if (select count(*) from public.ymir_auction_history where batch_id=p_race)=batch.copies then
    update public.ymir_auction_registrations r set ducks=ducks+1 where ymir_id=batch.ymir_id
      and not exists(select 1 from public.ymir_auction_history h where h.batch_id=p_race and h.member_id=r.member_id);
    update public.ymir_auction_batches set closed_at=awarded where race_id=p_race;
  end if;
  update public.auction_control set revision=revision+1 where id=1 returning revision into rev;
  insert into public.auction_actions(id,revision,kind,category,item_id,member_id,member_name,round_at,actor,before_state)
    values(p_request,rev,'received','ymir',batch.ymir_id,p_member,player_name,awarded,auth.uid(),snapshot);
  return p_request;
end; $$;
revoke all on function public.record_ymir_outbid(uuid,text,bigint,uuid) from public,anon,authenticated;
grant execute on function public.record_ymir_outbid(uuid,text,bigint,uuid) to authenticated;

create or replace function public.get_member_ymir_history(p_member_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved) then
    raise exception 'Approved Titania access is required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(h) order by coalesce(h.received_at,h.registered_at) desc) from (
    select id as registration_id,ymir_id,ducks,created_at as registered_at,null::timestamptz as received_at,
      'registered'::text as status,false as won_by_outbid,null::uuid as batch_id from public.ymir_auction_registrations where member_id=p_member_id
    union all
    select registration_id,ymir_id,ducks,registered_at,received_at,'received',won_by_outbid,batch_id
      from public.ymir_auction_history where member_id=p_member_id
  ) h),'[]'::jsonb);
end; $$;
commit;
