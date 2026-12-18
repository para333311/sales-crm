-- 밴드 전단채 → 제안할 대상 기업 추천 (2026-12 추가)
-- Supabase SQL Editor에 전체를 붙여넣고 Run 한 번만 누르면 됩니다. (여러 번 실행해도 안전)
-- 채우는 쪽: GitHub Actions(.github/workflows/band.yml) → scripts/band_cp.mjs

-- 1) 밴드 글 원본
create table if not exists public.band_posts (
  post_key text primary key,
  band_key text not null,
  band_name text,
  author text,
  content text,
  photos jsonb,                              -- 사진 주소 목록
  posted_at timestamptz,
  status text not null default 'new'
    check (status in ('new', 'parsed', 'none', 'error')),  -- none = 전단채 글이 아님
  error text,
  created_at timestamptz not null default now()
);
create index if not exists band_posts_posted_idx on public.band_posts (posted_at desc);
alter table public.band_posts enable row level security;
drop policy if exists team_read on public.band_posts;
create policy team_read on public.band_posts for select using (public.is_member());
revoke all on public.band_posts from anon, authenticated;
grant select on public.band_posts to authenticated;

-- 2) 글에서 읽어낸 전단채 상품 (한 글에 여러 건)
create table if not exists public.cp_items (
  id bigint generated always as identity primary key,
  post_key text not null references public.band_posts(post_key) on delete cascade,
  idx int not null,
  issuer text,                               -- 발행사
  rating text,                               -- 신용등급 (A1, A2+ …)
  rate numeric,                              -- 금리(%)
  maturity_on date,                          -- 만기일
  tenor_days int,                            -- 기간(일)
  amount numeric,                            -- 물량(억)
  note text,                                 -- 그 밖의 조건 (원문 한 줄)
  created_at timestamptz not null default now(),
  unique (post_key, idx)
);
create index if not exists cp_items_created_idx on public.cp_items (created_at desc);
alter table public.cp_items enable row level security;
drop policy if exists team_read on public.cp_items;
create policy team_read on public.cp_items for select using (public.is_member());
revoke all on public.cp_items from anon, authenticated;
grant select on public.cp_items to authenticated;

-- 3) 추천 대상 기업 — 앱에서 검토해 '제안'/'제외'로 바꿉니다
create table if not exists public.cp_matches (
  id bigint generated always as identity primary key,
  item_id bigint not null references public.cp_items(id) on delete cascade,
  company_id bigint not null references public.companies(id) on delete cascade,
  score int not null default 0,
  reasons text,
  status text not null default 'new' check (status in ('new', 'proposed', 'excluded')),
  reviewed_by uuid references public.members(user_id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (item_id, company_id)
);
create index if not exists cp_matches_item_idx on public.cp_matches (item_id, score desc);
create index if not exists cp_matches_company_idx on public.cp_matches (company_id);
alter table public.cp_matches enable row level security;
drop policy if exists team_read on public.cp_matches;
create policy team_read on public.cp_matches for select using (public.is_member());
drop policy if exists team_review on public.cp_matches;
create policy team_review on public.cp_matches for update using (public.is_member()) with check (public.is_member());
revoke all on public.cp_matches from anon, authenticated;
grant select, update on public.cp_matches to authenticated;

grant all on public.band_posts, public.cp_items, public.cp_matches to service_role;
grant usage, select on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
