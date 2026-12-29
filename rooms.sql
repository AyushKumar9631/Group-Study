-- Run once in Supabase SQL Editor after the timer migration.
begin;
create table public.nook_people (
  peer uuid primary key,
  session_id uuid not null references public.nook_sessions on delete cascade,
  topic uuid not null,
  nickname text not null,
  seen timestamptz not null,
  typing_until timestamptz,
  voice uuid unique,
  muted boolean not null default true
);
create index nook_people_topic on public.nook_people(topic,seen);
create table public.nook_chat (
  id uuid primary key default gen_random_uuid(),
  topic uuid not null,
  session_id uuid not null references public.nook_sessions on delete cascade,
  nickname text not null,
  body text not null check(length(body) between 1 and 1000),
  sent timestamptz not null default clock_timestamp()
);
create index nook_chat_recent on public.nook_chat(topic,sent desc);
-- Short-lived WebRTC setup data only. Audio travels between browsers.
create table public.nook_signals (
  id uuid primary key default gen_random_uuid(),
  sender uuid not null,
  recipient uuid not null references public.nook_people(voice) on update restrict on delete cascade,
  payload jsonb not null,
  sent timestamptz not null default clock_timestamp()
);
create index nook_signals_target on public.nook_signals(recipient,sent);
create index nook_signals_expiry on public.nook_signals(sent);
alter table public.nook_people enable row level security;
alter table public.nook_chat enable row level security;
alter table public.nook_signals enable row level security;
revoke all on public.nook_people,public.nook_chat,public.nook_signals from public,anon,authenticated;
grant select on public.nook_people,public.nook_chat,public.nook_signals to authenticated;
create policy nook_peers_read on public.nook_people for select to authenticated using (
 exists(select 1 from public.nook_sessions s where s.user_id=(select auth.uid()) and s.ended_at is null and s.topic_id=topic)
);
create policy nook_chat_read on public.nook_chat for select to authenticated using (
 exists(select 1 from public.nook_sessions s where s.user_id=(select auth.uid()) and s.ended_at is null and s.topic_id=topic)
);
create policy nook_signal_read on public.nook_signals for select to authenticated using (
 exists(select 1 from public.nook_people p join public.nook_sessions s on s.id=p.session_id
 where p.voice=recipient and s.user_id=(select auth.uid()) and s.ended_at is null)
);
alter publication supabase_realtime add table public.nook_people,public.nook_chat,public.nook_signals;

create function public.nook_room(p_session uuid,p_peer uuid,p_op text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  sid uuid; room uuid; nick text; me public.nook_people%rowtype;
  ts timestamptz:=clock_timestamp(); dest uuid; v uuid; msg public.nook_chat%rowtype;
begin
  select s.id,s.topic_id,split_part(btrim(coalesce(u.raw_user_meta_data->>'full_name','')),' ',1)
    into sid,room,nick from public.nook_sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=auth.uid() and s.ended_at is null for share of s;
  if sid is null then raise exception 'Study session ended'; end if;
  nick:=case when nick='' or nick like '%@%' then 'Student' else left(nick,36) end;
  if p_op in ('join','heartbeat') then
    delete from public.nook_signals where sent < ts-interval '90 seconds';
    delete from public.nook_people where seen < ts-interval '5 minutes';
    insert into public.nook_people(peer,session_id,topic,nickname,seen)
      values(p_peer,sid,room,nick,ts)
      on conflict(peer) do update set seen=ts where nook_people.session_id=sid;
  end if;
  select * into me from public.nook_people where peer=p_peer and session_id=sid for update;
  if not found then raise exception 'Reconnect to the room'; end if;
  if p_op='chat' then
    if exists(select 1 from public.nook_chat where session_id=sid and topic=room and sent>ts-interval '500 milliseconds')
      then raise exception 'Please wait a moment before sending again'; end if;
    insert into public.nook_chat(topic,session_id,nickname,body)
       values(room,sid,nick,btrim(p_data->>'body')) returning * into msg;
    update public.nook_people set typing_until=null where peer=p_peer;
    return to_jsonb(msg);
  elsif p_op='typing' then
    update public.nook_people set typing_until=ts+interval '4 seconds' where peer=p_peer;
  elsif p_op='voice' then
    v:=(p_data->>'voice')::uuid;
    if v is not null and me.voice is null then
      perform pg_advisory_xact_lock(hashtext(room::text));
      if exists(select 1 from public.nook_people where session_id=sid and voice is not null and seen>ts-interval '75 seconds')
        then raise exception 'Voice is already open in another tab. Close it or wait a minute.'; end if;
      if (select count(*) from public.nook_people where topic=room and voice is not null and seen>ts-interval '75 seconds')>=6
        then raise exception 'All six voice seats are taken. Chat is still available.'; end if;
    end if;
    delete from public.nook_signals where sender=me.voice or recipient=me.voice;
    update public.nook_people set voice=v,muted=true,seen=ts where peer=p_peer;
  elsif p_op='mute' then
    update public.nook_people set muted=(p_data->>'muted')::boolean where peer=p_peer;
  elsif p_op='leave' then
    delete from public.nook_signals where sender=me.voice or recipient=me.voice;
    update public.nook_people set seen=ts-interval '6 minutes',voice=null,muted=true where peer=p_peer;
  elsif p_op='signal' then
    dest:=(p_data->>'to')::uuid;
    if me.voice is null or me.seen<ts-interval '75 seconds' or dest=me.voice or
       not exists(select 1 from public.nook_people where topic=room and voice=dest and seen>ts-interval '75 seconds')
       or length(p_data::text)>24000 or p_data->'payload'->>'type' not in ('offer','answer','ice')
       then raise exception 'Voice link unavailable'; end if;
    insert into public.nook_signals(sender,recipient,payload) values(me.voice,dest,p_data->'payload');
  elsif p_op not in ('join','heartbeat') then raise exception 'Unknown room action';
  end if;
  return jsonb_build_object('now',ts);
end $$;
revoke all on function public.nook_room(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.nook_room(uuid,uuid,text,jsonb) to authenticated;

-- A finish from any device removes every participant for that session.
create function public.nook_exit_room() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from public.nook_signals where sender in (select voice from public.nook_people where session_id=new.id)
   or recipient in (select voice from public.nook_people where session_id=new.id);
 update public.nook_people set seen=clock_timestamp()-interval '6 minutes',voice=null,muted=true where session_id=new.id;
 return new;
end $$;
revoke all on function public.nook_exit_room() from public,anon,authenticated;
create trigger nook_finish_room after update of ended_at on public.nook_sessions
 for each row when(new.ended_at is not null) execute function public.nook_exit_room();
commit;
