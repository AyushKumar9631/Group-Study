-- Apply after study.sql. Existing sessions remain the source of truth.
begin;
alter table public.nook_sessions
 add column if not exists section_id uuid,
 add column if not exists chapter_id uuid;

-- Save stable identifiers so renames and later deletions don't change totals.
update public.nook_sessions s
set section_id = c.parent_id, chapter_id = c.id
from public.nook_items t join public.nook_items c on c.id = t.parent_id
where t.id = s.topic_id and s.chapter_id is null;

create or replace function public.nook_stamp_scope() returns trigger
language plpgsql set search_path = '' as $$
begin
 select c.parent_id,c.id into new.section_id,new.chapter_id
 from public.nook_items t join public.nook_items c on c.id=t.parent_id
 where t.id=new.topic_id;
 return new;
end $$;
revoke all on function public.nook_stamp_scope() from public,anon,authenticated;
create or replace trigger nook_stamp_scope before insert on public.nook_sessions
for each row execute function public.nook_stamp_scope();

create index if not exists nook_session_course on public.nook_sessions ((path[1]));
create index if not exists nook_session_section on public.nook_sessions (section_id);
create index if not exists nook_session_chapter on public.nook_sessions (chapter_id);
create index if not exists nook_session_topic on public.nook_sessions (topic_id);

-- Aggregate only. No session rows, timestamps, user IDs or emails leave this function.
create or replace function public.nook_leaderboard(
 p_course text default null, p_item uuid default null, p_page integer default 0
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
 viewer uuid := auth.uid();
 result jsonb;
begin
 if viewer is null then raise exception 'Sign in required'; end if;
 if p_page is null or p_page < 0 or p_course not in ('BAMS','MBBS') then
   raise exception 'Invalid leaderboard';
 end if;
 with totals as (
  select s.user_id, floor(sum(s.elapsed_ms + case when s.running_since is null then 0
   else greatest(0,extract(epoch from (statement_timestamp()-s.running_since))*1000) end)/1000)::bigint seconds
  from public.nook_sessions s
  where (p_course is null or s.path[1]=p_course)
   and (p_item is null or s.section_id=p_item or s.chapter_id=p_item or s.topic_id=p_item)
  group by s.user_id
 ), ranked as (
  select user_id, seconds, rank() over(order by seconds desc) place,
    row_number() over(order by seconds desc,user_id) pos
  from totals
 ), selected as (
  select r.*,split_part(btrim(coalesce(u.raw_user_meta_data->>'full_name','')),' ',1) first_name
  from ranked r join auth.users u on u.id=r.user_id
  where r.pos between 10::bigint*p_page+1 and 10::bigint*p_page+10
 )
 select jsonb_build_object(
   'count',(select count(*) from ranked),
   'mine',(select place from ranked where user_id=viewer),
   'rows',coalesce(jsonb_agg(jsonb_build_object(
      'name',case when first_name='' or first_name like '%@%' then 'Student' else left(first_name,36) end,
      'place',place,'seconds',seconds,'me',user_id=viewer
    ) order by pos),'[]'::jsonb)
 ) into result from selected;
 return result;
end $$;
revoke all on function public.nook_leaderboard(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.nook_leaderboard(text,uuid,integer) to authenticated;
commit;
