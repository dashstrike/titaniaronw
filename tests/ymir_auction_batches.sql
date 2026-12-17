-- DEVELOPMENT ONLY. Run after the Ymir batch migration. All changes roll back.
begin;
do $test$
declare
  admin_id uuid;
  rev bigint;
  race_id uuid;
  race public.auction_duck_races;
  ids uuid[];
  batch jsonb;
  request_id uuid;
  i integer;
begin
  select id into admin_id from public.profiles where approved and role='admin' limit 1;
  assert admin_id is not null, 'Approved development admin required';
  assert not has_table_privilege('authenticated','public.ymir_auction_batches','SELECT');
  assert not has_function_privilege('anon','public.ymir_auction_batch(text,text,integer,text,bigint,uuid,jsonb)','EXECUTE');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  delete from public.ymir_auction_history where ymir_id='11035024';
  delete from public.ymir_auction_batches where ymir_id='11035024';
  delete from public.auction_duck_races where category='ymir' and item_id='11035024';
  delete from public.ymir_auction_registrations where ymir_id='11035024';

  insert into public.ymir_auction_registrations(member_id,member_name,ymir_id,ducks)
  select 'ymir-batch-test-'||n, 'Test Player '||n, '11035024', case when n=1 then 2 else 1 end
  from generate_series(1,6) n;
  select array_agg(id order by member_id) into ids from public.ymir_auction_registrations where ymir_id='11035024';
  select revision into rev from public.auction_control where id=1;
  batch:=public.ymir_auction_batch('enter','11035024',3,'Ymir Crystal',rev);
  race_id:=(batch->>'id')::uuid;
  assert public.ymir_auction_batch('enter','11035024',3,'Ymir Crystal',rev)->>'id'=race_id::text;
  perform public.auction_duck_race('start',race_id);
  -- Fix the draw and clock only inside this rollback test.
  update public.auction_duck_races r set started_at=now()-interval '30 seconds',
    winner=(select e||'{"duck":1}'::jsonb from jsonb_array_elements(r.participants) e where e->>'id'=ids[1]::text)
  where id=race_id;
  select * into race from public.auction_duck_races where id=race_id;
  perform public.ymir_auction_batch('save_race',p_race=>race_id,p_placements=>(
    select jsonb_agg(jsonb_build_object('id',ids[n],'duck',d) order by n,d)
    from generate_series(1,6) n cross join lateral generate_series(1,case when n=1 then 2 else 1 end) d
  ));
  batch:=public.ymir_auction_batch('list')->0;
  assert jsonb_array_length(batch->'order')=6 and batch->'order'->1->>'id'=ids[2]::text;
  foreach i in array array[1,3,4] loop
    select revision into rev from public.auction_control where id=1;
    request_id:=gen_random_uuid();
    perform public.auction_admin_action('received','ymir',ids[i],rev,request_id);
    perform public.auction_admin_action('received','ymir',ids[i],rev,request_id);
    if i<>4 then
      assert (select ducks=1 from public.ymir_auction_registrations where id=ids[6]), 'Bonus arrived before the last receipt';
    end if;
  end loop;
  assert (select count(*)=3 from public.ymir_auction_history where batch_id=race_id);
  assert (select closed_at is not null from public.ymir_auction_batches where ymir_auction_batches.race_id=(batch->>'id')::uuid);
  assert (select ducks=2 from public.ymir_auction_registrations where id=ids[2]), 'Passed player should gain the same bonus';
  assert (select ducks=2 from public.ymir_auction_registrations where id=ids[6]), 'Waiting player needs exactly one duck';
  select revision into rev from public.auction_control where id=1;
  perform public.undo_auction_action(request_id,rev);
  assert (select closed_at is null from public.ymir_auction_batches where ymir_auction_batches.race_id=(batch->>'id')::uuid);
  assert (select count(*)=2 from public.ymir_auction_history where batch_id=race_id);
  assert (select ducks=1 from public.ymir_auction_registrations where id=ids[6]), 'Undo must reverse the bonus';
end;
$test$;
rollback;
