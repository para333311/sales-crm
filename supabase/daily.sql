-- DART 공시 신호 (2026-12 추가)
-- schema.sql 다음에 Supabase SQL Editor에서 한 번 실행하면 됩니다. (여러 번 실행해도 안전)
-- 채우는 쪽: GitHub Actions(.github/workflows/dart.yml)가 하루 2번 DART 오늘의 공시를 읽어 타겟 기업 공시만 넣습니다.

-- 1) 기업의 DART 고유번호(8자리). dart.yml을 map 켜고 한 번 돌리면 dart_url에서 찾아 채웁니다.
--    빈 문자열('')은 '원문을 열어 봤지만 고유번호를 못 찾음' 표시입니다.
alter table public.companies add column if not exists corp_code text;
create index if not exists companies_corp_code_idx on public.companies (corp_code);

-- 2) 공시 신호
create table if not exists public.signals (
  id bigint generated always as identity primary key,
  company_id bigint references public.companies(id) on delete cascade,
  corp_code text,
  rcp_no text not null unique,               -- DART 접수번호 (원문: https://dart.fss.or.kr/dsaf001/main.do?rcpNo=...)
  filed_on date not null,                    -- 접수일
  filed_time text,                           -- 접수 시각 'HH:MM'
  title text not null,                       -- 보고서명 (정정 표시 포함, 원문 그대로)
  cat text not null check (cat in ('inflow', 'outflow', 'finance', 'governance', 'risk', 'other')),
  label text,                                -- 짧은 이름 (예: 유상증자)
  hint text,                                 -- 영업 한 줄 (예: 증자 납입대금 → 사용 전까지 단기 운용 제안)
  score int not null default 0,              -- 0~100, 클수록 먼저 볼 신호
  created_at timestamptz not null default now()
);
create index if not exists signals_filed_idx on public.signals (filed_on desc);
create index if not exists signals_company_idx on public.signals (company_id);

-- 앱에서는 읽기만, 쓰기는 GitHub Actions(service_role)만
alter table public.signals enable row level security;
drop policy if exists team_read on public.signals;
create policy team_read on public.signals for select using (public.is_member());
revoke all on public.signals from anon, authenticated;
grant select on public.signals to authenticated;

grant all on public.signals to service_role;
grant usage, select on all sequences in schema public to service_role;
