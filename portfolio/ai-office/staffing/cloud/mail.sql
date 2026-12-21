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
 and not (c ? 'demo' or j ? 'demo') and position(lower(i->>'mailTo') in lower(j->>'description'))>0
 and not exists(select from jsonb_array_elements(d.state->'items') z where z->>'candidate_id'=c->>'id' and z->>'stage' in ('accepted','placed'))
 on conflict do nothing;
end $$;
create function staffing.next_mail() returns jsonb language plpgsql set search_path='' as $$
declare packet jsonb;
begin
 perform pg_advisory_xact_lock(42068);
 perform staffing.reconcile();
 select jsonb_build_object('id',m.case_id,'recipient',m.recipient,'status',m.status,'thread',m.thread_id,
 'message',m.message_id,'posting',j,'name',c->>'name','contact',c->>'email','resume',i->>'resume','letter',i->>'cover_letter')
 into packet from staffing.mail m, public.desk_data d,jsonb_array_elements(d.state->'items') i,
 jsonb_array_elements(d.state->'candidates') c,jsonb_array_elements(d.state->'jobs') j
 where m.case_id::text=i->>'id' and i->>'candidate_id'=c->>'id' and i->>'job_id'=j->>'id'
 and (m.status='queued' or (m.status='sent' and m.due_at<=now())) order by m.created_at limit 1;
 return packet;
end $$;
create function staffing.claim(k uuid, expected text) returns boolean language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(42068);
 perform staffing.reconcile();
 update staffing.mail set status=case expected when 'queued' then 'sending' else 'following' end,claimed_at=now()
 where case_id=k and status=expected and (expected='queued' or (expected='sent' and due_at<=now()));
 return found;
end $$;
create function staffing.finish(k uuid, outcome text, receipt text, thread text default '') returns void language plpgsql set search_path='' as $$
declare prev text; doc jsonb; idx int; event jsonb; nextdate timestamptz;
begin
 select status into prev from staffing.mail where case_id=k for update;
 if prev is null or not ((prev='sending' and outcome='sent') or (prev='following' and outcome='followed')
 or (prev in ('sending','following','queued','sent') and outcome in ('hold','replied','stopped'))) or length(trim(coalesce(receipt,'')))=0 then raise exception 'Invalid delivery confirmation'; end if;
 if outcome='sent' and coalesce(thread,'')='' then raise exception 'Thread required'; end if;
 select t into nextdate from generate_series(now()+interval '1 day',now()+interval '10 days',interval '1 day') t where extract(isodow from t)<6 order by t offset 4 limit 1;
 update staffing.mail set status=outcome,details=left(receipt,250),
 message_id=case when outcome='sent' then receipt else message_id end,thread_id=case when outcome='sent' then thread else thread_id end,
 sent_at=case when outcome='sent' then now() else sent_at end,due_at=case when outcome='sent' then nextdate end,
 followup_id=case when outcome='followed' then receipt else followup_id end where case_id=k;
 select state into doc from public.desk_data where id=1 for update;
 select ord-1 into idx from jsonb_array_elements(doc->'items') with ordinality a(item,ord) where item->>'id'=k::text;
 if idx is null then return; end if;
 event=doc->'items'->idx;
 if outcome='sent' and event->>'stage'='approved' then event=event||jsonb_build_object('stage','applied','updated_at',now()); end if;
 event=event||jsonb_build_object('mailStatus',outcome,'history',(event->'history')||jsonb_build_array(jsonb_build_object('stage',event->>'stage','at',now(),'note','Email '||outcome,'evidence',left(receipt,250))));
 update public.desk_data set state=jsonb_set(doc,array['items',idx::text],event),revision=revision+1 where id=1;
end $$;
