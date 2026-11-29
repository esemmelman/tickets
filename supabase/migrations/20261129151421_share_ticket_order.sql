create table public.personal_ticket_orders (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ticket_ids bigint[] not null default '{}',
  revision bigint not null default 0
);

alter table public.personal_ticket_orders enable row level security;
revoke all on public.personal_ticket_orders from public, anon, authenticated;
grant select, insert (user_id, ticket_ids, revision), update (ticket_ids, revision) on public.personal_ticket_orders to authenticated;
create policy personal_ticket_orders_owner on public.personal_ticket_orders for all to authenticated
using (user_id = (select auth.uid()) and (select tickets_private.recent_password()))
with check (user_id = (select auth.uid()) and (select tickets_private.recent_password()));

insert into public.personal_ticket_orders (user_id, ticket_ids)
select user_id, array_agg(id order by id desc)
from public.personal_tickets
group by user_id;
