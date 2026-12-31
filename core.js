'use strict';
/* GridFlight core — pure planning math, no DOM. Works in browser + Node. */
const PRESETS = [
  { id:'one-inch', name:'1英寸 20MP（示例）', sensorW:13.2, sensorH:8.8, focal:8.8, imgW:5472, imgH:3648 },
  { id:'m43', name:'4/3英寸 20MP（示例）', sensorW:17.3, sensorH:13.0, focal:12.3, imgW:5280, imgH:3956 },
  { id:'apsc', name:'APS-C 26MP（示例）', sensorW:23.5, sensorH:15.6, focal:16, imgW:6240, imgH:4160 },
  { id:'small', name:'1/2.3英寸 12MP（示例）', sensorW:6.17, sensorH:4.55, focal:4.5, imgW:4000, imgH:3000 },
  { id:'custom', name:'自定义相机', sensorW:13.2, sensorH:8.8, focal:8.8, imgW:5472, imgH:3648 }
];
const DEFAULTS = { preset:'one-inch', sensorW:13.2, sensorH:8.8, focal:8.8, imgW:5472, imgH:3648,
  mode:'gsd', targetGsd:3, altitude:100, areaL:600, areaW:400, frontOverlap:80, sideOverlap:70,
  speed:8, shutterDenom:1000, blurPx:0.5, minInterval:2, batteryMin:22, reservePct:25,
  turnSec:6, overheadMin:2, photoMB:12, cardGB:64, highGround:15, altCap:120, orientation:'auto' };
function num(v, fb){ const n = Number(v); return Number.isFinite(n) ? n : fb; }
function clamp(v, lo, hi){ return Math.min(hi, Math.max(lo, v)); }
function sanitize(raw){
  const s = Object.assign({}, DEFAULTS, raw || {});
  const pos = (k, lo, hi) => { s[k] = clamp(num(s[k], DEFAULTS[k]), lo, hi); };
  pos('sensorW',1,60); pos('sensorH',1,60); pos('focal',1,200); pos('imgW',100,30000); pos('imgH',100,30000);
  pos('targetGsd',0.1,100); pos('altitude',5,2000); pos('areaL',10,100000); pos('areaW',10,100000);
  pos('frontOverlap',0,95); pos('sideOverlap',0,95); pos('speed',0.5,40); pos('shutterDenom',10,16000);
  pos('blurPx',0.1,5); pos('minInterval',0.1,60); pos('batteryMin',1,240); pos('reservePct',0,90);
  pos('turnSec',0,120); pos('overheadMin',0,30); pos('photoMB',0.1,500); pos('cardGB',1,4096);
  pos('highGround',0,1000); pos('altCap',10,2000);
  if (!['gsd','alt'].includes(s.mode)) s.mode = 'gsd';
  if (!['auto','long','short'].includes(s.orientation)) s.orientation = 'auto';
  if (!PRESETS.some(p => p.id === s.preset)) s.preset = 'custom';
  return s;
}
function altitudeForGsd(s, gsdCm){ return (gsdCm/100) * s.focal * s.imgW / s.sensorW; }
function gsdAtAltitude(s, alt){ return alt * s.sensorW / s.focal / s.imgW * 100; }
function countAlong(area, footprint, spacing){
  if (area <= footprint) return 1;
  return Math.ceil((area - footprint) / spacing - 1e-9) + 1;
}
function planOrientation(s, alt, swapped){
  const along = swapped ? s.areaW : s.areaL;   // length of each flight line
  const across = swapped ? s.areaL : s.areaW;  // width covered by successive lines
  const footAcross = alt * s.sensorW / s.focal;
  const footAlong = alt * s.sensorH / s.focal;
  const lineSpacing = footAcross * (1 - s.sideOverlap/100);
  const triggerSpacing = footAlong * (1 - s.frontOverlap/100);
  const lines = countAlong(across, footAcross, lineSpacing);
  const perLine = countAlong(along, footAlong, triggerSpacing);
  const photos = lines * perLine;
  const gsd = gsdAtAltitude(s, alt);
  const blurMax = s.blurPx * (gsd/100) * s.shutterDenom; // v = blurPx*GSD / shutterTime
  const triggerMax = triggerSpacing / s.minInterval;
  const effSpeed = Math.min(s.speed, blurMax, triggerMax);
  const distM = lines * along + Math.max(0, lines-1) * lineSpacing;
  const usableMin = s.batteryMin * (1 - s.reservePct/100);
  // Greedy split into flights by whole lines.
  const flights = []; let cur = 0;
  const lineTimeMin = (n) => (n*along + Math.max(0,n-1)*lineSpacing) / effSpeed / 60
    + Math.max(0,n-1)*s.turnSec/60 + s.overheadMin;
  for (let i = 1; i <= lines; i++){
    if (cur > 0 && lineTimeMin(cur+1) > usableMin){ flights.push(cur); cur = 1; }
    else cur++;
  }
  if (cur > 0) flights.push(cur);
  const flightMin = flights.map(lineTimeMin);
  const totalMin = flightMin.reduce((a,b)=>a+b,0);
  return { swapped, along, across, footAcross, footAlong, lineSpacing, triggerSpacing,
    lines, perLine, photos, gsd, blurMax, triggerMax, effSpeed, distM, usableMin,
    flights, flightMin, totalMin, dataGB: photos * s.photoMB / 1024,
    intervalSec: triggerSpacing / effSpeed };
}
function terrain(s, alt){
  const effAlt = alt - s.highGround;
  if (effAlt <= 0) return { effAlt, ok:false, frontActual:null, sideActual:null, gsdWorst:null,
    reqFront:null, reqSide:null };
  const ratio = alt / effAlt;
  const actual = (design) => (1 - (1 - design/100) * ratio) * 100;
  const required = (minKeep) => (1 - (1 - minKeep/100) / ratio) * 100;
  return { effAlt, ok:true, frontActual: actual(s.frontOverlap), sideActual: actual(s.sideOverlap),
    gsdWorst: gsdAtAltitude(s, effAlt), reqFront: required(70), reqSide: required(60) };
}
function computePlan(raw){
  const s = sanitize(raw);
  const alt = s.mode === 'gsd' ? altitudeForGsd(s, s.targetGsd) : s.altitude;
  const candidates = [planOrientation(s, alt, false), planOrientation(s, alt, true)];
  let chosen;
  if (s.orientation === 'long') chosen = candidates[0];
  else if (s.orientation === 'short') chosen = candidates[1];
  else chosen = candidates[0].totalMin <= candidates[1].totalMin ? candidates[0] : candidates[1];
  const terr = terrain(s, alt);
  const warnings = [];
  if (alt > s.altCap) warnings.push({ level:'danger', text:`计划航高 ${alt.toFixed(0)} m 超过你填写的上限 ${s.altCap} m，请核对当地空域规则或放宽目标 GSD。` });
  if (!terr.ok) warnings.push({ level:'danger', text:'测区最高点高差已吃掉全部航高：有效航高 ≤ 0，必须抬高航高或分区分高飞行。' });
  else {
    if (terr.frontActual < 70) warnings.push({ level:'warn', text:`高处航向重叠衰减到 ${terr.frontActual.toFixed(0)}%（建议保底 70%）：把设计航向重叠提到 ${Math.ceil(terr.reqFront)}% 或抬高航高。` });
    if (terr.sideActual < 60) warnings.push({ level:'warn', text:`高处旁向重叠衰减到 ${terr.sideActual.toFixed(0)}%（建议保底 60%）：把设计旁向重叠提到 ${Math.ceil(terr.reqSide)}% 或抬高航高。` });
  }
  if (chosen.effSpeed < s.speed - 1e-9){
    const why = chosen.blurMax <= chosen.triggerMax ? '快门拖影' : '最小拍照间隔';
    warnings.push({ level:'warn', text:`速度被${why}限到 ${chosen.effSpeed.toFixed(1)} m/s（你填 ${s.speed} m/s），航时已按限速计算。` });
  }
  if (chosen.dataGB > s.cardGB) warnings.push({ level:'danger', text:`预计数据 ${chosen.dataGB.toFixed(1)} GB 超过存储卡 ${s.cardGB} GB，需换卡或分架次导卡。` });
  if (chosen.flightMin.some(m => m > chosen.usableMin + 1e-9))
    warnings.push({ level:'danger', text:'单条航线本身就超过单块电池可用时长：需缩短测区、提高航高或中途返航续飞。' });
  if (chosen.photos > 8000) warnings.push({ level:'warn', text:`照片 ${chosen.photos} 张，后期拼接算力与时间会明显上升，可考虑放宽 GSD 或降低重叠。` });
  if (s.frontOverlap < 70 || s.sideOverlap < 55)
    warnings.push({ level:'warn', text:'设计重叠偏低，弱纹理地面（水面/草地/雪地）容易拼图失败，建议航向 ≥75%、旁向 ≥65%。' });
  const scenarios = [0.8, 1, 1.25].map(f => {
    const a = alt * f; const p = planOrientation(s, a, chosen.swapped);
    return { factor:f, alt:a, gsd:p.gsd, photos:p.photos, totalMin:p.totalMin,
      flights:p.flights.length, dataGB:p.dataGB };
  });
  return { input:s, alt, chosen, candidates, terrain:terr, warnings, scenarios };
}
function planText(plan){
  const c = plan.chosen, s = plan.input;
  const lines = [
    `航测格 GridFlight 飞行计划`,
    `测区 ${s.areaL}×${s.areaW} m · 航高 ${plan.alt.toFixed(0)} m · GSD ${c.gsd.toFixed(2)} cm/px`,
    `重叠 航向${s.frontOverlap}% / 旁向${s.sideOverlap}% · 单张覆盖 ${c.footAcross.toFixed(0)}×${c.footAlong.toFixed(0)} m`,
    `航线 ${c.lines} 条（${c.swapped ? '沿短边' : '沿长边'}）· 线距 ${c.lineSpacing.toFixed(1)} m · 拍照间距 ${c.triggerSpacing.toFixed(1)} m`,
    `照片 ${c.photos} 张 · 数据约 ${c.dataGB.toFixed(1)} GB · 航程 ${(c.distM/1000).toFixed(2)} km`,
    `速度 ${c.effSpeed.toFixed(1)} m/s · 总时长约 ${c.totalMin.toFixed(0)} 分钟 · ${c.flights.length} 架次（每架次航线数 ${c.flights.join('/')}）`,
    plan.warnings.length ? `提醒：${plan.warnings.map(w=>w.text).join('；')}` : '提醒：无',
    `注：平地正射估算，起飞前请核对空域规则、障碍物与相机真实参数。`
  ];
  return lines.join('\n');
}
const api = { PRESETS, DEFAULTS, sanitize, altitudeForGsd, gsdAtAltitude, countAlong,
  planOrientation, terrain, computePlan, planText };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.GridFlightCore = api;
