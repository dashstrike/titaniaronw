-- Apply manually after auction_duck_race.sql and auction_duck_public_results.sql.
begin;
alter table public.auction_duck_races add column if not exists placements jsonb;

create or replace function public.save_auction_duck_placements(p_id uuid, p_placements jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r public.auction_duck_races; expected integer; valid integer;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and approved and role='admin') then
    raise exception 'Auction admin access is required.' using errcode='42501';
  end if;
  select * into r from public.auction_duck_races where id=p_id for update;
  if not found or r.status<>'completed' then raise exception 'Completed race not found.'; end if;
  if r.placements is not null then return; end if;
  select sum((entry->>'ducks')::integer) into expected from jsonb_array_elements(r.participants) entry;
  if jsonb_typeof(p_placements) is distinct from 'array' or jsonb_array_length(p_placements)<>expected then raise exception 'Invalid placements.'; end if;
  if p_placements->0->>'id' is distinct from r.winner->>'id' or (p_placements->0->>'duck')::integer is distinct from (r.winner->>'duck')::integer then raise exception 'Winner must remain first.'; end if;
  select count(*) into valid from jsonb_array_elements(p_placements) p
  where exists(select 1 from jsonb_array_elements(r.participants) e where e->>'id'=p->>'id' and (p->>'duck')::integer between 1 and (e->>'ducks')::integer);
  if valid<>expected or (select count(distinct (p->>'id',p->>'duck')) from jsonb_array_elements(p_placements) p)<>expected then raise exception 'Placements do not match race entries.'; end if;
  update public.auction_duck_races set placements=p_placements where id=p_id;
end; $$;
revoke all on function public.save_auction_duck_placements(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_auction_duck_placements(uuid,jsonb) to authenticated;

create or replace function public.get_public_auction_duck_results(p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.completed_at desc),'[]'::jsonb)
  from (
    select id,category,item_id,item_name,winner->>'member_name' as winner_name,
      (select m->>'cls' from public.planner_state p cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
       where p.id=1 and m->>'id'=winner->>'member_id' limit 1) as winner_class,
      (winner->>'duck')::integer as winner_duck, placements,
      jsonb_array_length(participants) as players,
      (select sum((entry->>'ducks')::integer) from jsonb_array_elements(participants) entry) as ducks,
      completed_at
    from public.auction_duck_races where status='completed' and (p_id is null or id=p_id)
    order by completed_at desc limit 100
  ) x;
$$;
revoke all on function public.get_public_auction_duck_results(uuid) from public,anon,authenticated;
grant execute on function public.get_public_auction_duck_results(uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
