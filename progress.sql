-- Apply after subtopics.sql in Supabase SQL Editor.
begin;
create table if not exists public.nook_completions (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item_id uuid not null references public.nook_items(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key(user_id,item_id)
);
create index if not exists nook_completions_item on public.nook_completions(item_id);
alter table public.nook_completions enable row level security;
revoke all on public.nook_completions from public,anon,authenticated;
grant select,delete,insert(item_id) on public.nook_completions to authenticated;
drop policy if exists nook_progress_read on public.nook_completions;
drop policy if exists nook_progress_mark on public.nook_completions;
drop policy if exists nook_progress_clear on public.nook_completions;
create policy nook_progress_read on public.nook_completions for select to authenticated
 using (user_id=(select auth.uid()));
create policy nook_progress_clear on public.nook_completions for delete to authenticated
 using (user_id=(select auth.uid()));
create policy nook_progress_mark on public.nook_completions for insert to authenticated
 with check (user_id=(select auth.uid()) and exists (
   select 1 from public.nook_items i where i.id=item_id and i.depth in (3,4)
   and not exists(select 1 from public.nook_items child where child.parent_id=i.id)
 ));

-- Only count the current leaves. A parent with one child is still a parent.
-- Return just the visible rows, including empty sections and chapters.
create or replace function public.nook_progress(p_course text default null, p_parent uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
 with recursive branch as (
   select i.id,i.depth,i.course,
     case when p_course is null then i.course else i.id::text end as root
   from public.nook_items i
   where i.parent_id is not distinct from p_parent
     and (p_course is null or i.course=p_course)
   union all
   select child.id,child.depth,child.course,b.root
   from branch b join public.nook_items child on child.parent_id=b.id
 ), leaves as (
   select b.root,b.id,c.item_id is not null as marked
   from branch b left join public.nook_completions c
     on c.item_id=b.id and c.user_id=(select auth.uid())
   where b.depth in (3,4) and not exists
    (select 1 from public.nook_items child where child.parent_id=b.id)
 ), totals as (
   select root,count(*) as total,count(*) filter(where marked) as done,
          bool_or(root=id::text) as leaf
   from leaves group by root
 ), visible as (
   select i.id::text as key,i.name,i.created_at
   from public.nook_items i
   where p_course is not null and i.course=p_course and i.parent_id is not distinct from p_parent
   union all
   select distinct b.course,b.course,null::timestamptz from branch b where p_course is null
 )
 select jsonb_build_object(
   'marked',exists(select 1 from public.nook_completions where item_id=p_parent and user_id=(select auth.uid())),
   'items',coalesce((select jsonb_agg(jsonb_build_object(
     'id',v.key,'name',v.name,'done',coalesce(t.done,0),'total',coalesce(t.total,0),
     'leaf',coalesce(t.leaf,false)) order by v.created_at,v.key)
    from visible v left join totals t on t.root=v.key),'[]'::jsonb)
 );
$$;
revoke all on function public.nook_progress(text,uuid) from public,anon,authenticated;
grant execute on function public.nook_progress(text,uuid) to authenticated;
commit;
