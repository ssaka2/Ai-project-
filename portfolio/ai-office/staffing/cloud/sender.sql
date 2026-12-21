alter table public.desk_data add column mail_sender text, add column mail_verified_at timestamptz;
alter function staffing.claim(uuid,text) rename to claim_ready;
create function staffing.claim(k uuid, expected text) returns boolean language plpgsql set search_path='' as $$
begin
 if not exists(select from public.desk_data where id=1 and mail_sender is not null and mail_verified_at between now()-interval '4 hours' and now())
 then return false; end if;
 return staffing.claim_ready(k,expected);
end $$;
revoke all on function staffing.claim_ready(uuid,text) from public,anon,authenticated;
revoke all on function staffing.claim(uuid,text) from public,anon,authenticated;
