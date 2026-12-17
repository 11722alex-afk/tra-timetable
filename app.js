'use strict';
{
const VERSION = '1.0.2';
const API = 'https://tdx.transportdata.tw/api/basic/v3/Rail/TRA/';
const AUTH = 'https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- 儲存 ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('tra.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tra.' + k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem('tra.' + k); } catch {} },
  keys(prefix) { const out = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('tra.' + prefix)) out.push(k.slice(4)); } } catch {} return out; }
};

/* ---------- 功能開關 ---------- */
const FEATURES = [
  { id: 'filter', name: '車種篩選', desc: '依自強、莒光、區間快、區間篩選結果' },
  { id: 'next', name: '標示下一班', desc: '今天的查詢會標出下一班車，已開走的變淡' },
  { id: 'fav', name: '常用路線', desc: '用星號存路線，一鍵查詢' },
  { id: 'stops', name: '停靠站', desc: '點班次看全部停靠站與時間' },
  { id: 'live', name: '即時誤點', desc: '今天的班次顯示準點或晚幾分（每次多用一次 API）' },
  { id: 'offline', name: '離線查看', desc: '查過的時刻存在手機，沒網路也能看' },
];
const feat = Object.assign(Object.fromEntries(FEATURES.map(f => [f.id, true])), store.get('features', {}));
const on = id => feat[id] !== false;

function applyFeatures() {
  document.querySelectorAll('[data-feature]').forEach(el => { el.hidden = !on(el.dataset.feature); });
}

/* ---------- 時間工具 ---------- */
const pad = n => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMin = t => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + m; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const durText = m => m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 時 ${pad(m % 60)} 分`;
const weekday = ds => { const [y, mo, d] = ds.split('-').map(Number); return new Date(y, mo - 1, d).getDay(); };
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const WD_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* ---------- 車種 ---------- */
// TDX TrainTypeCode：1 太魯閣、2 普悠瑪、3 自強、4 莒光、5 復興、6 區間、7 普快、10 區間快、11 自強(3000)
function trainCat(info) {
  const code = String(info.TrainTypeCode ?? '');
  const name = (info.TrainTypeName && (info.TrainTypeName.Zh_tw || info.TrainTypeName)) || '';
  let cat = 'other', label = '其他', sub = '';
  if (['1', '2', '3', '11'].includes(code) || /自強|普悠瑪|太魯閣/.test(name)) {
    cat = 'tze'; label = '自強';
    sub = code === '1' || /太魯閣/.test(name) ? '太魯閣' : code === '2' || /普悠瑪/.test(name) ? '普悠瑪' : code === '11' || /3000/.test(name) ? '3000' : '';
  } else if (code === '4' || /莒光/.test(name)) { cat = 'chu'; label = '莒光'; }
  else if (code === '10' || /區間快/.test(name)) { cat = 'fast'; label = '區間快'; }
  else if (code === '6' || /區間/.test(name)) { cat = 'local'; label = '區間'; }
  else if (code === '5' || /復興/.test(name)) { label = '復興'; }
  else if (code === '7' || /普快/.test(name)) { label = '普快'; }
  return { cat, label, sub, raw: typeof name === 'string' ? name : '' };
}
const CATS = [['all', '全部'], ['tze', '自強'], ['chu', '莒光'], ['fast', '區間快'], ['local', '區間'], ['other', '其他']];

/* ---------- TDX ---------- */
class ApiError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

async function errText(r) {
  try {
    const t = await r.text();
    try { const j = JSON.parse(t); return String(j.error_description || j.error || j.Message || j.message || t).slice(0, 200); }
    catch { return t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200); }
  } catch { return ''; }
}

async function getToken(force) {
  const key = store.get('key');
  if (!key || !key.id || !key.secret) throw new ApiError('還沒設定 TDX 金鑰，請到「設定」貼上 Client Id 與 Secret。', 'nokey');
  const t = store.get('token');
  if (!force && t && t.exp > Date.now() + 60000) return t.v;
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: key.id, client_secret: key.secret });
  let r;
  try { r = await fetch(AUTH, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }); }
  catch { throw new ApiError('連不上 TDX，請檢查網路。', 'net'); }
  if (!r.ok) {
    const why = await errText(r);
    throw new ApiError((r.status === 400 || r.status === 401 ? 'TDX 金鑰不正確，請到「設定」檢查 Client Id 和 Secret 是否完整。' : `TDX 驗證失敗（${r.status}）。`) + (why ? `\nTDX 說明：${why}` : ''), 'auth');
  }
  const j = await r.json();
  store.set('token', { v: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
  return j.access_token;
}

async function api(path, params = {}, retried) {
  const tok = await getToken(retried);
  const q = new URLSearchParams({ $format: 'JSON', ...params });
  let r;
  try { r = await fetch(API + path + '?' + q, { headers: { authorization: 'Bearer ' + tok } }); }
  catch { throw new ApiError('連不上 TDX，請檢查網路。', 'net'); }
  if (r.status === 401 && !retried) return api(path, params, true);
  if (r.status === 429) throw new ApiError('查詢太頻繁，TDX 暫時擋下，請稍後再試。', 'rate');
  if (r.status === 404) return null;
  if (!r.ok) { const why = await errText(r); throw new ApiError(`TDX 回應錯誤（${r.status}，${path.split('/')[0]}）。` + (why ? `\nTDX 說明：${why}` : ''), 'http'); }
  return r.json();
}

/* 快取：data 存 localStorage，帶時間戳 */
function cacheGet(k, maxAgeMs) {
  const c = store.get('c.' + k);
  if (!c) return null;
  if (maxAgeMs != null && Date.now() - c.t > maxAgeMs) return null;
  return c;
}
function cacheSet(k, data) {
  if (!store.set('c.' + k, { t: Date.now(), data })) {
    // 空間不足：清掉最舊的時刻快取再試
    const ks = store.keys('c.od.').map(x => [x, (store.get(x) || {}).t || 0]).sort((a, b) => a[1] - b[1]);
    ks.slice(0, Math.ceil(ks.length / 2)).forEach(([x]) => store.del(x));
    store.set('c.' + k, { t: Date.now(), data });
  }
}

/* 車站 */
let stations = [];
let stationById = {};
async function loadStations(force) {
  const c = cacheGet('stations', force ? 0 : 30 * 864e5);
  if (c) { setStations(c.data); return; }
  try {
    const j = await api('Station');
    const list = (j && (j.Stations || j)) || [];
    const data = list.map(s => ({ id: String(s.StationID), name: s.StationName?.Zh_tw || '', city: s.LocationCity || '其他', cls: Number(s.StationClass ?? 9) }))
      .filter(s => s.id && s.name);
    if (data.length) { cacheSet('stations', data); setStations(data); }
  } catch (e) {
    const old = store.get('c.stations');
    if (old) setStations(old.data); else throw e;
  }
}
function setStations(data) {
  stations = data;
  stationById = Object.fromEntries(data.map(s => [s.id, s]));
}
const sName = id => stationById[id]?.name || id;

/* 站到站時刻 */
function normTrains(j, o, d) {
  const list = (j && (j.TrainTimetables || j)) || [];
  if (!Array.isArray(list)) return [];
  return list.map(t => {
    const info = t.TrainInfo || t.DailyTrainInfo || {};
    const st = t.StopTimes || [];
    const a = st.find(x => String(x.StationID) === o) || st[0];
    const b = st.find(x => String(x.StationID) === d) || st[st.length - 1];
    if (!a || !b) return null;
    const dep = (a.DepartureTime || a.ArrivalTime || '').slice(0, 5);
    const arr = (b.ArrivalTime || b.DepartureTime || '').slice(0, 5);
    let dur = toMin(arr) - toMin(dep); if (dur < 0) dur += 1440;
    const cat = trainCat(info);
    return { no: String(info.TrainNo), dep, arr, dur, ...cat, end: info.EndingStationName?.Zh_tw || '', note: info.Note?.Zh_tw || info.Note || '' };
  }).filter(Boolean).sort((x, y) => toMin(x.dep) - toMin(y.dep));
}

/* 備援：定期時刻表（當日時刻沒資料時，例如較遠的日期） */
async function generalTimetable() {
  const c = cacheGet('general', 7 * 864e5);
  if (c) return c.data;
  const j = await api('GeneralTrainTimetable');
  const list = (j && (j.TrainTimetables || j)) || [];
  const data = list.map(t => {
    const i = t.TrainInfo || t.GeneralTrainInfo || {};
    const days = t.ServiceDay || {};
    return {
      i: { TrainNo: i.TrainNo, TrainTypeCode: i.TrainTypeCode, TrainTypeName: { Zh_tw: i.TrainTypeName?.Zh_tw || '' }, EndingStationName: { Zh_tw: i.EndingStationName?.Zh_tw || '' } },
      d: WD_EN.map(w => days[w] === 0 ? 0 : 1).join(''),
      s: (t.StopTimes || []).map(x => [String(x.StationID), (x.ArrivalTime || '').slice(0, 5), (x.DepartureTime || '').slice(0, 5)])
    };
  });
  cacheSet('general', data);
  return data;
}
async function searchGeneral(o, d, date) {
  const all = await generalTimetable();
  const wd = weekday(date);
  const out = [];
  for (const t of all) {
    if (t.d[wd] !== '1') continue;
    const ai = t.s.findIndex(x => x[0] === o), bi = t.s.findIndex(x => x[0] === d);
    if (ai < 0 || bi < 0 || bi <= ai) continue;
    out.push({ TrainInfo: t.i, StopTimes: [
      { StationID: o, ArrivalTime: t.s[ai][1], DepartureTime: t.s[ai][2] },
      { StationID: d, ArrivalTime: t.s[bi][1], DepartureTime: t.s[bi][2] }] });
  }
  return normTrains(out, o, d);
}

async function searchOD(o, d, date) {
  const key = `od.${o}.${d}.${date}`;
  const fresh = cacheGet(key, 6 * 3600e3);
  if (fresh) return { trains: fresh.data, from: 'cache' };
  try {
    let trains = normTrains(await api(`DailyTrainTimetable/OD/${o}/to/${d}/${date}`), o, d);
    let src = 'daily';
    if (!trains.length) { trains = await searchGeneral(o, d, date); src = 'general'; }
    if (on('offline') && trains.length) cacheSet(key, trains);
    return { trains, from: src };
  } catch (e) {
    const old = store.get('c.' + key);
    if (old && (e.code === 'net' || e.code === 'rate' || e.code === 'http')) return { trains: old.data, from: 'offline', at: old.t };
    throw e;
  }
}

/* 即時誤點 */
let liveCache = { t: 0, map: null };
async function liveDelays() {
  if (liveCache.map && Date.now() - liveCache.t < 60000) return liveCache.map;
  const j = await api('TrainLiveBoard');
  const list = (j && (j.TrainLiveBoards || j)) || [];
  const map = {};
  for (const x of list) map[String(x.TrainNo)] = { delay: Number(x.DelayTime) || 0, at: String(x.StationID ?? '') };
  liveCache = { t: Date.now(), map };
  return map;
}

/* 停靠站 */
async function trainStops(no, date) {
  const key = `stops.${no}.${date}`;
  const c = cacheGet(key, 12 * 3600e3);
  if (c) return c.data;
  let j = null;
  try {
    if (date === todayStr()) j = await api(`DailyTrainTimetable/Today/TrainNo/${encodeURIComponent(no)}`);
    let list = (j && (j.TrainTimetables || j)) || [];
    if (!Array.isArray(list) || !list.length) {
      j = await api(`GeneralTrainTimetable/TrainNo/${encodeURIComponent(no)}`);
      list = (j && (j.TrainTimetables || j)) || [];
    }
    const t = Array.isArray(list) ? list[0] : null;
    const data = t ? (t.StopTimes || []).map(x => ({ id: String(x.StationID), name: x.StationName?.Zh_tw || sName(String(x.StationID)), arr: (x.ArrivalTime || '').slice(0, 5), dep: (x.DepartureTime || '').slice(0, 5) })) : [];
    if (data.length && on('offline')) cacheSet(key, data);
    return data;
  } catch (e) {
    const old = store.get('c.' + key);
    if (old) return old.data;
    throw e;
  }
}

/* ---------- 狀態 ---------- */
const state = {
  from: store.get('from', null), to: store.get('to', null),
  filter: 'all', trains: [], date: todayStr(), showEarlier: false, live: null, seq: 0,
};

/* ---------- 畫面：查詢 ---------- */
function renderOD() {
  $('fromName').textContent = state.from ? sName(state.from) : '選擇車站';
  $('toName').textContent = state.to ? sName(state.to) : '選擇車站';
  const fav = isFav(state.from, state.to);
  $('favBtn').setAttribute('aria-pressed', String(fav));
  $('favBtn').setAttribute('aria-label', fav ? '從常用路線移除' : '加入常用路線');
}

function renderFilters() {
  const present = new Set(state.trains.map(t => t.cat));
  $('filters').innerHTML = state.trains.length ? CATS.filter(([k]) => k === 'all' || present.has(k))
    .map(([k, l]) => `<button class="chip" data-cat="${k}" aria-pressed="${state.filter === k}">${l}</button>`).join('') : '';
}

function setStatus(text, warn) { const s = $('status'); s.textContent = text || ''; s.classList.toggle('warn', !!warn); }

function renderResults() {
  const list = $('results');
  const isToday = state.date === todayStr();
  const from = toMin($('timeIn').value || '00:00');
  let shown = state.trains.filter(t => !on('filter') || state.filter === 'all' || t.cat === state.filter);
  const before = shown.filter(t => toMin(t.dep) < from);
  if (!state.showEarlier) shown = shown.filter(t => toMin(t.dep) >= from);
  $('earlierBtn').hidden = state.showEarlier || !before.length;
  const nm = nowMin();
  const nextNo = on('next') && isToday ? (shown.find(t => toMin(t.dep) >= nm) || {}).no : null;
  const live = on('live') && isToday ? state.live : null;
  const clickable = on('stops');
  list.innerHTML = shown.map(t => {
    const gone = on('next') && isToday && toMin(t.dep) < nm;
    let lv = '';
    if (live) {
      const x = live[t.no];
      if (x) lv = x.delay > 0 ? `<span class="live late">晚 ${x.delay} 分</span>` : `<span class="live ok">準點</span>`;
    }
    const tag = clickable ? 'button' : 'div';
    return `<li><${tag} class="train${t.no === nextNo ? ' next' : ''}${gone ? ' gone' : ''}"${clickable ? ` data-no="${esc(t.no)}" type="button" aria-label="${esc(t.label)} ${esc(t.no)} 次，${t.dep} 開，${t.arr} 到，看停靠站"` : ''}>
      <span class="t-top"><span class="type ${t.cat}">${esc(t.label)}</span><span class="no">${esc(t.no)} 次${t.sub ? '・' + esc(t.sub) : ''}</span><span class="grow"></span>${t.no === nextNo ? '<span class="badge">下一班</span>' : ''}${lv}</span>
      <span class="t-mid"><b>${t.dep}</b><i></i><em>${durText(t.dur)}</em><i></i><b>${t.arr}</b></span>
      ${t.end ? `<span class="t-bot">往 ${esc(t.end)}${t.note ? '・' + esc(String(t.note).slice(0, 40)) : ''}</span>` : ''}
    </${tag}></li>`;
  }).join('');
  if (state.trains.length && !shown.length) setStatus('這個條件下沒有班次，試試別的車種或更早的時間。');
  const nx = list.querySelector('.train.next');
  if (nx && state.scrollNext) { state.scrollNext = false; nx.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
}

async function doSearch() {
  if (!state.from || !state.to) { setStatus('請先選出發站和抵達站。', true); return; }
  if (state.from === state.to) { setStatus('出發站和抵達站相同。', true); return; }
  const date = $('dateIn').value || todayStr();
  const seq = ++state.seq;
  state.date = date; state.showEarlier = false; state.live = null; state.filter = store.get('filter', 'all');
  $('searchBtn').disabled = true; setStatus('查詢中…');
  try {
    const r = await searchOD(state.from, state.to, date);
    if (seq !== state.seq) return;
    state.trains = r.trains; state.scrollNext = true;
    if (!r.trains.some(t => t.cat === state.filter)) state.filter = 'all';
    const d = date.split('-');
    let msg = `${sName(state.from)} → ${sName(state.to)}・${+d[1]}/${+d[2]}（${WD[weekday(date)]}）共 ${r.trains.length} 班`;
    if (r.from === 'general') msg += '・依定期時刻表，臨時異動可能未列入';
    if (r.from === 'offline') msg += `・離線資料（${new Date(r.at).toLocaleString('zh-TW', { hour12: false })}）`;
    setStatus(r.trains.length ? msg : '這天這兩站之間沒有直達班次。', r.from === 'offline');
    renderFilters(); renderResults();
    if (on('live') && date === todayStr() && r.from !== 'offline' && r.trains.length) {
      liveDelays().then(m => { if (seq === state.seq) { state.live = m; renderResults(); } }).catch(() => {});
    }
  } catch (e) {
    if (seq !== state.seq) return;
    state.trains = []; renderFilters(); renderResults();
    setStatus(e.message || '查詢失敗。', true);
    if (e.code === 'nokey') show('settings');
  } finally { $('searchBtn').disabled = false; }
}

/* ---------- 常用路線 ---------- */
const favs = () => store.get('favs', []);
const isFav = (a, b) => !!a && !!b && favs().some(f => f.o === a && f.d === b);
function toggleFav() {
  if (!state.from || !state.to) return;
  let f = favs();
  if (isFav(state.from, state.to)) f = f.filter(x => !(x.o === state.from && x.d === state.to));
  else f.push({ o: state.from, d: state.to });
  store.set('favs', f); renderOD(); renderFavs();
}
function renderFavs() {
  const f = favs();
  $('quickFavs').innerHTML = f.map((x, i) => `<button data-fav="${i}">${esc(sName(x.o))} → ${esc(sName(x.d))}</button>`).join('');
  $('favList').innerHTML = f.length ? f.map((x, i) => `<li class="fav-item">
      <button class="go" data-fav="${i}">${esc(sName(x.o))} → ${esc(sName(x.d))}</button>
      <button class="round" data-rev="${i}" aria-label="查回程"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h13l-4-4M17 17H4l4 4"/></svg></button>
      <button class="round" data-up="${i}" aria-label="往上移"${i ? '' : ' disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
      <button class="round" data-del="${i}" aria-label="刪除"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
    </li>`).join('') : '<li class="empty">還沒有常用路線</li>';
}
function runFav(i, reverse) {
  const x = favs()[i]; if (!x) return;
  state.from = reverse ? x.d : x.o; state.to = reverse ? x.o : x.d;
  saveOD(); resetWhen(); show('search'); doSearch();
}

/* ---------- 選車站 ---------- */
let pickRole = 'from';
function openStations(role) {
  pickRole = role;
  $('stationDlgTitle').textContent = role === 'from' ? '選擇出發站' : '選擇抵達站';
  $('stationSearch').value = '';
  renderStationList('');
  const rec = store.get('recent', []).filter(id => stationById[id]);
  $('recentStations').innerHTML = rec.map(id => `<button class="chip" data-sid="${esc(id)}">${esc(sName(id))}</button>`).join('');
  $('stationDlg').showModal();
  if (!stations.length) {
    $('stationList').innerHTML = '<p class="hint">正在下載車站清單…</p>';
    loadStations().then(() => renderStationList($('stationSearch').value)).catch(e => { $('stationList').innerHTML = `<p class="hint">${esc(e.message)}</p>`; });
  }
}
function renderStationList(q) {
  q = q.trim().replace(/台/g, '臺');
  const list = q ? stations.filter(s => s.name.includes(q) || s.id === q) : stations;
  if (q) { $('stationList').innerHTML = list.length ? `<div class="grid">${list.map(s => `<button data-sid="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div>` : '<p class="hint">找不到這個車站</p>'; return; }
  const major = stations.filter(s => s.cls <= 1);
  const groups = {};
  for (const s of list) (groups[s.city] ||= []).push(s);
  $('stationList').innerHTML = (major.length ? `<h3>主要車站</h3><div class="grid">${major.map(s => `<button data-sid="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div>` : '') +
    Object.entries(groups).map(([c, ss]) => `<h3>${esc(c)}</h3><div class="grid">${ss.map(s => `<button data-sid="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div>`).join('');
}
function pickStation(id) {
  state[pickRole] = id;
  const rec = [id, ...store.get('recent', []).filter(x => x !== id)].slice(0, 8);
  store.set('recent', rec);
  saveOD(); $('stationDlg').close();
  if (pickRole === 'from' && !state.to) openStations('to');
  else if (state.from && state.to) doSearch();
}
function saveOD() { store.set('from', state.from); store.set('to', state.to); renderOD(); }

/* ---------- 停靠站視窗 ---------- */
async function openStops(no) {
  const t = state.trains.find(x => x.no === no);
  $('stopsTitle').textContent = `${t ? t.label + ' ' : ''}${no} 次`;
  $('stopsSub').textContent = '載入中…';
  $('stopsList').innerHTML = '';
  $('stopsDlg').showModal();
  try {
    const stops = await trainStops(no, state.date);
    const ai = stops.findIndex(s => s.id === state.from), bi = stops.findIndex(s => s.id === state.to);
    const lv = on('live') && state.date === todayStr() && state.live ? state.live[no] : null;
    $('stopsSub').textContent = stops.length ? `${stops[0].name} → ${stops[stops.length - 1].name}・共 ${stops.length} 站${lv ? (lv.delay > 0 ? `・目前晚 ${lv.delay} 分` : '・目前準點') : ''}` : '查不到這班車的停靠站。';
    $('stopsList').innerHTML = stops.map((s, i) => `<li class="${i >= ai && i <= bi && ai >= 0 ? 'on' : ''}${lv && lv.at === s.id ? ' here' : ''}"><span>${esc(s.name)}${lv && lv.at === s.id ? '（列車在這附近）' : ''}</span><time>${s.dep || s.arr}</time></li>`).join('');
    const first = $('stopsList').querySelector('li.on');
    if (first) first.scrollIntoView({ block: 'center' });
  } catch (e) { $('stopsSub').textContent = e.message || '載入失敗。'; }
}

/* ---------- 設定 ---------- */
function renderSettings() {
  const k = store.get('key', {});
  $('cidIn').value = k.id || ''; $('csecIn').value = k.secret || '';
  $('featureList').innerHTML = FEATURES.map(f => `<label class="toggle"><div><strong>${f.name}</strong><small>${f.desc}</small></div>
    <input type="checkbox" class="switch" data-feat="${f.id}" ${on(f.id) ? 'checked' : ''} aria-label="${f.name}"></label>`).join('');
  const n = store.keys('c.od.').length;
  const st = store.get('c.stations');
  $('cacheInfo').textContent = `已存 ${n} 筆查詢結果${st ? `、${st.data.length} 個車站` : ''}。`;
  $('ver').textContent = VERSION;
}

/* ---------- 分頁 ---------- */
function show(v) {
  if (v === 'fav' && !on('fav')) v = 'search';
  document.body.dataset.view = v;
  ['search', 'fav', 'settings'].forEach(x => { $('view-' + x).hidden = x !== v; });
  document.querySelectorAll('.tabs button').forEach(b => { if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (v === 'settings') renderSettings();
  if (v === 'fav') renderFavs();
  window.scrollTo(0, 0);
}

function resetWhen() {
  const d = new Date();
  $('dateIn').value = todayStr(d);
  $('timeIn').value = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------- 事件 ---------- */
$('searchForm').addEventListener('submit', e => { e.preventDefault(); doSearch(); });
$('fromBtn').addEventListener('click', () => openStations('from'));
$('toBtn').addEventListener('click', () => openStations('to'));
$('swapBtn').addEventListener('click', () => { [state.from, state.to] = [state.to, state.from]; saveOD(); if (state.from && state.to) doSearch(); });
$('favBtn').addEventListener('click', toggleFav);
$('earlierBtn').addEventListener('click', () => { state.showEarlier = true; renderResults(); });
$('filters').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (!b) return; state.filter = b.dataset.cat; store.set('filter', state.filter); renderFilters(); renderResults(); });
$('results').addEventListener('click', e => { const b = e.target.closest('[data-no]'); if (b) openStops(b.dataset.no); });
$('quickFavs').addEventListener('click', e => { const b = e.target.closest('[data-fav]'); if (b) runFav(+b.dataset.fav); });
$('favList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const f = favs();
  if (b.dataset.fav != null) runFav(+b.dataset.fav);
  else if (b.dataset.rev != null) runFav(+b.dataset.rev, true);
  else if (b.dataset.up != null) { const i = +b.dataset.up; if (i > 0) { [f[i - 1], f[i]] = [f[i], f[i - 1]]; store.set('favs', f); renderFavs(); } }
  else if (b.dataset.del != null) { f.splice(+b.dataset.del, 1); store.set('favs', f); renderFavs(); renderOD(); }
});
$('stationSearch').addEventListener('input', e => renderStationList(e.target.value));
$('stationSearch').addEventListener('keydown', e => { if (e.key === 'Enter') { const b = $('stationList').querySelector('[data-sid]'); if (b) pickStation(b.dataset.sid); } });
$('stationDlg').addEventListener('click', e => { const b = e.target.closest('[data-sid]'); if (b) pickStation(b.dataset.sid); });
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});
document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) show(b.dataset.view); });

$('keyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('cidIn').value.trim(), secret = $('csecIn').value.trim();
  const msg = $('keyMsg');
  if (!id || !secret) { msg.className = 'msg err'; msg.textContent = '兩個欄位都要填。'; return; }
  store.set('key', { id, secret }); store.del('token');
  msg.className = 'msg'; msg.textContent = '測試中…';
  try {
    await getToken(true);
    await loadStations(true);
    msg.className = 'msg ok'; msg.textContent = `連線成功，已下載 ${stations.length} 個車站。`;
    renderOD(); renderFavs(); renderSettings();
  } catch (err) { msg.className = 'msg err'; msg.textContent = err.message; }
});
$('clearKeyBtn').addEventListener('click', () => { store.del('key'); store.del('token'); renderSettings(); $('keyMsg').className = 'msg'; $('keyMsg').textContent = '已清除金鑰。'; });
$('featureList').addEventListener('change', e => {
  const c = e.target.closest('[data-feat]'); if (!c) return;
  feat[c.dataset.feat] = c.checked; store.set('features', feat); applyFeatures();
  if (c.dataset.feat === 'offline' && !c.checked) store.keys('c.od.').concat(store.keys('c.stops.')).forEach(store.del);
  renderSettings(); renderResults();
});
$('refreshStationsBtn').addEventListener('click', async () => {
  $('cacheInfo').textContent = '下載中…';
  try { await loadStations(true); renderOD(); renderFavs(); renderSettings(); } catch (e) { $('cacheInfo').textContent = e.message; }
});
$('clearCacheBtn').addEventListener('click', () => { store.keys('c.od.').concat(store.keys('c.stops.'), ['c.general']).forEach(store.del); renderSettings(); });

/* 安裝到桌面 */
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
$('installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('installBtn').hidden = true; });
addEventListener('appinstalled', () => { $('installBtn').hidden = true; });

/* Service Worker 與更新提示 */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const ask = w => { $('updateBar').hidden = false; $('updateBtn').onclick = () => w.postMessage('SKIP_WAITING'); };
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
    });
    setInterval(() => reg.update().catch(() => {}), 3600e3);
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

/* ---------- 標題列時鐘 ---------- */
function tick() {
  const d = new Date();
  $('clockDate').textContent = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}（${WD[d.getDay()]}）`;
  $('clockTime').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
tick(); setInterval(tick, 1000);

/* ---------- 啟動 ---------- */
(async () => {
  applyFeatures(); resetWhen();
  const st = store.get('c.stations'); if (st) setStations(st.data);
  renderOD(); renderFavs();
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  if (!store.get('key')) { show('settings'); $('keyMsg').textContent = '第一次使用：請先貼上 TDX 金鑰。'; return; }
  if (view === 'fav' && on('fav')) show('fav');
  if (view === 'settings') show('settings');
  if (!stations.length) loadStations().then(() => { renderOD(); renderFavs(); }).catch(() => {});
  if (view !== 'fav' && state.from && state.to) doSearch();
})();
}
