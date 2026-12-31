'use strict';
const C = window.GridFlightCore;
const $ = id => document.getElementById(id);
const FIELDS = ['sensorW','sensorH','focal','imgW','targetGsd','altitude','altCap','highGround',
  'areaL','areaW','frontOverlap','sideOverlap','speed','shutterDenom','minInterval','blurPx',
  'batteryMin','reservePct','photoMB','cardGB'];
let state = load() || { ...C.DEFAULTS };
function load(){ try { return JSON.parse(localStorage.getItem('gridflight-v1')); } catch(e){ return null; } }
function save(){ try { localStorage.setItem('gridflight-v1', JSON.stringify(state)); } catch(e){} }
const presetSel = $('preset');
C.PRESETS.forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; presetSel.appendChild(o); });
function syncForm(){
  presetSel.value = state.preset;
  FIELDS.forEach(f => { $(f).value = state[f]; });
  $('orientation').value = state.orientation;
  $('modeGsd').setAttribute('aria-selected', state.mode === 'gsd');
  $('modeAlt').setAttribute('aria-selected', state.mode === 'alt');
  $('targetGsd').disabled = state.mode !== 'gsd';
  $('altitude').disabled = state.mode !== 'alt';
}
function readForm(){
  FIELDS.forEach(f => { state[f] = Number($(f).value); });
  state.orientation = $('orientation').value;
  state = C.sanitize(state);
}
function fmt(n, d){ return Number(n).toFixed(d === undefined ? 0 : d); }
function renderMap(plan){
  const c = plan.chosen, W = 640, H = 400, pad = 34;
  const sx = (W - pad*2) / c.across, sy = (H - pad*2) / c.along;
  const sc = Math.min(sx, sy);
  const w = c.across * sc, h = c.along * sc, x0 = (W - w)/2, y0 = (H - h)/2;
  let g = '';
  // sample footprints on first line (cap 14) to show overlap
  const step = Math.max(1, Math.ceil(c.perLine / 14));
  for (let i = 0; i < c.perLine; i += step){
    const cy = y0 + Math.min(h, i * c.triggerSpacing * sc + c.footAlong * sc / 2);
    g += `<rect x="${x0}" y="${cy - c.footAlong*sc/2}" width="${Math.min(w, c.footAcross*sc)}" height="${c.footAlong*sc}" fill="rgba(14,124,134,.10)" stroke="rgba(14,124,134,.35)"/>`;
  }
  const maxLines = 60, lstep = Math.max(1, Math.ceil(c.lines / maxLines));
  let path = '';
  for (let i = 0, k = 0; i < c.lines; i += lstep, k++){
    const x = x0 + Math.min(w, i * c.lineSpacing * sc + c.footAcross * sc / 2);
    const top = k % 2 === 0;
    path += (k === 0 ? `M${x},${top ? y0 : y0+h}` : ` L${x},${top ? y0 : y0+h}`) + ` L${x},${top ? y0+h : y0}`;
  }
  $('map').innerHTML = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="10" fill="rgba(234,106,10,.06)" stroke="#ea6a0a" stroke-width="1.6"/>
    ${g}<path d="${path}" fill="none" stroke="#ea6a0a" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="${x0 + Math.min(w, c.footAcross*sc/2)}" cy="${y0}" r="6" fill="#0e7c86"/>
    <text x="${x0}" y="${y0 - 10}" font-size="14" fill="currentColor">${c.swapped ? '沿短边' : '沿长边'} · ${c.lines} 条航线 · 线距 ${fmt(c.lineSpacing,1)} m</text>
    <text x="${x0 + w}" y="${y0 + h + 22}" font-size="13" text-anchor="end" fill="currentColor">${fmt(c.across)} × ${fmt(c.along)} m</text></svg>`;
  $('mapNote').textContent = `青色框为单张照片地面覆盖（${fmt(c.footAcross)}×${fmt(c.footAlong)} m）抽样，橙线为往返航线；航线过多时抽样绘制，数值以结果卡为准。`;
}
function render(){
  readForm(); save(); syncForm();
  const plan = C.computePlan(state), c = plan.chosen, t = plan.terrain;
  $('heroStats').innerHTML = [
    [fmt(plan.alt) + ' m', '计划航高'], [fmt(c.gsd, 2) + ' cm/px', '地面分辨率 GSD'],
    [c.photos + ' 张', '预计照片'], [c.flights.length + ' 架次', '电池架次'],
    [fmt(c.totalMin) + ' 分钟', '总时长（含起降）']
  ].map(([b,s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
  const cards = [
    ['单张覆盖', `${fmt(c.footAcross)}×${fmt(c.footAlong)} m`],
    ['航线 / 每线照片', `${c.lines} 条 · ${c.perLine} 张`],
    ['拍照间距 / 间隔', `${fmt(c.triggerSpacing,1)} m · ${fmt(c.intervalSec,1)} s`],
    ['实际速度', `${fmt(c.effSpeed,1)} m/s`],
    ['拖影限速', `${fmt(c.blurMax,1)} m/s`],
    ['间隔限速', `${fmt(c.triggerMax,1)} m/s`],
    ['航程', `${fmt(c.distM/1000,2)} km`],
    ['数据量', `${fmt(c.dataGB,1)} GB / ${state.cardGB} GB`],
    ['每架次航线', c.flights.join(' / ')],
    ['高处有效航高', t.ok ? fmt(t.effAlt) + ' m' : '≤ 0 m'],
    ['高处航向重叠', t.ok ? fmt(t.frontActual) + '%' : '—'],
    ['高处旁向重叠', t.ok ? fmt(t.sideActual) + '%' : '—']
  ];
  $('cards').innerHTML = cards.map(([s,b]) => `<div class="card"><b>${b}</b><span>${s}</span></div>`).join('');
  $('warnings').innerHTML = plan.warnings.length
    ? plan.warnings.map(w => `<div class="${w.level}">${w.level === 'danger' ? '✕ ' : '⚠ '}${w.text}</div>`).join('')
    : '<div class="ok">✓ 各项守卫通过：航高、重叠衰减、拖影、间隔、电池与存储均在你填的限内。</div>';
  const names = ['低 20%（更细）', '当前方案', '高 25%（更快）'];
  $('scenarios').querySelector('tbody').innerHTML = plan.scenarios.map((s,i) =>
    `<tr class="${i === 1 ? 'current' : ''}"><td>${names[i]}</td><td>${fmt(s.alt)} m</td><td>${fmt(s.gsd,2)}</td>` +
    `<td>${s.photos}</td><td>${fmt(s.totalMin)} 分</td><td>${s.flights}</td><td>${fmt(s.dataGB,1)} GB</td></tr>`).join('');
  renderMap(plan);
  return plan;
}
let plan = null;
function update(){ plan = render(); }
FIELDS.forEach(f => $(f).addEventListener('input', () => { state.preset = 'custom'; update(); }));
$('orientation').addEventListener('change', update);
presetSel.addEventListener('change', () => {
  const p = C.PRESETS.find(x => x.id === presetSel.value);
  Object.assign(state, p); state.preset = p.id; update();
});
$('modeGsd').addEventListener('click', () => { state.mode = 'gsd'; update(); });
$('modeAlt').addEventListener('click', () => { state.mode = 'alt'; update(); });
$('resetBtn').addEventListener('click', () => { state = { ...C.DEFAULTS }; update(); msg('已恢复示例参数。'); });
function msg(t){ $('actionMsg').textContent = t; }
$('copyBtn').addEventListener('click', async () => {
  const text = C.planText(plan || render());
  try { await navigator.clipboard.writeText(text); msg('计划文本已复制，可粘贴到飞手群或任务单。'); }
  catch(e){ msg('浏览器拒绝剪贴板，请用导出 JSON 或打印。'); }
});
$('exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app:'gridflight', version:1, state }, null, 2)], { type:'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'gridflight-plan.json'; a.click(); URL.revokeObjectURL(a.href); msg('已导出 JSON。');
});
$('importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    state = C.sanitize(j.state || j); update(); msg('导入成功，计划已按导入参数重算。');
  } catch(err){ msg('导入失败：不是有效的计划 JSON，原参数未改动。'); }
  e.target.value = '';
});
$('printBtn').addEventListener('click', () => window.print());
const themeBtn = $('themeBtn');
function applyTheme(dark){
  document.body.classList.toggle('dark', dark);
  themeBtn.textContent = dark ? '浅色' : '深色';
  try { localStorage.setItem('gridflight-theme', dark ? 'dark' : 'light'); } catch(e){}
}
themeBtn.addEventListener('click', () => applyTheme(!document.body.classList.contains('dark')));
let savedTheme = null; try { savedTheme = localStorage.getItem('gridflight-theme'); } catch(e){}
applyTheme(savedTheme ? savedTheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
update();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
