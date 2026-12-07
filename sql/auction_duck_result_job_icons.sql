-- Apply manually after auction_duck_placements.sql. Adds current roster job class to public placements.
begin;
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
      r.completed_at
    from public.auction_duck_races r where r.status='completed' and (p_id is null or r.id=p_id)
    order by r.completed_at desc limit 100
  ) x;
$$;
revoke all on function public.get_public_auction_duck_results(uuid) from public,anon,authenticated;
grant execute on function public.get_public_auction_duck_results(uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
