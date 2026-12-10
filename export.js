// 고객 영업 자료 HTML 내보내기 — 앱 권한이 없는 동료에게 전달할 단일 파일
// 브라우저(앱)와 Node(서버 스크립트) 양쪽에서 같은 결과를 만들도록 외부 의존 없이 작성
const DOWK = ['일', '월', '화', '수', '목', '금', '토'];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
// 시각은 항상 한국 시간으로 표시 (받는 사람 기기 시간대와 무관)
const kst = (v) => { const d = new Date(new Date(v).getTime() + 9 * 3600e3); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
const fD = (v) => { if (!v) return ''; const k = /^\d{4}-\d{2}-\d{2}$/.test(v) ? kst(v + 'T00:00:00+09:00') : kst(v); return `${k.y}.${pad(k.m)}.${pad(k.d)}(${DOWK[k.w]})`; };
const fDT = (v) => { if (!v) return ''; const k = kst(v); return `${fD(v)} ${pad(k.h)}:${pad(k.mi)}`; };
// 쉼표 뒤 줄바꿈 (천 단위 쉼표는 그대로)
const txt = (v) => esc(v).replace(/, /g, ',\n');
const man = (v) => {
  if (v == null || v === '') return '';
  const n = Math.round(+v), e = Math.floor(n / 10000), r = n % 10000;
  return e ? `${e.toLocaleString('ko-KR')}억${r ? ' ' + r.toLocaleString('ko-KR') + '만' : ''}원` : `${r.toLocaleString('ko-KR')}만원`;
};
const CUR = { USD: '달러', EUR: '유로', JPY: '엔', CNY: '위안' };
const amt = (v, c) => (v == null || v === '' ? '' : !c || c === 'KRW' ? man(v) : `${(+v).toLocaleString('ko-KR')}만 ${CUR[c] || c}`);
const eok = (v) => (v == null || v === '' ? '' : `${(+v).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억원`);

export function buildReport({ c, acts = [], fus = [], hold = [], names = {}, author = '', now = new Date() }) {
  const cd = c.card || {};
  const kv = (rows) => rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('');
  const sec = (title, body) => (body ? `<section><h2>${title}</h2>${body}</section>` : '');
  const open = fus.filter((f) => !f.done).sort((a, b) => (a.due_at < b.due_at ? -1 : 1));
  const done = fus.filter((f) => f.done).sort((a, b) => (a.done_at < b.done_at ? 1 : -1));
  const actsDesc = [...acts].sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1));
  const ins = c.insight || {};

  const overview = kv([
    ['대표', esc(c.ceo)], ['업종', esc(c.industry)], ['주소', esc(c.address)], ['대표번호', esc(c.phone)],
    ['홈페이지', esc(c.homepage)], ['설립', esc(c.founded)], ['최대주주', esc(c.major_holder)],
    ['현금성자산', eok(c.cash)], ['매출액', eok(c.revenue)], ['당사 계좌', esc(c.account_status)],
  ]);
  const card = kv([
    ['거래 금융사', txt(c.brokers)], ['키맨', txt(c.keyman)], ['의사결정 구조', txt(cd.decision)],
    ['회사 상황', txt(cd.situation)], ['니즈·공략', txt(cd.needs)],
  ]);
  const holdRows = hold.map((h) => `<div class="hold">
      <div>${h.key ? '<span class="tag key">핵심</span>' : ''}${h.needs_check ? '<span class="tag chk">확인 필요</span>' : ''}<b>${esc(h.institution || '금융사 미확인')}</b> · ${esc(h.product || '')}</div>
      <div class="hv">${[amt(h.amount, h.currency), h.rate != null ? `금리 ${h.rate}%` : '', h.maturity_on ? `만기 ${fD(h.maturity_on)}` : ''].filter(Boolean).map(esc).join(' · ')}</div>
      ${h.memo ? `<div class="memo">${txt(h.memo)}</div>` : ''}</div>`).join('');
  const actHtml = actsDesc.map((a, i) => `<div class="act"><div class="ah"><b>${actsDesc.length - i}차</b> ${fDT(a.occurred_at)} · ${esc(a.kind)}${a.outcome ? ' · ' + esc(a.outcome) : ''}${a.contact_person ? ' · 상대 ' + esc(a.contact_person) : ''}${names[a.user_id] ? ` <span class="by">${esc(names[a.user_id])}</span>` : ''}</div>
      ${a.summary ? `<div class="ab">${txt(a.summary)}</div>` : ''}</div>`).join('');
  const todo = (arr, isDone) => arr.map((f) => `<tr><td>${isDone ? '완료 ' + fD(f.done_at) : fD(f.due_at)}</td><td>${txt(f.note || '연락 예약')}</td><td>${esc(names[f.owner] || '')}</td></tr>`).join('');
  const topics = (ins.topics || []).map((t) => `<li><b>${esc(t.h)}</b><br>${txt(t.t)}</li>`).join('');

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(c.name)} 영업 자료</title>
<style>
:root{--ink:#1d2433;--sub:#5d6678;--line:#e3e7ee;--pri:#1f3864;--bg:#f5f7fa;--warn:#b42318;--ok:#1e7a46}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;word-break:keep-all}
.wrap{max-width:820px;margin:0 auto;padding:16px}
header{background:var(--pri);color:#fff;border-radius:14px;padding:20px 22px;margin-bottom:14px}
header h1{margin:0 0 4px;font-size:22px}header .meta{opacity:.85;font-size:13px}
.notice{background:#fff4f2;border:1px solid #f3cfc9;color:var(--warn);border-radius:10px;padding:10px 14px;font-size:13px;margin-bottom:14px}
section{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin-bottom:14px;break-inside:avoid}
h2{margin:0 0 10px;font-size:16px;color:var(--pri)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;vertical-align:top;padding:7px 8px;border-top:1px solid var(--line);white-space:pre-wrap}
tr:first-child th,tr:first-child td{border-top:0}
.kv th{width:110px;color:var(--sub);font-weight:600}
.grid thead th{color:var(--sub);font-size:12.5px;border-top:0;border-bottom:1px solid var(--line)}
.hold{padding:10px 0;border-top:1px solid var(--line)}.hold:first-of-type{border-top:0;padding-top:0}
.hv{font-weight:600;margin-top:2px}.memo{color:var(--sub);font-size:13px;white-space:pre-wrap;margin-top:2px}
.tag{display:inline-block;font-size:11.5px;font-weight:700;border-radius:6px;padding:0 6px;margin:0 4px 2px 0}
.tag.key{background:#e6f4ea;color:var(--ok)}.tag.chk{background:#fdecea;color:var(--warn)}
.act{padding:10px 0;border-top:1px solid var(--line)}.act:first-child{border-top:0;padding-top:0}
.ah{font-size:13.5px;color:var(--sub)}.ah b{color:var(--pri)}.ab{white-space:pre-wrap;margin-top:4px}
.by{display:inline-block;background:#eef2f8;border-radius:6px;padding:0 6px;font-size:12px;color:var(--pri)}
ol{margin:0;padding-left:20px}li{margin-bottom:8px;white-space:pre-wrap}
.small{color:var(--sub);font-size:12.5px}
footer{color:var(--sub);font-size:12px;text-align:center;padding:8px 0 20px}
.scroll{overflow-x:auto}
@media (max-width:560px){.kv th{width:84px}th,td{padding:6px 5px}}
@media print{body{background:#fff}.wrap{max-width:none;padding:0}section,header{border-radius:0}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="wrap">
<header><h1>${esc(c.name)}</h1><div class="meta">영업 자료 · ${fD(now.toISOString())} 기준${author ? ' · 작성 ' + esc(author) : ''}</div></header>
<div class="notice">사내 공유용 자료입니다.<br>고객의 개인·자산 정보가 들어 있으니 외부로 전달하지 마세요.</div>
${sec('회사 개요', overview ? `<table class="kv">${overview}</table><div class="small" style="margin-top:6px">재무 수치는 공시 감사보고서 기준입니다.</div>` : '')}
${sec('고객 카드', card ? `<table class="kv">${card}</table>` : '')}
${sec('보유자산·만기 (타사)', holdRows)}
${sec(`접촉 이력 (${acts.length}건)`, actHtml)}
${sec(`할 일 (진행 중 ${open.length}건)`, open.length ? `<table class="grid"><thead><tr><th>기한</th><th>할 일</th><th>담당</th></tr></thead><tbody>${todo(open, false)}</tbody></table>` : '')}
${sec(`완료한 일 (${done.length}건)`, done.length ? `<table class="grid"><tbody>${todo(done, true)}</tbody></table>` : '')}
${sec('참고: 공시 기반 대화 주제', topics ? `<ol>${topics}</ol>${ins.asof ? `<div class="small" style="margin-top:6px">${esc(ins.asof)}</div>` : ''}` : '')}
<footer>영업노트에서 내보낸 자료 · ${fDT(now.toISOString())}</footer>
</div></body></html>`;
}

export const reportFileName = (c, now = new Date()) => {
  const k = kst(now.toISOString());
  return `${String(c.name || '고객').replace(/[\\/:*?"<>|]/g, '')}_영업자료_${k.y}${pad(k.m)}${pad(k.d)}.html`;
};
