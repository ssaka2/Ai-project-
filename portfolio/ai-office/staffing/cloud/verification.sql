create table staffing.mail_invite (
 digest bytea primary key, expires timestamptz not null,
 attempts integer not null default 0
);
revoke all on staffing.mail_invite from public,anon,authenticated;
create function public.staffing_use_invite(ticket text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update staffing.mail_invite set attempts=attempts+1
 where digest=sha256(convert_to(ticket,'UTF8')) and attempts<5 and expires>now()
 and exists(select 1 from public.desk_data where id=1 and not mail_activated);
 return found;
end $$;
revoke all on function public.staffing_use_invite(text) from public,anon,authenticated;
grant execute on function public.staffing_use_invite(text) to service_role;
