-- DART 기업개황 원문 저장 (2026-12 추가) — Supabase SQL Editor에서 한 번 실행하면 됩니다. (여러 번 실행해도 안전)
-- 채우는 쪽: GitHub Actions(.github/workflows/dart.yml)가 매주 scripts/dart_info.mjs로 대표자·전화·팩스·홈페이지·결산월 등을 확인합니다.
alter table public.companies add column if not exists dart_info jsonb;
notify pgrst, 'reload schema';
