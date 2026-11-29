begin;

alter table public.personal_tickets add column completed_at timestamptz;

-- Historical completions have no dedicated timestamp. Preserve their last known update.
alter table public.personal_tickets disable trigger personal_tickets_updated;
update public.personal_tickets
set completed_at = updated_at
where status = 'Done';
alter table public.personal_tickets enable trigger personal_tickets_updated;

create function tickets_private.track_ticket_completion() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status is distinct from 'Done' then
    new.completed_at := null;
  elsif tg_op = 'INSERT' then
    new.completed_at := statement_timestamp();
  elsif old.status is distinct from 'Done' then
    new.completed_at := statement_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function tickets_private.track_ticket_completion() from public, anon;
create trigger personal_tickets_completion
before insert or update of status on public.personal_tickets
for each row execute function tickets_private.track_ticket_completion();

commit;
