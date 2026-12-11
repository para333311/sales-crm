// 매일 GitHub Actions가 실행: 연락 예약·만기 알림을 팀원 휴대폰으로 푸시합니다.
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const cfg = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const URL_ = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
const KEY = process.env.SUPABASE_SERVICE_KEY;
if (!KEY) { console.log('SUPABASE_SERVICE_KEY 비밀값이 없습니다. 저장소 Settings → Secrets에 등록해 주세요.'); process.exit(1); }
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw error; return data; };

// 한국시간 기준 날짜 계산
const KST = 9 * 3600e3;
const kstNow = new Date(Date.now() + KST);
const dayStart = (off) => new Date(Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate() + off) - KST);
const kstYmd = (off) => new Date(dayStart(off).getTime() + KST).toISOString().slice(0, 10);
const kstHM = (iso) => new Date(new Date(iso).getTime() + KST).toISOString().slice(11, 16);
// 금액(만 단위) 표시: 원화 '20억 5,000만원', 달러 '500만 달러', 그 밖의 통화 '300만 EUR'
const amtText = (v, cur = 'KRW') => {
  if (v == null || v === '') return '';
  if (cur === 'KRW') {
    const n = Math.round(+v), e = Math.floor(n / 10000), r = n % 10000;
    return e ? `${e.toLocaleString('ko-KR')}억${r ? ' ' + r.toLocaleString('ko-KR') + '만' : ''}원` : `${r.toLocaleString('ko-KR')}만원`;
  }
  return `${(+v).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}만 ${cur === 'USD' ? '달러' : cur}`;
};
const mode = process.env.MODE || (kstNow.getUTCHours() >= 12 ? 'evening' : 'morning');
console.log('mode', mode, 'KST', kstNow.toISOString());

const conf = Object.fromEntries(must(await sb.from('app_config').select('key,value')).map((r) => [r.key, r.value]));
// 예약 실행: 시간대를 벗어난 늦은 실행은 보내지 않고(새벽 알림 방지), 같은 날 같은 알림은 한 번만 보냄
const scheduled = !process.env.MODE;
const hourKST = kstNow.getUTCHours() + kstNow.getUTCMinutes() / 60;
const sentKey = 'sent_' + mode, today = kstYmd(0);
if (scheduled) {
  const ok = mode === 'morning' ? hourKST >= 7.5 && hourKST < 12 : hourKST >= 17 && hourKST < 22;
  if (!ok) { console.log('알림 시간대를 벗어난 실행이라 보내지 않습니다.', hourKST.toFixed(2)); process.exit(0); }
  if (conf[sentKey] === today) { console.log('오늘 이미 보낸 알림입니다.'); process.exit(0); }
}
if (!conf.vapid_public || !conf.vapid_private) { console.log('아직 앱에서 알림을 켠 기기가 없습니다.'); process.exit(0); }
webpush.setVapidDetails(process.env.GITHUB_REPOSITORY_OWNER ? `https://${process.env.GITHUB_REPOSITORY_OWNER.toLowerCase()}.github.io/` : 'mailto:noreply@example.com', conf.vapid_public, conf.vapid_private);

const members = must(await sb.from('members').select('user_id,name'));
const subs = must(await sb.from('push_subs').select('*'));
const out = Object.fromEntries(members.map((m) => [m.user_id, []]));
const forOwner = (owner, msg) => (owner && out[owner] ? [owner] : members.map((m) => m.user_id)).forEach((u) => out[u].push(msg));

// 매주 월요일 아침: 회사 계좌 여부 업데이트 알림 (MODE=weekly 로 단독 테스트 가능)
const weekly = mode === 'weekly' || (mode === 'morning' && kstNow.getUTCDay() === 1);
if (weekly) {
  const cos = [];
  for (let i = 0; ; i += 1000) {
    const d = must(await sb.from('companies').select('assignee,account_status').in('stage', ['계좌개설', '상품가입', '관리중']).range(i, i + 999));
    cos.push(...d); if (d.length < 1000) break;
  }
  const stale = {};
  cos.filter((c) => c.account_status !== '계좌보유').forEach((c) => (c.assignee && out[c.assignee] ? [c.assignee] : members.map((m) => m.user_id)).forEach((u) => (stale[u] = (stale[u] || 0) + 1)));
  members.forEach((m) => out[m.user_id].push({
    title: '계좌 여부 업데이트',
    body: '이번 주 회사 계좌 여부를 최신으로 바꿔 주세요.' + (stale[m.user_id] ? `\n계좌개설 이후 단계인데 '계좌보유'가 아닌 곳 ${stale[m.user_id]}곳` : ''),
    url: './#/list', tag: 'acct-weekly',
  }));
}

if (mode === 'test') {
  members.forEach((m) => out[m.user_id].push({ title: '영업노트 알림 테스트', body: `${m.name}님, 알림 발송 서버가 정상입니다.` }));
} else if (mode !== 'weekly') {
  const off = mode === 'evening' ? 1 : 0;
  const fus = must(await sb.from('followups').select('due_at,note,owner,companies(name)').eq('done', false)
    .gte('due_at', dayStart(off).toISOString()).lt('due_at', dayStart(off + 1).toISOString()).order('due_at'));
  const by = {};
  fus.forEach((f) => (f.owner && out[f.owner] ? [f.owner] : members.map((m) => m.user_id)).forEach((u) => (by[u] ||= []).push(f)));
  for (const [u, list] of Object.entries(by)) {
    const head = `${mode === 'evening' ? '내일' : '오늘'} 연락 ${list.length}곳`;
    const body = list.slice(0, 6).map((f) => `${kstHM(f.due_at)} ${f.companies?.name}${f.note ? ' – ' + f.note : ''}`).join('\n') + (list.length > 6 ? `\n외 ${list.length - 6}곳` : '');
    out[u].push({ title: head, body, url: './#/today', tag: 'fu-' + mode });
  }
  if (mode === 'morning') {
    const over = must(await sb.from('followups').select('id,owner').eq('done', false).lt('due_at', dayStart(0).toISOString()));
    const oc = {}; over.forEach((f) => (f.owner && out[f.owner] ? [f.owner] : members.map((m) => m.user_id)).forEach((u) => (oc[u] = (oc[u] || 0) + 1)));
    for (const [u, n] of Object.entries(oc)) out[u].push({ title: `기한 지난 연락 ${n}건`, body: '오늘 화면에서 확인해 주세요.', url: './#/today', tag: 'over' });
    const mats = must(await sb.from('deals').select('maturity_on,product,kind,user_id,companies(name)').in('maturity_on', [kstYmd(1), kstYmd(7)]));
    mats.forEach((d) => forOwner(d.user_id, { title: `만기 ${d.maturity_on === kstYmd(1) ? '내일' : '7일 전'}: ${d.companies?.name}`, body: `${d.product || d.kind} · 만기 ${d.maturity_on}`, url: './#/deals', tag: 'mat-' + d.maturity_on + d.companies?.name }));
    // 타사 보유자산 만기: D-30·D-7·D-1 (핵심 자산은 D-60도). 담당자에게, 담당자가 없으면 팀원 모두에게
    const hDays = { [kstYmd(1)]: 1, [kstYmd(7)]: 7, [kstYmd(30)]: 30, [kstYmd(60)]: 60 };
    const { data: hold, error: hErr } = await sb.from('holdings').select('id,company_id,institution,product,currency,amount,maturity_on,key,companies(name,assignee)').in('maturity_on', Object.keys(hDays));
    if (hErr) console.log('보유자산 만기 알림 건너뜀 (holdings 테이블 없음? supabase/card.sql 실행 필요):', hErr.message);
    (hold || []).filter((h) => hDays[h.maturity_on] !== 60 || h.key).forEach((h) => {
      const n = hDays[h.maturity_on];
      const body = [[h.institution, h.product].filter(Boolean).join(' '), amtText(h.amount, h.currency), `만기 ${h.maturity_on}`].filter(Boolean).join(' · ');
      forOwner(h.companies?.assignee, { title: `만기 ${n === 1 ? '내일' : 'D-' + n}: ${h.companies?.name}`, body, url: `./#/c/${h.company_id}`, tag: `hold-${h.id}-${h.maturity_on}` });
    });
    // DART 공시 신호: 지난 24시간에 새로 찾은 신호 중 SIGNAL_MIN점 이상 (signals 테이블이 없으면 조용히 건너뜀, supabase/daily.sql)
    const SIGNAL_MIN = 60;
    const { data: sig, count: sigN, error: sErr } = await sb.from('signals').select('label,score,companies(name)', { count: 'exact' })
      .gte('created_at', new Date(Date.now() - 24 * 3600e3).toISOString()).gte('score', SIGNAL_MIN)
      .order('score', { ascending: false }).order('filed_on', { ascending: false }).limit(3);
    if (!sErr && sigN) {
      const body = sig.map((s) => `${s.companies?.name || '기업'} · ${s.label}`).join(' / ');
      members.forEach((m) => out[m.user_id].push({ title: `공시 신호 ${sigN}건`, body, url: './#/today', tag: 'dart-' + today }));
    }
  }
}

// DRY=1 이면 실제 발송 없이 보낼 내용만 출력 (점검용)
if (process.env.DRY) { for (const m of members) console.log(m.name, JSON.stringify(out[m.user_id])); console.log('등록 기기', subs.length, '대'); process.exit(0); }
let sent = 0, gone = 0;
for (const s of subs) {
  for (const msg of out[s.user_id] || []) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 6 * 3600 }); sent++; }
    catch (e) {
      if ([404, 410].includes(e.statusCode)) { await sb.from('push_subs').delete().eq('id', s.id); gone++; break; }
      console.log('발송 실패', e.statusCode || '', e.body || e.message);
    }
  }
}
console.log(`발송 ${sent}건, 만료 기기 정리 ${gone}대`);
if (scheduled) must(await sb.from('app_config').upsert({ key: sentKey, value: today }));
