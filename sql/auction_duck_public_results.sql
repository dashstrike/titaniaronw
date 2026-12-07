-- Apply after auction_duck_race.sql. Public, completed results only.
begin;
create or replace function public.get_public_auction_duck_results(p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.completed_at desc),'[]'::jsonb)
  from (
    select id,category,item_id,item_name,winner->>'member_name' as winner_name,
      (select m->>'cls' from public.planner_state p
        cross join lateral jsonb_array_elements(coalesce(p.state->'roster','[]'::jsonb)) m
        where p.id=1 and m->>'id'=winner->>'member_id' limit 1) as winner_class,
      (winner->>'duck')::integer as winner_duck,
      jsonb_array_length(participants) as players,
      (select sum((entry->>'ducks')::integer) from jsonb_array_elements(participants) entry) as ducks,
      completed_at
    from public.auction_duck_races
    where status='completed' and (p_id is null or id=p_id)
    order by completed_at desc limit 100
  ) x;
$$;
revoke all on function public.get_public_auction_duck_results(uuid) from public,anon,authenticated;
grant execute on function public.get_public_auction_duck_results(uuid) to anon,authenticated;
notify pgrst,'reload schema';
commit;
