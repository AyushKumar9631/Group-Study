-- Run after study.sql and leaderboard.sql. Existing sessions keep their paths.
begin;
alter table public.nook_items drop constraint if exists nook_items_depth_check;
alter table public.nook_items add constraint nook_items_depth_check check(depth between 1 and 4);

-- topic_id remains the selected room ID. For depth 4 it points to the subtopic.
-- Save the parent too, so syllabus changes never move time between leaderboards.
alter table public.nook_sessions add column if not exists parent_topic_id uuid;
create index if not exists nook_session_parent_topic on public.nook_sessions(parent_topic_id);

create or replace function public.nook_stamp_scope() returns trigger
language plpgsql set search_path='' as $$
begin
 select c.parent_id,c.id,case when leaf.depth=4 then t.id end
 into new.section_id,new.chapter_id,new.parent_topic_id
 from public.nook_items leaf
 join public.nook_items t on t.id=case when leaf.depth=4 then leaf.parent_id else leaf.id end
 join public.nook_items c on c.id=t.parent_id
 where leaf.id=new.topic_id;
 return new;
end $$;
revoke all on function public.nook_stamp_scope() from public,anon,authenticated;

create or replace function public.nook_timer(op text, target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid := auth.uid();
 s public.nook_sessions%rowtype;
 ts timestamptz;
begin
 if uid is null then raise exception 'Sign in again.'; end if;
 select * into s from public.nook_sessions where user_id=uid and ended_at is null for update;
 ts := clock_timestamp();
 if op='start' and s.id is null then
   insert into public.nook_sessions(user_id,topic_id,path,started_at,running_since)
   select uid,leaf.id,
     case when leaf.depth=4 then array[t.course,a.name,b.name,t.name,leaf.name]
          else array[t.course,a.name,b.name,t.name] end,ts,ts
   from public.nook_items leaf
   join public.nook_items t on t.id=case when leaf.depth=4 then leaf.parent_id else leaf.id end
   join public.nook_items b on b.id=t.parent_id
   join public.nook_items a on a.id=b.parent_id
   where leaf.id=target and leaf.depth in (3,4) and t.depth=3
     and not exists(select 1 from public.nook_items child where child.parent_id=leaf.id)
   returning * into s;
   if not found then raise exception 'The syllabus changed. Refresh and choose a topic or subtopic.'; end if;
 elsif op='status' then null;
 elsif s.id is null or target is distinct from s.id then
   raise exception 'Timer changed. Refresh to continue.';
 elsif op='resume' and s.running_since is null then
   update public.nook_sessions set running_since=ts where id=s.id and user_id=uid returning * into s;
 elsif op='finish' or (op='pause' and s.running_since is not null) then
   update public.nook_sessions set
    elapsed_ms=s.elapsed_ms+greatest(0,round(extract(epoch from (ts-coalesce(s.running_since,ts)))*1000)::bigint),
    running_since=null, ended_at=case when op='finish' then ts end
   where id=s.id and user_id=uid returning * into s;
 else raise exception 'Timer changed. Refresh to continue.';
 end if;
 return jsonb_build_object('session',case when s.id is not null then to_jsonb(s) end,'now',ts);
end $$;
revoke all on function public.nook_timer(text,uuid) from public,anon,authenticated;
grant execute on function public.nook_timer(text,uuid) to authenticated;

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
   and (p_item is null or s.section_id=p_item or s.chapter_id=p_item or s.topic_id=p_item or s.parent_topic_id=p_item)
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
