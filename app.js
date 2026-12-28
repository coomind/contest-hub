'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { return JSON.parse(localStorage[k]) ?? d; } catch { return d; } }, set(k, v) { try { localStorage[k] = JSON.stringify(v); } catch { /* 저장 못 해도 동작에는 지장 없음 */ } } };
let S = { items: [], certs: [], benefits: [], jobs: [], devices: [], settings: {} };
let open = null, jobOpen = null, fileOpen = null, month = null, onDate = null;
const F = store.get('filters', { quick: 'all', q: '', type: '', field: '', fit: '', prep: '', sort: 'deadline' });

/* ── 날짜와 분류 ── */
const DAY = 864e5, pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => day(iso(new Date()));
const left = s => Math.round((day(s) - today()) / DAY);
const md = s => { const d = day(s); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`; };
const span = i => i.period ? i.period.slice(0, 10).replaceAll('-', '.') + (i.periodEnd ? ' ~ ' + i.periodEnd.slice(5, 10).replace('-', '.') : '') : '';
const label = v => String(v || '').replace(/^[^\p{L}\p{N}]+/u, '');
const ENDED = ['최종 합격·수상', '수료·완료', '탈락'];
const alive = i => !i.hide && !i.name?.startsWith('🗑') && !i.applied && (!i.deadline || left(i.deadline) >= 0);
const ongoing = i => i.applied && !ENDED.includes(i.result);
const isRecord = i => i.applied || ENDED.includes(i.result);
const nextDate = i => {
  if (!i.applied) return i.deadline ? { on: i.deadline, what: '신청 마감' } : null;
  return [['submitBy', '제출 마감'], ['finalOn', '본선'], ['resultOn', '결과 발표']].map(([k, what]) => i[k] && { on: i[k], what }).filter(x => x && left(x.on) >= 0).sort((a, b) => a.on < b.on ? -1 : 1)[0] || null;
};
function dd(on) {
  if (!on) return '<span class="dd none">상시</span>';
  const n = left(on);
  return `<span class="dd ${n < 0 ? 'none' : n <= 3 ? 'hot' : n <= 7 ? 'warm' : ''}">${n < 0 ? '지남' : n === 0 ? '오늘' : 'D-' + n}</span>`;
}
const PREP = { '⚡ 하루면 됨': 1, '📅 3~7일': 5, '🗓 2주 이상': 14 };
const money = i => i.prize || /만\s?원|억|상금|장학금/.test(i.reward || i.prizeText || '');
function score(i) {
  const n = i.deadline ? left(i.deadline) : 40, need = PREP[i.prep] || 3;
  if (n < need) return -1;
  return (i.pin ? 50 : 0) + (i.aim ? 14 : 0) + ({ 상: 12, 중: 4 }[i.fit] || 0) + (money(i) ? 6 : 0) + (i.prep === '⚡ 하루면 됨' ? 4 : 0) + (i.school || i.chung ? 4 : 0) + (i.field?.includes('축구') ? 5 : 0) - n / 12;
}
// 좁은 칸에서는 앞의 연도와 회차를 떼고 보여 줍니다.
const short = n => n.replace(/^((20\d\d)(년|학년도)?|제?\s?\d+회)\s+/, '').replace(/^제\s?\d+회\s+/, '');
const lastJob = id => S.jobs.find(j => j.item === id);
const byId = id => S.items.find(i => i.id === id);

/* ── 저장소 ── */
const BASE = 'https://quviidlftugsxzdamwib.supabase.co', KEY = 'sb_publishable_1jTw4kzcz5XvCGRqhYIyNQ_v_LG6JIm';
let key = store.get('mylink', null);
const LINK = /(?:^|[#&?])k=([\w-]{24,})/;
const takeKey = () => { // 전용 링크로 열면 이 기기에 기억하고 주소에서는 지웁니다.
  const m = location.hash.match(LINK);
  if (m) { key = m[1]; store.set('mylink', key); history.replaceState(null, '', location.pathname); }
  return !!m;
};
const myLink = () => `${location.origin}${location.pathname}#k=${key}`;
async function rpc(name, args = {}) {
  if (!key) throw Object.assign(new Error('전용 링크로 열어 주세요'), { status: 401 });
  let r;
  try { r = await fetch(`${BASE}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json', 'x-hub-key': key }, body: JSON.stringify(args) }); } catch { throw new Error('인터넷 연결을 확인해 주세요'); }
  const o = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(o?.message || '저장소에 연결하지 못했어요'), { code: o?.code, status: r.status });
  return o;
}

const rows = { items: new Map(), certs: new Map(), benefits: new Map() };
let since = null, seen = '', loading = null;
async function load(quiet) {
  if (loading) await loading.catch(() => {});
  loading = rpc('hub_state', { p_since: since });
  const d = await loading.finally(() => { loading = null; });
  since = d.now;
  for (const { k, d: row } of d.rows) rows[k].set(row.id, row);
  for (const id of d.gone) rows.items.delete(id);
  const mark = JSON.stringify([d.files, d.jobs, d.meta, d.devices]);
  if (quiet && !d.rows.length && !d.gone.length && mark === seen) return;
  seen = mark;
  const files = o => (d.files[o] || []).map(f => f.name);
  S = {
    items: [...rows.items.values()].map(i => ({ ...i, files: files(i.id) })), certs: [...rows.certs.values()].map(c => ({ ...c, files: files(c.id) })), benefits: [...rows.benefits.values()],
    jobs: d.jobs.map(j => ({ ...j, files: d.files['job:' + j.id] || [] })), devices: d.devices, settings: { name: d.meta?.name || '서랍', model: d.meta?.model || '', me: d.meta?.me || '', synced: d.meta?.synced, brief: d.meta?.brief },
  };
  const done = quiet && S.jobs.find(j => j.state === 'done' && running.has(j.id));
  running = new Set(S.jobs.filter(j => BUSY.includes(j.state)).map(j => j.id));
  getInterns(d.files.interns?.[0]?.size); getMoney(d.files.cash?.[0]?.size);
  draw();
  if (done) toast(`자료 준비가 끝났어요: ${byId(done.item)?.name || ''}`);
}
let running = new Set();
const BUSY = ['wait', 'run', 'stopping'], agentOn = () => S.devices.some(d => d.approved && d.on);
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), 3200); }
const attempt = fn => async (...a) => { try { return await fn(...a); } catch (e) { if (e.status === 401 || e.code === '42501') return gate(key && STALE); toast(e.message); } };
const change = attempt(async (id, o, msg) => { await rpc('hub_save', { p_kind: 'items', p_id: id, p_changes: o }); await load(); if (msg) toast(msg); });

/* ── 파일 ── */
const fileCache = new Map(), MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' };
function getFile(owner, name) {
  const k = owner + '|' + name, stamp = owner.startsWith('job:') ? S.jobs.find(j => 'job:' + j.id === owner)?.ended : '';
  if (fileCache.get(k)?.stamp !== stamp) fileCache.set(k, { stamp, blob: rpc('hub_file_get', { p_owner: owner, p_name: name }).then(o => {
    if (!o) throw new Error('파일이 없어요');
    const b = Uint8Array.from(atob(o.data), c => c.charCodeAt(0));
    return new Blob([b], { type: MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
  }).catch(e => { fileCache.delete(k); throw e; }) });
  return fileCache.get(k).blob;
}
const openFile = attempt(async (owner, name, save) => {
  const show = !save && MIME[name.split('.').pop().toLowerCase()], tab = show && window.open('', '_blank');
  const url = URL.createObjectURL(await getFile(owner, name));
  if (tab) { tab.location = url; return; }
  const a = Object.assign(document.createElement('a'), { href: url, download: name }); a.click();
});
const hydrate = () => $$('img[data-pic]').forEach(async img => { const [o, n] = JSON.parse(img.dataset.pic); try { img.src = URL.createObjectURL(await getFile(o, n)); } catch { img.remove(); } });
const ref = (o, n) => esc(JSON.stringify([o, n]));

/* ── 들어오기 ── */
const STALE = '이 링크는 이제 안 열려요. 새 링크를 넣어 주세요.';
function gate(note) {
  document.body.classList.add('gate'); $('#panel').hidden = true;
  $('#main').innerHTML = `<form class="card" data-form="key"><h1>전용 링크로 열어 주세요</h1><p class="sub">링크를 한 번만 열면 이 기기에서는 바로 들어와져요. 여기에 붙여 넣어도 돼요.</p><label class="f">전용 링크<input type="text" name="key" required autofocus autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="bad" role="alert">${esc(note || '')}</p><button class="btn go">열기</button></form>`;
}
async function enter() {
  try { await load(); document.body.classList.remove('gate'); draw(); } catch (e) {
    if (e.status === 401 || e.code === '42501') return gate(key && STALE);
    $('#main').innerHTML = `<p class="empty">${esc(e.message)} <button class="btn" data-do="retry">다시</button></p>`;
  }
}

/* ── 메뉴 ── */
const PAGES = [['home', '홈'], ['board', '공고'], ['cash', '돈'], ['interns', '인턴'], ['calendar', '달력'], ['records', '내 기록'], ['jobs', '예전 작업'], ['benefits', '지원금'], ['settings', '설정']];
const page = () => PAGES.some(p => p[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'home';
function nav() {
  document.title = S.settings.name;
  const busy = S.jobs.filter(j => BUSY.includes(j.state)).length;
  const n = { board: S.items.filter(alive).length, cash: cashItems().length + bucks.list.filter(x => x.f).length, interns: openInterns().length, records: S.items.filter(isRecord).length, jobs: busy ? busy + '건 진행 중' : S.jobs.length, benefits: S.benefits.length };
  $('#nav').innerHTML = `<b>${esc(S.settings.name)}</b>${PAGES.filter(p => p[0] !== 'jobs' || S.jobs.length).map(([k, t]) => `<a href="#${k}" ${page() === k ? 'aria-current="page"' : ''}>${t}<span class="num">${n[k] || ''}</span></a>`).join('')}`;
}

/* ── 홈 ── */
const compact = (i, right = '') => {
  const n = nextDate(i);
  return `<button class="row ${open === i.id ? 'on' : ''}" data-item="${i.id}">${n || !i.applied ? dd(n && n.on) : '<span class="dd none">진행</span>'}<span><span class="t">${esc(i.name)}</span><span class="m">${esc([n && `${n.what} ${md(n.on)}`, i.applied ? label(i.result) : i.reward || i.prizeText].filter(Boolean).join(', '))}</span></span>${right}</button>`;
};
const jobTag = i => i.jobAt ? `<span class="tag ${/확인|못/.test(i.jobState || '') ? 'hot' : ''}">${esc(i.jobState || '맡김')}</span>` : lastJob(i.id)?.state === 'done' ? '<span class="tag">자료 있음</span>' : '<span></span>';
const people = ['일', '월', '화', '수', '목', '금', '토'], cutName = n => short(n).replace(/\s*[(\[][^)\]]*[)\]]?/g, '').trim() || n;
function brief() {
  const now = new Date(), h = now.getHours(), out = [], live = S.items.filter(alive);
  const link = i => ({ id: i.id, name: cutName(i.name) }), add = (...p) => out.push(p);
  add(`${h < 5 ? '아직 안 잤네요' : h < 12 ? '좋은 아침이에요' : h < 18 ? '좋은 오후예요' : '좋은 저녁이에요'}. ${now.getMonth() + 1}월 ${now.getDate()}일 ${people[now.getDay()]}요일입니다.`);
  for (const i of S.items.filter(i => !i.hide && ongoing(i))) { const n = nextDate(i), d = n && left(n.on); if (n && d <= 1) add(d ? '내일은 ' : '오늘은 ', link(i), ` ${n.what} 날이에요.`); }
  const due = n => live.filter(i => i.deadline && left(i.deadline) === n && i.fit !== '하').length, t = due(0), m = due(1);
  if (t || m) add([t && `오늘 닫히는 공고가 ${t}건`, m && `내일이 ${m}건`].filter(Boolean).join(', '), ' 있어요.');
  const top = live.map(i => [score(i), i]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
  if (top.length) add('지금 손대면 좋은 건 ', ...top.flatMap((i, k) => [k ? ', ' : '', link(i)]), ' 순서예요.');
  for (const j of S.jobs.filter(j => j.state === 'done' && now - new Date(j.ended) < DAY).slice(0, 2)) { const i = byId(j.item), q = [].concat(j.status?.ask || []).length; if (i) add('맡긴 ', { job: j.id, name: cutName(i.name) }, ` 자료가 다 됐어요.${q ? ` Claude가 물어본 게 ${q}개 있어요.` : ''}`); }
  const ready = S.items.filter(i => i.jobState === '제출만 남음' && !i.applied && !i.hide);
  if (ready.length) add('제출만 남은 건 ', ...ready.slice(0, 3).flatMap((i, k) => [k ? ', ' : '', link(i)]), '이에요.');
  const b = S.settings.brief;
  if (b?.text && now - new Date(b.at) < 1.5 * DAY) add(b.text);
  return out;
}
const briefText = () => brief().map(l => l.map(p => typeof p === 'string' ? p : p.name).join('')).join(' ');
function speak() {
  const v = window.speechSynthesis;
  if (!v) return toast('이 브라우저는 읽어 주기를 지원하지 않아요');
  if (v.speaking) { v.cancel(); return draw(); }
  const u = new SpeechSynthesisUtterance(briefText()); u.lang = 'ko-KR'; u.rate = 1.08;
  const ko = v.getVoices().filter(x => x.lang.startsWith('ko')); u.voice = ko.find(x => /online|natural|google/i.test(x.name)) || ko[0] || null;
  u.onend = u.onerror = () => draw(); v.speak(u); setTimeout(draw, 100);
}
function home() {
  const live = S.items.filter(alive), going = S.items.filter(i => !i.hide && ongoing(i)).sort((a, b) => (nextDate(a)?.on || '9') < (nextDate(b)?.on || '9') ? -1 : 1);
  const t = today(), days = [...Array(14)].map((_, k) => {
    const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + k), key = iso(d);
    const list = [...going.filter(i => nextDate(i)?.on.slice(0, 10) === key), ...live.filter(i => i.deadline?.slice(0, 10) === key && i.fit !== '하').sort((a, b) => score(b) - score(a))];
    const cut = list.length > 3 ? 2 : 3;
    return `<div class="day ${[0].includes(d.getDay()) ? 'off' : ''}"><div><span class="d">${d.getDate()}</span> <span class="w">${k === 0 ? '오늘, ' : ''}${'일월화수목금토'[d.getDay()]}</span></div>${list.slice(0, cut).map(i => `<button data-item="${i.id}" class="${i.applied ? 'mine' : ''}" title="${esc(i.name)}"><span>${esc(short(i.name))}</span></button>`).join('')}${list.length > cut ? `<button class="more" data-date="${key}">${list.length - cut}개 더</button>` : ''}</div>`;
  });
  const pick = live.map(i => [score(i), i]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 8).map(x => x[1]);
  const work = S.items.filter(i => i.jobAt && !i.applied && !i.hide).sort((a, b) => a.jobAt < b.jobAt ? 1 : -1).slice(0, 6), week = live.filter(i => i.deadline && left(i.deadline) <= 7).length;
  return `<section class="brief"><div>${brief().map((l, k) => `<${k ? 'p' : 'h1'}>${l.map(p => typeof p === 'string' ? esc(p) : `<a class="in" href="#home" ${p.job ? `data-job="${esc(p.job)}"` : `data-item="${esc(p.id)}"`}>${esc(p.name)}</a>`).join('')}</${k ? 'p' : 'h1'}>`).join('')}</div><button class="btn" data-do="speak" aria-pressed="${!!window.speechSynthesis?.speaking}">${window.speechSynthesis?.speaking ? '그만 읽기' : '읽어 줘'}</button></section>
  <div class="head"><div><h2 class="big">앞으로 2주 마감</h2><div class="sub">이번 주 안에 닫히는 공고 ${week}건. 초록색은 내가 낸 것.</div></div><button class="btn" data-do="add">직접 추가</button></div>
  <div class="strip">${days.join('')}</div>
  <div class="two"><div class="stack lead"><section class="card"><h2>지금 준비하면 되는 것</h2><div class="compact">${pick.map(i => compact(i, jobTag(i))).join('') || '<p class="empty">남은 기간 안에 끝낼 수 있는 공고가 없어요.</p>'}</div></section>
  <section class="card"><h2>챙기기 좋은 상금</h2><div class="compact">${cashItems().sort((a, b) => hunt(b) - hunt(a)).slice(0, 8).map(i => compact(i, `<span class="tag">${esc(cash(i).big)}</span>`)).join('') || '<p class="sub" style="margin:0">지금은 없어요.</p>'}</div><p style="margin:12px 0 0"><a class="btn" href="#cash">상금 전부 보기</a></p></section></div>
  <div class="stack"><section class="card"><h2>제출 준비</h2><div class="compact">${work.map(i => `<button class="row" data-item="${i.id}" style="grid-template-columns:minmax(0,1fr) auto"><span><span class="t">${esc(i.name)}</span><span class="m">${esc(i.jobLine || (i.deadline ? `마감 ${md(i.deadline)}` : ''))}</span></span>${jobTag(i)}</button>`).join('') || '<p class="sub" style="margin:0">공고를 열고 "제출 직전까지 준비"를 누르면 Claude가 준비하고, 결과가 여기에 떠요.</p>'}</div></section>
  <section class="card"><h2>낸 것</h2><div class="compact">${going.map(i => compact(i, '')).join('') || '<p class="sub" style="margin:0">진행 중인 지원이 없어요.</p>'}</div></section></div></div>`;
}

/* ── 상금 ── */
// 공고에 적힌 글에서 총상금, 1등 상금, 월 활동비를 읽어 냅니다. 원화가 아니면 순위를 매길 때만 대략 환산합니다.
const AMT = '([\\d,]+(?:\\.\\d+)?)\\s*(억|천만|만)?(?:\\s*(\\d)천)?\\s*(원|달러|유로)?', HEADS = '(?:\\d+\\s?(?:명|팀|점|편)\\s*(?:각\\s*)?)?';
const amount = (t, before, cur) => {
  for (const m of t.matchAll(new RegExp(before + AMT, 'g'))) {
    if (!m[2] && !m[4]) continue;
    const n = parseFloat(m[1].replaceAll(',', '')) * ({ 억: 1e8, 천만: 1e7, 만: 1e4 }[m[2]] || 1) + (m[3] || 0) * 1e3, c = m[4] || cur;
    return { n: n * ({ 달러: 1400, 유로: 1600 }[c] || 1), c, t: `${m[1]}${m[2] || ''}${m[3] ? ` ${m[3]}천` : ''}${c === '달러' || c === '유로' ? (m[2] ? ' ' : '') + c : '원'}` };
  }
  return null;
};
const cashMemo = new Map();
function cash(i) {
  const raw = i.reward || i.prizeText || '';
  if (cashMemo.has(raw)) return cashMemo.get(raw);
  const t = raw.replace(/참가비[^,./)]*[,\d]*원?/g, ' ');
  let r = null;
  if (!/현금 상금 없음|활동비 없음/.test(t)) {
    const month = amount(t, '(?:매월|월)[^\\d,.]{0,14}'), total = amount(t, '(?:총\\s?(?:상금|현금)?|합계)[^\\d]{0,5}'), top = amount(t, '(?:대상|금상|1등|1위|최우수|장학금|1인|활동비)[^\\d]{0,14}' + HEADS, total?.c) || (!total && !month ? amount(t, '') : null);
    if (month) r = { n: month.n * 3, big: `월 ${month.t}`, sub: '활동비' };
    else if (total || top) r = { n: top ? top.n : total.n * .3, big: total ? `총 ${total.t}` : `최고 ${top.t}`, sub: total && top && top.n < total.n ? `1등 ${top.t}` : '' };
    if (r) r.slots = [...t.matchAll(/[×x]\s?(\d+)/g)].reduce((a, m) => a + +m[1], 0);
  }
  cashMemo.set(raw, r); return r;
}
const CASH_TYPES = ['공모전', '경진대회·해커톤', '현장실습·학교', '대외활동'];
// 봉사, 멘토, 토론처럼 시간을 써야 하는 것은 빼고 글이나 결과물을 내서 받는 돈만 모읍니다.
const cashItems = () => S.items.filter(i => alive(i) && i.fit !== '하' && CASH_TYPES.includes(label(i.type)) && !/봉사|멘토|토론/.test(i.name) && cash(i));
function hunt(i) {
  const c = cash(i), n = i.deadline ? left(i.deadline) : 40, need = PREP[i.prep] || 3;
  return (n < need ? -40 : 0) + (i.pin ? 30 : 0) + Math.min(9, Math.log2(c.n / 1e5 + 1)) + Math.min(8, Math.log2(c.slots + 1) * 1.6) + ({ 상: 10, 중: 3 }[i.fit] || 0) + (need === 1 ? 7 : need > 7 ? -5 : 0) + (i.school || /충북대|CBNU|CIEAT/.test(`${i.name}${i.host || ''}`) ? 8 : 0) + (/^낮음/.test(i.comp || '') ? 5 : /높음/.test(i.comp || '') ? -3 : 0) + (i.aim ? 4 : 0) - n / 15;
}
const CASH = [['all', '전체', () => true], ['fast', '하루면 됨', i => i.prep === '⚡ 하루면 됨'], ['big', '1등 200만원 이상', i => !cash(i).big.startsWith('월') && cash(i).n >= 2e6], ['school', '충북대, 충청', i => i.chung || i.school || label(i.type) === '현장실습·학교'], ['pay', '활동비 받기', i => cash(i).big.startsWith('월') || label(i.type) === '대외활동']];
let C = store.get('cash', { quick: 'all', sort: 'hunt' }), cashShown = 60;
const cashRow = i => `<button class="row prize ${open === i.id ? 'on' : ''}" data-item="${i.id}">${dd(i.deadline)}<span><span class="t">${i.pin ? '<span class="tag">먼저</span> ' : ''}${esc(i.name)}</span><span class="m">${esc([i.deadline && left(i.deadline) < (PREP[i.prep] || 3) ? '시간 빠듯' : '', label(i.prep), i.comp && /^(낮음|보통|높음)/.test(i.comp) ? `경쟁 ${i.comp}` : '', i.host].filter(Boolean).join(', '))}</span></span><span class="won"><b>${esc(cash(i).big)}</b>${cash(i).sub ? `<span>${esc(cash(i).sub)}</span>` : ''}</span></button>`;
const huntList = () => cashItems().filter(CASH.find(q => q[0] === C.quick)?.[2] || (() => true)).sort((a, b) => C.sort === 'top' ? cash(b).n - cash(a).n : C.sort === 'deadline' ? ((a.deadline || '9') < (b.deadline || '9') ? -1 : 1) : hunt(b) - hunt(a));
// 장학금, 지원금, 대회 전체 목록은 저장소의 파일 하나로 받습니다. f=1은 조건을 읽고 고른 것.
let bucks = { list: [], con: [], at: '' }, buckSize = null, conShown = 80;
async function getMoney(size) {
  if (!size || size === buckSize) return;
  buckSize = size;
  try { const o = await rpc('hub_file_get', { p_owner: 'cash', p_name: 'list.json' }); bucks = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(o.data), c => c.charCodeAt(0)))); draw(); } catch { buckSize = null; }
}
// 지난번 마감일로 다음에 열릴 때를 어림합니다. 올해 공고가 아니라는 표시를 꼭 같이 보여 줍니다.
const nextOn = x => { if (x.d) return x.d; const w = x.e || x.w; if (!w) return '9'; const y = today().getFullYear(), s = `${y}-${w}`; return left(s) >= 0 ? s : `${y + 1}-${w}`; };
const openBucks = k => bucks.list.filter(x => (!k || x.k === k) && (!x.d || left(x.d) >= 0)).sort((a, b) => (b.f - a.f) || (nextOn(a) < nextOn(b) ? -1 : 1));
const short만 = n => n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()}만원` : '';
const when = x => x.d ? dd(x.d) : x.e ? `<span class="dd none">${+x.e.slice(0, 2)}월</span>` : x.w ? `<span class="dd none">${+x.w.slice(0, 2)}월쯤</span>` : '<span class="dd none">상시</span>';
const inHub = n => S.items.find(i => i.name === n);
const keepBtn = (attr, n) => inHub(n) ? `<button class="btn" data-item="${inHub(n).id}">담은 것 보기</button>` : `<button class="btn go" ${attr}>공고에 담기</button>`;
const buckRow = x => `<details class="ben pay"><summary>${when(x)}<span><span class="t">${esc(x.n)}</span><span class="m">${esc(x.m || x.q)}</span></span><span class="won"><b>${esc(x.b ?? '') || esc(x.b !== undefined ? '' : x.am ? `${/최대/.test(x.a) ? '최대 ' : ''}${short만(x.am)}` : x.a.length < 13 ? x.a : '')}</b></span></summary><dl>${[['금액', x.a], ['신청', x.d ? `${md(x.d)}까지. ${x.t}` : x.w ? `지난번 마감 ${+x.w.slice(0, 2)}/${+x.w.slice(3)}. 새 공고는 아직이에요. ${x.t}` : x.t], ['경쟁', x.c], ['조건', x.q], ['추천서', x.r], ['주는 곳', x.o]].filter(r => r[1]).map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div class="btns" style="margin-top:12px">${/^https?:/.test(x.u) ? `<a class="btn" href="${esc(x.u)}" target="_blank" rel="noopener noreferrer">사이트 열기</a>` : ''}${x.d ? keepBtn(`data-buck="${bucks.list.indexOf(x)}"`, x.n) : ''}</div></details>`;
const moneyHit = t => (C.q || '').toLowerCase().split(/\s+/).filter(Boolean).every(w => t.toLowerCase().includes(w));
const conList = () => bucks.con.filter(x => (!x[3] || left(x[3]) >= 0) && moneyHit(`${x[1]} ${x[2]} ${x[5]}`)).sort((a, b) => C.csort === 'end' ? ((a[3] || '9') < (b[3] || '9') ? -1 : 1) : C.csort === 'few' ? (a[7] ?? 1e9) - (b[7] ?? 1e9) : b[4] - a[4]);
const conRow = x => { const had = inHub(x[1]); return `<div class="row posting">${dd(x[3])}<span><a class="t" href="https://linkareer.com/activity/${x[0]}" target="_blank" rel="noopener noreferrer">${esc(x[1])}</a><span class="m">${esc([x[2], x[7] > 0 && `조회 ${x[7].toLocaleString()}`, x[5]].filter(Boolean).join(', '))}</span></span><span class="won tags"><b>${x[6] ? '최고' : '총'} ${x[4] >= 1e4 ? `${+(x[4] / 1e4).toFixed(2)}억원` : `${x[4].toLocaleString()}만원`}</b></span><span class="p">${had ? '담음' : `<button class="btn" data-con="${x[0]}">담기</button>`}</span></div>`; };
const EMPTY = '<p class="empty" style="padding:28px 16px">맞는 것이 없어요. 찾는 말을 바꿔 보세요.</p>';
const group = (t, sub, l, one) => l.length ? `<h2 class="big" style="margin:26px 0 4px">${t}</h2><p class="sub" style="margin:0 0 12px">${sub}</p><div class="rows ${one || ''}">${l.map(buckRow).join('')}</div>` : '';
const keepMoney = attempt(async x => {
  open = await rpc('hub_add', { p_data: { name: x.n, host: x.o, url: x.u, type: x.k === 'easy' ? '🏆 공모전' : '🏫 현장실습·학교', field: '일반·기타', status: '접수중', reward: x.a, judge: [x.m, x.q].filter(Boolean).join(' / ').slice(0, 900), applyPeriod: x.t, ...(x.d && { deadline: x.d }) } });
  await load(); toast('공고에 담았어요');
});
const keepCon = attempt(async id => {
  const x = bucks.con.find(v => v[0] === id);
  open = await rpc('hub_add', { p_data: { name: x[1], host: x[2], url: `https://linkareer.com/activity/${x[0]}`, type: '🏆 공모전', field: '일반·기타', status: '접수중', reward: x[5] || `총 ${x[4].toLocaleString()}만원`, judge: '대회 전체 목록에서 담은 것. 자격과 제출물은 공고에서 확인.', ...(x[3] && { deadline: x[3] }) } });
  await load(); toast('공고에 담았어요');
});
function buckPage(k) {
  const l = openBucks(k).filter(x => moneyHit(`${x.n} ${x.o} ${x.q} ${x.m}`)), f = l.filter(x => x.f), rest = l.filter(x => !x.f), yr = today().getFullYear();
  return group('지금 낼 수 있어요', '마감이 정해진 것부터.', f.filter(x => x.d))
    + group(k === 'easy' ? '학교에서 해마다 여는 것' : k === 'sch' ? '곧 열려요' : '때 되면 열려요', '지난번 마감일로 본 순서예요. 새 공고가 뜨면 날짜와 조건을 다시 확인해요.', f.filter(x => !x.d && (x.w || x.e)))
    + group('언제든 돼요', '날짜가 따로 없는 것.', f.filter(x => !x.d && !x.w && !x.e))
    + group(k === 'easy' ? '시간 남으면 볼 것' : k === 'sch' ? '조건을 봐야 하는 것' : '나중에 쓰거나 조건을 봐야 하는 것', k === 'easy' ? '금액이 작거나 조건이 붙거나 운이 큰 것.' : k === 'sch' ? '소득, 학교 추천, 성적 조건이 까다롭거나 확인이 안 된 것.' : '취업한 뒤나 졸업 학기에 챙길 것도 있어요.', rest)
    || EMPTY;
}
const TABS = [['easy', '경쟁 적은 대회'], ['pick', '추천 대회'], ['sch', '장학금'], ['gov', '나라, 충북 지원금'], ['con', '대회 전부']];
function cashPage() {
  const tab = TABS.some(t => t[0] === C.tab) ? C.tab : 'easy', list = huntList(), n = { easy: openBucks('easy').length, pick: cashItems().length, sch: openBucks('sch').length, gov: openBucks('gov').length, con: bucks.con.filter(x => !x[3] || left(x[3]) >= 0).length };
  const soon = openBucks().filter(x => x.k !== 'easy' && x.f && nextOn(x) !== '9').slice(0, 14);
  const head = `<div class="head"><div><h1>돈</h1><div class="sub">대회 상금, 장학금, 나라와 충북 지원금을 한곳에 모았어요.${bucks.at ? ` 장학금과 지원금은 ${md(bucks.at)}에 모은 것.` : ''}</div></div></div><div class="chips kinds">${TABS.map(([k, t]) => `<button class="chip" data-tab="${k}" aria-pressed="${tab === k}">${t} <span class="num">${n[k]}</span></button>`).join('')}</div>`;
  const find = more => `<div class="filters four" style="margin-top:14px"><input type="search" id="q" data-m="q" placeholder="이름, 주는 곳, 조건으로 찾기" aria-label="찾기" value="${esc(C.q || '')}">${more || ''}</div>`;
  if (tab === 'sch' || tab === 'gov' || tab === 'easy') return `${head}${find()}${tab === 'easy' ? '<p class="sub" style="margin:12px 0 0">상이 여러 개인데 보는 사람이 적은 것만 골랐어요. 조회수와 지난 결과로 본 거라 실제 지원자 수는 아니에요.</p>' : ''}<div id="bucks">${buckPage(tab)}</div>${tab === 'gov' ? '<p class="sub"><a href="#benefits">AI 크레딧, 클라우드, 학생 할인 보기</a></p>' : ''}`;
  if (tab === 'con') { const l = conList(); return `${head}${find(`<select data-csort aria-label="정렬"><option value="won">상금 큰 순</option><option value="end" ${C.csort === 'end' ? 'selected' : ''}>마감순</option><option value="few" ${C.csort === 'few' ? 'selected' : ''}>조회 적은 순</option></select>`)}<p class="sub" style="margin:12px 0 10px"><span id="count">${l.length}건</span>. 링커리어에 열린 대회 중 상금이 있는 것 전부예요. 자격은 안 걸러서 업체나 특정 지역만 되는 것도 있어요.</p><div class="rows" id="bucks">${l.slice(0, conShown).map(conRow).join('') || EMPTY}</div>${l.length > conShown ? '<p><button class="btn" data-do="morecon">더 보기</button></p>' : ''}`; }
  return `${head}<div class="side" style="margin-top:14px"><section><div class="chips" style="margin-top:0">${CASH.map(([k, t, f]) => `<button class="chip" data-cash="${k}" aria-pressed="${C.quick === k}">${t} <span class="num">${cashItems().filter(f).length}</span></button>`).join('')}<select data-cashsort aria-label="정렬">${[['hunt', '챙기기 좋은 순'], ['top', '1등 상금 큰 순'], ['deadline', '마감순']].map(([k, t]) => `<option value="${k}" ${C.sort === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
  <div class="rows">${list.slice(0, cashShown).map(cashRow).join('') || EMPTY}</div>${list.length > cashShown ? '<p><button class="btn" data-do="morecash">더 보기</button></p>' : ''}</section>
  <section><h2 class="big">다음에 받을 장학금, 지원금</h2><p class="sub" style="margin:4px 0 12px">"월쯤"은 지난번 마감으로 본 때예요.</p><div class="rows one">${soon.map(buckRow).join('') || '<p class="empty" style="padding:28px 16px">불러오는 중</p>'}</div></section></div>`;
}

/* ── 공고 ── */
const QUICK = [['all', '전체', () => true], ['week', '이번 주 마감', i => i.deadline && left(i.deadline) <= 7], ['fast', '하루면 됨', i => i.prep === '⚡ 하루면 됨'], ['pin', '먼저 볼 것', i => i.pin || i.aim], ['cbnu', '충북대, 충청', i => i.chung || i.school], ['past', '지난 것, 숨긴 것', null]];
const uniq = k => [...new Set(S.items.map(i => i[k]).filter(Boolean))].sort((a, b) => label(a).localeCompare(label(b), 'ko'));
function found() {
  if (onDate) return S.items.filter(i => !i.hide && (i.applied ? [i.submitBy, i.finalOn, i.resultOn] : [i.deadline]).some(d => d?.slice(0, 10) === onDate)).sort((a, b) => score(b) - score(a));
  const past = F.quick === 'past', test = QUICK.find(q => q[0] === F.quick)?.[2] || (() => true), words = F.q.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = { 상: 0, 중: 1, 하: 3 };
  return S.items.filter(i => (past ? !isRecord(i) && !alive(i) : alive(i) && test(i)) && (!F.type || i.type === F.type) && (!F.field || i.field === F.field) && (!F.fit || i.fit === F.fit) && (!F.prep || i.prep === F.prep) && words.every(w => `${i.name} ${i.host || ''} ${i.reward || ''} ${i.judge || ''}`.toLowerCase().includes(w)))
    .sort((a, b) => (F.sort === 'fit' ? (rank[a.fit] ?? 2) - (rank[b.fit] ?? 2) : F.sort === 'rec' ? score(b) - score(a) : (b.pin ? 1 : 0) - (a.pin ? 1 : 0)) || (past ? -1 : 1) * ((a.deadline || '9') < (b.deadline || '9') ? -1 : (a.deadline || '9') > (b.deadline || '9') ? 1 : 0));
}
const rowsHtml = list => list.map(i => `<button class="row ${open === i.id ? 'on' : ''}" data-item="${i.id}">${dd(i.deadline)}<span><span class="t">${i.pin ? '<span class="tag">먼저</span> ' : ''}${esc(i.name)}</span><span class="m">${esc([label(i.type), i.host].filter(Boolean).join(', '))}</span></span><span class="won">${esc(i.reward || i.prizeText || '')}</span><span class="p">${lastJob(i.id) ? jobTag(i) : esc(label(i.prep))}</span></button>`).join('') || '<p class="empty" style="padding:28px 16px">조건에 맞는 공고가 없어요. 필터를 하나 풀어 보세요.</p>';
let shown = 80;
function board() {
  const list = found(), sel = (k, name) => `<select data-f="${k}" aria-label="${name}"><option value="">${name}</option>${uniq(k).map(v => `<option value="${esc(v)}" ${F[k] === v ? 'selected' : ''}>${esc(label(v))}</option>`).join('')}</select>`;
  return `<div class="head"><h1>공고</h1><button class="btn" data-do="add">직접 추가</button></div>
  <div class="filters"><input type="search" id="q" data-f="q" placeholder="이름, 주최, 상금으로 찾기" aria-label="찾기" value="${esc(F.q)}">${sel('type', '유형')}${sel('field', '분야')}${sel('fit', '적합도')}${sel('prep', '준비 시간')}<select data-f="sort" aria-label="정렬">${[['deadline', '마감순'], ['rec', '추천순'], ['fit', '적합도순']].map(([k, t]) => `<option value="${k}" ${F.sort === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
  <div class="chips">${onDate ? `<button class="chip" data-do="alldates" aria-pressed="true">${md(onDate)}만 보는 중, 풀기</button>` : ''}${QUICK.map(([k, t]) => `<button class="chip" data-quick="${k}" aria-pressed="${!onDate && F.quick === k}">${t}</button>`).join('')}</div>
  <p class="sub" id="count" style="margin:0 0 10px">${list.length}건</p><div class="rows" id="rows">${rowsHtml(list.slice(0, shown))}</div>${list.length > shown ? '<p><button class="btn" data-do="more">더 보기</button></p>' : ''}`;
}

/* ── 인턴 전체 ── */
// 링커리어와 사람인에 열려 있는 인턴 전부. 한 줄은 [번호, 출처, 제목, 회사, 직무, 지역, 마감, 상시, 대졸, 일본]
const N = store.get('interns', { job: 'mine', q: '', region: '', when: '', only: '' });
let interns = { at: '', jobs: [], list: [] }, internSize = null, internShown = 80;
async function getInterns(size) {
  if (!size || size === internSize) return;
  internSize = size;
  try { const o = await rpc('hub_file_get', { p_owner: 'interns', p_name: 'list.json' }); interns = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(o.data), c => c.charCodeAt(0)))); draw(); } catch { internSize = null; }
}
const openInterns = () => interns.list.filter(x => !x[6] || left(x[6]) >= 0);
const mineInterns = () => S.items.filter(i => i.type === '💼 인턴·채용' && alive(i) && i.fit !== '하');
const internUrl = x => x[1] === 'L' ? `https://linkareer.com/activity/${x[0]}` : `https://www.saramin.co.kr/zf_user/jobs/relay/view?rec_idx=${x[0]}`;
const hit = t => { const s = t.toLowerCase(); return N.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => s.includes(w)); };
const inWeek = d => N.when === 'week' ? d && left(d) <= 7 : N.when === 'open' ? !d : true;
const internHit = x => hit(`${x[2]} ${x[3]} ${x[5]}`) && (!N.region || x[5].includes(N.region)) && inWeek(x[6]) && (N.only === 'any' ? !x[8] : N.only === 'jp' ? x[9] : true);
const mineHit = i => hit(`${i.name} ${i.host || ''} ${i.judge || ''}`) && (!N.region || (i.judge || '').includes(N.region)) && inWeek(i.deadline) && (N.only === 'jp' ? /일본/.test(i.name) : true);
const REGION = ['서울', '경기', '인천', '충청', '대전', '세종', '부산', '대구', '전국'];
const regionOf = x => /충북|충남/.test(x[5]) ? x[5] + ' 충청' : x[5];
function internList() {
  if (N.job === 'mine') {
    const list = mineInterns().filter(mineHit).sort((a, b) => ({ 상: 0, 중: 1 }[a.fit] ?? 2) - ({ 상: 0, 중: 1 }[b.fit] ?? 2) || ((a.deadline || '9') < (b.deadline || '9') ? -1 : 1));
    return { n: list.length, html: list.map(i => `<button class="row ${open === i.id ? 'on' : ''}" data-item="${i.id}">${i.deadline ? dd(i.deadline) : `<span class="dd none">${i.status === '상시' ? '상시' : '채용 시'}</span>`}<span><span class="t">${esc(i.name)}</span><span class="m">${esc([i.host, i.reward].filter(Boolean).join(', '))}</span></span><span class="won">${esc((i.judge || '').replace(/^직무:\s*/, ''))}</span><span class="p">${i.fit === '상' ? '<span class="tag">잘 맞음</span>' : ''}</span></button>`).join('') };
  }
  const have = new Set(S.items.map(i => i.url)), all = openInterns().filter(x => (N.job === '' || x[4] === Number(N.job)) && internHit([...x.slice(0, 5), regionOf(x), ...x.slice(6)])).sort((a, b) => (a[6] || '9') < (b[6] || '9') ? -1 : (a[6] || '9') > (b[6] || '9') ? 1 : 0);
  return { n: all.length, html: all.slice(0, internShown).map(x => `<div class="row posting">${x[6] ? dd(x[6]) : `<span class="dd none">${x[7] || '채용 시'}</span>`}<span><a class="t" href="${internUrl(x)}" target="_blank" rel="noopener noreferrer">${esc(x[2])}</a><span class="m">${esc([x[3], x[5]].filter(Boolean).join(', '))}</span></span><span class="tags">${N.job === '' ? `<span class="tag dim">${esc(interns.jobs[x[4]])}</span>` : ''}${x[8] ? '<span class="tag dim">대졸 조건</span>' : ''}</span><span class="p">${have.has(internUrl(x)) ? '<span class="sub">담음</span>' : `<button class="btn" data-keep="${x[0]}">담기</button>`}</span></div>`).join('') + (all.length > internShown ? '<p class="more"><button class="btn" data-do="moreinterns">더 보기</button></p>' : '') };
}
const NONE = '<p class="empty" style="padding:28px 16px">조건에 맞는 인턴이 없어요. 필터를 하나 풀어 보세요.</p>';
function internsPage() {
  const r = internList(), all = openInterns(), cnt = {}; all.forEach(x => { cnt[x[4]] = (cnt[x[4]] || 0) + 1; });
  const sel = (k, name, o) => `<select data-n="${k}" aria-label="${name}"><option value="">${name}</option>${o.map(([v, t]) => `<option value="${v}" ${N[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  const chip = (v, t, n) => `<button class="chip" data-jobkind="${v}" aria-pressed="${N.job === String(v)}">${esc(t)} <span class="num">${n}</span></button>`;
  return `<div class="head"><h1>인턴</h1>${interns.at ? `<span class="sub">링커리어와 사람인, ${md(interns.at)} 기준</span>` : ''}</div>
  <div class="chips kinds">${chip('mine', '나한테 맞는 것', mineInterns().length)}${chip('', '전체', all.length)}${interns.jobs.map((t, i) => cnt[i] ? chip(i, t, cnt[i]) : '').join('')}</div>
  <div class="filters four"><input type="search" id="q" data-n="q" placeholder="공고, 회사로 찾기" aria-label="찾기" value="${esc(N.q)}">${sel('region', '지역', REGION.map(x => [x, x]))}${sel('when', '마감', [['week', '일주일 안'], ['open', '상시, 채용 시']])}${sel('only', '조건', [['any', '대졸 조건 빼기'], ['jp', '일본 관련']])}</div>
  <p class="sub" id="count" style="margin:12px 0 10px">${r.n}건</p><div class="rows" id="rows">${r.html || (internSize && !interns.at ? '<p class="empty" style="padding:28px 16px">불러오는 중</p>' : NONE)}</div>`;
}
const FIELD_OF = ['스포츠·축구·경마', 'AI·SW', 'AI·SW', '데이터·금융', 'AI·SW', '영상·콘텐츠·디자인', '영상·콘텐츠·디자인', '영상·콘텐츠·디자인', '영상·콘텐츠·디자인'];
const keepIntern = attempt(async id => {
  const x = interns.list.find(v => v[0] === id), job = interns.jobs[x[4]];
  open = await rpc('hub_add', { p_data: { name: x[2], host: x[3], url: internUrl(x), type: '💼 인턴·채용', field: FIELD_OF[x[4]] || (x[4] === 12 ? '데이터·금융' : '일반·기타'), status: x[7] ? '상시' : '접수중', judge: `직무: ${job}.${x[5] ? ` ${x[5]}.` : ''}${x[8] ? ' 대졸 이상 조건이라 재학생이 되는지 먼저 확인.' : ''}`, ...(x[6] && { deadline: x[6] }) } });
  await load(); toast('공고에 담았어요');
});

/* ── 달력 ── */
function calendar() {
  month = month || iso(new Date()).slice(0, 7);
  const [y, m] = month.split('-').map(Number), first = new Date(y, m - 1, 1), start = new Date(y, m - 1, 1 - first.getDay()), now = iso(new Date());
  const map = {};
  for (const i of S.items) {
    if (i.hide) continue;
    const add = (on, t) => { if (on) (map[on.slice(0, 10)] ||= []).push([i, t]); };
    if (i.applied) { add(i.submitBy, '제출'); add(i.finalOn, '본선'); add(i.resultOn, '발표'); } else if (alive(i) && i.fit !== '하') add(i.deadline, '');
  }
  const weeks = Math.ceil((first.getDay() + new Date(y, m, 0).getDate()) / 7);
  const cells = [...Array(weeks * 7)].map((_, k) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k), key = iso(d), list = (map[key] || []).sort((a, b) => (b[0].applied ? 1 : 0) - (a[0].applied ? 1 : 0) || score(b[0]) - score(a[0]));
    return `<div class="c ${d.getMonth() !== m - 1 ? 'out' : ''} ${key === now ? 'today' : ''}" ${list.length ? `data-date="${key}"` : ''}><span class="n">${d.getDate()}</span>${list.slice(0, 3).map(([i, t]) => `<button data-item="${i.id}" class="${i.applied ? 'mine' : ''}" title="${esc(i.name)}">${t ? t + ' ' : ''}${esc(short(i.name))}</button>`).join('')}${list.length > 3 ? `<button data-date="${key}">${list.length - 3}개 더</button>` : ''}</div>`;
  });
  return `<div class="head"><h1 class="num">${y}년 ${m}월</h1><div class="btns"><button class="btn" data-month="-1">이전 달</button><button class="btn" data-month="0">이번 달</button><button class="btn" data-month="1">다음 달</button></div></div><p class="sub" style="margin-top:-10px">초록색은 내가 낸 것의 제출, 본선, 발표 날짜.</p><div class="cal">${'일월화수목금토'.split('').map(w => `<div class="h">${w}</div>`).join('')}${cells.join('')}</div>`;
}

/* ── 내 기록 ── */
const notionUrl = id => 'https://www.notion.so/' + id.replaceAll('-', '');
const isImg = n => /\.(jpe?g|png|webp|gif)$/i.test(n);
function line(i) {
  const s = [i.star_s, i.star_t, i.star_a, i.star_r].filter(Boolean).join(' ');
  return `${i.name}${i.host ? ` (${i.host})` : ''}${span(i) ? `, ${span(i)}` : ''}. ${s || i.record || ''}`.trim();
}
function records() {
  const list = S.items.filter(i => isRecord(i) && !i.hide), kids = {}, top = [];
  for (const i of list) (i.parent && byId(i.parent) ? kids[i.parent] ||= [] : top).push(i);
  const when = i => (i.period || i.submitBy || i.deadline || i.finalOn || '').slice(0, 10);
  const years = {};
  for (const i of top.sort((a, b) => when(b) < when(a) ? -1 : 1)) (years[when(i).slice(0, 4) || '날짜 없음'] ||= []).push(i);
  const photos = list.flatMap(i => (i.files || []).filter(isImg).slice(0, 1).map(f => [i, f])).sort((a, b) => (b[0].files.length - a[0].files.length) || (when(b[0]) < when(a[0]) ? -1 : 1)).filter(([i], k, all) => all.findIndex(([o]) => (o.parent || o.id) === (i.parent || i.id)) === k).slice(0, 4);
  const got = S.certs.filter(c => !c.result || c.result === '합격·취득').filter(c => c.name);
  const awards = list.filter(i => i.result === '최종 합격·수상').length;
  return `<div class="head"><div><h1>내 기록</h1><div class="sub">활동 ${top.length}개, 수상 ${awards}개, 자격증 ${got.length}개</div></div><div class="btns"><button class="btn" data-do="copyall">전체를 글로 복사</button><button class="btn go" data-do="addrec">기록 추가</button></div></div>
  ${photos.length ? `<div class="photo" style="--n:${photos.length - 1}">${photos.map(([i, f]) => `<button data-item="${i.id}"><img data-pic="${ref(i.id, f)}" alt=""><span>${esc(i.name)}</span></button>`).join('')}</div>` : ''}
  ${Object.keys(years).sort((a, b) => (a === '날짜 없음') - (b === '날짜 없음') || b.localeCompare(a)).map(y => `<section class="year"><h2 class="num">${y === '날짜 없음' ? '<span style="font-size:17px">날짜 없음</span>' : y}</h2><div class="rows">${years[y].map(i => `<button class="rec" data-item="${i.id}"><span class="sub num">${esc(span(i) || (when(i) ? md(when(i)) : ''))}</span><span><span class="t">${esc(i.name)}</span>${(kids[i.id] || []).map(k => `<span class="aw">${esc(k.name)}</span>`).join('')}<span class="m">${esc(i.star_a || i.record || i.host || '')}</span></span><span class="tag ${i.result === '탈락' ? 'dim' : ''}">${esc(label(i.result) || '낸 것')}</span></button>`).join('')}</div></section>`).join('')}
  <h2 style="margin-top:34px">자격증</h2><div class="certs">${got.map(c => `<div><b>${esc(c.name)}</b><div class="sub">${esc([c.org, c.date && c.date.slice(0, 10).replaceAll('-', '.')].filter(Boolean).join(', '))}</div>${c.no ? `<div class="sub">${esc(c.no)}</div>` : ''}${(c.files || []).map(f => `<button class="link" data-open="${ref(c.id, f)}">${esc(f)}</button>`).join('<br>')}<label class="drop" data-drop="${c.id}">증빙 넣기<input type="file"></label></div>`).join('')}</div>`;
}

/* ── Claude 작업 ── */
function mdHtml(src) {
  const inline = t => esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  const out = []; let list = [], p = [];
  const end = () => { if (p.length) out.push(`<p>${p.map(inline).join('<br>')}</p>`); if (list.length) out.push(`<ul>${list.map(x => `<li>${inline(x)}</li>`).join('')}</ul>`); p = []; list = []; };
  const lines = src.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]; let m;
    if (!l.trim()) end();
    else if ((m = l.match(/^(#{1,4})\s+(.*)/))) { end(); const h = Math.min(m[1].length, 3); out.push(`<h${h}>${inline(m[2])}</h${h}>`); }
    else if (/^\s*\|/.test(l)) { end(); const t = []; while (/^\s*\|/.test(lines[i] || '')) t.push(lines[i++]); i--; out.push(`<table>${t.filter(x => !/^\s*\|?\s*:?-{2,}/.test(x)).map((x, r) => `<tr>${x.trim().replace(/^\||\|$/g, '').split('|').map(c => `<t${r ? 'd' : 'h'}>${inline(c.trim())}</t${r ? 'd' : 'h'}>`).join('')}</tr>`).join('')}</table>`); }
    else if (/^\s*([-*_])\1{2,}\s*$/.test(l)) end();
    else if ((m = l.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)/))) { if (p.length) end(); list.push(m[1].replace(/^\[[ xX]\]\s*/, '')); }
    else { if (list.length) end(); p.push(l.replace(/^>\s?/, '')); }
  }
  end();
  return out.join('');
}
const STATE = { wait: '순서를 기다리는 중', run: '준비하는 중', done: '다 됐어요', fail: '멈췄어요', stop: '내가 멈춤', stopping: '멈추는 중' }, LEVEL = { 1: '분석만', 2: '초안까지', 3: '제출 파일까지' };
function jobs() {
  if (!S.jobs.length) return `<h1>Claude 작업</h1><div class="card" style="margin-top:20px;max-width:640px"><p style="margin:0 0 14px">공고를 열고 <b>자료 준비 시키기</b>를 누르면, 내 컴퓨터의 Claude Code가 공고 원문을 읽고 초안과 파일을 만들어 여기에 놓아요.</p><a class="btn go" href="#board">공고 보러 가기</a></div>`;
  const j = S.jobs.find(x => x.id === jobOpen) || S.jobs[0], i = byId(j.item), st = j.status || {}, busy = BUSY.includes(j.state);
  jobOpen = j.id;
  const files = j.files.filter(f => !(/\.md$/.test(f.name) && j.files.some(o => o.name === f.name.replace(/\.md$/, '.html'))));
  const read = files.filter(f => /\.(md|html|pdf|txt)$/.test(f.name) && !(f.name.endsWith('.pdf') && files.some(o => o.name === f.name.replace(/\.pdf$/, '.html'))));
  if (!read.some(f => f.name === fileOpen)) fileOpen = read[0]?.name || null;
  const have = f => files.filter(o => o.name.replace(/\.\w+$/, '') === f.replace(/\.\w+$/, ''));
  const arr = v => Array.isArray(v) ? v : v ? [v] : [];
  return `<h1 style="margin-bottom:20px">Claude 작업</h1><div class="jobs"><div class="rows">${S.jobs.map(x => `<button class="job ${x === j ? 'on' : ''}" data-job="${x.id}"><b style="display:block;line-height:1.4">${esc(byId(x.item)?.name || '사라진 공고')}</b><span class="sub">${STATE[x.state]}, ${LEVEL[x.level]}</span></button>`).join('')}</div>
  <section class="card"><div class="sub">${STATE[j.state]}, ${LEVEL[j.level]}${i?.deadline && !i.applied ? `, 마감 ${md(i.deadline)}` : ''}</div><h2 style="font-size:22px;line-height:1.35;margin:4px 0 10px">${esc(i?.name || '사라진 공고')}</h2>
  ${st.headline ? `<p style="margin:0 0 12px">${esc(st.headline)}</p>` : ''}
  ${j.state === 'done' ? `<p style="margin:0 0 12px"><span class="tag ${/금지|보조/.test(st.ai || '') ? 'hot' : ''}">AI 사용 ${esc(st.ai || '미확인')}</span> <span class="tag ${/불가|확인/.test(st.eligible || '') ? 'hot' : ''}">자격 ${esc(st.eligible || '미확인')}</span></p>` : ''}
  ${j.error ? `<p class="note" style="background:var(--hot-soft)">${esc(j.error)}</p>` : ''}
  <div class="btns">${busy ? '<button class="btn" data-do="stop">멈추기</button>' : '<button class="btn go" data-do="again">고쳐서 다시 시키기</button>'}${i ? `<button class="btn" data-item="${i.id}">공고 정보</button>` : ''}</div>
  ${busy && !agentOn() ? '<p class="note" style="margin-top:14px">작업 컴퓨터가 꺼져 있어요. 바탕 화면의 contest-hub 폴더에서 start.bat을 켜면 바로 시작해요.</p>' : ''}${busy && agentOn() ? '<div class="bar"></div>' : ''}${busy ? `<ol class="log">${j.log.slice(-40).map(l => `<li><time>${new Date(l.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}</time><span>${esc(l.t)}</span></li>`).join('') || '<li>곧 시작해요</li>'}</ol>` : ''}
  ${!busy && (arr(st.todo).length || arr(st.ask).length) ? `<div class="two" style="margin-top:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">${[['내가 할 일', arr(st.todo)], ['Claude가 묻는 것', arr(st.ask)]].filter(x => x[1].length).map(([t, a]) => `<div><h3 style="margin-top:0">${t}</h3><ul style="margin:0;padding-inline-start:20px">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div>` : ''}
  ${read.length ? `<div class="tabs" role="tablist">${read.map(f => `<button role="tab" aria-selected="${f.name === fileOpen}" data-file="${esc(f.name)}">${esc(f.name.replace(/\.\w+$/, '').replaceAll('_', ' '))}</button>`).join('')}</div>
  <div class="btns" style="margin-top:14px">${have(fileOpen).map(f => `<button class="btn" data-save="${ref('job:' + j.id, f.name)}">${{ docx: '워드', pdf: 'PDF', md: '글 파일', html: 'HTML', txt: '글 파일' }[f.name.split('.').pop()] || '파일'} 받기</button>`).join('')}${/\.(md|txt)$/.test(fileOpen) ? '<button class="btn" data-do="copyfile">글 복사</button>' : ''}</div><div class="view" id="view"></div>` : ''}
  </section></div>`;
}
let viewText = '';
const FRAME = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">';
const showFile = attempt(async () => {
  const j = S.jobs.find(x => x.id === jobOpen), want = fileOpen;
  if (!j || !want || !$('#view')) return;
  const blob = await getFile('job:' + j.id, want), box = $('#view');
  if (want !== fileOpen || !box) return;
  if (want.endsWith('.pdf')) { box.innerHTML = '<iframe title="미리보기"></iframe>'; box.firstChild.src = URL.createObjectURL(blob); return; }
  const text = await blob.text();
  // 만들어진 HTML은 로그인 정보에 닿지 못하게 격리해서 보여 줍니다.
  if (want.endsWith('.html')) { box.innerHTML = '<iframe sandbox title="미리보기"></iframe>'; box.firstChild.srcdoc = FRAME + text; return; }
  viewText = text; box.innerHTML = `<div class="md">${mdHtml(text)}</div>`;
});

/* ── 지원금, 설정 ── */
let benefitCat = '';
const CAN = { '바로 가능': 0, '조건 확인': 1, '해당 안 됨': 3 };
const sortBenefits = l => l.sort((a, b) => (b.rec ? 1 : 0) - (a.rec ? 1 : 0) || (CAN[a.can] ?? 2) - (CAN[b.can] ?? 2));
const benefitRow = b => `<details class="ben"><summary><span class="t">${esc(b.name)}</span> <span class="tag ${b.can === '바로 가능' ? '' : 'dim'}">${esc(b.can || '')}</span><div class="sub">${esc(b.reward || '')}</div></summary><dl>${[['제공', b.org], ['자격', b.eligibility], ['신청', b.apply], ['먼저', b.first], ['주의', b.note]].filter(x => x[1]).map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${/^https?:/.test(b.url || '') ? `<p><a class="btn" href="${esc(b.url)}" target="_blank" rel="noopener noreferrer">사이트 열기</a></p>` : ''}</details>`;
function benefits() {
  if (!S.benefits.length) return `<h1>지원금</h1><p class="empty">아직 옮겨 온 지원금이 없어요.</p>`;
  const cats = [...new Set(S.benefits.map(b => b.cat).filter(Boolean))];
  return `<h1>지원금</h1><div class="chips"><button class="chip" data-cat="" aria-pressed="${!benefitCat}">전체</button>${cats.map(c => `<button class="chip" data-cat="${esc(c)}" aria-pressed="${benefitCat === c}">${esc(label(c))}</button>`).join('')}</div>
  <div class="rows">${sortBenefits(S.benefits.filter(b => !benefitCat || b.cat === benefitCat)).map(benefitRow).join('')}</div>`;
}
function settings() {
  const waiting = [...rows.items.values()].filter(i => i.wait).length, at = S.settings.synced && new Date(S.settings.synced);
  return `<h1 style="margin-bottom:20px">설정</h1><div class="stack sets">
  ${S.devices.some(d => d.approved) ? `<section class="card"><h2>연결된 컴퓨터</h2>${S.devices.filter(d => d.approved).map(d => `<div class="dev"><b>${esc(d.name)}</b><button class="btn" data-dev="${d.id}">연결 끊기</button></div>`).join('')}<p class="sub" style="margin:12px 0 0">자료 준비를 Claude 앱에서 하게 되어 이제 필요 없어요. 끊어도 됩니다.</p></section>` : ''}
  <section class="card"><h2>노션</h2><p style="margin:0">매일 밤 자동 업데이트가 새 공고를 여기로 가져오고, 여기서 바꾼 내용을 노션에 넣어요.${at ? ` 마지막으로 맞춘 때는 ${at.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}${waiting ? ` 다음에 노션으로 갈 변경이 ${waiting}건 있어요.` : ''}</p></section>
  <section class="card"><h2>이름</h2><input type="text" id="name" maxlength="20" aria-label="이름" value="${esc(S.settings.name)}"><p class="sub" style="margin:8px 0 0">왼쪽 위와 브라우저 탭에 나와요.</p></section>
  <section class="card"><h2>Claude</h2><h3 style="margin-top:0">Claude가 참고하는 내 정보</h3><p class="sub" style="margin:0 0 8px">초안을 쓸 때 이 내용만 사실로 씁니다. 틀린 게 있으면 고쳐 주세요.</p><textarea id="me" style="min-height:300px" aria-label="내 정보">${esc(S.settings.me)}</textarea><p style="margin:10px 0 0"><button class="btn go" data-do="saveme">저장</button></p></section>
  <section class="card"><h2>전용 링크</h2><p style="margin:0 0 12px">폰이나 노트북에서 이 링크를 한 번 열면 다음부터 바로 들어와져요. 링크가 있는 사람은 누구나 보고 고칠 수 있으니 남에게 보내지 마세요.</p><div class="btns"><button class="btn go" data-do="copylink">링크 복사</button><button class="btn" data-do="newlink">링크 새로 만들기</button><button class="btn" data-do="forget">이 기기에서 지우기</button></div></section></div>`;
}

/* ── 상세 ── */
const RESULTS = ['📝 신청 완료', '결과 대기', '서류 합격', '✅ 합격·참가 확정', '🛠 준비 중', '📤 제출 완료', '🎤 본선 진출', '🟣 활동·수강 중', '최종 합격·수상', '수료·완료', '탈락'];
function panel() {
  const box = $('#panel'), i = open && byId(open);
  document.body.classList.toggle('open', !!i);
  box.hidden = !i;
  if (!i) return;
  const n = nextDate(i), rec = isRecord(i), j = lastJob(i.id), kids = S.items.filter(k => k.parent === i.id), up = i.parent && byId(i.parent);
  const facts = [['신청기간', i.applyPeriod], ['마감', i.deadline && md(i.deadline)], ['제출 마감', i.submitBy && md(i.submitBy)], ['제출 방법', i.submitNote], ['상금, 혜택', i.reward || i.prizeText], ['참여 인원', i.people], ['자격', i.eligibility], ['제출물', i.deliver], ['참가 형태', label(i.mode)], ['준비 시간', label(i.prep)], ['적합도', i.fit], ['본선', [i.finalOn && md(i.finalOn), label(i.finalMode), i.finalPlace].filter(Boolean).join(', ')], ['결과 발표', i.resultOn && md(i.resultOn)], ['AI 조항', i.aiRule], ['경쟁', [i.comp, i.compWhy].filter(Boolean).join('. ')], ['활동 기간', span(i)], ['주최', i.host]].filter(x => x[1]);
  const web = u => /^https?:/i.test(u || '');
  const files = `<div class="thumbs">${(i.files || []).map(f => `<button data-open="${ref(i.id, f)}">${isImg(f) ? `<img data-pic="${ref(i.id, f)}" alt="">` : `<i>${esc(f.split('.').pop().toUpperCase())}</i>`}${esc(f)}</button>`).join('')}${!(i.files || []).length ? (i.nfiles || []).map(f => `<a href="${notionUrl(i.id)}" target="_blank" rel="noopener noreferrer"><i>노션에 있음</i>${esc(f)}</a>`).join('') : ''}</div><label class="drop" data-drop="${i.id}">상장, 수료증, 결과물을 끌어다 놓거나 눌러서 넣기<input type="file" multiple></label>`;
  const recordForm = `<h3>기록</h3><label class="f">결과<select data-e="result"><option value="">고르기</option>${RESULTS.map(r => `<option value="${esc(r)}" ${i.result === r ? 'selected' : ''}>${esc(label(r))}</option>`).join('')}</select></label><label class="f">무엇을 했고 어떤 결과였는지<textarea data-e="record">${esc(i.record)}</textarea></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><label class="f">시작<input type="date" data-e="period" value="${(i.period || '').slice(0, 10)}"></label><label class="f">끝<input type="date" data-e="periodEnd" value="${(i.periodEnd || '').slice(0, 10)}"></label></div>
  <details ${i.star_s || i.star_a ? 'open' : ''}><summary>자소서용으로 나눠 적기</summary>${[['star_s', '상황'], ['star_t', '맡은 일'], ['star_a', '내가 한 것'], ['star_r', '결과와 배운 점']].map(([k, t]) => `<label class="f">${t}<textarea data-e="${k}" style="min-height:62px">${esc(i[k])}</textarea></label>`).join('')}<p style="margin:10px 0 0"><button class="btn" data-do="copyrec">글로 복사</button></p></details><h3>증빙</h3>${files}`;
  box.innerHTML = `<div class="top"><span>${n || !rec ? dd(n && n.on) : ''} <span class="sub">${n ? n.what : ''}</span></span><button class="x" data-do="close" aria-label="닫기">×</button></div>
  <div class="sub">${esc([label(i.type), label(i.field)].filter(Boolean).join(', '))}</div><h2>${esc(i.name)}</h2>${i.host ? `<div class="sub">${esc(i.host)}</div>` : ''}
  <div class="btns">${rec ? '' : `<button class="btn go" data-do="prepare">${i.jobAt ? 'Claude에 다시 맡기기' : '제출 직전까지 준비'}</button>`}${j ? `<button class="btn" data-job="${j.id}">예전 자료 보기</button>` : ''}${web(i.url) ? `<a class="btn" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">공고 열기</a>` : ''}${web(i.output) ? `<a class="btn" href="${esc(i.output)}" target="_blank" rel="noopener noreferrer">결과물</a>` : ''}</div>
  <div class="btns" style="margin-top:-6px"><button class="btn" data-do="applied" aria-pressed="${!!i.applied}">${i.applied ? '냈음' : '냈어요'}</button>${rec ? '' : `<button class="btn" data-do="pin" aria-pressed="${!!i.pin}">먼저 볼 것</button><button class="btn" data-do="hide">${i.hide ? '다시 보이기' : '관심 없음'}</button>`}${i.local ? '<button class="btn" data-do="delete">지우기</button>' : ''}</div>
  ${i.jobAt && !rec ? `<div class="note"><b>${esc(i.jobState || 'Claude에 맡김')}</b> <span class="sub">${md(i.jobAt)}</span><br>${esc(i.jobLine || '열린 Claude 대화에서 보내기를 누르면 시작해요.')}${i.jobState ? '' : ` 앱이 안 열렸으면 <a href="${esc(ASK + encodeURIComponent(askText(i)))}" target="_blank" rel="noopener noreferrer">브라우저에서 열기</a>`}</div>` : ''}
  ${up ? `<p class="sub">받은 곳: <a href="#" data-item="${up.id}">${esc(up.name)}</a></p>` : ''}${kids.length ? `<p>${kids.map(k => `<button class="btn" data-item="${k.id}">${esc(k.name)}</button>`).join(' ')}</p>` : ''}
  ${rec ? recordForm + (facts.length ? `<details><summary>공고 정보</summary><dl style="margin-top:12px">${facts.map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>` : '') : `${i.judge ? `<div class="note" style="margin:16px 0">${esc(i.judge)}</div>` : ''}${i.why ? `<div class="note" style="margin:16px 0">${esc(i.why)}</div>` : ''}<dl>${facts.map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join('')}</dl><details><summary>메모와 파일</summary><label class="f">메모<textarea data-e="record">${esc(i.record)}</textarea></label><h3>파일</h3>${files}</details>`}
  ${i.local ? '' : `<p class="sub"><a href="${notionUrl(i.id)}" target="_blank" rel="noopener noreferrer">노션에서 열기</a></p>`}`;
}

/* ── 창 ── */
const dialog = $('#dialog');
function ask(html, onSubmit) { dialog.innerHTML = `<form method="dialog">${html}</form>`; dialog.showModal(); $('form', dialog).onsubmit = async e => { if (e.submitter?.value === 'x') return; e.preventDefault(); try { await onSubmit(new FormData(e.target)); dialog.close(); } catch (err) { toast(err.message); } }; }
const foot = t => `<div class="btns" style="justify-content:flex-end;margin-top:20px"><button class="btn" value="x" formnovalidate>취소</button><button class="btn go" value="ok">${t}</button></div>`;
const levels = v => `<fieldset class="lv">${[[1, '분석만', '자격, 배점, 지난 수상작, 할 일'], [2, '초안까지', '분석하고 제출물 초안까지'], [3, '제출 파일까지', '바로 다듬어 낼 수 있는 워드, PDF까지. 제일 오래 걸려요']].map(([k, t, d]) => `<label><input type="radio" name="level" value="${k}" ${k === v ? 'checked' : ''}><b>${t}</b><span>${d}</span></label>`).join('')}</fieldset>`;
// Claude 앱에 할 일이 채워진 새 대화를 엽니다. 윈도우가 긴 주소를 자르므로 글은 짧게 유지합니다.
const ASK = 'https://claude.ai/new?q=', phone = /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);
const askText = i => [`${i.name.slice(0, 45)} 제출 준비`, '제출 버튼만 남기고 끝까지 준비해 줘. 파일 만들고 신청 칸 채우고 첨부까지. 제출은 내가 눌러.', /^https?:/i.test(i.url || '') && i.url.length < 200 ? `공고 ${i.url}` : '', i.local ? `허브 ${i.id}` : `노션 ${notionUrl(i.id)}`].filter(Boolean).join('\n');
function prepare(i) {
  const q = encodeURIComponent(askText(i));
  if (phone) window.open(ASK + q, '_blank', 'noopener'); else location.href = 'claude://claude.ai/new?q=' + q;
  change(i.id, { jobAt: iso(new Date()), jobState: '', jobLine: '' }, 'Claude에서 보내기를 누르면 시작해요');
}
function again(j) {
  ask(`<h2>고쳐서 다시 시키기</h2><label class="f" style="margin-top:0">무엇을 바꿀지, 물어본 것의 답<textarea name="note" required style="min-height:130px" autofocus></textarea></label><h3>어디까지</h3>${levels(j.level)}${foot('다시 시키기')}`, async f => { await rpc('hub_job', { p_item: j.item, p_level: Number(f.get('level')), p_note: f.get('note'), p_id: j.id }); await load(); });
}
function add(record) {
  const types = uniq('type'), opt = (a, v) => a.map(x => `<option value="${esc(x)}" ${x === v ? 'selected' : ''}>${esc(label(x))}</option>`).join('');
  ask(`<h2>${record ? '기록 추가' : '공고 직접 추가'}</h2><label class="f">이름<input type="text" name="name" required autofocus></label><label class="f">유형<select name="type">${opt(types, types[0])}</select></label>${record ? `<label class="f">결과<select name="result">${opt(RESULTS, '수료·완료')}</select></label><div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><label class="f">시작<input type="date" name="period"></label><label class="f">끝<input type="date" name="periodEnd"></label></div><label class="f">주최<input type="text" name="host"></label><label class="f">무엇을 했고 어떤 결과였는지<textarea name="record"></textarea></label>` : `<label class="f">링크<input type="text" name="url" inputmode="url"></label><label class="f">신청 마감<input type="date" name="deadline"></label><label class="f">상금, 혜택<input type="text" name="reward"></label>`}${foot('추가')}`, async f => {
    const o = Object.fromEntries([...f].filter(x => x[1]));
    if (o.url && !/^https?:\/\//.test(o.url)) o.url = 'https://' + o.url;
    if (record) o.applied = true; else o.status = '접수중';
    open = await rpc('hub_add', { p_data: o }); await load(); toast('추가했어요');
  });
}

/* ── 그리기와 동작 ── */
function draw() {
  if (document.body.classList.contains('gate')) return;
  const act = document.activeElement, keep = act && act.id === 'q' ? act.selectionStart : null, scroll = $('.log')?.scrollTop;
  nav();
  const editing = act && act.closest('#panel') && /TEXTAREA|INPUT|SELECT/.test(act.tagName);
  const settingsEdit = page() === 'settings' && act && act.closest('main') && /TEXTAREA|INPUT/.test(act.tagName);
  if (!settingsEdit) $('#main').innerHTML = { home, board, cash: cashPage, interns: internsPage, calendar, records, jobs, benefits, settings }[page()]();
  if (!editing) { const y = $('#panel').scrollTop; panel(); $('#panel').scrollTop = y; }
  if (keep !== null && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(keep, keep); }
  hydrate();
  if (page() === 'jobs') { showFile(); const log = $('.log'); if (log) log.scrollTop = scroll === undefined ? log.scrollHeight : log.scrollHeight; }
}
const copy = attempt(async t => { await navigator.clipboard.writeText(t); toast('복사했어요'); });
const upload = attempt(async (owner, files) => {
  for (const f of files) {
    if (f.size > 10e6) throw new Error(`${f.name}은 10MB가 넘어서 못 넣어요`);
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
    fileCache.delete(owner + '|' + f.name);
    await rpc('hub_file_put', { p_owner: owner, p_name: f.name, p_mime: f.type, p_size: f.size, p_data: data });
  }
  await load(); toast('넣었어요');
});
const ACT = {
  close() { open = null; draw(); }, add: () => add(false), addrec: () => add(true), more() { shown += 100; draw(); }, morecon() { conShown += 120; draw(); }, morecash() { cashShown += 60; draw(); }, moreinterns() { internShown += 150; draw(); },
  alldates() { onDate = null; draw(); },
  speak, retry: () => enter(), 
  async copylink() { try { await navigator.clipboard.writeText(myLink()); toast('복사했어요'); } catch { ask(`<h2>전용 링크</h2><textarea readonly style="min-height:90px">${esc(myLink())}</textarea>${foot('닫기')}`, () => {}); } },
  newlink() { ask(`<h2>링크 새로 만들기</h2><p>예전 링크는 바로 막혀요. 다른 기기에서는 새 링크로 다시 열어야 해요.</p>${foot('새로 만들기')}`, async () => { key = await rpc('hub_link_new'); store.set('mylink', key); toast('새로 만들었어요. 링크를 복사해 두세요'); }); },
  forget() { ask(`<h2>이 기기에서 지우기</h2><p>다시 들어오려면 전용 링크가 필요해요. 링크를 먼저 복사해 두세요.</p>${foot('지우기')}`, () => { key = null; store.set('mylink', null); location.hash = ''; location.reload(); }); },
  prepare: () => prepare(byId(open)), again: () => again(S.jobs.find(j => j.id === jobOpen)),
  stop: attempt(async () => { await rpc('hub_job_stop', { p_id: jobOpen }); await load(); }),
  applied() { const i = byId(open), on = !i.applied; change(i.id, on ? { applied: true, appliedOn: iso(new Date()), result: i.result || '📤 제출 완료' } : { applied: false, appliedOn: '', result: '' }, on ? '낸 것으로 옮겼어요' : '공고로 되돌렸어요'); },
  pin() { const i = byId(open); change(i.id, { pin: !i.pin }); },
  hide() { const i = byId(open), on = !i.hide, id = i.id; if (on) open = null; change(id, { hide: on }, on ? '숨겼어요. 지난 것, 숨긴 것에 있어요' : '다시 보여요'); },
  delete: attempt(async () => { await rpc('hub_delete', { p_id: open }); rows.items.delete(open); open = null; await load(); }),
  copyrec: () => copy(line(byId(open))), copyfile: () => copy(viewText),
  copyall: () => copy([...S.items.filter(i => isRecord(i) && !i.hide && i.result !== '탈락').sort((a, b) => (a.period || '9') < (b.period || '9') ? -1 : 1).map(i => '- ' + line(i)), ...S.certs.filter(c => !c.result || c.result === '합격·취득').map(c => `- ${c.name}${c.date ? ', ' + c.date.slice(0, 10).replaceAll('-', '.') : ''}`)].join('\n')),
  saveme: attempt(async () => { await rpc('hub_meta', { p_key: 'me', p_value: $('#me').value }); $('#me').blur(); await load(); toast('저장했어요'); }),
};
document.addEventListener('click', e => {
  const t = e.target.closest('[data-do],[data-item],[data-job],[data-quick],[data-month],[data-date],[data-file],[data-cat],[data-open],[data-save],[data-dev],[data-keep],[data-jobkind],[data-cash],[data-tab],[data-buck],[data-con]');
  if (!t) return;
  const d = t.dataset;
  if (t.tagName === 'A' && (d.item || d.job)) e.preventDefault();
  if (d.open) openFile(...JSON.parse(d.open)); else if (d.save) openFile(...JSON.parse(d.save), true);
  else if (d.dev) attempt(async () => { await rpc('hub_device', { p_id: d.dev, p_ok: !!d.ok }); await load(); })();
  else if (d.keep) { t.disabled = true; keepIntern(d.keep); }
  else if ('jobkind' in d) { N.job = d.jobkind; internShown = 80; store.set('interns', N); draw(); $('.kinds [aria-pressed=true]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
  else if (d.do) ACT[d.do]();
  else if (d.item) { open = d.item; panel(); hydrate(); $('#panel').scrollTop = 0; $$('.row.on').forEach(r => r.classList.remove('on')); $$(`.row[data-item="${d.item}"]`).forEach(r => r.classList.add('on')); }
  else if (d.job) { jobOpen = d.job; open = null; if (page() === 'jobs') draw(); else location.hash = 'jobs'; }
  else if (d.quick) { onDate = null; F.quick = d.quick; shown = 80; store.set('filters', F); draw(); }
  else if (d.month) { const [y, m] = month.split('-').map(Number); month = d.month === '0' ? null : iso(new Date(y, m - 1 + Number(d.month), 1)).slice(0, 7); draw(); }
  else if (d.date) { onDate = d.date; if (page() === 'board') draw(); else location.hash = 'board'; }
  else if (d.file) { fileOpen = d.file; draw(); }
  else if (d.tab) { C.tab = d.tab; C.q = ''; conShown = 80; store.set('cash', C); draw(); scrollTo(0, 0); }
  else if (d.buck) keepMoney(bucks.list[+d.buck]);
  else if (d.con) keepCon(d.con);
  else if (d.cash) { C.quick = d.cash; cashShown = 60; store.set('cash', C); draw(); }
  else if ('cat' in d) { benefitCat = d.cat; draw(); }
});
document.addEventListener('input', e => {
  const nk = e.target.dataset?.n;
  if (nk) { N[nk] = e.target.value; internShown = 80; store.set('interns', N); const r = internList(); $('#rows').innerHTML = r.html || NONE; $('#count').textContent = `${r.n}건`; return; }
  if (e.target.dataset?.m) { C.q = e.target.value; conShown = 80; if (C.tab === 'con') { const l = conList(); $('#bucks').innerHTML = l.slice(0, conShown).map(conRow).join('') || EMPTY; $('#count').textContent = `${l.length}건`; } else $('#bucks').innerHTML = buckPage(C.tab); return; }
  const k = e.target.dataset?.f;
  if (!k) return;
  F[k] = e.target.value; const had = onDate; onDate = null; shown = 80; store.set('filters', F);
  const list = found(); $('#rows').innerHTML = rowsHtml(list.slice(0, shown)); $('#count').textContent = `${list.length}건`;
  if (had) draw();
});
document.addEventListener('change', e => {
  const t = e.target, drop = t.closest('[data-drop]');
  if (drop) return upload(drop.dataset.drop, [...t.files]);
  if ('csort' in t.dataset) { C.csort = t.value; store.set('cash', C); return draw(); }
  if ('cashsort' in t.dataset) { C.sort = t.value; store.set('cash', C); return draw(); }
  if (t.dataset.e) return change(t.closest('#panel') && open, { [t.dataset.e]: t.value }, '저장했어요');
  if (t.id === 'name' || t.id === 'model') attempt(async () => { await rpc('hub_meta', { p_key: t.id, p_value: t.value.trim() }); await load(); toast('저장했어요'); })();
});
for (const n of ['dragover', 'dragleave', 'drop']) document.addEventListener(n, e => {
  e.preventDefault();
  const d = e.target.closest?.('[data-drop]');
  $$('.drop.over').forEach(x => x.classList.remove('over'));
  if (d && n === 'dragover') d.classList.add('over');
  if (d && n === 'drop') upload(d.dataset.drop, [...e.dataTransfer.files]);
});
document.addEventListener('submit', e => {
  if (e.target.dataset.form !== 'key') return;
  e.preventDefault();
  const v = new FormData(e.target).get('key').trim(), k = (v.match(LINK) || v.match(/^([\w-]{24,})$/))?.[1];
  if (!k) { $('.bad').textContent = '전용 링크 전체를 붙여 넣어 주세요.'; return; }
  key = k; store.set('mylink', k); enter();
});
document.addEventListener('keydown', e => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || dialog.open || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && open) ACT.close();
  if (e.key === '/' ) { e.preventDefault(); if (!['board', 'interns', 'cash'].includes(page()) || (page() === 'cash' && !$('#q'))) location.hash = 'board'; setTimeout(() => $('#q')?.focus(), 30); }
});
addEventListener('hashchange', () => { if (takeKey()) return enter(); if (document.body.classList.contains('gate')) return; if (page() !== 'board') onDate = null; if (page() === 'jobs') open = null; draw(); scrollTo(0, 0); });

let last = 0;
setInterval(() => {
  if (!key || document.hidden || document.body.classList.contains('gate')) return;
  if (Date.now() - last < (S.jobs.some(j => BUSY.includes(j.state)) ? 3e3 : 20e3)) return;
  last = Date.now(); load(true).catch(() => {});
}, 1e3);
takeKey(); store.set('session', null);
if (key) enter(); else gate();
