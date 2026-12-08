-- 휴지통: 기업·활동·성사·예약을 지우면 30일 동안 보관하고, 앱에서 복구합니다.
-- Supabase SQL Editor에서 한 번만 실행하면 됩니다. (여러 번 실행해도 안전)

create table if not exists public.trash (
  id bigint generated always as identity primary key,
  tbl text not null,
  row_id bigint not null,
  company_id bigint,
  data jsonb not null,
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now()
);
create index if not exists trash_deleted_at on public.trash (deleted_at desc);
alter table public.trash enable row level security;
drop policy if exists team_read on public.trash;
create policy team_read on public.trash for select using (public.is_member());
drop policy if exists team_del on public.trash;
create policy team_del on public.trash for delete using (public.is_member());
grant select, delete on public.trash to authenticated;

-- 지울 때 자동 보관 (기업을 지우면 함께 지워지는 기록도 모두 보관)
create or replace function public.to_trash() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.trash (tbl, row_id, company_id, data, deleted_by)
  values (tg_table_name, old.id,
          case when tg_table_name = 'companies' then old.id else (to_jsonb(old) ->> 'company_id')::bigint end,
          to_jsonb(old), auth.uid());
  delete from public.trash where deleted_at < now() - interval '30 days';
  return old;
end $$;
drop trigger if exists companies_trash on public.companies;
create trigger companies_trash after delete on public.companies for each row execute function public.to_trash();
drop trigger if exists activities_trash on public.activities;
create trigger activities_trash after delete on public.activities for each row execute function public.to_trash();
drop trigger if exists followups_trash on public.followups;
create trigger followups_trash after delete on public.followups for each row execute function public.to_trash();
drop trigger if exists deals_trash on public.deals;
create trigger deals_trash after delete on public.deals for each row execute function public.to_trash();

-- 원래 번호 그대로 되살리기
create or replace function public._trash_put(t text, d jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cols text;
begin
  if t not in ('companies', 'activities', 'followups', 'deals') then raise exception 'bad table %', t; end if;
  select string_agg(quote_ident(attname), ',' order by attnum) into cols
    from pg_attribute where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped and attgenerated = '';
  execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, $1)', t, cols, cols, t) using d;
end $$;
revoke all on function public._trash_put(text, jsonb) from public, anon, authenticated;

create or replace function public.restore_trash(tid bigint) returns int
language plpgsql security definer set search_path = public as $$
declare t public.trash; c public.trash; n int := 0;
begin
  if not public.is_member() then raise exception '권한이 없습니다'; end if;
  select * into t from public.trash where id = tid;
  if not found then raise exception '휴지통에 없는 항목입니다 (이미 복구했거나 30일이 지남)'; end if;
  if t.tbl <> 'companies' and not exists (select 1 from public.companies where id = t.company_id) then
    raise exception '이 기록의 기업이 삭제되어 있습니다. 휴지통에서 기업을 먼저 복구하세요';
  end if;
  if t.tbl = 'companies' and exists (select 1 from public.companies where id = t.row_id) then
    delete from public.trash where id = tid; return 0;
  end if;
  perform public._trash_put(t.tbl, t.data);
  delete from public.trash where id = tid;
  if t.tbl = 'companies' then
    for c in select * from public.trash where company_id = t.row_id and tbl <> 'companies' and deleted_at = t.deleted_at order by id loop
      perform public._trash_put(c.tbl, c.data);
      delete from public.trash where id = c.id;
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;
revoke all on function public.restore_trash(bigint) from public, anon;
grant execute on function public.restore_trash(bigint) to authenticated;

-- 서버 스크립트(알림 등)·점검용 권한
grant all on public.trash to service_role;
