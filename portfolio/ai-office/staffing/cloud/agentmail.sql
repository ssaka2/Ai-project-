alter table public.desk_data add column mail_activated boolean not null default false;
update public.desk_data set mail_sender=(select description from vault.secrets where name='staffing_agentmail'),mail_verified_at=null where id=1;
create function public.staffing_transport(op text, args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare mailbox text; message jsonb;
begin
 select description into mailbox from vault.secrets where name='staffing_agentmail';
 if mailbox is null then raise exception 'Agent mailbox missing'; end if;
 if op='config' then
  return jsonb_build_object('key',(select decrypted_secret from vault.decrypted_secrets where name='staffing_agentmail'),'inbox',mailbox,'activated',(select mail_activated from public.desk_data where id=1));
 elsif op='activate' then
  update public.desk_data set mail_activated=true, mail_verified_at=now() where id=1 and mail_sender=mailbox;
 elsif op='heartbeat' then
  update public.desk_data set mail_verified_at=now() where id=1 and mail_activated and mail_sender=mailbox;
 elsif op='next' then
  return staffing.next_mail();
 elsif op='claim' then
  perform pg_advisory_xact_lock(42068);
  if (select count(*) from staffing.mail where claimed_at>now()-interval '24 hours')>=4 then return 'false'::jsonb;end if;
  message=staffing.next_mail();
  if message is distinct from args then return 'false'::jsonb;end if;
  return to_jsonb(staffing.claim((args->>'id')::uuid,args->>'status'));
 elsif op='finish' then
  perform staffing.finish((args->>'id')::uuid,args->>'outcome',args->>'receipt',coalesce(args->>'thread',''));
 else raise exception 'Unknown operation'; end if;
 return 'true'::jsonb;
end $$;
revoke all on function public.staffing_transport(text,jsonb) from public,anon,authenticated;
grant execute on function public.staffing_transport(text,jsonb) to service_role;
create function staffing.poll_mail() returns bigint language sql security definer set search_path='' as $$
 select net.http_post(url:='https://szalpqiidotcpkvzawuz.supabase.co/functions/v1/staffing',
 headers:=jsonb_build_object('Content-Type','application/json','x-desk-key',(select decrypted_secret from vault.decrypted_secrets where name='staffing_worker')),
 body:='{"action":"dispatch"}'::jsonb,timeout_milliseconds:=40000)
$$;
revoke all on function staffing.poll_mail() from public,anon,authenticated;
