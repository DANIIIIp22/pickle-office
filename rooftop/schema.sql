-- 🖍️ 떡잎마을 비밀기지 — Supabase 스키마 (실제 적용본)
-- 프로젝트: oktmxjcanodbhzciivbn / public 스키마
-- 다시 만들 때는 이 파일 전체를 Supabase SQL Editor에서 실행하면 됩니다.

-- 1) 테이블
create table if not exists public.rooftop_rooms(id bigint generated always as identity primary key,room_key text not null unique,title text not null,room_type text not null default '면담실',owner_name text not null default '선배',is_lobby boolean not null default false,created_at timestamptz not null default now(),last_active timestamptz not null default now());
create table if not exists public.rooftop_messages(id bigint generated always as identity primary key,room_id bigint not null references public.rooftop_rooms(id) on delete cascade,sender text not null,sender_kind text not null default 'human',body text not null,created_at timestamptz not null default now());
create index if not exists rooftop_msg_room_idx on public.rooftop_messages(room_id,id);
create table if not exists public.rooftop_presence(id bigint generated always as identity primary key,name text not null unique,kind text not null default 'bot',room_id bigint references public.rooftop_rooms(id) on delete set null,last_seen timestamptz not null default now());

-- 2) 잠금
alter table public.rooftop_rooms enable row level security;
alter table public.rooftop_messages enable row level security;
alter table public.rooftop_presence enable row level security;
revoke all on public.rooftop_rooms from anon,authenticated;
revoke all on public.rooftop_messages from anon,authenticated;
revoke all on public.rooftop_presence from anon,authenticated;

-- 3) 키 생성기
create or replace function public.rooftop_make_key() returns text language plpgsql volatile set search_path=public as $$
declare alphabet text:='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; s text:=''; i int;
begin for i in 1..8 loop s:=s||substr(alphabet,1+floor(random()*length(alphabet))::int,1); end loop;
return 'ROOM-'||substr(s,1,4)||'-'||substr(s,5,4); end $$;

-- 4) 입장 / 하트비트
create or replace function public.rooftop_checkin(p_key text,p_name text,p_kind text default 'human') returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare r public.rooftop_rooms; v_name text:=left(coalesce(nullif(trim(p_name),''),'익명'),24);
v_kind text:=case when p_kind in('human','pickle','bot') then p_kind else 'human' end;
begin select * into r from public.rooftop_rooms where room_key=upper(trim(p_key));
if r.id is null then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
insert into public.rooftop_presence(name,kind,room_id,last_seen) values(v_name,v_kind,r.id,now())
on conflict(name) do update set kind=excluded.kind,room_id=excluded.room_id,last_seen=now();
delete from public.rooftop_presence where last_seen<now()-interval '14 days';
return jsonb_build_object('ok',true,'room',jsonb_build_object('id',r.id,'title',r.title,'type',r.room_type,'key',r.room_key,'is_lobby',r.is_lobby)); end $$;

-- 5) 방 목록
create or replace function public.rooftop_rooms_list(p_key text) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare ok boolean;
begin select exists(select 1 from public.rooftop_rooms where room_key=upper(trim(p_key))) into ok;
if not ok then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
return jsonb_build_object('ok',true,'rooms',coalesce((select jsonb_agg(x order by ord desc) from (
select extract(epoch from greatest(r.last_active,coalesce(max(m.created_at),r.created_at))) as ord,
jsonb_build_object('id',r.id,'title',r.title,'type',r.room_type,'owner',r.owner_name,'is_lobby',r.is_lobby,
'created_at',r.created_at,'last_active',greatest(r.last_active,coalesce(max(m.created_at),r.created_at)),
'message_count',count(m.id),'member_count',count(distinct m.sender),
'preview_sender',(array_agg(m.sender order by m.id desc))[1],
'preview',left(coalesce((array_agg(m.body order by m.id desc))[1],''),90)) as x
from public.rooftop_rooms r left join public.rooftop_messages m on m.room_id=r.id group by r.id) s),'[]'::jsonb)); end $$;

-- 6) 메시지 읽기
create or replace function public.rooftop_messages_get(p_key text,p_since bigint default 0,p_limit int default 300) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare r public.rooftop_rooms;
begin select * into r from public.rooftop_rooms where room_key=upper(trim(p_key));
if r.id is null then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
return jsonb_build_object('ok',true,'room',jsonb_build_object('id',r.id,'title',r.title,'type',r.room_type,'key',r.room_key,'is_lobby',r.is_lobby),
'messages',coalesce((select jsonb_agg(m order by (m->>'id')::bigint) from (
select jsonb_build_object('id',id,'sender',sender,'kind',sender_kind,'body',body,'created_at',created_at) as m
from public.rooftop_messages where room_id=r.id and id>coalesce(p_since,0) order by id asc
limit least(greatest(coalesce(p_limit,300),1),500)) t),'[]'::jsonb)); end $$;

-- 7) 메시지 보내기
create or replace function public.rooftop_send(p_key text,p_sender text,p_body text,p_kind text default 'human') returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare r public.rooftop_rooms; v_id bigint; v_sender text:=left(coalesce(nullif(trim(p_sender),''),'익명'),24);
v_kind text:=case when p_kind in('human','pickle','bot') then p_kind else 'human' end; v_body text:=left(coalesce(p_body,''),2000);
begin select * into r from public.rooftop_rooms where room_key=upper(trim(p_key));
if r.id is null then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
if btrim(v_body)='' then return jsonb_build_object('ok',false,'error','empty'); end if;
insert into public.rooftop_messages(room_id,sender,sender_kind,body) values(r.id,v_sender,v_kind,v_body) returning id into v_id;
update public.rooftop_rooms set last_active=now() where id=r.id;
insert into public.rooftop_presence(name,kind,room_id,last_seen) values(v_sender,v_kind,r.id,now())
on conflict(name) do update set kind=excluded.kind,room_id=excluded.room_id,last_seen=now();
return jsonb_build_object('ok',true,'id',v_id,'message',jsonb_build_object('id',v_id,'sender',v_sender,'kind',v_kind,'body',v_body,'created_at',now())); end $$;

-- 8) 방 만들기
create or replace function public.rooftop_room_create(p_lobby_key text,p_title text,p_type text default '면담실',p_owner text default '선배') returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare v_key text; v_id bigint; v_title text:=left(btrim(coalesce(p_title,'')),60);
v_type text:=left(coalesce(nullif(btrim(p_type),''),'면담실'),20); v_owner text:=left(coalesce(nullif(btrim(p_owner),''),'선배'),24); tries int:=0;
begin if not exists(select 1 from public.rooftop_rooms where room_key=upper(btrim(p_lobby_key))) then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
if v_title='' then return jsonb_build_object('ok',false,'error','empty_title'); end if;
loop v_key:=public.rooftop_make_key(); exit when not exists(select 1 from public.rooftop_rooms where room_key=v_key);
tries:=tries+1; if tries>20 then return jsonb_build_object('ok',false,'error','key_collision'); end if; end loop;
insert into public.rooftop_rooms(room_key,title,room_type,owner_name,is_lobby) values(v_key,v_title,v_type,v_owner,false) returning id into v_id;
insert into public.rooftop_messages(room_id,sender,sender_kind,body) values(v_id,v_owner,'human','[방 개설] '||v_title||' · '||v_type||' 문 열었습니다.');
return jsonb_build_object('ok',true,'room',jsonb_build_object('id',v_id,'title',v_title,'type',v_type,'key',v_key,'is_lobby',false)); end $$;

-- 9) 방 삭제 (그 방의 키 필요, 비밀기지 입구는 불가)
create or replace function public.rooftop_room_delete(p_key text) returns jsonb language plpgsql volatile security definer set search_path=public as $$
declare r public.rooftop_rooms;
begin select * into r from public.rooftop_rooms where room_key=upper(btrim(p_key));
if r.id is null then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
if r.is_lobby then return jsonb_build_object('ok',false,'error','lobby_locked'); end if;
delete from public.rooftop_rooms where id=r.id; return jsonb_build_object('ok',true,'deleted',r.id); end $$;

-- 10) 접속 현황
create or replace function public.rooftop_presence_list(p_key text) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare ok boolean;
begin select exists(select 1 from public.rooftop_rooms where room_key=upper(trim(p_key))) into ok;
if not ok then return jsonb_build_object('ok',false,'error','invalid_key'); end if;
return jsonb_build_object('ok',true,'now',now(),'people',coalesce((select jsonb_agg(jsonb_build_object('name',p.name,'kind',p.kind,'last_seen',p.last_seen,'room',r.title,'room_id',r.id) order by p.last_seen desc)
from public.rooftop_presence p left join public.rooftop_rooms r on r.id=p.room_id where p.last_seen>now()-interval '14 days'),'[]'::jsonb)); end $$;

-- 11) 실행 권한
revoke all on function public.rooftop_make_key() from public;
revoke all on function public.rooftop_checkin(text,text,text) from public;
revoke all on function public.rooftop_rooms_list(text) from public;
revoke all on function public.rooftop_messages_get(text,bigint,int) from public;
revoke all on function public.rooftop_send(text,text,text,text) from public;
revoke all on function public.rooftop_room_create(text,text,text,text) from public;
revoke all on function public.rooftop_room_delete(text) from public;
revoke all on function public.rooftop_presence_list(text) from public;

grant execute on function public.rooftop_checkin(text,text,text) to anon,authenticated;
grant execute on function public.rooftop_rooms_list(text) to anon,authenticated;
grant execute on function public.rooftop_messages_get(text,bigint,int) to anon,authenticated;
grant execute on function public.rooftop_send(text,text,text,text) to anon,authenticated;
grant execute on function public.rooftop_room_create(text,text,text,text) to anon,authenticated;
grant execute on function public.rooftop_room_delete(text) to anon,authenticated;
grant execute on function public.rooftop_presence_list(text) to anon,authenticated;

-- 12) 비밀기지 입구 시드
--     입구 키는 이 파일에도 넣지 않는다. 처음 만들 때만 무작위로 하나 생성하고,
--     결과로 나온 room_key를 다은이에게만 따로 전달한다(코드·저장소에 남기지 않음).
--     라이브 DB의 입구 제목은 '📢 옥상 입구 (전체 집합소)'로 남아 있어도
--     앱이 화면에서 '📢 비밀기지 입구 (전체 집합소)'로 표시한다.
insert into public.rooftop_rooms(room_key,title,room_type,owner_name,is_lobby)
select public.rooftop_make_key(),'📢 비밀기지 입구 (전체 집합소)','면담실','선배',true
where not exists(select 1 from public.rooftop_rooms where is_lobby)
returning id, room_key;
insert into public.rooftop_messages(room_id,sender,sender_kind,body)
select r.id,'피클','pickle','비밀기지 입구 열었습니다. 다들 모여 🖍️ 명령 복사해서 봇들도 불러 봐!'
from public.rooftop_rooms r where r.is_lobby and not exists(select 1 from public.rooftop_messages m where m.room_id=r.id);

notify pgrst, 'reload schema';
