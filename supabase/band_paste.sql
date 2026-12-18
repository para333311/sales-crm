-- 밴드 글 붙여넣기(공유)로 전단채 추천 만들기 — 앱 사용자가 직접 저장할 수 있게 합니다.
-- band.sql 다음에 Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 됩니다.

drop policy if exists team_insert on public.band_posts;
create policy team_insert on public.band_posts for insert with check (public.is_member());
grant insert on public.band_posts to authenticated;

drop policy if exists team_insert on public.cp_items;
create policy team_insert on public.cp_items for insert with check (public.is_member());
grant insert on public.cp_items to authenticated;

drop policy if exists team_insert on public.cp_matches;
create policy team_insert on public.cp_matches for insert with check (public.is_member());
grant insert on public.cp_matches to authenticated;

grant usage, select on all sequences in schema public to authenticated;
notify pgrst, 'reload schema';
