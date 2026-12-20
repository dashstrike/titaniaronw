-- DEVELOPMENT ONLY. Run after auction_item_batches.sql. All changes roll back.
begin;
do $test$
declare
  admin_id uuid;
  players text[];
  test_category text;
  test_item text;
  reg_table text;
  history_table text;
  item_column text;
  registration uuid;
  race uuid;
  revision_before bigint;
  final_request uuid;
  batch jsonb;
  receipt_total integer;
  waiting_ducks integer;
begin
  select id into admin_id from public.profiles where approved and role='admin' limit 1;
  assert admin_id is not null, 'Approved development admin required';
  assert not has_table_privilege('authenticated','public.auction_item_batches','SELECT');
  assert not has_function_privilege('anon','public.record_auction_item_outbid(uuid,text,bigint,uuid)','EXECUTE');
  assert not has_function_privilege('authenticated','private.record_item_batch_receipt(uuid,text,uuid,bigint,uuid)','EXECUTE');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  select array(select distinct m->>'id'
    from public.planner_state p cross join lateral jsonb_array_elements(p.state->'roster') m
    where p.id=1 and nullif(m->>'name','') is not null and nullif(m->>'id','') is not null
      and lower(coalesce(m->>'status','active'))<>'inactive' limit 3) into players;
  assert cardinality(players)=3, 'Three active roster entries required';

  for test_category,test_item in values ('card','fh'),('accessory','56009017'),('relic','str') loop
    reg_table:=test_category||'_auction_registrations';
    history_table:=test_category||'_auction_history';
    item_column:=test_category||'_id';
    execute format('delete from public.%I where %I=$1',history_table,item_column) using test_item;
    delete from public.auction_item_batches where category=test_category and item_id=test_item;
    delete from public.auction_duck_races where category=test_category and item_id=test_item;
    execute format('delete from public.%I where %I=$1',reg_table,item_column) using test_item;
    execute format('insert into public.%I(member_id,member_name,%I,ducks) values($1,''Test participant'',$3,2),($2,''Test waiter'',$3,1)',reg_table,item_column)
      using players[1],players[2],test_item;
    execute format('select id from public.%I where member_id=$1 and %I=$2',reg_table,item_column)
      into registration using players[1],test_item;
    select revision into revision_before from public.auction_control where id=1;
    batch:=public.auction_item_batch('enter',test_category,test_item,3,'Test batch',revision_before);
    race:=(batch->>'id')::uuid;
    assert public.auction_item_batch('enter',test_category,test_item,3,'Test batch',revision_before)->>'id'=race::text;
    perform public.auction_duck_race('start',race);
    update public.auction_duck_races r set started_at=clock_timestamp()-interval '30 seconds',
      winner=(select e||'{"duck":1}'::jsonb from jsonb_array_elements(r.participants) e where e->>'id'=registration::text)
    where r.id=race;
    perform public.auction_duck_race('finish',race);
    perform public.save_auction_duck_placements(race,(
      select jsonb_agg(jsonb_build_object('id',e->>'id','duck',duck,'member_name',e->>'member_name')
        order by (e->>'id'=registration::text) desc,duck)
      from public.auction_duck_races r cross join lateral jsonb_array_elements(r.participants) e
      cross join lateral generate_series(1,(e->>'ducks')::integer) duck where r.id=race
    ));
    batch:=public.auction_item_batch('list',test_category,p_race=>race)->0;
    assert jsonb_array_length(batch->'order')=2 and batch->'order'->0->>'id'=registration::text;
    perform public.auction_admin_action('received',test_category,registration,revision_before,gen_random_uuid());
    select revision into revision_before from public.auction_control where id=1;
    perform public.record_auction_item_outbid(race,players[3],revision_before,gen_random_uuid());
    execute format('select ducks from public.%I where member_id=$1 and %I=$2',reg_table,item_column)
      into waiting_ducks using players[2],test_item;
    assert waiting_ducks=1, 'The bonus must wait for the final receipt';
    select revision into revision_before from public.auction_control where id=1;
    final_request:=gen_random_uuid();
    perform public.record_auction_item_outbid(race,players[3],revision_before,final_request);
    perform public.record_auction_item_outbid(race,players[3],revision_before,final_request);
    execute format('select count(*) from public.%I where batch_id=$1 and member_id=$2 and won_by_outbid',history_table)
      into receipt_total using race,players[3];
    assert receipt_total=2, 'Both outbid wins must be recorded once';
    assert (select closed_at is not null from public.auction_item_batches where race_id=race);
    execute format('select ducks from public.%I where member_id=$1 and %I=$2',reg_table,item_column)
      into waiting_ducks using players[2],test_item;
    assert waiting_ducks=2, 'A waiting player must receive one bonus duck';
    select revision into revision_before from public.auction_control where id=1;
    perform public.undo_auction_action(final_request,revision_before);
    assert (select closed_at is null from public.auction_item_batches where race_id=race);
    execute format('select count(*) from public.%I where batch_id=$1 and member_id=$2 and won_by_outbid',history_table)
      into receipt_total using race,players[3];
    assert receipt_total=1, 'Undo must keep the first outbid receipt';
    execute format('select ducks from public.%I where member_id=$1 and %I=$2',reg_table,item_column)
      into waiting_ducks using players[2],test_item;
    assert waiting_ducks=1, 'Undo must reverse the final bonus';
  end loop;
end;
$test$;
rollback;
