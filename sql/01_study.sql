-- Run once as the project owner in Supabase SQL Editor.
begin;
create table public.nook_admin (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade
);
alter table public.nook_admin enable row level security;
revoke all on public.nook_admin from public,anon,authenticated;
grant select on public.nook_admin to authenticated;
create policy own_admin on public.nook_admin for select to authenticated using (user_id = (select auth.uid()));

-- 1 = section, 2 = chapter, 3 = topic. Composite FK enforces course and depth.
create table public.nook_items (
  id uuid primary key default gen_random_uuid(),
  course text not null check(course in ('BAMS','MBBS')),
  depth smallint not null check(depth between 1 and 3),
  parent_id uuid,
  parent_depth smallint generated always as (depth-1) stored,
  name text not null check(length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default clock_timestamp(),
  unique(id,course,depth),
  check ((depth=1) = (parent_id is null)),
  foreign key(parent_id,course,parent_depth) references public.nook_items(id,course,depth) on delete cascade
);
create unique index nook_unique_name on public.nook_items(course,parent_id,lower(btrim(name))) nulls not distinct;
create index nook_children on public.nook_items(parent_id,created_at);
alter table public.nook_items enable row level security;
revoke all on public.nook_items from public,anon,authenticated;
grant select,delete,insert(course,depth,parent_id,name),update(name) on public.nook_items to authenticated;
create policy read_syllabus on public.nook_items for select to authenticated using(true);
create policy manage_syllabus on public.nook_items for all to authenticated
 using (exists(select 1 from public.nook_admin where user_id = (select auth.uid())))
 with check (exists(select 1 from public.nook_admin where user_id = (select auth.uid())));
insert into public.nook_items(course,depth,name) values
 ('BAMS',1,'BAMS 1st Proff'),('BAMS',1,'BAMS 2nd Proff'),('BAMS',1,'BAMS 3rd Proff');

-- Keep names as they were when the student started, even after a syllabus change.
create table public.nook_sessions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 topic_id uuid,
 path text[] not null,
 started_at timestamptz not null default clock_timestamp(),
 running_since timestamptz,
 elapsed_ms bigint not null default 0,
 ended_at timestamptz
);
create unique index nook_one_active on public.nook_sessions(user_id) where ended_at is null;
create index nook_history on public.nook_sessions(user_id,ended_at desc);
alter table public.nook_sessions enable row level security;
revoke all on public.nook_sessions from public,anon,authenticated;
grant select on public.nook_sessions to authenticated;
create policy own_history on public.nook_sessions for select to authenticated using(user_id=(select auth.uid()));

-- Only this function can change timers. The caller supplies neither user nor duration.
create function public.nook_timer(op text, target uuid default null)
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
   select uid,t.id,array[t.course,a.name,b.name,t.name],ts,ts
   from public.nook_items t join public.nook_items b on b.id=t.parent_id
   join public.nook_items a on a.id=b.parent_id where t.depth=3 and t.id=target
   returning * into s;
   if not found then raise exception 'Topic no longer available. Refresh the list.'; end if;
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
commit;
