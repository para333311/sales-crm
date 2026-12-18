// 전단채 상품 → 제안할 기업 점수. 서버(band_cp.mjs)와 앱(붙여넣기)이 함께 씁니다.
export const CP_PROD = /전단채|전자단기|단기사채|기업어음|\bCP\b|STB|ABCP/i;
export const TOP = 15, MIN_SCORE = 40;
export const CO_COLS = 'id,name,cash,account_status,stage,starred,last_contact_at,assignee';

const norm = (s) => String(s || '').replace(/\(주\)|㈜|주식회사|\s/g, '').toLowerCase();
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
const dd = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const eok = (man) => (man >= 10000 ? `${Math.round(man / 1000) / 10}억` : `${Math.round(man).toLocaleString('ko-KR')}만`);

// cos: 기업(현금 있음, 거절 제외) · hold: 타사 보유 자산 · deals: 당사 성사 · sigs: 최근 60일 자금 유입 공시
export function makeScorer({ hold = [], deals = [], sigs = [], now = Date.now() }) {
  const hBy = {}, dBy = {}, sBy = {};
  hold.forEach((h) => (hBy[h.company_id] ||= []).push(h));
  deals.forEach((d) => (dBy[d.company_id] ||= []).push(d));
  sigs.forEach((x) => (sBy[x.company_id] ||= []).push(x));
  const today = new Date(now + 9 * 36e5).toISOString().slice(0, 10);

  // 점수가 높을수록 먼저 제안. 이유 문장은 앱에 그대로 보입니다.
  return function score(c, it) {
    const why = []; let s = 0;
    if (it.issuer && norm(c.name).includes(norm(it.issuer))) return null; // 발행사 자신은 제외
    const cash = +c.cash || 0;
    if (it.amount && cash < it.amount) return null; // 물량보다 현금이 적으면 제외
    if (c.account_status === '계좌보유') { s += 40; why.push('당사 계좌 보유'); }
    const hs = hBy[c.id] || [];
    // 1) 보유 자산 만기가 발행일 ±2주 → 재투자 수요
    const at = it.issue_on || today;
    const near = hs.filter((h) => h.maturity_on && Math.abs(dd(at, h.maturity_on)) <= 14).sort((a, b) => Math.abs(dd(at, a.maturity_on)) - Math.abs(dd(at, b.maturity_on)))[0];
    if (near) { s += 30; why.push(`보유 ${near.product || '자산'} ${md(near.maturity_on)} 만기${near.amount ? ' ' + eok(+near.amount) : ''}`); }
    else {
      const soon = hs.filter((h) => h.maturity_on && dd(today, h.maturity_on) >= -3 && dd(today, h.maturity_on) <= 30).sort((a, b) => a.maturity_on.localeCompare(b.maturity_on))[0];
      if (soon) { s += 15; why.push(`보유 자산 ${md(soon.maturity_on)} 만기`); }
    }
    // 2) 최근 60일 자금 유입 공시
    const sg = (sBy[c.id] || []).slice().sort((a, b) => b.filed_on.localeCompare(a.filed_on))[0];
    if (sg) { s += 25; why.push(`공시 ${sg.label || '자금 유입'} ${md(sg.filed_on)}`); }
    // 3) 당사 가입 상품 만기 도래
    const dl = dBy[c.id] || [];
    const dm = dl.filter((d) => d.maturity_on && dd(today, d.maturity_on) >= -7 && dd(today, d.maturity_on) <= 30).sort((a, b) => a.maturity_on.localeCompare(b.maturity_on))[0];
    if (dm) { s += 20; why.push(`당사 ${dm.product || dm.kind} ${md(dm.maturity_on)} 만기`); }
    // 4) 보유 금리가 상품 금리보다 낮음 → 갈아타기
    const low = hs.filter((h) => h.rate != null && (h.currency || 'KRW') === 'KRW' && +h.rate < it.rate).sort((a, b) => a.rate - b.rate)[0];
    if (low) { s += 10; why.push(`보유 금리 ${+low.rate}% < ${it.rate}%`); }
    if (dl.some((d) => CP_PROD.test(d.product || ''))) { s += 15; why.push('전단채·CP 가입 이력'); }
    else if (hs.some((h) => CP_PROD.test(h.product || ''))) { s += 10; why.push('타사 전단채·CP 보유'); }
    if (['관심', '세미나참석', '계좌개설', '상품가입', '관리중'].includes(c.stage)) { s += 10; why.push(`단계 ${c.stage}`); }
    if (c.starred) s += 5;
    const ld = c.last_contact_at ? Math.round((now - new Date(c.last_contact_at)) / 864e5) : null;
    if (ld != null && ld <= 30) { s += 5; why.push(`최근 접촉 ${ld}일 전`); }
    // 5) 현금이 물량 대비 넉넉할수록
    const ratio = it.amount ? cash / it.amount : 0;
    if (ratio >= 10 || cash >= 1000) s += 15; else if (ratio >= 3 || cash >= 300) s += 10; else if (cash >= 100) s += 5;
    why.push(`현금성 ${Math.round(cash).toLocaleString('ko-KR')}억`);
    return { s, why };
  };
}

// 상품 하나에 대한 추천 목록 (사자 물건은 빈 목록)
export function rankFor(cos, score, it) {
  if (it.direction === '사자') return [];
  return cos.map((c) => ({ c, r: score(c, it) })).filter((x) => x.r && x.r.s >= MIN_SCORE)
    .sort((a, b) => b.r.s - a.r.s || (+b.c.cash || 0) - (+a.c.cash || 0)).slice(0, TOP)
    .map(({ c, r }) => ({ company_id: c.id, score: r.s, reasons: r.why.join(' · ') }));
}

// 저장할 cp_items 칸만 (종류·발행일 등은 note에 글로 들어 있음)
export const itemRow = ({ issuer, rating, rate, maturity_on, tenor_days, amount, note }) => ({ issuer, rating, rate, maturity_on, tenor_days, amount, note });
