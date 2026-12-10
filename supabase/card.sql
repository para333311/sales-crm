-- 고객 카드·타사 보유자산(만기)·고객 히스토리 (2026-12 추가)
-- schema.sql, trash.sql 다음에 Supabase SQL Editor에서 한 번 실행하면 됩니다. (여러 번 실행해도 안전)

-- 1) 고객 카드 현재값: {"decision": 의사결정 구조, "situation": 회사 상황, "needs": 니즈·공략}
alter table public.companies add column if not exists card jsonb;

-- 2) 타사 보유자산·만기
create table if not exists public.holdings (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.companies(id) on delete cascade,
  institution text,                          -- 금융사
  product text,                              -- 상품
  currency text not null default 'KRW',      -- 'KRW' | 'USD' | 기타 통화 코드
  amount numeric,                            -- 만 단위 (원화 만원, 달러 만달러)
  rate numeric,                              -- 연 %
  maturity_on date,
  key boolean not null default false,        -- 핵심 자산
  needs_check boolean not null default false,-- 확인 필요
  memo text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists holdings_company_idx on public.holdings (company_id);
create index if not exists holdings_maturity_idx on public.holdings (maturity_on);
drop trigger if exists holdings_touch on public.holdings;
create trigger holdings_touch before update on public.holdings
  for each row execute function public.touch_updated();

alter table public.holdings enable row level security;
drop policy if exists team_all on public.holdings;
create policy team_all on public.holdings for all using (public.is_member()) with check (public.is_member());
revoke all on public.holdings from anon;
grant select, insert, update, delete on public.holdings to authenticated;

-- 3) 고객 히스토리 (변경 기록). 기업을 지웠다 복구해도 기록이 남도록 외래키를 두지 않습니다.
create table if not exists public.change_log (
  id bigint generated always as identity primary key,
  company_id bigint,
  tbl text,
  row_id bigint,
  field text,
  old_val text,
  new_val text,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
create index if not exists change_log_company_idx on public.change_log (company_id, changed_at desc);
alter table public.change_log enable row level security;
drop policy if exists team_read on public.change_log;
create policy team_read on public.change_log for select using (public.is_member());
-- 기록은 트리거만 씁니다: 앱에서는 읽기만 (Supabase 기본 권한으로 붙는 쓰기 권한도 걷어냄)
revoke all on public.change_log from anon, authenticated;
grant select on public.change_log to authenticated;

grant usage, select on all sequences in schema public to authenticated;
grant all on public.holdings, public.change_log to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 4) 변경 자동 기록
-- 기업: 단계·키맨·거래증권사·계좌 여부·고객 카드 항목이 바뀌면 항목마다 한 줄
create or replace function public.log_company_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if old.stage is distinct from new.stage then
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.id, 'companies', new.id, 'stage', old.stage, new.stage);
  end if;
  if old.keyman is distinct from new.keyman then
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.id, 'companies', new.id, 'keyman', old.keyman, new.keyman);
  end if;
  if old.brokers is distinct from new.brokers then
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.id, 'companies', new.id, 'brokers', old.brokers, new.brokers);
  end if;
  if old.account_status is distinct from new.account_status then
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.id, 'companies', new.id, 'account_status', old.account_status, new.account_status);
  end if;
  if old.card is distinct from new.card then
    for k in
      select x from jsonb_object_keys(case when jsonb_typeof(old.card) = 'object' then old.card else '{}'::jsonb end) x
      union
      select x from jsonb_object_keys(case when jsonb_typeof(new.card) = 'object' then new.card else '{}'::jsonb end) x
      order by 1
    loop
      if (old.card ->> k) is distinct from (new.card ->> k) then
        insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
        values (new.id, 'companies', new.id, 'card.' || k, old.card ->> k, new.card ->> k);
      end if;
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists companies_log on public.companies;
create trigger companies_log after update on public.companies
  for each row execute function public.log_company_change();

-- 보유자산 한 줄 요약: '하나증권 · 원화예금 · 200000만 KRW · 3.1% · 만기 2027-02-28' (빈 항목은 생략)
create or replace function public.holding_summary(h public.holdings) returns text
language sql stable set search_path = public as $$
  select nullif(concat_ws(' · ',
    nullif(btrim(h.institution), ''),
    nullif(btrim(h.product), ''),
    case when h.amount is not null then trim_scale(h.amount)::text || '만 ' || coalesce(h.currency, 'KRW') end,
    case when h.rate is not null then trim_scale(h.rate)::text || '%' end,
    case when h.maturity_on is not null then '만기 ' || to_char(h.maturity_on, 'YYYY-MM-DD') end,
    case when h.key then '핵심' end,
    case when h.needs_check then '확인 필요' end,
    case when nullif(btrim(h.memo), '') is not null then '메모 ' || left(btrim(h.memo), 40) end
  ), '');
$$;

-- 보유자산: 추가·수정·삭제마다 한 줄
create or replace function public.log_holding_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.company_id, 'holdings', new.id, 'holding.insert', null, public.holding_summary(new));
  elsif tg_op = 'UPDATE' then
    if (old.institution, old.product, old.currency, old.amount, old.rate, old.maturity_on, old.key, old.needs_check, old.memo)
       is not distinct from
       (new.institution, new.product, new.currency, new.amount, new.rate, new.maturity_on, new.key, new.needs_check, new.memo) then
      return null;
    end if;
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (new.company_id, 'holdings', new.id, 'holding.update', public.holding_summary(old), public.holding_summary(new));
  else
    insert into public.change_log (company_id, tbl, row_id, field, old_val, new_val)
    values (old.company_id, 'holdings', old.id, 'holding.delete', public.holding_summary(old), null);
  end if;
  return null;
end $$;
drop trigger if exists holdings_log on public.holdings;
create trigger holdings_log after insert or update or delete on public.holdings
  for each row execute function public.log_holding_change();

revoke all on function public.log_company_change(), public.log_holding_change() from public, anon, authenticated;

-- 5) 휴지통에 보유자산 추가 (trash.sql의 함수를 그대로 가져와 'holdings'만 더함)
drop trigger if exists holdings_trash on public.holdings;
create trigger holdings_trash after delete on public.holdings for each row execute function public.to_trash();

create or replace function public._trash_put(t text, d jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cols text;
begin
  if t not in ('companies', 'activities', 'followups', 'deals', 'holdings') then raise exception 'bad table %', t; end if;
  select string_agg(quote_ident(attname), ',' order by attnum) into cols
    from pg_attribute where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped and attgenerated = '';
  execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, $1)', t, cols, cols, t) using d;
end $$;
revoke all on function public._trash_put(text, jsonb) from public, anon, authenticated;

-- 기업을 복구하면 같은 때 함께 지워진 활동·예약·성사·보유자산을 모두 되살립니다.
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
    for c in select * from public.trash
              where company_id = t.row_id and tbl in ('activities', 'followups', 'deals', 'holdings')
                and deleted_at = t.deleted_at order by id loop
      perform public._trash_put(c.tbl, c.data);
      delete from public.trash where id = c.id;
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;
revoke all on function public.restore_trash(bigint) from public, anon;
grant execute on function public.restore_trash(bigint) to authenticated;
grant execute on all functions in schema public to service_role;
