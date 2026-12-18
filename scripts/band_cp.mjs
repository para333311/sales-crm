// 네이버 밴드 새 글에서 전단채를 읽어, 제안할 만한 대상 기업을 추천합니다. (GitHub Actions: band.yml)
// 비밀값 BAND_TOKEN = 밴드 개발자 사이트에서 받은 본인 Access Token
// BAND_NAMES = 읽을 밴드 이름(쉼표 구분, 띄어쓰기 무시). 기본 '리테일상품 커뮤니티'
// 공개 저장소라 실행 기록이 공개됩니다. 글 내용·회사 이름은 찍지 않고 건수만 찍습니다.
import { sb, must, sleep, push, setConf } from './job_lib.mjs';
import { parseCP, cleanBand, CP_RE } from './cp_parse.mjs';
import { makeScorer, rankFor, itemRow, CO_COLS } from './cp_match.mjs';

const TOKEN = process.env.BAND_TOKEN;
// 실행 결과를 app_config.band_status에 남김 (Actions 기록을 못 볼 때 확인용, 글 내용은 넣지 않음)
const status = (msg) => setConf('band_status', `${new Date().toISOString()} ${msg}`).catch(() => {});
process.on('uncaughtException', async (e) => { console.log('오류', e.message); await status('오류: ' + e.message.slice(0, 200)); process.exit(1); });
if (!TOKEN) { console.log('BAND_TOKEN 비밀값이 없어 건너뜁니다. (사용설명서의 밴드 연결 참고)'); await status('토큰 없음'); process.exit(0); }
const NAMES = (process.env.BAND_NAMES || '리테일상품 커뮤니티').split(',').map((s) => s.trim()).filter(Boolean);
const DAYS = +(process.env.DAYS || 14);
const REPARSE = process.env.REPARSE === '1';
const API = 'https://openapi.band.us';

async function band(path, params) {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries({ access_token: TOKEN, ...params })) if (v != null) u.searchParams.set(k, v);
  for (let t = 0; t < 3; t++) {
    const r = await fetch(u);
    const d = await r.json().catch(() => ({}));
    if (d.result_code === 1) return d.result_data;
    const code = d.result_code ?? r.status;
    if ([1001, 1002, 1003].includes(code)) { console.log('밴드 호출 한도 초과', code); await sleep(30000 * (t + 1)); continue; }
    if ([10401, 401].includes(code)) throw new Error('밴드 토큰이 맞지 않거나 만료됐습니다 (BAND_TOKEN 다시 발급 필요)');
    throw new Error(`밴드 API 오류 ${code} ${d.result_data?.message || ''}`.trim());
  }
  throw new Error('밴드 API 한도 초과가 계속됩니다');
}

// 1) 밴드 목록
const bands = (await band('/v2.1/bands')).bands || [];
const targets = NAMES.length ? bands.filter((b) => NAMES.some((n) => b.name.replace(/\s/g, '').includes(n.replace(/\s/g, '')))) : bands;
console.log(`밴드 ${bands.length}개 중 ${targets.length}개 확인`);
if (!targets.length) { await status(`밴드 ${bands.length}개 중 이름이 맞는 밴드 없음`); process.exit(0); }

// 2) 새 글 → 전단채 글만 저장
const since = Date.now() - DAYS * 864e5;
const firstRun = !(must(await sb.from('band_posts').select('post_key').limit(1)).length); // 첫 실행은 저장만, 알림 없음
const known = new Set(must(await sb.from('band_posts').select('post_key').gte('posted_at', new Date(since).toISOString())).map((r) => r.post_key));
const fresh = [];
for (const b of targets) {
  let params = { band_key: b.band_key, locale: 'ko_KR' }, pages = 0;
  while (params && pages++ < 5) {
    const d = await band('/v2/band/posts', params);
    let old = false;
    for (const p of d.items || []) {
      if (p.created_at < since) { old = true; continue; }
      if (known.has(p.post_key) && !REPARSE) continue;
      const text = cleanBand(p.content);
      const items = parseCP(text, new Date(p.created_at));
      const isCP = CP_RE.test(text) || items.filter((x) => x.rating).length >= 1;
      if (!isCP) continue; // 전단채와 무관한 글은 저장하지 않음
      fresh.push({ post: { post_key: p.post_key, band_key: b.band_key, band_name: b.name, author: p.author?.name || null, content: text,
        photos: (p.photos || []).filter((x) => !x.is_video_thumbnail).map((x) => x.url), posted_at: new Date(p.created_at).toISOString(),
        status: items.length ? 'parsed' : 'none' }, items });
    }
    params = !old && d.paging?.next_params ? { ...d.paging.next_params, locale: 'ko_KR' } : null;
    await sleep(500);
  }
}
console.log(`전단채 글 ${fresh.length}건 (새 글 또는 다시 읽기)`);
if (!fresh.length) { await status(`밴드 ${targets.length}개 확인, 새 전단채 글 0건`); process.exit(0); }

// 3) 매칭에 쓸 기업·보유자산·성사 기록
async function all(table, cols, f = (q) => q) {
  const out = [];
  for (let i = 0; ; i += 1000) { const d = must(await f(sb.from(table).select(cols)).range(i, i + 999)); out.push(...d); if (d.length < 1000) break; }
  return out;
}
const cos = await all('companies', CO_COLS, (q) => q.not('cash', 'is', null).neq('stage', '거절'));
const hold = await all('holdings', 'company_id,product,currency,amount,rate,maturity_on').catch(() => []);
const deals = await all('deals', 'company_id,kind,product,maturity_on');
const sig60 = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
const sigs = await all('signals', 'company_id,label,filed_on', (q) => q.eq('cat', 'inflow').gte('filed_on', sig60).not('company_id', 'is', null)).catch(() => []);
const d180 = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
const risk = (await all('signals', 'company_id', (q) => q.eq('cat', 'risk').gte('filed_on', d180).not('company_id', 'is', null)).catch(() => [])).map((x) => x.company_id);
const score = makeScorer({ hold, deals, sigs, risk });

// 4) 저장
let nItems = 0, nMatch = 0;
const summary = [];
for (const { post, items } of fresh) {
  must(await sb.from('band_posts').upsert(post, { onConflict: 'post_key' }));
  if (REPARSE) must(await sb.from('cp_items').delete().eq('post_key', post.post_key));
  for (const [idx, it] of items.entries()) {
    const row = must(await sb.from('cp_items').upsert({ post_key: post.post_key, idx, ...itemRow(it) }, { onConflict: 'post_key,idx' }).select('id'))[0];
    nItems++;
    const ranked = rankFor(cos, score, it);
    if (it.direction === '사자') continue; // 우리가 사는 물건은 고객 제안 대상이 아님
    if (ranked.length) {
      must(await sb.from('cp_matches').upsert(ranked.map((m) => ({ item_id: row.id, ...m })), { onConflict: 'item_id,company_id', ignoreDuplicates: true }));
      nMatch += ranked.length;
    }
    summary.push(`${it.issuer || '발행사 미상'} ${it.rate}%${it.tenor_days ? ' ' + it.tenor_days + '일' : ''}`);
  }
}
console.log(`상품 ${nItems}건, 추천 ${nMatch}건 저장`);
await status(`밴드 ${targets.length}개 확인, 전단채 글 ${fresh.length}건, 상품 ${nItems}건, 추천 ${nMatch}건`);
if (firstRun) console.log('첫 실행이라 알림은 보내지 않습니다');
if (nItems && !firstRun && process.env.NO_PUSH !== '1') {
  const n = await push([], { title: `전단채 ${nItems}건 · 추천 ${nMatch}곳`, body: summary.slice(0, 5).join('\n') + (summary.length > 5 ? `\n외 ${summary.length - 5}건` : ''), url: './#/cp', tag: 'cp' });
  console.log('푸시', n, '대');
}
