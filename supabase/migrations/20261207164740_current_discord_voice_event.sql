-- A website event is usable on its date while status is still upcoming.
-- Closed and future events remain ineligible for voice capture.
begin;

create or replace function public.save_attendance_voice_snapshot(
  p_event_id uuid, p_captured_at timestamptz, p_channels jsonb,
  p_members jsonb, p_unmatched jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.attendance_events
                 where id = p_event_id
                   and event_date = (now() at time zone 'Asia/Kuala_Lumpur')::date
                   and status in ('open','upcoming')) then
    raise exception 'Attendance event is not current';
  end if;
  if jsonb_typeof(p_channels) <> 'object' or jsonb_typeof(p_members) <> 'array'
     or jsonb_typeof(p_unmatched) <> 'array' then
    raise exception 'Invalid voice snapshot';
  end if;
  insert into public.attendance_voice_snapshots
    (event_id, captured_at, channels, members, unmatched, applied_at)
  values (p_event_id, p_captured_at, p_channels, p_members, p_unmatched, null)
  on conflict (event_id) do update set
    captured_at = excluded.captured_at, channels = excluded.channels,
    members = excluded.members, unmatched = excluded.unmatched, applied_at = null
  where public.attendance_voice_snapshots.captured_at <= excluded.captured_at;
end $$;

create or replace function public.apply_attendance_voice_snapshot(p_event_id uuid, p_captured_at timestamptz)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  snap public.attendance_voice_snapshots%rowtype;
  applied_count integer;
begin
  select * into snap from public.attendance_voice_snapshots
    where event_id = p_event_id for update;
  if not found or snap.captured_at <> p_captured_at then
    raise exception 'Voice snapshot was replaced';
  end if;
  if not exists (select 1 from public.attendance_events
                 where id = p_event_id
                   and event_date = (now() at time zone 'Asia/Kuala_Lumpur')::date
                   and status in ('open','upcoming')) then
    raise exception 'Attendance event is not current';
  end if;
  update public.attendance_records r
     set actual_status = null, actual_source = null
   where r.event_id = p_event_id and r.actual_source = 'discord'
     and not exists (select 1 from jsonb_array_elements(snap.members) m
                     where m->>'member_id' = r.member_id);
  insert into public.attendance_records (event_id, member_id, member_name, actual_status, actual_source)
  select p_event_id, m->>'member_id', m->>'name', 'present', 'discord'
  from jsonb_array_elements(snap.members) m
  where length(m->>'member_id') between 1 and 120
  on conflict (event_id, member_id) do update set
    actual_status = 'present', actual_source = 'discord'
  where public.attendance_records.actual_status is null
     or public.attendance_records.actual_source = 'discord';
  get diagnostics applied_count = row_count;
  update public.attendance_voice_snapshots set applied_at = now()
    where event_id = p_event_id;
  return applied_count;
end $$;

-- CREATE OR REPLACE retains the earlier service-role-only execute grants.
commit;
