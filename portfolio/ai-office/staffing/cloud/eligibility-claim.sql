-- Apply after revalidation.sql. The locked claim compares the entire packet, including revision.
create or replace function staffing.next_mail() returns jsonb language plpgsql set search_path='' as $$
declare packet jsonb;
begin
 perform pg_advisory_xact_lock(42068);
 perform 1 from public.desk_data where id=1 for share;
 perform staffing.reconcile();
 select jsonb_build_object('revision',d.revision,'id',m.case_id,'recipient',m.recipient,'status',m.status,'thread',m.thread_id,
 'message',m.message_id,'posting',j,'name',c->>'name','contact',c->>'email','resume',i->>'resume','letter',i->>'cover_letter')
 into packet from staffing.mail m, public.desk_data d,jsonb_array_elements(d.state->'items') i,
 jsonb_array_elements(d.state->'candidates') c,jsonb_array_elements(d.state->'jobs') j
 where m.case_id::text=i->>'id' and i->>'candidate_id'=c->>'id' and i->>'job_id'=j->>'id'
 and staffing.listing_open(j) and i->>'mailTo'=m.recipient
 and (m.status='queued' or (m.status='sent' and m.due_at<=now())) order by m.created_at limit 1;
 return packet;
end $$;
