// 데일리 리포트 계산 (화면·DB와 무관한 순수 함수 — node로 바로 테스트 가능)

// 서울 영업 권역: 하루에 한 권역만 돌면 이동이 짧다 (구 단위 인접 묶음)
export const ZONES = [
  { k: '강남', d: ['강남구'] },
  { k: '서초', d: ['서초구'] },
  { k: '도심', d: ['중구', '종로구', '용산구'] },
  { k: '여의도·마포', d: ['영등포구', '마포구', '동작구', '서대문구', '은평구'] },
  { k: '강서·G밸리', d: ['금천구', '구로구', '관악구', '강서구', '양천구'] },
  { k: '동부', d: ['송파구', '강동구', '광진구', '성동구', '동대문구', '성북구', '중랑구', '노원구', '도봉구', '강북구'] },
];
export const zoneOf = (district) => ZONES.find((z) => z.d.includes(district))?.k || null;
export const zoneByKey = (k) => ZONES.find((z) => z.k === k) || null;

const pad = (n) => String(n).padStart(2, '0');
const ymdL = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sod = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const VISIT_RE = /방문|미팅|면담|찾아|뵙/;

// 요일 순환: 평일 기준으로 6개 권역을 차례로 (주말은 다음 월요일 권역)
export function rotationZone(now) {
  let d = sod(now);
  while (d.getDay() === 0 || d.getDay() === 6) d = addD(d, 1);
  const base = new Date(2026, 0, 5); // 2026-01-05 월요일 = 강남부터
  const days = Math.round((d - base) / 864e5), weeks = Math.floor(days / 7), wd = ((days % 7) + 7) % 7;
  return ZONES[((weeks * 5 + wd) % ZONES.length + ZONES.length) % ZONES.length].k;
}

// 오늘 권역 정하기: ① 오늘 직접 고른 권역 ② 앞으로 7일 방문이 가장 많이 잡힌 권역 ③ 요일 순환
// visits: [{ due_at, district }]
export function pickZone(now, visits, manual) {
  if (manual && zoneByKey(manual)) return { k: manual, why: '직접 선택' };
  const lim = addD(sod(now), 8), cnt = {};
  for (const v of visits) {
    const z = zoneOf(v.district), t = new Date(v.due_at);
    if (!z || t < sod(now) || t >= lim) continue;
    (cnt[z] ||= { n: 0, first: t }).n++;
    if (t < cnt[z].first) cnt[z].first = t;
  }
  const best = Object.entries(cnt).sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)[0];
  if (best) {
    const f = best[1].first;
    return { k: best[0], why: `${f.getMonth() + 1}/${f.getDate()} 방문이 잡힌 권역 — 약속을 같은 날로 묶으세요` };
  }
  return { k: rotationZone(now), why: '요일 순환 권역 (방문 예정 없음)' };
}

// ── 자금 일정: 법인 돈이 움직이는 날 ──
// 토·일·고정 공휴일이면 다음 영업일 (설·추석 같은 음력 공휴일은 반영 못 함)
const FIXED_HOL = ['01-01', '03-01', '05-05', '06-06', '08-15', '10-03', '10-09', '12-25'];
export function nextBizDay(d) {
  let x = sod(d);
  while (x.getDay() === 0 || x.getDay() === 6 || FIXED_HOL.includes(ymdL(x).slice(5))) x = addD(x, 1);
  return x;
}
const lastDay = (y, m) => new Date(y, m + 1, 0); // m: 0-11

// 12월 결산 법인 기준 공통 일정 + 매월 원천세
export function cashEvents(now, days = 60) {
  const from = sod(now), to = addD(from, days), out = [];
  for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
    const ev = [
      [new Date(y, 0, 25), '부가세 확정 신고·납부 (2기)', '납부 전까지 대기자금 → MMF·RP 1~4주 운용'],
      [new Date(y, 3, 25), '부가세 예정 신고·납부 (1기)', '납부 전까지 대기자금 → MMF·RP 단기 운용'],
      [new Date(y, 6, 25), '부가세 확정 신고·납부 (1기)', '납부 전까지 대기자금 → MMF·RP 단기 운용'],
      [new Date(y, 9, 25), '부가세 예정 신고·납부 (2기)', '납부 전까지 대기자금 → MMF·RP 단기 운용'],
      [lastDay(y, 2), '법인세 신고·납부 (12월 결산)', '연중 가장 큰 세금 → 납부 전 자금 운용 · 분납 여부 확인'],
      [lastDay(y, 3), '법인지방소득세 납부 (12월 결산)', '법인세 납부 뒤 한 달 → 남는 자금 운용'],
      [lastDay(y, 7), '법인세 중간예납 (12월 결산)', '납부 전 대기자금 → 단기 운용'],
      [new Date(y, 2, 1), '3월 정기주총·감사보고서 시즌', '새 결산 현금 확인 → 배당 지급(4월) 전 자금 운용'],
      [new Date(y, 11, 31), '결산일·배당 기준일 · 연말 상여', '상여·배당 지급 전후 자금 이동 확인'],
    ];
    for (const [d, t, h] of ev) { const x = /시즌|결산일/.test(t) ? d : nextBizDay(d); if (x >= from && x < to) out.push({ date: ymdL(x), title: t, hint: h }); }
    for (let m = 0; m < 12; m++) {
      const x = nextBizDay(new Date(y, m, 10));
      if (x >= from && x < to) out.push({ date: ymdL(x), title: '원천세·4대보험 납부 (전월분)', hint: '급여·세금 빠진 뒤 남는 운영자금 점검', minor: true });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// 회사별 법인세 납부 기한: 결산월 말일 + 3개월 (fiscal = 'YYYY-MM-DD' 결산일)
export function corpTaxDue(fiscal, now) {
  const m = /^\d{4}-(\d{2})-\d{2}$/.exec(fiscal || ''); if (!m) return null;
  const fm = +m[1] - 1, t = sod(now);
  for (let y = t.getFullYear() - 1; y <= t.getFullYear() + 1; y++) {
    const due = nextBizDay(lastDay(y, fm + 3));
    if (due >= t) return ymdL(due);
  }
  return null;
}

// ── 콜 추천 점수 ──
// c: companies 행, sig: 최근 공시 신호(가장 높은 것), now
export function scoreCall(c, sig, now) {
  let s = 0; const why = [];
  s += { A: 30, B: 18, C: 8 }[c.grade] || 5;
  const cash = +c.cash || 0, assets = +c.assets || 0;
  // 12/18: 현금이 클수록 좋은 게 아니라 대상 규모(50~500억) 안이면 같은 점수
  if (cash) { s += 10; why.push(`현금 ${fmtEok(cash)}`); }
  if (cash && assets && cash / assets >= 0.5) { s += 10; why.push(`자산의 ${Math.round(cash / assets * 100)}%가 현금`); }
  if ((+c.retained || 0) >= 50) s += 5;
  if (c.direct_phone) { s += 15; why.push('직통번호'); }
  if (c.stage === '접촉중') { s += 10; why.push('접촉중'); }
  if (c.account_status === '대조필요') why.push('계좌 확인'); // 계좌보유(다른 관리자 고객)는 추천 전에 이미 빠짐
  if (sig) { s += 20 + Math.min(10, sig.score || 0); why.unshift(`공시: ${sig.label || sig.title}`); }
  const due = corpTaxDue(c.fiscal, now);
  if (due && !/-12-31$/.test(c.fiscal || '')) {
    const dd = Math.round((new Date(due) - sod(now)) / 864e5);
    if (dd <= 75) { s += 8; why.push(`법인세 납부 D-${dd}`); }
  }
  return { score: Math.round(s), why };
}
export const fmtEok = (v) => `${(+v).toLocaleString('ko-KR', { maximumFractionDigits: v >= 100 ? 0 : 1 })}억`;

// 콜 목록 고르기: 최근 14일 안에 접촉한 곳·예약 있는 곳·전화번호 없는 곳은 빼고 점수순
export function pickCalls(rows, sigBy, now, n = 15) {
  const lim = addD(sod(now), -14);
  return rows
    .filter((c) => (c.direct_phone || c.phone) && !c.next_at && !(c.last_contact_at && new Date(c.last_contact_at) >= lim))
    .map((c) => ({ c, ...scoreCall(c, sigBy[c.id], now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}
