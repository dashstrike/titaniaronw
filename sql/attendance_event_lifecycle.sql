-- Apply after attendance_setup.sql and admin_delete_attendance_event.sql.
begin;

alter table public.attendance_events drop constraint if exists attendance_events_status_check;
alter table public.attendance_events add constraint attendance_events_status_check
  check (status in ('upcoming', 'open', 'closed', 'cancelled'));

-- Serialize RSVP and attendance writes with cancellation, including Worker writes
-- that passed the initial event check before cancellation was committed.
create or replace function public.guard_cancelled_attendance_record()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  event_status text;
begin
  select status into event_status
  from public.attendance_events
  where id = new.event_id
  for share;

  if event_status = 'cancelled' then
    raise exception 'This attendance event was cancelled.';
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_cancelled_attendance_record() from public, anon, authenticated;

drop trigger if exists attendance_records_guard_cancelled on public.attendance_records;
create trigger attendance_records_guard_cancelled
before insert or update on public.attendance_records
for each row execute function public.guard_cancelled_attendance_record();

-- Keep the existing admin-only RPC and check status in the same write.
create or replace function public.admin_delete_attendance_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and approved = true and role = 'admin'
  ) then
    raise exception 'Admin access is required.';
  end if;

  delete from public.attendance_events
  where id = p_event_id and status in ('open', 'upcoming');

  if not found then
    raise exception 'Only an open or upcoming attendance event can be deleted.';
  end if;
end;
$$;

revoke execute on function public.admin_delete_attendance_event(uuid) from public, anon;
grant execute on function public.admin_delete_attendance_event(uuid) to authenticated;

commit;
