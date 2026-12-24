create function staffing.invoke(action text) returns bigint language sql security definer set search_path='' as $$
 select net.http_post(url:='https://szalpqiidotcpkvzawuz.supabase.co/functions/v1/staffing',
  headers:=jsonb_build_object('Content-Type','application/json','x-desk-key',(
  select decrypted_secret from vault.decrypted_secrets where name=case when action in ('probe','scan') then 'staffing_worker' else 'staffing_operator' end)),
  body:=jsonb_build_object('action',action),timeout_milliseconds:=40000)
$$;
revoke all on function staffing.invoke(text) from public,anon,authenticated;
select cron.schedule('desk-hourly','1 * * * *','select staffing.invoke(''scan'')');
select cron.schedule('desk-mail-reconcile','*/10 * * * *','select staffing.reconcile()');
