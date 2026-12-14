// DART 오늘의 공시 목록 읽기 + 보고서명을 영업 신호로 분류 (네트워크 없음, 순수 함수)
// - parseDailyList(html): dart.fss.or.kr/dsac001/search.ax 응답 HTML → { total, rows }
// - classify(title): 보고서명 → { cat, label, hint, score } 또는 null(영업과 무관한 공시)

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·' };
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const text = (s) => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// 시장 표시: 유가증권(유) / 코스닥(코) / 코넥스(넥) / 기타법인(기타 — 비상장 외감법인 등)
const MARKETS = { kospi: 'kospi', kosdaq: 'kosdaq', konex: 'konex', etc: 'etc' };

export function parseDailyList(html) {
  html = String(html || '');
  const tm = html.match(/id="txtCB"[^>]*>\s*([\d,]+)\s*</) || html.match(/id="totalCnt"[^>]*value="(\d+)"/);
  const body = (html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i) || [, ''])[1];
  const rows = [];
  for (const tr of body.split(/<tr[\s>]/i).slice(1)) {
    const tds = [...tr.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/gi)];
    if (tds.length < 5) continue;
    const corp = tr.match(/openCorpInfoNew\('(\d{8})'[^)]*\)[^>]*>([\s\S]*?)<\/a>/);
    const rep = tr.match(/rcpNo=(\d{14})[^>]*>([\s\S]*?)<\/a>/);
    if (!corp || !rep) continue;
    const mk = (tds[1][2].match(/tagCom_(kospi|kosdaq|konex|etc)\b/) || [])[1];
    const sub = tds[3][1].match(/title="([^"]*)"/);
    const d = text(tds[4][2]).match(/(\d{4})\.(\d{2})\.(\d{2})/);
    rows.push({
      time: text(tds[0][2]),
      market: MARKETS[mk] || null,
      corpCode: corp[1],
      corpName: text(corp[2]),
      rcpNo: rep[1],
      // '[기재정정]유상증자결정' 처럼 정정 표시는 남기고 괄호 안팎 군더더기 공백만 정리
      title: text(rep[2]).replace(/\]\s+/g, ']').replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')'),
      submitter: sub ? decode(sub[1]).trim() : text(tds[3][2]),
      date: d ? `${d[1]}-${d[2]}-${d[3]}` : null,
    });
  }
  return { total: tm ? +tm[1].replace(/,/g, '') : rows.length, rows };
}

// ---------------------------------------------------------------------------
// 분류 규칙: 위에서부터 처음 맞는 규칙 하나를 씁니다. cat이 null이면 버림(영업 무관).
// 보고서명은 공백을 모두 지우고, 앞의 [기재정정]·[첨부정정] 같은 표시와 (자율공시)를 뗀 뒤 비교합니다.
// 점수: 90대 = 바로 연락할 현금 이벤트, 60~80 = 이번 주 안에 연락, 30~50 = 참고, 10~20 = 기록만
// 아침 푸시는 60점 이상만 (scripts/notify.mjs SIGNAL_MIN)
const R = (re, cat, label, score, hint) => ({ re, cat, label, score, hint });
export const RULES = [
  // --- 버림: 결과·사후 보고, 지분 보고, 발행 서류, SPC·공정위·거래소 안내 ---
  R(/정정신고서제출요구|정정명령|투자설명서|일괄신고(추가)?서류|일괄신고서|증권신고서\((파생결합|유동화|집합투자|투자계약)|자산유동화|자산양도등의등록|유동화전문회사|주식등의대량보유|임원ㆍ주요주주특정증권|임원·주요주주특정증권|최대주주등소유주식변동|결과보고서|합병등종료보고서|주식매수선택권|기업설명회|IR개최|풍문또는보도|조회공시|결산실적공시예고|기업지배구조보고서|동일인등출자계열회사|대규모기업집단|기업집단현황|대규모내부거래|주주총회소집|주주총회결과|주주명부폐쇄기간또는기준일설정|소액공모|증권발행조건|전환가액|교환가액|행사가액|전환청구권행사|교환청구권행사|투자유의|투자경고|투자위험|투자주의종목|단기과열|공매도|시장조치|기타시장안내$|채권상장|상장채권|수시공시의무관련사항|추가상장|변경상장|주식명의개서|자기주식취득신탁계약에의한취득|자기주식처분신탁|기업가치제고계획예고|정기주주총회/, null),

  // --- 주의: 부실·법적 이슈 (먼저 걸러야 '감사보고서' 등에 섞이지 않음) ---
  R(/부도발생|당좌거래정지|은행거래정지|거래정지처분/, 'risk', '부도·거래정지', 95, '신규 제안 보류 → 기존 거래·담보 점검'),
  R(/회생절차|재산보전처분|포괄금지명령/, 'risk', '회생절차', 90, '회생 절차 → 신규 제안 보류·기존 거래 점검'),
  R(/파산/, 'risk', '파산', 90, '파산 관련 → 거래 중단 여부 확인'),
  R(/원리금(지급)?미지급|이자미지급|기한의이익상실/, 'risk', '원리금 미지급', 90, '채무 불이행 → 신용 위험 점검'),
  R(/관리절차개시|채권은행|워크아웃|공동관리/, 'risk', '채권단 관리', 85, '채권단 관리 → 신규 제안 보류'),
  R(/해산사유|해산결정/, 'risk', '해산', 80, '해산 → 잔여재산 정리 일정 확인'),
  R(/의견거절|부적정|한정의견|감사범위제한/, 'risk', '감사의견 비적정', 85, '감사의견 비적정 → 재무 신뢰도 점검'),
  R(/횡령|배임/, 'risk', '횡령·배임', 80, '내부통제 이슈 → 거래 주의'),
  R(/상장폐지/, 'risk', '상장폐지', 85, '상장폐지 사유 → 자금 사정 확인'),
  R(/상장적격성|실질심사|기업심사위원회|개선기간/, 'risk', '상장적격성 심사', 75, '상장 유지 불확실 → 자금 사정 확인'),
  R(/관리종목|투자주의환기종목/, 'risk', '관리종목', 70, '관리종목 → 재무 악화 여부 확인'),
  R(/영업정지/, 'risk', '영업정지', 70, '영업 차질 → 자금 사정 확인'),
  R(/매매거래정지|주권매매거래정지/, 'risk', '거래정지', 60, '거래정지 사유 확인'),
  R(/공급계약해지|판매계약해지/, 'risk', '수주 계약 해지', 50, '수주 취소 → 예상 유입 자금 감소'),
  R(/불성실공시/, 'risk', '불성실공시', 40, '공시 위반 → 참고'),
  R(/소송/, 'risk', '소송', 40, '소송 내용 확인 → 우발 채무 점검'),
  R(/감자결정|자본감소/, 'risk', '감자', 45, '감자 사유 확인 → 결손 보전인지 주주 환급인지'),

  // --- 자금 유입: 납입·매각·수주 대금 → 사용 전까지 단기 운용 제안 ---
  R(/유상증자결정|유무상증자결정/, 'inflow', '유상증자', 90, '증자 납입대금 → 사용 전까지 단기 운용(RP·발행어음) 제안'),
  R(/전환사채권발행결정|전환사채발행결정/, 'inflow', 'CB 발행', 90, 'CB 납입대금 → 사용 시점까지 MMF·RP 운용 제안'),
  R(/신주인수권부사채권발행결정|신주인수권부사채발행결정/, 'inflow', 'BW 발행', 90, 'BW 납입대금 → 사용 시점까지 MMF·RP 운용 제안'),
  R(/교환사채권발행결정|교환사채발행결정/, 'inflow', 'EB 발행', 85, 'EB 발행대금 → 단기 운용 제안'),
  R(/조건부자본증권발행결정|신종자본증권/, 'inflow', '신종자본증권 발행', 80, '발행대금 유입 → 단기 운용 제안'),
  R(/증권신고서\(지분증권\)/, 'inflow', '공모 증자 신고', 80, '공모 납입 예정 → 납입일 전 운용 상품 제안'),
  R(/증권신고서\(채무증권\)/, 'inflow', '회사채 발행', 75, '회사채 발행대금 → 단기 운용 제안'),
  R(/증권발행실적보고서|증권발행결과/, 'inflow', '발행 완료', 70, '납입 완료 → 대금 운용처 바로 제안'),
  R(/유상증자최종발행가액확정|발행가액확정/, 'inflow', '증자 가액 확정', 60, '납입일 임박 → 운용 상품 제안'),
  R(/신주인수권행사/, 'inflow', '신주인수권 행사', 45, '행사 납입금 유입 → 운용 제안'),
  R(/(유형자산|비유동자산)(처분|양도)결정/, 'inflow', '자산 매각', 85, '매각대금 유입 → 단기 운용 제안'),
  R(/(부동산|토지|건물|사옥|공장)\S*(처분|매각|양도)/, 'inflow', '부동산 매각', 80, '매각대금 유입 → 단기 운용 제안'),
  R(/자기주식처분결정/, 'inflow', '자사주 처분', 75, '처분대금 유입 → 운용 제안'),
  R(/타법인주식및출자증권(처분|양도)결정|(지분|주식)(처분|매각)/, 'inflow', '지분 매각', 85, '지분 매각대금 → 단기 운용 제안'),
  R(/영업양도결정/, 'inflow', '영업양도', 85, '양도대금 유입 → 운용 제안'),
  R(/자산양도결정|자산처분결정/, 'inflow', '자산 양도', 80, '양도대금 유입 → 운용 제안'),
  R(/자기주식취득신탁계약해지|신탁계약해지/, 'inflow', '자사주 신탁 해지', 60, '신탁 해지 정산금 → 운용 제안'),
  R(/단일판매ㆍ공급계약체결|단일판매·공급계약체결|공급계약체결|판매계약체결/, 'inflow', '대형 수주', 70, '수주 선수금·대금 유입 → 운용 제안'),
  R(/보험금/, 'inflow', '보험금 수령', 60, '보험금 유입 → 단기 운용 제안'),
  R(/기술이전|라이선스아웃|기술수출|마일스톤/, 'inflow', '기술이전 계약', 55, '계약금 유입 → 단기 운용 제안'),

  // --- 자금 수요·지출: 지급 전 대기자금 운용 / 조달 니즈 ---
  R(/(유형자산|비유동자산)(취득|양수)결정/, 'outflow', '설비·부동산 취득', 80, '지급 전 대기자금 → 단기 운용 제안'),
  R(/신규시설투자|시설투자/, 'outflow', '시설투자', 80, '투자 집행 전 대기자금 → 단기 운용 제안'),
  R(/타법인주식및출자증권(취득|양수)결정/, 'outflow', '지분 취득', 75, '인수대금 지급 전 → 대기자금 운용 제안'),
  R(/영업양수결정/, 'outflow', '영업양수', 75, '양수대금 지급 전 → 대기자금 운용 제안'),
  R(/자산양수결정/, 'outflow', '자산 양수', 70, '양수대금 지급 전 → 대기자금 운용 제안'),
  R(/자산양수도/, 'outflow', '자산 양수도', 65, '양수인지 양도인지 확인 → 대금 일정 맞춰 운용 제안'),
  R(/공개매수/, 'outflow', '공개매수', 70, '매수대금 집행 전 → 대기자금 운용 제안'),
  R(/자기주식취득신탁계약체결/, 'outflow', '자사주 신탁', 70, '자사주 신탁 수요 → 당사 신탁·대기자금 운용 제안'),
  R(/자기주식취득결정/, 'outflow', '자사주 매입', 70, '매입 기간 중 대기자금 → MMF·RP 운용'),
  R(/배당결정/, 'outflow', '배당 결정', 65, '배당 지급일까지 대기자금 → 단기 운용 제안'),
  R(/배당.*(주주명부폐쇄|기준일)/, 'outflow', '배당 기준일', 45, '배당 지급 예정 → 대기자금 운용 제안'),
  R(/분할합병|회사분할결정|물적분할|인적분할/, 'outflow', '회사 분할', 65, '분할 신설법인 → 신규 법인 계좌 제안'),
  R(/합병/, 'outflow', '합병', 65, '합병 전후 자금 재배치 → 통합 운용 제안'),
  R(/주식(의포괄적)?교환|주식(의포괄적)?이전/, 'outflow', '주식교환·이전', 55, '지배구조 개편 → 자금 재배치 확인'),
  R(/단기차입금증가|장기차입|차입결정/, 'outflow', '차입 증가', 55, '자금 수요 신호 → 조달·운용 니즈 확인'),
  R(/특수관계인에대한(출자|자금대여|금전대여)|자금대여|금전대여/, 'outflow', '계열사 자금 지원', 40, '계열사 자금 지원 → 그룹 자금 흐름 확인'),

  // --- 재무: 새 재무제표 공개 → 현금 변동 확인 (타겟 다수가 비상장 외감법인이라 감사보고서가 핵심) ---
  R(/^연결감사보고서/, 'finance', '연결감사보고서', 45, '연결 재무제표 공개 → 그룹 현금 확인 후 연락'),
  R(/^감사보고서$|^감사보고서\(/, 'finance', '감사보고서', 55, '새 재무제표 공개 → 현금성자산 확인 후 연락'),
  R(/감사보고서제출/, 'finance', '감사보고서 제출', 40, '새 재무제표 공개 → 현금성자산 확인'),
  R(/^사업보고서/, 'finance', '사업보고서', 45, '연간 실적 공개 → 현금·차입 변화 확인'),
  R(/^반기보고서/, 'finance', '반기보고서', 35, '반기 실적 공개 → 현금 변화 확인'),
  R(/^분기보고서/, 'finance', '분기보고서', 30, '분기 실적 공개 → 현금 변화 확인'),
  R(/손익구조\d*%|매출액또는손익구조/, 'finance', '실적 급변', 50, '실적 급변 → 현금 변동 확인'),
  R(/영업\(잠정\)실적|잠정실적|영업실적등에대한전망/, 'finance', '잠정실적', 35, '실적 발표 → 현금 흐름 확인'),

  // --- 지배구조: 의사결정자 변화 → 새 접촉 기회 ---
  R(/최대주주변경.*담보/, 'governance', '최대주주 주식담보', 40, '최대주주 자금 수요 → 상황 확인'),
  R(/최대주주변경/, 'governance', '최대주주 변경', 70, '새 최대주주 → 운용 방식 바뀔 수 있어 접촉'),
  R(/대표이사|대표집행임원/, 'governance', '대표이사 변경', 60, '새 대표 → 인사 겸 첫 접촉 기회'),
  R(/임원의?변동|사외이사의선임|감사의선임|임원선임/, 'governance', '임원 변동', 25, '임원 교체 → 재무 라인 담당자 확인'),
  R(/상호변경|본점소재지변경|주된영업목적변경|업종변경/, 'governance', '회사 정보 변경', 20, '상호·주소 변경 → 고객 정보 갱신'),

  // --- 기타 (기록만) ---
  R(/채무보증|담보제공/, 'other', '채무보증·담보', 20, '보증·담보 규모 참고'),
  R(/주식소각|자기주식소각/, 'other', '자사주 소각', 15, '주주환원 정책 참고'),
  R(/무상증자/, 'other', '무상증자', 15, '자금 이동 없음 → 참고'),
];

// 내용을 괄호에 적는 일반 공시: 괄호 안 내용으로 다시 분류(점수 20% 깎음), 못 찾으면 기타로 기록
const GENERIC = /^(투자판단관련주요경영사항|기타경영사항|기타주요경영사항|주요경영사항)/;
const CORRECTION = /정정|첨부추가|변경등록/;   // [기재정정]·[첨부정정]·[첨부추가] … (발행조건확정·연장결정은 그대로)

export function normTitle(title) {
  let s = String(title || '').replace(/\s+/g, '');
  const tags = [];
  for (let m; (m = s.match(/^\[([^\]]*)\]/));) { tags.push(m[1]); s = s.slice(m[0].length); }
  const sub = /\((종속회사|자회사)의?주요경영사항\)/.test(s);
  s = s.replace(/\(자율공시\)|\((종속회사|자회사)의?주요경영사항\)/g, '');
  const m = s.match(/^주요사항보고서\((.+)\)$/);
  if (m) s = m[1];
  return { s, tags, sub, corrected: tags.some((t) => CORRECTION.test(t)) };
}

const OTHER = R(/./, 'other', '주요경영사항', 15, '내용 확인');
const match = (s) => RULES.find((r) => r.re.test(s));

export function classify(title) {
  const n = normTitle(title);
  if (!n.s) return null;
  let rule, k = 1;
  const g = n.s.match(GENERIC);
  if (g) {
    // 일반 공시는 괄호 안 설명으로 판단 (주의 신호는 그대로, 나머지는 20% 깎음)
    const detail = n.s.slice(g[0].length).replace(/^\(|\)$/g, '');
    rule = detail ? match(detail) : null;
    if (rule?.cat) k = rule.cat === 'risk' ? 1 : 0.8;
    else rule = OTHER;
  } else rule = match(n.s);
  if (!rule || !rule.cat) return null;
  let { cat, label, hint, score } = rule;
  if (n.sub) { score *= 0.6; label = '종속회사 ' + label; }
  if (n.corrected) { score *= 0.6; label += ' (정정)'; }
  return { cat, label, hint, score: Math.round(score * k) };
}

// KST 날짜 'YYYY-MM-DD' (off: 0 = 오늘, -1 = 어제 …)
export const kstYmd = (off = 0, now = Date.now()) => new Date(now + 9 * 3600e3 + off * 86400e3).toISOString().slice(0, 10);
export const dartDate = (ymd) => ymd.replace(/-/g, '.');
// 쪽 번호는 currentPage (pageIndex는 무시되고 늘 1쪽이 옴)
export const DART_LIST = (ymd, page) => `https://dart.fss.or.kr/dsac001/search.ax?selectDate=${dartDate(ymd)}&currentPage=${page}&maxResults=100`;
export const DART_VIEW = (rcpNo) => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${rcpNo}`;
export const corpCodeFromViewer = (html) => (String(html || '').match(/openCorpInfoNew\(\s*'(\d{8})'/) || [])[1] || null;

// ── DART 기업개황 (키 없이 열리는 공개 팝업: 대표자·주소·전화·팩스·홈페이지·결산월 등) ──
export const DART_CORP = (corpCode) => `https://dart.fss.or.kr/dsae001/selectPopup.ax?selectKey=${corpCode}`;
const CORP_F = { 회사이름: 'name', 영문명: 'eng', 종목코드: 'stock', 대표자명: 'ceo', 법인구분: 'cls', 법인등록번호: 'jurir', 사업자등록번호: 'biz_no',
  주소: 'address', 홈페이지: 'homepage', 전화번호: 'phone', 팩스번호: 'fax', 업종명: 'industry', 설립일: 'founded', 결산월: 'fiscal_month' };
const unhtml = (s) => s.replace(/<button[\s\S]*?<\/button>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
export function parseCorpInfo(html) {
  const o = {};
  for (const m of String(html).matchAll(/<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/gi)) {
    const k = CORP_F[unhtml(m[1])];
    const v = unhtml(m[2]);
    if (k && v && v !== '-') o[k] = v;
  }
  return o.name ? o : null;
}
// '김재선, 백순흠' · '정보은, 이상범 (각자대표)' → ['김재선', '백순흠']
export const ceoNames = (s) => String(s || '').replace(/\((?:각자|공동)?\s*대표(?:이사)?\)|각자대표|공동대표|대표이사/g, ' ')
  .split(/[,·/、]|\s외\s?\d*인?/).map((x) => x.replace(/\s+/g, '')).filter((x) => x.length > 1);
export const digitsOf = (s) => String(s || '').replace(/\D/g, '');
