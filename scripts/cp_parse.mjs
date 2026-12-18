// 밴드 글에서 전단채(전자단기사채·CP) 상품 줄을 읽어냅니다. AI 없이 규칙으로만 읽습니다.
// 실제 글 형식이 확인되면 여기 규칙을 맞춥니다. (사진으로만 올라온 표는 읽지 못합니다)

export const CP_RE = /전단채|전자단기|단기사채|기업어음|\bCP\b|\bABSTB\b|\bSTB\b|\bABCP\b/i;
const RATE_RE = /(\d{1,2}\.\d{1,3})\s*%/;
const RATING_RE = /(?<![A-Za-z])(A1|A2[+-]?|A3[+-]?|B[+-]?|C)(?![A-Za-z0-9])/;
const AMT_RE = /(\d+(?:[.,]\d+)?)\s*억/;
const TENOR_RE = /(\d{1,3})\s*(일|D|d|개월|M(?![a-z]))/;
const NOISE = /^(팔자|사자|매도|매수|확약|발행예정|발행|전단채|전자단기사채|단기사채|기업어음|CP|ABSTB|STB|발행사|종목|종목명|만기|금리|수익률|등급|신용등급|물량|금액|기간|잔존|매수|매도|오늘|금일|안내|공유|참고)$/i;

// 밴드 본문: <band:...> 태그 제거, HTML 엔티티 복원
export function cleanBand(s) {
  return String(s || '')
    .replace(/<band:refer[^>]*>(.*?)<\/band:refer>/g, '$1')
    .replace(/<band:hashtag[^>]*>(.*?)<\/band:hashtag>/g, '$1')
    .replace(/<\/?band:[^>]*>/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

const pad = (n) => String(n).padStart(2, '0');
// 만기일: 2027-01-15, 27.01.15, 2027.1.15, 1/15, 1월 15일
function findDate(line, base) {
  let m = line.match(/(20\d{2})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = line.match(/(?<!\d)(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})(?!\d)/);
  if (m) return `20${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = line.match(/(?<![\d.])(\d{1,2})\s*[/월]\s*(\d{1,2})일?(?![\d.%])/);
  if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) {
    const y = base.getUTCFullYear(), d = `${y}-${pad(+m[1])}-${pad(+m[2])}`;
    return d < base.toISOString().slice(0, 10) ? `${y + 1}-${pad(+m[1])}-${pad(+m[2])}` : d; // 지난 날짜면 내년
  }
  return null;
}
function findIssuer(line) {
  const s = line
    .replace(/^[\s\-*＊※•·▶▷►◆◇■□●○✔✅☞→★☆\d.)\]]+/, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(RATE_RE, ' ').replace(AMT_RE, ' ');
  for (const tok of s.split(/[\s|,/:：\t]+/)) {
    const t = tok.replace(/^[^가-힣A-Za-z(㈜]+|[^가-힣A-Za-z0-9)㈜]+$/g, '');
    if (t.length < 2 || NOISE.test(t) || RATING_RE.test(t) && t.length <= 3 || /^\d/.test(t) || /^(일|개월|억|원)$/.test(t)) continue;
    if (/[가-힣]/.test(t) || /^[A-Z][A-Za-z&]+$/.test(t)) return t.replace(/^\(주\)|\(주\)$|^㈜|㈜$|주식회사/g, '').trim() || null;
  }
  return null;
}

const MARK = /^[＊*※◆◇■□●○▶▷►☞✔✅★☆]/;
const DIR_RE = /팔자|매도|사자|매수/;
const ENH_RE = /확약|보증|매입약정|매입보장|신용공여|신용보강|보강|인수약정|유동성공여/;
const KIND_RE = /\b(ABSTB|ABCP|STB|CP)\b|전단채|전자단기사채|기업어음/i;
const ymd = (d) => d.toISOString().slice(0, 10);
const days = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);

// "12/23 ~ 27/3/23" 처럼 발행일~만기일이 함께 있으면 둘 다, 하나만 있으면 만기일
function findDates(line, base) {
  const parts = line.split(/\s*[~～∼]\s*/);
  if (parts.length === 2) {
    const a = findDate(parts[0], base), b = findDate(parts[1], base);
    if (a && b) {
      // 만기일이 연도 없이 적혀 발행일보다 앞서면 다음 해
      const m = b <= a ? `${+b.slice(0, 4) + 1}${b.slice(4)}` : b;
      return { issue_on: a, maturity_on: m };
    }
  }
  return { issue_on: null, maturity_on: findDate(line, base) };
}

function finish(b, base) {
  const tm = b.tenorText?.match(TENOR_RE);
  let tenor_days = tm ? (/개월|M/.test(tm[2]) ? +tm[1] * 30 : +tm[1]) : null;
  if (!tenor_days && b.maturity_on) tenor_days = days(b.issue_on || ymd(base), b.maturity_on);
  const extra = [b.kind, b.issue_on && `발행 ${b.issue_on.slice(5).replace('-', '/')}`, b.direction,
    b.underlying.length && `기초자산 ${b.underlying.join(', ')}`, b.enhancement && `보강 ${b.enhancement}`].filter(Boolean).join(' · ');
  return {
    issuer: b.issuer, rating: b.rating, rate: b.rate, maturity_on: b.maturity_on || null,
    tenor_days: tenor_days > 0 ? tenor_days : null, amount: b.amount ?? null,
    note: (b.issue_on || b.direction || b.enhancement || b.underlying.length ? extra : [b.kind, b.lines.join(' / ')].filter(Boolean).join(' · ')).slice(0, 300),
    // 아래는 저장하지 않고 추천 계산에만 씀
    kind: b.kind || null, issue_on: b.issue_on || null, direction: b.direction || null,
    underlying: b.underlying.join(', ') || null, enhancement: b.enhancement || null,
  };
}

// 반환: [{ issuer, rating, rate, maturity_on, tenor_days, amount, note, kind, issue_on, direction, underlying, enhancement }]
// 두 가지 형식을 읽습니다.
//  (가) 한 줄형: "OO캐피탈 A2+ 3개월 4.1% 50억"
//  (나) 묶음형: "[발행예정 ABSTB]" / "＊상품명(A2+)" / "- 12/23 ~ 27/3/23" / "- 35억 4.30% 팔자" / "- 기초자산" / "- OO증권 확약"
export function parseCP(text, posted = new Date()) {
  const base = new Date(posted);
  const lines = cleanBand(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const items = [];
  let kind = null, cur = null;
  const close = () => { if (cur && cur.rate) items.push(finish(cur, base)); cur = null; };
  const open = (issuer, rating, line) => { close(); cur = { kind, issuer, rating, rate: null, amount: null, issue_on: null, maturity_on: null, direction: null, underlying: [], enhancement: null, tenorText: '', lines: [line] }; };

  for (const line of lines) {
    const body = line.replace(/^[-–—ㄴ·•\s]+/, '');
    const isDetail = /^[-–—ㄴ]/.test(line);
    const rm = line.match(RATE_RE);
    // 머리말 [발행예정 ABSTB] → 상품 종류
    const hm = line.match(/^\[(.*?)\]\s*$/);
    if (hm) { close(); const k = hm[1].match(KIND_RE); kind = k ? (k[1] || k[0]).toUpperCase() : kind; continue; }

    if (!rm) {
      const rating = line.match(RATING_RE)?.[1] || null;
      const iss = findIssuer(line);
      // 상품 머리줄: 표시 기호로 시작하거나 등급이 붙은 짧은 줄 (세부 줄 '-'은 제외)
      if (!isDetail && iss && line.length <= 50 && !/[?!]$/.test(line) && (MARK.test(line) || rating || !cur)) { open(iss, rating, line); continue; }
      if (cur && !cur.rate || cur && isDetail) {
        cur.lines.push(line);
        const d = findDates(body, base);
        if (d.maturity_on) { cur.issue_on ||= d.issue_on; cur.maturity_on ||= d.maturity_on; cur.tenorText += ' ' + body; continue; }
        if (DIR_RE.test(body) && body.length <= 6) { cur.direction = /팔자|매도/.test(body) ? '팔자' : '사자'; continue; }
        if (ENH_RE.test(body)) { cur.enhancement ||= body.slice(0, 80); continue; }
        if (/[가-힣A-Za-z]/.test(body) && body.length <= 80) cur.underlying.push(body.slice(0, 80));
      }
      continue;
    }

    const rate = +rm[1];
    if (rate <= 0 || rate > 20) continue;
    const own = findIssuer(line);
    // 한 줄형: 줄 안에 상품명이 있으면 독립 상품
    if (own && !isDetail && (!cur || cur.rate)) {
      open(own, line.match(RATING_RE)?.[1] || null, line);
    } else if (!cur || cur.rate) {
      if (!cur) open(null, null, line); else { const prev = cur; open(prev.issuer, prev.rating, line); }
    } else cur.lines.push(line);
    cur.rate = rate;
    cur.rating ||= line.match(RATING_RE)?.[1] || null;
    const am = line.match(AMT_RE); if (am) cur.amount = +am[1].replace(',', '.');
    const d = findDates(body, base); if (d.maturity_on) { cur.issue_on ||= d.issue_on; cur.maturity_on ||= d.maturity_on; }
    const tm = line.match(TENOR_RE); if (tm) cur.tenorText += ' ' + tm[0];
    const dm = body.match(DIR_RE); if (dm) cur.direction = /팔자|매도/.test(dm[0]) ? '팔자' : '사자';
  }
  close();
  return items;
}
