// 전단채 글 저장 + 대상 기업 추천 (밴드 API band_cp.mjs, 네이버 메일 band_mail.mjs 공용)
// 공개 저장소라 실행 기록이 공개됩니다. 글 내용·회사 이름은 찍지 않고 건수만 찍습니다.
import { sb, must, push } from './job_lib.mjs';
import { makeScorer, rankFor, itemRow, CO_COLS } from './cp_match.mjs';

async function all(table, cols, f = (q) => q) {
  const out = [];
  for (let i = 0; ; i += 1000) { const d = must(await f(sb.from(table).select(cols)).range(i, i + 999)); out.push(...d); if (d.length < 1000) break; }
  return out;
}

// 이미 저장한 글 번호(post_key)
export async function knownKeys(prefix, sinceIso) {
  let q = sb.from('band_posts').select('post_key').gte('posted_at', sinceIso);
  if (prefix) q = q.like('post_key', prefix + '%');
  return new Set(must(await q).map((r) => r.post_key));
}
// 이 경로로 처음 저장하는지 (처음은 알림 없이 저장만)
export async function isFirstRun(bandKey) {
  let q = sb.from('band_posts').select('post_key').limit(1);
  if (bandKey) q = q.eq('band_key', bandKey);
  return !must(await q).length;
}

// fresh: [{ post: band_posts 행, items: parseCP 결과 }]
export async function saveFresh(fresh, { reparse = false, firstRun = false } = {}) {
  const cos = await all('companies', CO_COLS, (q) => q.not('cash', 'is', null).neq('stage', '거절'));
  const hold = await all('holdings', 'company_id,product,currency,amount,rate,maturity_on').catch(() => []);
  const deals = await all('deals', 'company_id,kind,product,maturity_on');
  const sig60 = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const sigs = await all('signals', 'company_id,label,filed_on', (q) => q.eq('cat', 'inflow').gte('filed_on', sig60).not('company_id', 'is', null)).catch(() => []);
  const d180 = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  const risk = (await all('signals', 'company_id', (q) => q.eq('cat', 'risk').gte('filed_on', d180).not('company_id', 'is', null)).catch(() => [])).map((x) => x.company_id);
  const score = makeScorer({ hold, deals, sigs, risk });

  let nItems = 0, nMatch = 0;
  const summary = [];
  for (const { post, items } of fresh) {
    must(await sb.from('band_posts').upsert(post, { onConflict: 'post_key' }));
    if (reparse) must(await sb.from('cp_items').delete().eq('post_key', post.post_key));
    for (const [idx, it] of items.entries()) {
      const row = must(await sb.from('cp_items').upsert({ post_key: post.post_key, idx, ...itemRow(it) }, { onConflict: 'post_key,idx' }).select('id'))[0];
      nItems++;
      if (it.direction === '사자') continue; // 우리가 사는 물건은 고객 제안 대상이 아님
      const ranked = rankFor(cos, score, it);
      if (ranked.length) {
        must(await sb.from('cp_matches').upsert(ranked.map((m) => ({ item_id: row.id, ...m })), { onConflict: 'item_id,company_id', ignoreDuplicates: true }));
        nMatch += ranked.length;
      }
      summary.push(`${it.issuer || '발행사 미상'} ${it.rate}%${it.tenor_days ? ' ' + it.tenor_days + '일' : ''}`);
    }
  }
  console.log(`상품 ${nItems}건, 추천 ${nMatch}건 저장`);
  if (firstRun) console.log('첫 실행이라 알림은 보내지 않습니다');
  if (nItems && !firstRun && process.env.NO_PUSH !== '1') {
    const n = await push([], { title: `전단채 ${nItems}건 · 추천 ${nMatch}곳`, body: summary.slice(0, 5).join('\n') + (summary.length > 5 ? `\n외 ${summary.length - 5}건` : ''), url: './#/cp', tag: 'cp' });
    console.log('푸시', n, '대');
  }
  return { nItems, nMatch };
}
