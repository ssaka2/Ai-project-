-- Apply after sender.sql and agentmail.sql with dispatch paused.
begin;
create or replace function staffing.listing_open(j jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare checked timestamptz;
begin
 if j->>'listing' is distinct from 'open' or j->>'verified_at' is null then return false; end if;
 checked := (j->>'verified_at')::timestamptz;
 return checked <= statement_timestamp() and checked > statement_timestamp()-interval '24 hours';
exception when data_exception then return false;
end $$;
revoke all on function staffing.listing_open(jsonb) from public,anon,authenticated;

create or replace function staffing.reconcile() returns void language plpgsql set search_path='' as $$
begin
 update staffing.mail m set status='stopped',details='Consent or case no longer active'
 where status in ('queued','sent') and not exists (
 select 1 from public.desk_data d, jsonb_array_elements(d.state->'items') i,
 jsonb_array_elements(d.state->'candidates') c
 where i->>'id'=m.case_id::text and c->>'id'=i->>'candidate_id' and c->>'consent'='true'
 and i->>'mailTo'=m.recipient and i->>'stage'=case when m.status='queued' then 'approved' else 'applied' end
 and not exists(select from jsonb_array_elements(d.state->'items') z where z->>'candidate_id'=c->>'id' and z->>'stage' in ('accepted','placed')));
 insert into staffing.mail(case_id,recipient)
 select (i->>'id')::uuid,i->>'mailTo' from public.desk_data d,jsonb_array_elements(d.state->'items') i,
 jsonb_array_elements(d.state->'candidates') c, jsonb_array_elements(d.state->'jobs') j
 where i->>'candidate_id'=c->>'id' and i->>'job_id'=j->>'id' and c->>'consent'='true'
 and i->>'stage'='approved' and i->>'mailTo' is not null and i->'questions'='[]' and i->'blockers'='[]'
 and staffing.listing_open(j)
 and not (c ? 'demo' or j ? 'demo') and position(lower(i->>'mailTo') in lower(j->>'description'))>0
 and not exists(select from jsonb_array_elements(d.state->'items') z where z->>'candidate_id'=c->>'id' and z->>'stage' in ('accepted','placed'))
 -- A new explicit queue request may replace a cancelled, never-claimed packet.
 on conflict (case_id) do update set status='queued', recipient=excluded.recipient,
 created_at=now(), details=null
 where staffing.mail.details='Consent or case no longer active'
 and staffing.mail.status='stopped' and staffing.mail.claimed_at is null
 and staffing.mail.message_id is null and staffing.mail.sent_at is null;
end $$;
create or replace function staffing.next_mail() returns jsonb language plpgsql set search_path='' as $$
declare packet jsonb;
begin
 perform pg_advisory_xact_lock(42068);
 perform 1 from public.desk_data where id=1 for share;
 perform staffing.reconcile();
 select jsonb_build_object('id',m.case_id,'recipient',m.recipient,'status',m.status,'thread',m.thread_id,
 'message',m.message_id,'posting',j,'name',c->>'name','contact',c->>'email','resume',i->>'resume','letter',i->>'cover_letter')
 into packet from staffing.mail m, public.desk_data d,jsonb_array_elements(d.state->'items') i,
 jsonb_array_elements(d.state->'candidates') c,jsonb_array_elements(d.state->'jobs') j
 where m.case_id::text=i->>'id' and i->>'candidate_id'=c->>'id' and i->>'job_id'=j->>'id'
 and staffing.listing_open(j) and i->>'mailTo'=m.recipient
 and (m.status='queued' or (m.status='sent' and m.due_at<=now())) order by m.created_at limit 1;
 return packet;
end $$;
create or replace function staffing.claim_ready(k uuid, expected text) returns boolean language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(42068);
 perform 1 from public.desk_data where id=1 for share;
 perform staffing.reconcile();
 update staffing.mail set status=case expected when 'queued' then 'sending' else 'following' end,claimed_at=now()
 where exists (
   select from public.desk_data d, jsonb_array_elements(d.state->'items') i,
   jsonb_array_elements(d.state->'jobs') j
   where i->>'id'=k::text and i->>'job_id'=j->>'id' and staffing.listing_open(j)
 ) and case_id=k and status=expected and (expected='queued' or (expected='sent' and due_at<=now()));
 return found;
end $$;
commit;
