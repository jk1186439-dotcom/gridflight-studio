'use strict';
const C = require('./core.js');
let n = 0, fail = 0;
function ok(cond, msg){ n++; if (!cond){ fail++; console.error('FAIL', msg); } }
function near(a, b, eps, msg){ ok(Math.abs(a-b) <= (eps||1e-6), `${msg}: ${a} vs ${b}`); }
// GSD <-> altitude round trip for every preset
for (const p of C.PRESETS){
  const s = C.sanitize({ ...p, mode:'gsd', targetGsd:2.5 });
  near(C.gsdAtAltitude(s, C.altitudeForGsd(s, 2.5)), 2.5, 1e-9, 'roundtrip '+p.id);
}
// Known footprint: alt 100, sensor 13.2/8.8 focal 8.8 -> 150 x 100 m
{
  const p = C.computePlan({ mode:'alt', altitude:100, areaL:600, areaW:400, orientation:'long' });
  near(p.chosen.footAcross, 150, 1e-9, 'footAcross');
  near(p.chosen.footAlong, 100, 1e-9, 'footAlong');
  near(p.chosen.lineSpacing, 45, 1e-9, 'lineSpacing 70% side');
  near(p.chosen.triggerSpacing, 20, 1e-9, 'triggerSpacing 80% front');
  ok(p.chosen.lines === Math.ceil((400-150)/45)+1, 'lines formula');
  ok(p.chosen.perLine === Math.ceil((600-100)/20)+1, 'perLine formula');
  ok(p.chosen.photos === p.chosen.lines * p.chosen.perLine, 'photos product');
}
// countAlong edges
ok(C.countAlong(100, 150, 45) === 1, 'area smaller than footprint');
ok(C.countAlong(150, 150, 45) === 1, 'area equals footprint');
ok(C.countAlong(151, 150, 45) === 2, 'just over footprint');
// Terrain decay: design 80% at alt100 high20 -> 1-0.2*100/80=75%
{
  const t = C.terrain(C.sanitize({ highGround:20, frontOverlap:80, sideOverlap:70 }), 100);
  near(t.frontActual, 75, 1e-9, 'terrain front decay');
  near(t.sideActual, 62.5, 1e-9, 'terrain side decay');
  ok(t.reqFront > 70 && t.reqFront < 80, 'required design between');
  const dead = C.terrain(C.sanitize({ highGround:120 }), 100);
  ok(!dead.ok && dead.frontActual === null, 'terrain eats altitude');
}
// Blur limit: GSD 3cm, 1/1000, 0.5px -> 15 m/s
{
  const p = C.computePlan({ mode:'gsd', targetGsd:3, shutterDenom:1000, blurPx:0.5, speed:30, minInterval:0.1 });
  near(p.chosen.blurMax, 15, 1e-6, 'blur max speed');
  ok(p.chosen.effSpeed <= 15 + 1e-9, 'eff speed capped by blur');
  ok(p.warnings.some(w => w.text.includes('快门拖影')), 'blur warning present');
}
// Trigger interval cap
{
  const p = C.computePlan({ mode:'alt', altitude:60, speed:20, shutterDenom:16000, minInterval:5 });
  near(p.chosen.triggerMax, p.chosen.triggerSpacing/5, 1e-9, 'trigger max');
  ok(p.chosen.effSpeed <= p.chosen.triggerMax + 1e-9, 'eff capped by interval');
}
// Battery split conserves lines, respects usable time (unless single line too long)
{
  const p = C.computePlan({ areaL:2000, areaW:1500, batteryMin:20, reservePct:25 });
  ok(p.chosen.flights.reduce((a,b)=>a+b,0) === p.chosen.lines, 'flights conserve lines');
  ok(p.chosen.flights.length >= 2, 'big area splits');
  p.chosen.flightMin.forEach((m,i)=> ok(m <= p.chosen.usableMin + 1e-9 || p.chosen.flights[i] === 1, 'flight within usable'));
}
// Auto orientation picks no-worse total time
{
  const p = C.computePlan({ areaL:1200, areaW:200 });
  ok(p.chosen.totalMin <= Math.min(p.candidates[0].totalMin, p.candidates[1].totalMin) + 1e-9, 'auto best');
  const q = C.computePlan({ areaL:1200, areaW:200, orientation:'short' });
  ok(q.chosen.swapped === true, 'forced short');
}
// Scenarios monotonic: higher altitude -> fewer/equal photos, coarser GSD
{
  const p = C.computePlan({});
  ok(p.scenarios[0].photos >= p.scenarios[1].photos && p.scenarios[1].photos >= p.scenarios[2].photos, 'scenario photos monotonic');
  ok(p.scenarios[0].gsd < p.scenarios[1].gsd && p.scenarios[1].gsd < p.scenarios[2].gsd, 'scenario gsd monotonic');
}
// Warnings: altitude cap, card overflow, low overlap
ok(C.computePlan({ mode:'gsd', targetGsd:10, altCap:120 }).warnings.some(w=>w.text.includes('上限')), 'cap warning');
ok(C.computePlan({ areaL:5000, areaW:5000, cardGB:8 }).warnings.some(w=>w.text.includes('存储卡')), 'card warning');
ok(C.computePlan({ frontOverlap:60, sideOverlap:40 }).warnings.some(w=>w.text.includes('重叠偏低')), 'low overlap warning');
// Sanitize hostile input
{
  const s = C.sanitize({ altitude:-5, frontOverlap:999, speed:'x', mode:'hack', areaL:NaN });
  ok(s.altitude >= 5 && s.frontOverlap <= 95 && s.speed === C.DEFAULTS.speed && s.mode === 'gsd' && s.areaL === C.DEFAULTS.areaL, 'sanitize');
}
// Fuzz: invariants over random plans (seeded LCG)
{
  let seed = 42; const rnd = () => (seed = (seed*1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 600; i++){
    const p = C.computePlan({ mode: rnd() > .5 ? 'gsd' : 'alt', targetGsd: .5 + rnd()*8,
      altitude: 30 + rnd()*150, areaL: 50 + rnd()*3000, areaW: 50 + rnd()*3000,
      frontOverlap: 50 + rnd()*45, sideOverlap: 40 + rnd()*50, speed: 2 + rnd()*15,
      batteryMin: 10 + rnd()*30, highGround: rnd()*40, photoMB: 2 + rnd()*30 });
    const c = p.chosen;
    ok(c.photos === c.lines * c.perLine, 'fuzz photos');
    ok(c.flights.reduce((a,b)=>a+b,0) === c.lines, 'fuzz flights conserve');
    ok(c.effSpeed <= p.input.speed + 1e-9, 'fuzz speed cap');
    ok(Number.isFinite(c.totalMin) && c.totalMin > 0, 'fuzz time finite');
    ok(Math.abs(c.dataGB - c.photos * p.input.photoMB / 1024) < 1e-9, 'fuzz data');
    if (fail > 5) break;
  }
}
// planText contains key numbers, no undefined/NaN
{
  const t = C.planText(C.computePlan({}));
  ok(t.includes('GSD') && t.includes('架次') && !/undefined|NaN/.test(t), 'planText clean');
}
console.log(`core tests: ${n - fail}/${n} passed`);
process.exit(fail ? 1 : 0);
