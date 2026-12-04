-- 영업 CRM 데이터베이스 설정
-- Supabase SQL Editor에 전체를 붙여넣고 Run 한 번만 누르면 됩니다. 여러 번 실행해도 안전합니다.

-- 1) 팀원: 먼저 가입한 2명만 팀원이 되고, 그 뒤 가입자는 데이터에 접근할 수 없습니다.
create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.members) < 2 then
    insert into public.members (user_id, name, email)
    values (new.id,
            coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1)),
            new.email);
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 팀원 2명은 이메일 인증 없이 바로 로그인되도록 합니다.
create or replace function public.autoconfirm_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.members) < 2 and new.email_confirmed_at is null then
    new.email_confirmed_at := now();
  end if;
  return new;
end $$;
drop trigger if exists autoconfirm_members on auth.users;
create trigger autoconfirm_members before insert on auth.users
  for each row execute function public.autoconfirm_members();

-- 2) 기업
create table if not exists public.companies (
  id bigint generated always as identity primary key,
  biz_no text unique,
  name text not null,
  ceo text, grade text, region text, district text, address text,
  phone text, direct_phone text, fax text, homepage text, industry text, founded text,
  cash numeric, retained numeric, assets numeric, equity numeric,
  revenue numeric, op_income numeric, net_income numeric,
  major_holder text, holder_type text, products text, brokers text,
  fiscal text, report text, dart_url text,
  account_status text, source text,
  stage text not null default '미접촉',
  assignee uuid references public.members(user_id) on delete set null,
  starred boolean not null default false,
  memo text,
  last_contact_at timestamptz,
  next_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists companies_stage_idx on public.companies (stage);
create index if not exists companies_next_idx on public.companies (next_at);
create index if not exists companies_cash_idx on public.companies (cash desc);

-- 3) 활동 기록 (전화·방문·DM 등)
create table if not exists public.activities (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.companies(id) on delete cascade,
  user_id uuid default auth.uid() references public.members(user_id) on delete set null,
  kind text not null default '전화',
  occurred_at timestamptz not null default now(),
  contact_person text,
  outcome text,
  summary text,
  created_at timestamptz not null default now()
);
create index if not exists activities_company_idx on public.activities (company_id, occurred_at desc);
create index if not exists activities_time_idx on public.activities (occurred_at desc);

-- 4) 다음 연락 예약 (알림 대상)
create table if not exists public.followups (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.companies(id) on delete cascade,
  owner uuid references public.members(user_id) on delete set null,
  due_at timestamptz not null,
  note text,
  done boolean not null default false,
  done_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists followups_due_idx on public.followups (done, due_at);

-- 5) 성사 기록 (계좌개설·상품가입)
create table if not exists public.deals (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.companies(id) on delete cascade,
  user_id uuid default auth.uid() references public.members(user_id) on delete set null,
  kind text not null,
  product text,
  amount numeric,          -- 만원
  closed_on date not null default current_date,
  maturity_on date,
  memo text,
  created_at timestamptz not null default now()
);
create index if not exists deals_closed_idx on public.deals (closed_on desc);

-- 6) 푸시 알림 구독
create table if not exists public.push_subs (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now()
);

-- 7) 서버 설정 (알림 키). 앱에서는 읽을 수 없고 알림 발송 서버만 읽습니다.
create table if not exists public.app_config (
  key text primary key,
  value text not null
);

-- 자동 처리
create or replace function public.touch_updated() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists companies_touch on public.companies;
create trigger companies_touch before update on public.companies
  for each row execute function public.touch_updated();

create or replace function public.sync_next() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid bigint;
begin
  if tg_op = 'DELETE' then cid := old.company_id; else cid := new.company_id; end if;
  update public.companies
     set next_at = (select min(due_at) from public.followups where company_id = cid and not done)
   where id = cid;
  return null;
end $$;
drop trigger if exists followups_sync on public.followups;
create trigger followups_sync after insert or update or delete on public.followups
  for each row execute function public.sync_next();

create or replace function public.on_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.companies
     set last_contact_at = greatest(coalesce(last_contact_at, new.occurred_at), new.occurred_at),
         stage = case when stage = '미접촉' then '접촉중' else stage end
   where id = new.company_id;
  return null;
end $$;
drop trigger if exists activities_after on public.activities;
create trigger activities_after after insert on public.activities
  for each row execute function public.on_activity();

-- 알림 키: 앱이 처음 알림을 켤 때 만들고, 공개키만 앱에 돌려줍니다.
create or replace function public.get_vapid_public() returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_member() then (select value from public.app_config where key = 'vapid_public') end;
$$;
create or replace function public.init_vapid(pub text, priv text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'not a member'; end if;
  insert into public.app_config (key, value) values ('vapid_public', pub), ('vapid_private', priv)
    on conflict (key) do nothing;
  return (select value from public.app_config where key = 'vapid_public');
end $$;

-- 접근 권한: 팀원 2명만
alter table public.members    enable row level security;
alter table public.companies  enable row level security;
alter table public.activities enable row level security;
alter table public.followups  enable row level security;
alter table public.deals      enable row level security;
alter table public.push_subs  enable row level security;
alter table public.app_config enable row level security;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select using (public.is_member());
drop policy if exists members_self on public.members;
create policy members_self on public.members for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists team_all on public.companies;
create policy team_all on public.companies for all using (public.is_member()) with check (public.is_member());
drop policy if exists team_all on public.activities;
create policy team_all on public.activities for all using (public.is_member()) with check (public.is_member());
drop policy if exists team_all on public.followups;
create policy team_all on public.followups for all using (public.is_member()) with check (public.is_member());
drop policy if exists team_all on public.deals;
create policy team_all on public.deals for all using (public.is_member()) with check (public.is_member());
drop policy if exists own_subs on public.push_subs;
create policy own_subs on public.push_subs for all using (user_id = auth.uid() and public.is_member())
  with check (user_id = auth.uid() and public.is_member());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.members, public.companies, public.activities,
  public.followups, public.deals, public.push_subs to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on public.app_config from anon, authenticated;
grant execute on function public.is_member(), public.get_vapid_public(), public.init_vapid(text, text) to authenticated;

-- 화면용 집계
create or replace function public.stage_counts() returns table (stage text, n bigint)
language sql stable security definer set search_path = public as $$
  select stage, count(*) from public.companies where public.is_member() group by stage;
$$;
create or replace function public.district_list() returns table (region text, district text, n bigint)
language sql stable security definer set search_path = public as $$
  select region, district, count(*) from public.companies
   where public.is_member() and district is not null and district <> ''
   group by region, district order by region, count(*) desc;
$$;
grant execute on function public.stage_counts(), public.district_list() to authenticated;

-- 알림 발송 서버(비밀 키)용 권한
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- 당사 법인리스트에서 가져오는 추가 정보 (2026-12 추가)
alter table public.companies
  add column if not exists phone2 text,
  add column if not exists ceo_school text,
  add column if not exists employees int,
  add column if not exists corp_form text,
  add column if not exists credit text,
  add column if not exists mgmt text,
  add column if not exists liq_fin numeric,
  add column if not exists pot_reg text,
  add column if not exists fin_hist text;

-- DART 공시 대조 결과 (2026-12 추가)
alter table public.companies add column if not exists dart_check text;

-- 만남 준비(신규사업·대화 주제)·키맨 (2026-12 추가)
alter table public.companies add column if not exists insight jsonb, add column if not exists keyman text;
