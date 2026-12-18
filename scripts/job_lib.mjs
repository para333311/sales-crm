// GitHub Actions 공용: Supabase 연결, 푸시 발송, 서버 설정값
// 공개 저장소라 실행 기록이 누구에게나 보입니다. 밴드 글·고객 정보는 console에 찍지 않습니다(건수만).
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const cfg = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const URL_ = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
const KEY = process.env.SUPABASE_SERVICE_KEY;
if (!KEY) { console.log('SUPABASE_SERVICE_KEY 비밀값이 없습니다.'); process.exit(1); }
export const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
export const must = ({ data, error }) => { if (error) throw error; return data; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 한국시간
const KST = 9 * 3600e3;
export const kst = (d = new Date()) => new Date(new Date(d).getTime() + KST);
export const kstYmd = (d = new Date()) => kst(d).toISOString().slice(0, 10);

// ───────── 푸시 ─────────
let pushReady = null;
async function pushInit() {
  if (pushReady !== null) return pushReady;
  const conf = Object.fromEntries(must(await sb.from('app_config').select('key,value')).map((r) => [r.key, r.value]));
  if (!conf.vapid_public || !conf.vapid_private) return (pushReady = false);
  webpush.setVapidDetails(process.env.GITHUB_REPOSITORY_OWNER ? `https://${process.env.GITHUB_REPOSITORY_OWNER.toLowerCase()}.github.io/` : 'mailto:noreply@example.com', conf.vapid_public, conf.vapid_private);
  return (pushReady = true);
}
// userIds가 비면 팀원 모두에게
export async function push(userIds, msg) {
  if (!(await pushInit())) return 0;
  let q = sb.from('push_subs').select('*');
  if (userIds?.length) q = q.in('user_id', userIds);
  const subs = must(await q);
  let n = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg)); n++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await sb.from('push_subs').delete().eq('id', s.id); }
  }
  return n;
}

export async function getConf(key) {
  const r = must(await sb.from('app_config').select('value').eq('key', key));
  return r[0]?.value ?? null;
}
export async function setConf(key, value) {
  must(await sb.from('app_config').upsert({ key, value }, { onConflict: 'key' }));
}
