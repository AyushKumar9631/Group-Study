-- Apply after subtopics.sql, profile.sql and progress.sql.
begin;
-- Separate leaderboard identifiers from Auth and session IDs.
create table if not exists public.nook_student_keys (
 user_id uuid primary key references auth.users(id) on delete cascade,
 student_id uuid unique not null default gen_random_uuid()
);
alter table public.nook_student_keys enable row level security;
revoke all on public.nook_student_keys from public,anon,authenticated;

create or replace function public.nook_register_student() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.nook_student_keys(user_id) values(new.user_id) on conflict do nothing;
 return new;
end $$;
revoke all on function public.nook_register_student() from public,anon,authenticated;
create or replace trigger nook_register_student after insert on public.nook_sessions
 for each row execute function public.nook_register_student();
insert into public.nook_student_keys(user_id)
 select distinct user_id from public.nook_sessions on conflict do nothing;

-- A version changes only when the photo changes. Do not download photos every 15s.
alter table public.nook_profiles add column if not exists picture_version uuid default gen_random_uuid();
create or replace function public.nook_picture_version() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' or new.photo is distinct from old.photo then
   new.picture_version:=gen_random_uuid();
 else new.picture_version:=old.picture_version;
 end if;
 return new;
end $$;
revoke all on function public.nook_picture_version() from public,anon,authenticated;
create or replace trigger nook_picture_version before insert or update on public.nook_profiles
 for each row execute function public.nook_picture_version();

create or replace function public.nook_pictures(p_students uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(k.student_id,p.photo),'{}'::jsonb)
 from public.nook_student_keys k join public.nook_profiles p using(user_id)
 where auth.uid() is not null and k.student_id=any(p_students[1:10])
   and p.photo is not null and exists(select 1 from public.nook_sessions s where s.user_id=k.user_id)
$$;
revoke all on function public.nook_pictures(uuid[]) from public,anon,authenticated;
grant execute on function public.nook_pictures(uuid[]) to authenticated;

-- Explicit allowlist. Never return an Auth row, a profile row or session-level data.
create or replace function public.nook_student(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare student uuid; result jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in required'; end if;
 select k.user_id into student from public.nook_student_keys k where k.student_id=p_student
   and exists(select 1 from public.nook_sessions s where s.user_id=k.user_id);
 if student is null then raise exception 'This student is no longer on the leaderboard.'; end if;
 with leaves as (
   select i.course,i.id,c.item_id is not null as completed
   from public.nook_items i left join public.nook_completions c on c.item_id=i.id and c.user_id=student
   where i.depth in (3,4) and not exists(select 1 from public.nook_items child where child.parent_id=i.id)
 ), courses as (
   select course,count(*) as total,count(*) filter(where completed) as done from leaves group by course
 ), totals as (
   select s.user_id,floor(sum(s.elapsed_ms + case when s.running_since is null then 0
     else greatest(0,extract(epoch from (statement_timestamp()-s.running_since))*1000) end)/1000)::bigint seconds,
     count(*) filter(where s.ended_at is not null) sessions
   from public.nook_sessions s group by s.user_id
 ), ranked as (
   select *,rank() over(order by seconds desc) as place from totals
 ), student_name as (
   select left(btrim(u.raw_user_meta_data->>'full_name'),80) as name from auth.users u where u.id=student
 )
 select jsonb_build_object(
   'name',case when n.name is null or n.name='' or n.name like '%@%' then 'Student' else n.name end,
   'photo',p.photo,'college',p.college,'course',p.course,'study_year',p.study_year,
   'seconds',r.seconds,'sessions',r.sessions,'rank',r.place,
   'total',(select count(*) from leaves),'done',(select count(*) from leaves where completed),
   'courses',coalesce((select jsonb_agg(jsonb_build_object('course',course,'total',total,'done',done) order by course) from courses),'[]'::jsonb)
 ) into result
 from student_name n cross join ranked r left join public.nook_profiles p on p.user_id=r.user_id
 where r.user_id=student;
 return result;
end $$;
revoke all on function public.nook_student(uuid) from public,anon,authenticated;
grant execute on function public.nook_student(uuid) to authenticated;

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
  select r.*,k.student_id,case when p.photo is not null then p.picture_version end as picture,split_part(btrim(coalesce(u.raw_user_meta_data->>'full_name','')),' ',1) first_name
  from ranked r join auth.users u on u.id=r.user_id
  join public.nook_student_keys k on k.user_id=r.user_id
  left join public.nook_profiles p on p.user_id=r.user_id
  where r.pos between 10::bigint*p_page+1 and 10::bigint*p_page+10
 )
 select jsonb_build_object(
   'count',(select count(*) from ranked),
   'mine',(select place from ranked where user_id=viewer),
   'rows',coalesce(jsonb_agg(jsonb_build_object(
      'name',case when first_name='' or first_name like '%@%' then 'Student' else left(first_name,36) end,
      'student',student_id,'picture',picture,'place',place,'seconds',seconds,'me',user_id=viewer
    ) order by pos),'[]'::jsonb)
 ) into result from selected;
 return result;
end $$;
revoke all on function public.nook_leaderboard(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.nook_leaderboard(text,uuid,integer) to authenticated;
commit;
