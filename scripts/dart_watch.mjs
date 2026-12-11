// 매일 GitHub Actions가 실행: DART 오늘의 공시에서 타겟 기업 공시를 찾아 영업 신호(signals)로 저장합니다.
//   node scripts/dart_watch.mjs            오늘·어제 공시 (DAYS=N 이면 오늘부터 N일 전까지, 최대 60)
//   MAP=1 node scripts/dart_watch.mjs      기업 dart_url 원문을 열어 DART 고유번호(corp_code)를 채움 (LIMIT=N 개수 제한)
//   DRY=1                                  DB에 쓰지 않고 결과만 출력
// 필요: supabase/daily.sql 실행, 저장소 Secrets SUPABASE_SERVICE_KEY
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseDailyList, classify, kstYmd, DART_LIST, DART_VIEW, corpCodeFromViewer } from './dart_lib.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// DART는 짧은 간격으로 많이 부르면 막힐 수 있어 요청 사이를 띄우고, 실패하면 두 번 더 시도합니다.
let lastAt = 0;
export async function getText(url, { gap = 600, tries = 3 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    const wait = lastAt + gap * (i + 1) - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'ko-KR,ko;q=0.9', Referer: 'https://dart.fss.or.kr/dsac001/mainAll.do' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) { err = e; }
  }
  throw new Error(`${url} → ${err?.message}`);
}

// 하루치 공시 목록 전체 (100건씩 여러 쪽)
export async function fetchDay(ymd) {
  const rows = [], seen = new Set();
  let total = 0;
  for (let page = 1; page <= 100; page++) {
    const r = parseDailyList(await getText(DART_LIST(ymd, page)));
    total = r.total;
    const fresh = r.rows.filter((x) => !seen.has(x.rcpNo));
    fresh.forEach((x) => seen.add(x.rcpNo));
    rows.push(...fresh);
    // 같은 쪽이 되풀이되면(쪽 번호 방식이 바뀐 경우) 멈춤
    if (!fresh.length || r.rows.length < 100 || page * 100 >= total) break;
  }
  if (rows.length < total) console.log(`  주의: ${ymd} 전체 ${total}건 중 ${rows.length}건만 읽음 (DART 목록 쪽 넘김 확인 필요)`);
  return { total, rows };
}

export async function fetchCorpCode(dartUrl) {
  const rcp = String(dartUrl || '').match(/rcpNo=(\d{14})/);
  if (!rcp) return { rcpNo: null, code: null };
  return { rcpNo: rcp[1], code: corpCodeFromViewer(await getText(DART_VIEW(rcp[1]), { gap: 500 })) };
}

function client() {
  const cfg = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
  const URL_ = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
  const KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!KEY) { console.log('SUPABASE_SERVICE_KEY 비밀값이 없습니다. 저장소 Settings → Secrets에 등록해 주세요.'); process.exit(1); }
  return createClient(URL_, KEY, { auth: { persistSession: false } });
}

// 테이블·열이 아직 없을 때 (supabase/daily.sql 미실행)
const missing = (e) => e && (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(e.code) || /does not exist|schema cache/i.test(e.message || ''));
const NEED_SQL = 'signals 테이블 또는 companies.corp_code 열이 없습니다. Supabase SQL Editor에서 supabase/daily.sql을 한 번 실행해 주세요.';

async function mapCorpCodes(sb) {
  const limit = +process.env.LIMIT || Infinity;
  const dry = !!process.env.DRY;
  const cache = new Map();   // 같은 원문(rcpNo)을 여러 기업이 쓰면 한 번만 엶
  let lastId = 0, done = 0, found = 0, none = 0, failed = 0;
  console.log('DART 고유번호 연결 시작', limit === Infinity ? '' : `(최대 ${limit}곳)`);
  while (done < limit) {
    const { data, error } = await sb.from('companies').select('id,name,dart_url')
      .not('dart_url', 'is', null).is('corp_code', null).gt('id', lastId).order('id').limit(Math.min(1000, limit - done));
    if (missing(error)) { console.log(NEED_SQL); return; }
    if (error) throw error;
    if (!data.length) break;
    for (const c of data) {
      lastId = c.id; done++;
      let code;
      try {
        const rcp = (c.dart_url.match(/rcpNo=(\d{14})/) || [])[1];
        if (rcp && cache.has(rcp)) code = cache.get(rcp);
        else { code = (await fetchCorpCode(c.dart_url)).code; if (rcp) cache.set(rcp, code); }
      } catch (e) { failed++; console.log('실패', c.id, c.name, e.message); continue; }
      // 원문은 열렸는데 고유번호가 없으면 ''로 표시해 다음 실행에서 다시 열지 않음
      if (code) found++; else none++;
      if (!dry) { const { error: uErr } = await sb.from('companies').update({ corp_code: code || '' }).eq('id', c.id); if (uErr) throw uErr; }
      if (done % 100 === 0) console.log(`  ${done}곳 처리 (찾음 ${found}, 없음 ${none}, 실패 ${failed})`);
      if (done >= limit) break;
    }
  }
  console.log(`고유번호 연결 끝: ${done}곳 처리, 찾음 ${found}, 원문에 없음 ${none}, 접속 실패 ${failed}${dry ? ' (DRY: 저장 안 함)' : ''}`);
}

async function watch(sb) {
  const dry = !!process.env.DRY;
  const days = Math.min(60, Math.max(0, parseInt(process.env.DAYS ?? '1', 10) || 0));
  // 1) 확인 + 고유번호가 있는 기업 목록
  const chk = await sb.from('signals').select('id', { head: true, count: 'exact' }).limit(1);
  if (missing(chk.error)) { console.log(NEED_SQL); return; }
  if (chk.error) throw chk.error;
  const byCode = new Map();
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from('companies').select('id,corp_code').not('corp_code', 'is', null).neq('corp_code', '').order('id').range(i, i + 999);
    if (missing(error)) { console.log(NEED_SQL); return; }
    if (error) throw error;
    data.forEach((c) => { if (!byCode.has(c.corp_code)) byCode.set(c.corp_code, c.id); });
    if (data.length < 1000) break;
  }
  console.log(`고유번호 연결된 기업 ${byCode.size}곳`);
  if (!byCode.size) { console.log('연결된 기업이 없습니다. dart.yml을 map 켜고 한 번 실행해 주세요.'); return; }

  // 2) 날짜별 공시 목록 → 타겟 기업만 → 분류
  let all = 0, hit = 0, kept = 0, added = 0;
  const cats = {};
  for (let off = 0; off >= -days; off--) {
    const ymd = kstYmd(off);
    const { total, rows } = await fetchDay(ymd);
    const mine = rows.filter((r) => byCode.has(r.corpCode));
    const sig = [];
    for (const r of mine) {
      const c = classify(r.title);
      if (!c) continue;
      cats[c.cat] = (cats[c.cat] || 0) + 1;
      sig.push({ company_id: byCode.get(r.corpCode), corp_code: r.corpCode, rcp_no: r.rcpNo, filed_on: r.date || ymd, filed_time: r.time || null, title: r.title, ...c });
    }
    all += rows.length; hit += mine.length; kept += sig.length;
    let n = 0;
    if (dry) sig.forEach((s) => console.log('  ', s.filed_on, s.filed_time, s.cat, s.score, s.label, '|', s.title));
    else {
      for (let i = 0; i < sig.length; i += 500) {
        const { data, error } = await sb.from('signals').upsert(sig.slice(i, i + 500), { onConflict: 'rcp_no', ignoreDuplicates: true }).select('id');
        if (error) throw error;
        n += data?.length || 0;
      }
    }
    added += n;
    console.log(`${ymd}: 전체 ${total}건(읽음 ${rows.length}) → 타겟 기업 ${mine.length}건 → 신호 ${sig.length}건${dry ? '' : `, 새로 저장 ${n}건`}`);
  }
  console.log(`합계: 공시 ${all}건, 타겟 ${hit}건, 신호 ${kept}건, 새로 저장 ${added}건`, JSON.stringify(cats));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const sb = client();
  if (process.env.MAP) await mapCorpCodes(sb);
  else await watch(sb);
}
