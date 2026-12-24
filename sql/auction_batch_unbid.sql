begin;

-- Batch tables are private to the approved-admin auction RPCs.
create or replace function public.close_auction_batch_unbid(p_race uuid,p_category text,p_revision bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(
    select 1 from public.profiles where id=auth.uid() and approved and role='admin'
  ) then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  if p_category is null or p_category not in ('ymir','card','accessory','relic') then
    raise exception 'Invalid auction category.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(778811,1);
  if p_revision is distinct from (select revision from public.auction_control where id=1) then
    raise exception 'The auction changed. Refresh and review the batch.';
  end if;
  perform 1 from public.auction_duck_races
    where id=p_race and category=p_category and status='completed' and placements is not null
    for update;
  if not found then raise exception 'Select a batch with a completed race.'; end if;

  if p_category='ymir' then
    update public.ymir_auction_batches set closed_at=clock_timestamp()
      where race_id=p_race and closed_at is null;
  else
    update public.auction_item_batches set closed_at=clock_timestamp()
      where race_id=p_race and category=p_category and closed_at is null;
  end if;
  if not found then raise exception 'Open batch not found.'; end if;

  update public.auction_control set revision=revision+1 where id=1;
end;
$$;

revoke all on function public.close_auction_batch_unbid(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.close_auction_batch_unbid(uuid,text,bigint) to authenticated;

commit;
