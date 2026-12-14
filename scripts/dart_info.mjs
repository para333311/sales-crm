// DART 기업개황(대표자·전화·팩스·홈페이지·주소·결산월·법인구분)을 읽어 기업 정보에 반영합니다.
//   node scripts/dart_info.mjs     DART 고유번호(corp_code)가 있는 기업을 오래 전에 확인한 순으로 (LIMIT=N 개수 제한)
//   DRY=1                          DB에 쓰지 않고 결과만 출력
//   OUT=파일.json                  읽은 기업개황을 파일로도 저장 / FROM=파일.json  DART 대신 저장해 둔 파일을 씀
// 반영 규칙 (회사가 DART에 직접 올린 정보이지만 갱신이 늦을 수 있어 기존 값을 함부로 덮지 않음)
//   - 전화·팩스·홈페이지·주소: 앱에 비어 있을 때만 채움
//   - 대표자: 비어 있거나, DART가 기존 대표를 포함해 더 많이(각자·공동대표) 적었을 때만 바꿈
//   - 지난 확인 때와 비교해 DART 대표자가 바뀌었으면 대표자를 바꾸고 변경 기록·공시 신호(경영 변화)를 남김
//   - 원문 전체는 companies.dart_info(jsonb)에 저장 → 앱 회사 정보에서 'DART 기업개황'으로 보임
// 읽는 곳: 저장소 Secrets에 DART_API_KEY(OpenDART 인증키)가 있으면 공식 API(company.json, 하루 2만 건),
//          없으면 DART 공개 팝업(많이 부르면 접속이 막혀 1회 300곳, 1.5초 간격으로만)
// 필요: supabase/dart_info.sql 실행, 저장소 Secrets SUPABASE_SERVICE_KEY
import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { DART_CORP, parseCorpInfo, ceoNames, digitsOf, kstYmd } from './dart_lib.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastAt = 0;
async function getText(url, { gap = 450, tries = 3 } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    const wait = lastAt + gap * (i + 1) - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Referer: 'https://dart.fss.or.kr/dsab001/main.do' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) { err = e; }
  }
  throw new Error(`${url} → ${err?.message}`);
}

function client() {
  const cfg = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
  const URL_ = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
  const KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!KEY) { console.log('SUPABASE_SERVICE_KEY 비밀값이 없습니다.'); process.exit(1); }
  return createClient(URL_, KEY, { auth: { persistSession: false } });
}
const missing = (e) => e && (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(e.code) || /does not exist|schema cache/i.test(e.message || ''));
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// 앱 값(c)과 DART 기업개황(d), 지난 확인 때 기업개황(prev)으로 바꿀 값을 정함
export function plan(c, d, prev, today) {
  const upd = {}, notes = [];
  if (digitsOf(d.biz_no) && digitsOf(c.biz_no) && digitsOf(d.biz_no) !== digitsOf(c.biz_no)) return { mismatch: true };
  for (const k of ['phone', 'fax', 'homepage', 'address']) if (!c[k] && d[k]) { upd[k] = d[k]; notes.push(k); }
  const now = ceoNames(d.ceo), had = ceoNames(c.ceo), before = prev ? ceoNames(prev.ceo) : null;
  let ceoChange = null;
  if (now.length) {
    if (!had.length) { upd.ceo = d.ceo; notes.push('ceo'); }
    else if (before && before.length && !sameSet(before, now) && !sameSet(had, now)) { upd.ceo = d.ceo; ceoChange = { from: prev.ceo, to: d.ceo }; notes.push('ceo변경'); }
    else if (!sameSet(had, now) && had.every((x) => now.includes(x))) { upd.ceo = d.ceo; notes.push('ceo추가'); }
  }
  upd.dart_info = { ...d, at: today };
  return { upd, notes, ceoChange };
}

// OpenDART company.json → 팝업과 같은 모양으로
const CLS = { Y: '유가증권시장', K: '코스닥시장', N: '코넥스시장', E: '기타법인' };
const fmtBiz = (v) => { const d = digitsOf(v); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : v || undefined; };
export function fromApi(j) {
  if (!j || j.status !== '000') return null;
  const o = { name: j.corp_name, eng: j.corp_name_eng, stock: j.stock_code, ceo: j.ceo_nm, cls: CLS[j.corp_cls] || j.corp_cls, jurir: j.jurir_no,
    biz_no: fmtBiz(j.bizr_no), address: j.adres, homepage: j.hm_url, phone: j.phn_no, fax: j.fax_no, induty_code: j.induty_code,
    founded: /^\d{8}$/.test(j.est_dt || '') ? `${j.est_dt.slice(0, 4)}-${j.est_dt.slice(4, 6)}-${j.est_dt.slice(6)}` : j.est_dt, fiscal_month: j.acc_mt ? `${j.acc_mt}월` : undefined };
  for (const k of Object.keys(o)) { o[k] = typeof o[k] === 'string' ? o[k].trim() : o[k]; if (!o[k] || o[k] === '-') delete o[k]; }
  return o.name ? o : null;
}
let apiLeft = true;
async function readCorp(code, key) {
  if (key && apiLeft) {
    const t = await getText(`https://opendart.fss.or.kr/api/company.json?crtfc_key=${encodeURIComponent(key)}&corp_code=${code}`, { gap: 120 });
    const j = JSON.parse(t);
    if (j.status === '020') { apiLeft = false; throw new Error('OpenDART 하루 사용 한도 초과'); }
    if (['010', '011', '012', '901'].includes(j.status)) throw Object.assign(new Error(`OpenDART 인증키 문제 (${j.status} ${j.message})`), { fatal: true });
    return fromApi(j);
  }
  return parseCorpInfo(await getText(DART_CORP(code), { gap: 1500 }));
}

async function main() {
  const sb = client(), dry = !!process.env.DRY, key = process.env.DART_API_KEY || '', today = kstYmd();
  const limit = +process.env.LIMIT || (key || process.env.FROM ? Infinity : 300);
  console.log(key ? 'OpenDART API로 읽음' : 'DART_API_KEY 없음 → DART 공개 팝업으로 천천히 읽음');
  const cache = process.env.FROM && existsSync(process.env.FROM) ? JSON.parse(readFileSync(process.env.FROM, 'utf8')) : null;
  const out = {};
  // dart_info 열이 있는지
  let hasCol = true;
  { const { error } = await sb.from('companies').select('dart_info').limit(1); if (missing(error)) hasCol = false; else if (error) throw error; }
  if (!hasCol) console.log('companies.dart_info 열이 없습니다 → 빈 칸 채우기만 하고 원문은 저장하지 않습니다. (supabase/dart_info.sql 실행 필요)');
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('companies').select(`id,name,biz_no,ceo,phone,fax,homepage,address,corp_code${hasCol ? ',dart_info' : ''}`)
      .not('corp_code', 'is', null).neq('corp_code', '').order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  // 한 번도 확인 안 한 곳 → 오래 전에 확인한 곳 순
  rows.sort((a, b) => String(a.dart_info?.at || '').localeCompare(String(b.dart_info?.at || '')) || a.id - b.id);
  const todo = rows.slice(0, limit === Infinity ? rows.length : limit);
  console.log(`DART 기업개황 확인: ${todo.length}곳 (전체 ${rows.length}곳)${dry ? ' · DRY' : ''}`);
  const cnt = { ok: 0, fail: 0, none: 0, mismatch: 0, phone: 0, fax: 0, homepage: 0, address: 0, ceo: 0, ceo추가: 0, ceo변경: 0, ceoDiff: 0 };
  let streak = 0;
  for (const [i, c] of todo.entries()) {
    let d;
    try { d = cache?.[c.corp_code] ?? await readCorp(c.corp_code, key); }
    catch (e) { if (e.fatal) throw e; cnt.fail++; console.log('실패', c.id, c.name, e.message); if (++streak >= 15) throw new Error('15곳 연속 실패 — DART 접속이 막힌 것으로 보고 중단'); continue; }
    streak = 0;
    if (!d) { cnt.none++; continue; }
    out[c.corp_code] = d;
    const p = plan(c, d, c.dart_info, today);
    if (p.mismatch) { cnt.mismatch++; console.log('사업자번호 다름', c.id, c.name, c.biz_no, d.biz_no); continue; }
    cnt.ok++; p.notes.forEach((n) => cnt[n]++);
    if (!p.upd.ceo && ceoNames(d.ceo).length && ceoNames(c.ceo).length && !sameSet(ceoNames(c.ceo), ceoNames(d.ceo))) cnt.ceoDiff++;
    if (!hasCol) delete p.upd.dart_info;
    if (!dry && Object.keys(p.upd).length) {
      const { error } = await sb.from('companies').update(p.upd).eq('id', c.id);
      if (error) throw error;
      if (p.ceoChange) {
        await sb.from('change_log').insert({ company_id: c.id, tbl: 'companies', row_id: c.id, field: 'ceo', old_val: c.ceo, new_val: p.ceoChange.to });
        await sb.from('signals').upsert({ company_id: c.id, corp_code: c.corp_code, rcp_no: `corp:${c.corp_code}:ceo:${today}`, filed_on: today,
          title: `대표자 변경: ${p.ceoChange.from} → ${p.ceoChange.to} (DART 기업개황)`, cat: 'governance', label: '대표 변경',
          hint: '새 대표 → 인사 방문, 자금 운용 방침 다시 확인', score: 70 }, { onConflict: 'rcp_no', ignoreDuplicates: true });
      }
    }
    if ((i + 1) % 200 === 0) console.log(`  ${i + 1}곳 처리`, JSON.stringify(cnt));
  }
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(out));
  console.log('끝', JSON.stringify(cnt));
  console.log('  ceoDiff = DART 대표자와 앱 대표자가 달라 그대로 둔 곳 (앱 회사 정보에 DART 대표자가 따로 보임)');
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
