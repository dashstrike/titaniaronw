-- Latest Discord voice capture per attendance event. Apply manually to the intended project.
begin;
create table public.attendance_voice_snapshots (
  event_id uuid primary key references public.attendance_events(id) on delete cascade,
  captured_at timestamptz not null,
  channels jsonb not null,
  members jsonb not null,
  unmatched jsonb not null default '[]'::jsonb,
  applied_at timestamptz,
  check (jsonb_typeof(channels) = 'object'),
  check (jsonb_typeof(members) = 'array'),
  check (jsonb_typeof(unmatched) = 'array')
);
alter table public.attendance_voice_snapshots enable row level security;
revoke all on public.attendance_voice_snapshots from public, anon, authenticated;
grant select on public.attendance_voice_snapshots to authenticated;
grant select, insert, update, delete on public.attendance_voice_snapshots to service_role;
create policy attendance_voice_snapshots_approved_read
on public.attendance_voice_snapshots for select to authenticated
using (exists (select 1 from public.profiles where id = (select auth.uid()) and approved));

alter table public.attendance_records add column actual_source text
  check (actual_source is null or actual_source in ('manual', 'discord'));

-- Browser writes can never claim to be the private Discord Worker.
create function public.attendance_actual_source_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_setting('request.jwt.claim.role', true) = 'authenticated' then
    if tg_op = 'INSERT' or new.actual_status is distinct from old.actual_status
       or new.actual_source is distinct from old.actual_source then
      new.actual_source := case when new.actual_status is null then null else 'manual' end;
    end if;
  end if;
  return new;
end $$;
create trigger attendance_actual_source_guard
before insert or update on public.attendance_records
for each row execute function public.attendance_actual_source_guard();

-- Called only by the private Worker service role after Discord Gateway capture.
create function public.save_attendance_voice_snapshot(
  p_event_id uuid, p_captured_at timestamptz, p_channels jsonb,
  p_members jsonb, p_unmatched jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.attendance_events
                 where id = p_event_id and status = 'open') then
    raise exception 'Attendance event is not open';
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
revoke all on function public.save_attendance_voice_snapshot(uuid,timestamptz,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.save_attendance_voice_snapshot(uuid,timestamptz,jsonb,jsonb,jsonb) to service_role;

-- One transaction applies the saved capture. Existing manual statuses are preserved.
create function public.apply_attendance_voice_snapshot(p_event_id uuid, p_captured_at timestamptz)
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
  if not exists (select 1 from public.attendance_events where id = p_event_id and status = 'open') then
    raise exception 'Attendance event is not open';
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
revoke all on function public.apply_attendance_voice_snapshot(uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.apply_attendance_voice_snapshot(uuid,timestamptz) to service_role;
commit;
