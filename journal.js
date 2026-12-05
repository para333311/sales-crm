// ───────── 영업일지 · 일괄 다운로드 · 메일 보내기 ─────────
// 이 파일만 고치면 일지 기능을 바꿀 수 있습니다.
// - DEFAULTS: 처음 쓰는 사람의 기본 설정 (앱 화면 [서식 설정]에서 사람마다 바꿀 수 있고, 로그인 계정에 저장됩니다)
// - TOKENS: 서식에 쓸 수 있는 {치환어} 목록
// - SHEETS: 엑셀에 넣을 시트 목록과 열 구성
// - PERIODS: 기간 버튼

export const DEFAULTS = {
  to: '',                 // 받는 사람 (여러 명은 쉼표로)
  cc: '',                 // 참조
  subject: '[영업일지] {기간} {이름}',
  body: [
    '[영업일지] {기간}',
    '작성: {이름}',
    '',
    '■ 요약',
    '{요약}',
    '',
    '■ 활동 내역',
    '{활동}',
    '',
    '■ 성사',
    '{성사}',
    '',
    '■ 다음 일정 ({일정일수}일)',
    '{일정}',
    '',
    '■ 특이사항',
    '{특이사항}',
  ].join('\n'),
  actLine: '{시각} {회사} [{유형}·{결과}] {상대}\n  → {내용}',
  dealLine: '{일자} {회사} {구분} {상품} {금액} {만기}',
  fuLine: '{일시} {회사} {메모}',
  coLine: '{회사} ({단계}) 활동 {활동수}건 · 마지막 {마지막} · 다음 {다음연락}',
  days: 7,                // 다음 일정 기간(일)
  period: 'today',        // 기본 기간
  who: 'me',              // 기본 대상: me / partner / all
  sheets: ['journal', 'acts', 'deals', 'fus', 'cos'],
};

export const TOKENS = {
  body: ['{기간}', '{이름}', '{요약}', '{활동}', '{성사}', '{일정}', '{기업별}', '{특이사항}', '{일정일수}', '{작성일}'],
  actLine: ['{번호}', '{날짜}', '{시각}', '{회사}', '{구}', '{단계}', '{유형}', '{결과}', '{상대}', '{내용}', '{기록자}'],
  dealLine: ['{일자}', '{회사}', '{구분}', '{상품}', '{금액}', '{만기}', '{메모}', '{담당}'],
  fuLine: ['{일시}', '{회사}', '{메모}', '{담당}', '{단계}'],
  coLine: ['{회사}', '{구}', '{단계}', '{담당}', '{활동수}', '{마지막}', '{다음연락}', '{최근내용}'],
};

export const SHEETS = [
  ['journal', '영업일지'],
  ['acts', '활동기록'],
  ['deals', '성사'],
  ['fus', '다음일정'],
  ['cos', '기업별정리'],
];

export const PERIODS = [
  ['오늘', 'today'], ['어제', 'yesterday'], ['이번 주', 'week'], ['지난 주', 'lastweek'],
  ['이번 달', 'month'], ['지난 달', 'lastmonth'], ['전체', 'all'], ['직접', 'custom'],
];

// ───────── 내부 도우미 ─────────
const pad = (n) => String(n).padStart(2, '0');
const DOW = '일월화수목금토';
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sod = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const dOnly = (v) => (typeof v === 'string' && v.length === 10 ? new Date(v + 'T00:00:00') : new Date(v));
const fD = (v) => { const d = dOnly(v); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}(${DOW[d.getDay()]})`; };
const fMD = (v) => { const d = dOnly(v); return `${d.getMonth() + 1}.${d.getDate()}(${DOW[d.getDay()]})`; };
const hm = (v) => { const d = new Date(v); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const man = (v) => {
  if (v == null || v === '') return '';
  const n = Math.round(+v), e = Math.floor(n / 10000), r = n % 10000;
  return e ? `${e.toLocaleString()}억${r ? ' ' + r.toLocaleString() + '만' : ''}원` : `${r.toLocaleString()}만원`;
};

export function rangeOf(period, from, to) {
  const t = sod(), monday = addDays(t, -((t.getDay() + 6) % 7));
  switch (period) {
    case 'yesterday': return [addDays(t, -1), t];
    case 'week': return [monday, addDays(monday, 7)];
    case 'lastweek': return [addDays(monday, -7), monday];
    case 'month': return [new Date(t.getFullYear(), t.getMonth(), 1), new Date(t.getFullYear(), t.getMonth() + 1, 1)];
    case 'lastmonth': return [new Date(t.getFullYear(), t.getMonth() - 1, 1), new Date(t.getFullYear(), t.getMonth(), 1)];
    case 'all': return [new Date(2000, 0, 1), addDays(t, 1)];
    case 'custom': {
      const a = from ? sod(dOnly(from)) : t, b = to ? sod(dOnly(to)) : a;
      return a <= b ? [a, addDays(b, 1)] : [b, addDays(a, 1)];
    }
    default: return [t, addDays(t, 1)];
  }
}
export function rangeLabel(period, a, b) {
  if (period === 'all') return `전체 기간 (~${fD(addDays(b, -1))})`;
  const last = addDays(b, -1);
  return ymd(a) === ymd(last) ? fD(a) : `${fD(a)} ~ ${fD(last)}`;
}

// {치환어} 채우기 + 빈 괄호·구분자 정리
export function fill(tpl, vals) {
  let s = String(tpl).replace(/\{([^{}]+)\}/g, (m, k) => (k in vals ? String(vals[k] ?? '') : m));
  s = s.replace(/\[\s*·\s*/g, '[').replace(/\s*·\s*\]/g, ']').replace(/\[\s*\]/g, '').replace(/\]\s+·\s+/g, '] ').replace(/\(\s*\)/g, '')
    .replace(/(\S)[ \t]{2,}/g, '$1 ').replace(/[ \t]+$/gm, '');
  return s.split('\n').filter((l) => !/^\s*(→|-|·)\s*$/.test(l)).join('\n');
}
const indentMulti = (text, ind = '     ') => String(text || '').trim().replace(/\n+/g, '\n' + ind);

// ───────── 데이터 모으기 ─────────
export async function collect(ctx, cfg, period, from, to, who) {
  const { sb, S, must } = ctx;
  const [a, b] = rangeOf(period, from, to);
  const uid = who === 'me' ? S.me.user_id : who === 'partner' ? S.members.find((m) => m.user_id !== S.me.user_id)?.user_id : null;
  const all = async (build) => {
    const out = [];
    for (let i = 0; ; i += 1000) { const d = must(await build().range(i, i + 999)); out.push(...d); if (d.length < 1000) break; }
    return out;
  };
  const CO = 'companies(id,name,stage,district,region,assignee,next_at)';
  const acts = await all(() => {
    let q = sb.from('activities').select(`*,${CO}`).gte('occurred_at', a.toISOString()).lt('occurred_at', b.toISOString()).order('occurred_at');
    return uid ? q.eq('user_id', uid) : q;
  });
  const deals = await all(() => {
    let q = sb.from('deals').select(`*,${CO}`).gte('closed_on', ymd(a)).lt('closed_on', ymd(b)).order('closed_on');
    return uid ? q.eq('user_id', uid) : q;
  });
  // 다음 일정: 지난 기간이면 기간 다음 날부터, 진행 중인 기간(오늘·이번 주 등)이면 내일부터
  const tmr = addDays(sod(), 1), fuFrom = b > tmr ? tmr : b, fuTo = addDays(fuFrom, +cfg.days || 7);
  const fus = await all(() => {
    let q = sb.from('followups').select(`*,${CO}`).eq('done', false).gte('due_at', fuFrom.toISOString()).lt('due_at', fuTo.toISOString()).order('due_at');
    return uid ? q.eq('owner', uid) : q;
  });
  // 이 기간 전에 접촉한 적 있는 기업 (처음 접촉 판별)
  const ids = [...new Set(acts.map((x) => x.company_id))], before = new Set();
  if (period !== 'all') {
    for (let i = 0; i < ids.length; i += 150) {
      const d = must(await sb.from('activities').select('company_id').in('company_id', ids.slice(i, i + 150)).lt('occurred_at', a.toISOString()).limit(5000));
      d.forEach((x) => before.add(x.company_id));
    }
  }
  const name = uid ? (S.mm[uid]?.name || '') : '팀 전체';
  return { a, b, fuFrom, fuTo, acts, deals, fus, firstIds: ids.filter((i) => !before.has(i)), name, who, period };
}

// ───────── 일지 글 만들기 ─────────
export function compose(ctx, cfg, D, memo = '') {
  const mn = (id) => ctx.S.mm[id]?.name || '';
  const multiDay = ymd(D.a) !== ymd(addDays(D.b, -1));
  const cnt = (arr, k) => arr.reduce((m, x) => ((m[x[k] || '기타'] = (m[x[k] || '기타'] || 0) + 1), m), {});
  const join = (m) => Object.entries(m).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(' · ');
  const coN = new Set(D.acts.map((x) => x.company_id)).size;
  const amt = D.deals.reduce((s, d) => s + (+d.amount || 0), 0);
  const outs = cnt(D.acts.filter((x) => x.outcome), 'outcome');
  const summary = [
    `· 활동 ${D.acts.length}건${D.acts.length ? ` (${join(cnt(D.acts, 'kind'))})` : ''}`,
    `· 접촉 기업 ${coN}곳${D.period !== 'all' && coN ? ` (처음 접촉 ${D.firstIds.length}곳)` : ''}`,
    ...(Object.keys(outs).length ? [`· 결과: ${join(outs)}`] : []),
    `· 성사 ${D.deals.length}건${D.deals.length ? ` (${join(cnt(D.deals, 'kind'))})` : ''}${amt ? ` · 금액 ${man(amt)}` : ''}`,
    `· 다음 일정 ${D.fus.length}건 (${fMD(D.fuFrom)}부터 ${cfg.days}일)`,
  ].join('\n');

  let actTpl = cfg.actLine;
  if (D.who === 'all' && !actTpl.includes('{기록자}')) actTpl = actTpl.replace(/\n|$/, ' · {기록자}$&');
  let lastDay = '', n = 0;
  const acts = D.acts.map((x) => {
    const c = x.companies || {}, day = ymd(new Date(x.occurred_at));
    const head = multiDay && day !== lastDay ? `${lastDay ? '\n' : ''}[${fMD(x.occurred_at)}]\n` : '';
    lastDay = day; n += 1;
    return head + fill(actTpl, {
      번호: n, 날짜: fMD(x.occurred_at), 시각: hm(x.occurred_at), 회사: c.name, 구: c.district || c.region, 단계: c.stage,
      유형: x.kind, 결과: x.outcome, 상대: x.contact_person, 내용: indentMulti(x.summary), 기록자: mn(x.user_id),
    });
  }).join('\n');
  const deals = D.deals.map((d) => fill(cfg.dealLine, {
    일자: fMD(d.closed_on), 회사: d.companies?.name, 구분: d.kind, 상품: d.product, 금액: man(d.amount),
    만기: d.maturity_on ? `(만기 ${fD(d.maturity_on)})` : '', 메모: d.memo, 담당: mn(d.user_id),
  })).join('\n');
  const fus = D.fus.map((f) => fill(cfg.fuLine, {
    일시: `${fMD(f.due_at)} ${hm(f.due_at)}`, 회사: f.companies?.name, 메모: f.note, 담당: mn(f.owner), 단계: f.companies?.stage,
  })).join('\n');
  const cos = byCompany(D).map((r) => fill(cfg.coLine, {
    회사: r.name, 구: r.district, 단계: r.stage, 담당: mn(r.assignee), 활동수: r.n, 마지막: r.lastL, 다음연락: r.nextL || '없음', 최근내용: r.lastSummary,
  })).join('\n');
  const none = '- 없음';
  return fill(cfg.body, {
    기간: rangeLabel(D.period, D.a, D.b), 이름: D.name, 요약: summary, 활동: acts || none, 성사: deals || none,
    일정: fus || none, 기업별: cos || none, 특이사항: String(memo || '').trim() || none, 일정일수: cfg.days, 작성일: fD(new Date()),
  });
}

function byCompany(D) {
  const m = new Map();
  D.acts.forEach((x) => {
    const c = x.companies || {};
    const r = m.get(x.company_id) || { name: c.name, district: c.district || c.region || '', stage: c.stage, assignee: c.assignee, next: c.next_at, n: 0 };
    r.n += 1; r.last = x.occurred_at; r.lastKind = x.kind; r.lastSummary = String(x.summary || '').replace(/\s+/g, ' ').trim();
    m.set(x.company_id, r);
  });
  return [...m.values()].sort((p, q) => q.n - p.n || (p.last < q.last ? 1 : -1)).map((r) => ({
    ...r, lastL: `${fMD(r.last)} ${r.lastKind}`, nextL: r.next ? `${fMD(r.next)} ${hm(r.next)}` : '',
  }));
}

// ───────── 엑셀 ─────────
export async function buildXlsx(ctx, cfg, D, text) {
  const XLSX = await ctx.loadXLSX();
  const mn = (id) => ctx.S.mm[id]?.name || '';
  const wb = XLSX.utils.book_new();
  const add = (title, head, rows, widths) => {
    const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
    ws['!cols'] = widths.map((w) => ({ wch: w }));
    if (rows.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, title);
  };
  const dt = (v) => { const d = new Date(v); return `${ymd(d)} ${hm(d)}`; };
  const want = new Set(cfg.sheets?.length ? cfg.sheets : DEFAULTS.sheets);
  for (const [key, title] of SHEETS) {
    if (!want.has(key)) continue;
    if (key === 'journal') add(title, ['영업일지'], text.split('\n').map((l) => [l]), [100]);
    if (key === 'acts') add(title, ['일시', '회사명', '구', '단계(현재)', '유형', '결과', '상대', '내용', '기록자'],
      D.acts.map((x) => [dt(x.occurred_at), x.companies?.name, x.companies?.district || x.companies?.region, x.companies?.stage, x.kind, x.outcome, x.contact_person, x.summary, mn(x.user_id)]),
      [17, 24, 9, 10, 7, 12, 12, 60, 8]);
    if (key === 'deals') add(title, ['일자', '회사명', '구분', '상품', '금액(만원)', '만기일', '메모', '담당'],
      D.deals.map((d) => [d.closed_on, d.companies?.name, d.kind, d.product, d.amount == null ? '' : +d.amount, d.maturity_on || '', d.memo, mn(d.user_id)]),
      [11, 24, 9, 10, 11, 11, 40, 8]);
    if (key === 'fus') add(title, ['예정일시', '회사명', '단계(현재)', '메모', '담당'],
      D.fus.map((f) => [dt(f.due_at), f.companies?.name, f.companies?.stage, f.note, mn(f.owner)]),
      [17, 24, 10, 40, 8]);
    if (key === 'cos') add(title, ['회사명', '구', '단계(현재)', '담당', '활동수', '마지막 활동', '다음 연락', '최근 내용'],
      byCompany(D).map((r) => [r.name, r.district, r.stage, mn(r.assignee), r.n, r.lastL, r.nextL, r.lastSummary]),
      [24, 9, 10, 8, 7, 14, 14, 60]);
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const fname = `영업일지_${D.name}_${D.period === 'all' ? '전체' : ymd(D.a) === ymd(addDays(D.b, -1)) ? ymd(D.a) : `${ymd(D.a)}~${ymd(addDays(D.b, -1))}`}.xlsx`;
  return new File([out], fname, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ───────── 메일 주소(mailto) 만들기 ─────────
export function mailtoUrl(to, cc, subject, text) {
  const enc = encodeURIComponent, addr = (v) => String(v || '').split(/[,;\s]+/).filter(Boolean).map((x) => enc(x).replace(/%40/g, '@')).join(',');
  const qs = [cc && addr(cc) && `cc=${addr(cc)}`, `subject=${enc(subject)}`, `body=${enc(String(text).replace(/\r?\n/g, '\r\n'))}`].filter(Boolean).join('&');
  return `mailto:${addr(to)}?${qs}`;
}

// ───────── 설정 저장 (로그인 계정에 사람별로 저장) ─────────
export function getCfg(ctx) {
  const saved = ctx.S.session?.user?.user_metadata?.journal || {};
  return { ...DEFAULTS, ...saved };
}
export async function saveCfg(ctx, cfg) {
  const diff = Object.fromEntries(Object.entries(cfg).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])));
  const { data, error } = await ctx.sb.auth.updateUser({ data: { journal: diff } });
  if (error) throw error;
  if (data?.user && ctx.S.session) ctx.S.session.user = data.user;
}

// ───────── 화면 ─────────
const st = { period: null, from: '', to: '', who: null, memo: '', text: '', D: null, dirty: false };

export async function renderJournal(ctx) {
  const { S, $, $$, esc, chips, setTitle, view, toast } = ctx;
  const cfg = getCfg(ctx);
  st.period ??= cfg.period; st.who ??= cfg.who;
  const pt = S.members.find((m) => m.user_id !== S.me.user_id);
  if (st.who === 'partner' && !pt) st.who = 'me';
  setTitle('영업일지', '<button id="jcfg">서식 설정</button>');
  $('#jcfg').onclick = () => openCfg(ctx);
  const whoList = [[S.me.name || '나', 'me'], ...(pt ? [[pt.name, 'partner'], ['팀 전체', 'all']] : [])];
  view().innerHTML = `<div class="card">
      <h3>기간</h3>${chips('jp', PERIODS, st.period)}
      <div class="row" id="jcustom" style="margin-top:8px;display:${st.period === 'custom' ? 'flex' : 'none'}">
        <input type="date" id="jfrom" value="${esc(st.from || ctx.ymd(new Date()))}"><span>~</span><input type="date" id="jto" value="${esc(st.to || ctx.ymd(new Date()))}"></div>
      ${whoList.length > 1 ? `<h3 style="margin-top:12px">대상</h3>${chips('jw', whoList, st.who)}` : ''}
      <label>특이사항 (일지의 {특이사항} 자리에 들어갑니다)</label>
      <textarea id="jmemo" placeholder="예: 다음 주 세미나 초대 대상 정리 필요">${esc(st.memo)}</textarea>
      <div class="btns"><button class="btn" id="jmake">일지 만들기</button></div></div>
    <div class="card" id="jout"><div class="muted">기간과 대상을 고르고 [일지 만들기]를 누르세요.<br>만든 일지는 고쳐 쓴 뒤 메일로 보내거나 엑셀로 받을 수 있습니다.</div></div>`;
  const regen = async () => {
    const btn = $('#jmake'); btn.disabled = true; btn.textContent = '만드는 중…';
    try {
      st.D = await collect(ctx, cfg, st.period, st.from, st.to, st.who);
      st.text = compose(ctx, cfg, st.D, st.memo); st.dirty = false;
      showOut(ctx, cfg);
    } catch (err) { console.error(err); toast('일지를 만들지 못했습니다: ' + (err.message || err), 4000); }
    finally { btn.disabled = false; btn.textContent = '일지 만들기'; }
  };
  $('[data-chips="jp"]').addEventListener('pick', (e) => { st.period = e.detail || 'today'; $('#jcustom').style.display = st.period === 'custom' ? 'flex' : 'none'; });
  $('[data-chips="jw"]')?.addEventListener('pick', (e) => { st.who = e.detail || 'me'; });
  $('#jfrom').onchange = (e) => { st.from = e.target.value; };
  $('#jto').onchange = (e) => { st.to = e.target.value; };
  $('#jmemo').oninput = (e) => { st.memo = e.target.value; };
  $('#jmake').onclick = regen;
  if (st.D && st.text) showOut(ctx, cfg);
}

function showOut(ctx, cfg) {
  const { $, esc, toast } = ctx, D = st.D;
  const subject = () => fill(cfg.subject, { 기간: rangeLabel(D.period, D.a, D.b), 이름: D.name, 작성일: fD(new Date()) });
  $('#jout').innerHTML = `<h3>일지<span class="cnt">활동 ${D.acts.length} · 성사 ${D.deals.length} · 일정 ${D.fus.length}</span></h3>
    <div class="muted" style="margin-bottom:6px">제목: <b id="jsub">${esc(subject())}</b></div>
    <textarea id="jtext" style="min-height:340px;font-size:14px;line-height:1.55">${esc(st.text)}</textarea>
    <div class="btns"><button class="btn" id="jmail">메일 보내기</button><button class="btn sec" id="jshare">엑셀 첨부해 공유</button></div>
    <div class="btns" style="margin-top:8px"><button class="btn sec" id="jxlsx">엑셀 다운로드</button><button class="btn sec" id="jcopy">글 복사</button></div>
    <div class="muted" style="margin-top:8px">메일 보내기: 받는 사람·제목·본문이 채워진 메일 앱이 열립니다.<br>엑셀 첨부해 공유: 휴대폰 공유 창에서 Gmail 등을 고르면 엑셀이 첨부됩니다.<br>받는 사람은 [서식 설정]에서 저장해 두세요.</div>`;
  $('#jtext').oninput = (e) => { st.text = e.target.value; st.dirty = true; };
  ctx.loadXLSX().catch(() => {}); // 공유 버튼을 누르자마자 파일이 만들어지도록 미리 불러 둠
  const copy = async () => { try { await navigator.clipboard.writeText(st.text); return true; } catch { return false; } };
  $('#jcopy').onclick = async () => toast((await copy()) ? '복사했습니다' : '복사하지 못했습니다. 글을 길게 눌러 복사해 주세요.');
  $('#jmail').onclick = async () => {
    await copy();
    location.href = mailtoUrl(cfg.to, cfg.cc, subject(), st.text);
    toast(cfg.to ? '메일 앱을 엽니다. 본문은 복사도 해 두었습니다.' : '메일 앱을 엽니다. 받는 사람은 [서식 설정]에 저장해 두면 자동으로 채워집니다.', 4000);
  };
  const file = () => buildXlsx(ctx, cfg, D, st.text);
  const download = (f) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('#jxlsx').onclick = async () => { try { download(await file()); } catch (err) { toast('엑셀을 만들지 못했습니다: ' + (err.message || err), 4000); } };
  $('#jshare').onclick = async () => {
    try {
      const f = await file();
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        await navigator.share({ files: [f], title: subject(), text: st.text });
      } else { download(f); toast('이 기기는 파일 공유를 지원하지 않아 엑셀을 내려받았습니다. 메일에 첨부해 주세요.', 4500); }
    } catch (err) {
      if (err?.name === 'NotAllowedError') { download(await file()); toast('공유 창을 열지 못해 엑셀을 내려받았습니다. 메일에 첨부해 주세요.', 4500); }
      else if (err?.name !== 'AbortError') toast('공유하지 못했습니다: ' + (err.message || err), 4000);
    }
  };
}

function openCfg(ctx) {
  const { $, $$, esc, chips, openSheet, closeSheet, toast } = ctx;
  const c = getCfg(ctx);
  const tok = (k) => `<div class="muted" style="margin-top:4px">쓸 수 있는 칸: ${TOKENS[k].join(' ')}</div>`;
  openSheet(`<h3>일지 서식 설정</h3>
    <div class="muted">내 계정에 저장되어 휴대폰·PC 어디서나 같은 서식이 적용됩니다.</div>
    <label>받는 사람 (여러 명은 쉼표로)</label><input id="c_to" type="text" inputmode="email" value="${esc(c.to)}" placeholder="team@example.com">
    <label>참조</label><input id="c_cc" type="text" inputmode="email" value="${esc(c.cc)}">
    <label>메일 제목</label><input id="c_subject" value="${esc(c.subject)}"><div class="muted" style="margin-top:4px">쓸 수 있는 칸: {기간} {이름} {작성일}</div>
    <label>일지 본문 서식</label><textarea id="c_body" style="min-height:240px;font-size:13px">${esc(c.body)}</textarea>${tok('body')}
    <label>활동 한 줄 서식</label><textarea id="c_actLine" style="min-height:60px;font-size:13px">${esc(c.actLine)}</textarea>${tok('actLine')}
    <label>성사 한 줄 서식</label><input id="c_dealLine" value="${esc(c.dealLine)}">${tok('dealLine')}
    <label>다음 일정 한 줄 서식</label><input id="c_fuLine" value="${esc(c.fuLine)}">${tok('fuLine')}
    <label>기업별 정리 한 줄 서식 (본문에 {기업별}을 넣으면 나옵니다)</label><input id="c_coLine" value="${esc(c.coLine)}">${tok('coLine')}
    <label>다음 일정 기간 (일)</label><input id="c_days" type="number" min="1" max="60" value="${esc(c.days)}">
    <label>처음 열 때 기간</label>${chips('c_period', PERIODS.filter((p) => p[1] !== 'custom'), c.period)}
    <label>처음 열 때 대상</label>${chips('c_who', [['나', 'me'], ['파트너', 'partner'], ['팀 전체', 'all']], c.who)}
    <label>엑셀에 넣을 시트</label>${chips('c_sheets', SHEETS.map(([k, t]) => [t, k]), c.sheets, true)}
    <div class="btns"><button class="btn" id="c_save">저장</button><button class="btn sec" data-close>닫기</button></div>
    <div class="btns"><button class="btn warn" id="c_reset">기본 서식으로 되돌리기</button></div>`, (p) => {
    const read = () => ({
      to: $('#c_to', p).value.trim(), cc: $('#c_cc', p).value.trim(), subject: $('#c_subject', p).value,
      body: $('#c_body', p).value, actLine: $('#c_actLine', p).value, dealLine: $('#c_dealLine', p).value,
      fuLine: $('#c_fuLine', p).value, coLine: $('#c_coLine', p).value,
      days: Math.min(60, Math.max(1, parseInt($('#c_days', p).value, 10) || DEFAULTS.days)),
      period: ctx.chipVal(p, 'c_period') || DEFAULTS.period, who: ctx.chipVal(p, 'c_who') || DEFAULTS.who,
      sheets: ctx.chipVal(p, 'c_sheets'),
    });
    $('#c_save', p).onclick = async () => {
      const v = read();
      if (!v.sheets.length) { toast('엑셀 시트를 하나 이상 골라 주세요.'); return; }
      try { await saveCfg(ctx, v); closeSheet(); toast('서식을 저장했습니다'); st.D = null; renderJournal(ctx); }
      catch (err) { toast('저장하지 못했습니다: ' + (err.message || err), 4000); }
    };
    $('#c_reset', p).onclick = async () => {
      if (!confirm('일지 서식을 처음 상태로 되돌릴까요? (받는 사람은 유지됩니다)')) return;
      try { await saveCfg(ctx, { ...DEFAULTS, to: c.to, cc: c.cc }); closeSheet(); toast('기본 서식으로 되돌렸습니다'); st.D = null; renderJournal(ctx); }
      catch (err) { toast('저장하지 못했습니다: ' + (err.message || err), 4000); }
    };
  });
}
