create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema if not exists staffing;
revoke all on schema staffing from public, anon, authenticated;
create table public.desk_data (
 id int primary key check(id=1),
 state jsonb not null,
 revision bigint not null default 0,
 last_scan timestamptz,
 health text default 'Waiting for first scan'
);
alter table public.desk_data enable row level security;
revoke all on public.desk_data from public,anon,authenticated;
grant select,update on public.desk_data to service_role;
insert into public.desk_data(id,state) values(1,'{"jobs":[],"items":[],"boards":[],"candidates":[]}');
select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'staffing_worker');
select vault.create_secret(encode(extensions.gen_random_bytes(24),'hex'),'staffing_operator','Staffing Desk access for ssaka2@govst.edu');
create function public.desk_access(passcode text, worker boolean)
returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from vault.decrypted_secrets where name=case when worker then 'staffing_worker' else 'staffing_operator' end and decrypted_secret=passcode)
$$;
revoke all on function public.desk_access from public,anon,authenticated;
grant execute on function public.desk_access to service_role;
create table staffing.mail (
 case_id uuid primary key,
 recipient text not null,
 status text not null default 'queued',
 created_at timestamptz default now(),
 sent_at timestamptz, due_at timestamptz, thread_id text, message_id text, followup_id text, details text,
 claimed_at timestamptz
);
alter table staffing.mail enable row level security;
