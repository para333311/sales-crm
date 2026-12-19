// 밴드 '새 글 이메일 알림'을 네이버 메일(IMAP)에서 읽어 전단채를 추천합니다. (GitHub Actions: band.yml)
// 비밀값 NAVER_IMAP_USER = 네이버 아이디, NAVER_IMAP_PASS = 네이버 '애플리케이션 비밀번호'(로그인 비밀번호 아님)
// 메일함은 읽기 전용으로 엽니다(읽음 표시·삭제 없음).
// 공개 저장소라 실행 기록이 공개됩니다. 메일 내용·주소는 찍지 않고 건수만 찍습니다.
// 메일 형식 확인용 정보는 app_config.band_mail_diag 에만 남깁니다(앱 회원만 읽을 수 있음).
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { createHash } from 'node:crypto';
import { setConf } from './job_lib.mjs';
import { parseCP, cleanBand, CP_RE } from './cp_parse.mjs';
import { saveFresh, knownKeys, isFirstRun } from './cp_save.mjs';

const USER = process.env.NAVER_IMAP_USER, PASS = process.env.NAVER_IMAP_PASS;
const status = (msg) => setConf('band_mail_status', `${new Date().toISOString()} ${msg}`).catch(() => {});
process.on('uncaughtException', async (e) => { console.log('오류', e.message); await status('오류: ' + String(e.message).slice(0, 200)); process.exit(1); });
if (!USER || !PASS) { console.log('NAVER_IMAP_USER / NAVER_IMAP_PASS 비밀값이 없어 건너뜁니다.'); await status('메일 비밀값 없음'); process.exit(0); }

const NAMES = (process.env.BAND_NAMES || '리테일상품 커뮤니티').split(',').map((s) => s.replace(/\s/g, '')).filter(Boolean);
const DAYS = +(process.env.DAYS || 7);
const REPARSE = process.env.REPARSE === '1';
const since = new Date(Date.now() - DAYS * 864e5);
const user = USER.replace(/@naver\.com$/i, '');

// 밴드에서 온 메일인지: 보낸 주소 도메인 또는 보낸 이름
const isBand = (from) => {
  const a = from?.value?.[0] || from || {};
  const dom = String(a.address || '').split('@')[1] || '';
  return /band/i.test(dom) || /밴드|BAND/.test(String(a.name || ''));
};
const htmlText = (h) => cleanBand(String(h || '')
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
  .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, ''))
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const client = new ImapFlow({ host: 'imap.naver.com', port: 993, secure: true, auth: { user, pass: PASS }, logger: false, socketTimeout: 60000 });
try { await client.connect(); }
catch (e) {
  const why = [e.authenticationFailed && '아이디·애플리케이션 비밀번호 확인 또는 해외 접속 차단', e.responseText, e.code, e.message].filter(Boolean).join(' / ');
  console.log('네이버 메일 로그인 실패');
  await status('로그인 실패: ' + why.slice(0, 200));
  process.exit(1);
}

const diag = { at: new Date().toISOString(), login: 'ok', days: DAYS, inbox: 0, band: 0, nameMatch: 0, cp: 0, mails: [], sample: null };
const fresh = [];
const known = await knownKeys('mail-', since.toISOString());
const lock = await client.getMailboxLock('INBOX', { readOnly: true });
try {
  const uids = (await client.search({ since }, { uid: true })) || [];
  diag.inbox = uids.length;
  // 1) 머리글만 보고 밴드 메일 고르기
  const pick = [];
  if (uids.length) for await (const m of client.fetch(uids, { envelope: true, uid: true }, { uid: true })) {
    if (isBand(m.envelope?.from?.[0])) pick.push(m.uid);
  }
  diag.band = pick.length;
  // 2) 밴드 메일 본문 읽기
  if (pick.length) for await (const m of client.fetch(pick.slice(-200), { source: true, uid: true }, { uid: true })) {
    const p = await simpleParser(m.source);
    const key = 'mail-' + createHash('sha1').update(p.messageId || String(m.uid)).digest('hex').slice(0, 16);
    const text = (p.text && p.text.trim().length > 30 ? cleanBand(p.text).trim() : htmlText(p.html)) || '';
    const flat = (p.subject || '') + text;
    const nameOk = !NAMES.length || NAMES.some((n) => flat.replace(/\s/g, '').includes(n));
    const items = nameOk ? parseCP(text, p.date || new Date()) : [];
    const cpLike = CP_RE.test(text) || items.some((x) => x.rating);
    diag.mails.push({ date: p.date?.toISOString?.() || null, fromDomain: (p.from?.value?.[0]?.address || '').split('@')[1] || '', subject: (p.subject || '').slice(0, 80),
      textLen: text.length, html: !!p.html, nameOk, cpLike, items: items.length, known: known.has(key) });
    if (!diag.sample && nameOk) diag.sample = text.slice(0, 1500);
    // 밴드 이름이 없는 밴드 메일(인증·안내 등)도 형식 확인용으로 앞부분만 남김. 링크 주소는 지움
    if (!nameOk && !diag.other) diag.other = text.replace(/https?:\/\/\S+/g, '[링크]').replace(/\d[\d.]{3,}/g, '[숫자]').slice(0, 800);
    if (nameOk) diag.nameMatch++;
    if (!nameOk || !cpLike) continue;
    diag.cp++;
    if (known.has(key) && !REPARSE) continue;
    fresh.push({ post: { post_key: key, band_key: 'mail', band_name: '메일 알림', author: null, content: text,
      photos: [], posted_at: (p.date || new Date()).toISOString(), status: items.length ? 'parsed' : 'none' }, items });
  }
} finally { lock.release(); await client.logout().catch(() => {}); }

diag.mails = diag.mails.slice(-30);
await setConf('band_mail_diag', JSON.stringify(diag)).catch(() => {});
console.log(`메일 ${diag.inbox}통 중 밴드 ${diag.band}통, 전단채 글 ${diag.cp}건, 새로 저장할 글 ${fresh.length}건`);
if (!fresh.length) { await status(`로그인 성공, 메일 ${diag.inbox}통 · 밴드 ${diag.band}통 · 전단채 ${diag.cp}건, 새 글 0건`); process.exit(0); }

const firstRun = await isFirstRun('mail');
const { nItems, nMatch } = await saveFresh(fresh, { reparse: REPARSE, firstRun });
await status(`로그인 성공, 밴드 메일 ${diag.band}통, 새 전단채 글 ${fresh.length}건, 상품 ${nItems}건, 추천 ${nMatch}건`);
