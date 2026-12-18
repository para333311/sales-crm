// 밴드 글에서 전단채(전자단기사채·CP) 상품 줄을 읽어냅니다. AI 없이 규칙으로만 읽습니다.
// 실제 글 형식이 확인되면 여기 규칙을 맞춥니다. (사진으로만 올라온 표는 읽지 못합니다)

export const CP_RE = /전단채|전자단기|단기사채|기업어음|\bCP\b|\bABSTB\b|\bSTB\b|\bABCP\b/i;
const RATE_RE = /(\d{1,2}\.\d{1,3})\s*%/;
const RATING_RE = /(?<![A-Za-z])(A1|A2[+-]?|A3[+-]?|B[+-]?|C)(?![A-Za-z0-9])/;
const AMT_RE = /(\d+(?:[.,]\d+)?)\s*억/;
const TENOR_RE = /(\d{1,3})\s*(일|D|d|개월|M(?![a-z]))/;
const NOISE = /^(전단채|전자단기사채|단기사채|기업어음|CP|ABSTB|STB|발행사|종목|종목명|만기|금리|수익률|등급|신용등급|물량|금액|기간|잔존|매수|매도|오늘|금일|안내|공유|참고)$/i;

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
    .replace(/^[\s\-*•·▶▷►◆◇■□●○✔✅☞→\d.)\]]+/, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(RATE_RE, ' ').replace(AMT_RE, ' ');
  for (const tok of s.split(/[\s|,/:：\t]+/)) {
    const t = tok.replace(/^[^가-힣A-Za-z(㈜]+|[^가-힣A-Za-z0-9)㈜]+$/g, '');
    if (t.length < 2 || NOISE.test(t) || RATING_RE.test(t) && t.length <= 3 || /^\d/.test(t) || /^(일|개월|억|원)$/.test(t)) continue;
    if (/[가-힣]/.test(t) || /^[A-Z][A-Za-z&]+$/.test(t)) return t.replace(/^\(주\)|\(주\)$|^㈜|㈜$|주식회사/g, '').trim() || null;
  }
  return null;
}

// 반환: [{ issuer, rating, rate, maturity_on, tenor_days, amount, note }]
export function parseCP(text, posted = new Date()) {
  const base = new Date(posted);
  const lines = cleanBand(text).split('\n').map((l) => l.trim()).filter(Boolean);
  const items = [];
  let pendingIssuer = null; // 발행사만 있는 줄 다음 줄에 조건이 오는 형식
  for (const line of lines) {
    const rm = line.match(RATE_RE);
    if (!rm) {
      const iss = findIssuer(line);
      if (iss && line.length <= 40 && !/[?!]$/.test(line)) pendingIssuer = { issuer: iss, rating: line.match(RATING_RE)?.[1] || null, line };
      continue;
    }
    const rate = +rm[1];
    if (rate <= 0 || rate > 20) continue;
    let issuer = findIssuer(line), rating = line.match(RATING_RE)?.[1] || null, note = line;
    if (!issuer && pendingIssuer) { issuer = pendingIssuer.issuer; rating ||= pendingIssuer.rating; note = pendingIssuer.line + ' / ' + line; }
    const maturity_on = findDate(line, base);
    const tm = line.match(TENOR_RE);
    let tenor_days = tm ? (/개월|M/.test(tm[2]) ? +tm[1] * 30 : +tm[1]) : null;
    if (!tenor_days && maturity_on) tenor_days = Math.round((new Date(maturity_on + 'T00:00:00Z') - new Date(base.toISOString().slice(0, 10) + 'T00:00:00Z')) / 864e5);
    const am = line.match(AMT_RE);
    items.push({ issuer, rating, rate, maturity_on, tenor_days: tenor_days > 0 ? tenor_days : null, amount: am ? +am[1].replace(',', '.') : null, note: note.slice(0, 300) });
    pendingIssuer = null;
  }
  return items;
}
