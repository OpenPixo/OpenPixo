// Browser-only input fixture. No imports, timers, authoring tools or score overrides.
const canvas = document.querySelector('canvas')!;
const c = canvas.getContext('2d')!;
const sprite = (name: string) => document.getElementById(name) as HTMLImageElement;
const ivory = '#fff4d3', gold = '#ffcf75', mint = '#63fff4', red = '#ff6045';
let now = 0, last = 0, start = -1, dashAt = -2000, cast = -2000, hit = -2000, burst = -2000;
let dir = 0, fromX = 0, fromY = 0, targetY = 428, blocked = false, pending = 0;
const keys = new Set<string>();
function initial() {
  return { x: 640, y: 428, hp: 3, bossHp: 6, hits: 0, boon: 'none', shield: false,
    dashReady: true, pulseReady: true, bursts: 0, targetX: 640 };
}
let s = initial();
let paused = false;
Object.assign(window, { openpixoState: () => ({ ...s, phase: paused ? 'paused' : !s.hp ? 'defeat' : !s.bossHp ? 'victory' : 'playing' }) });
function keyDown(event: KeyboardEvent) {
  const k = event.code;
  if (event.repeat) return;
  if (k === 'KeyR') {
    keys.clear();
    paused = false;
    s = initial();
    start = -1;
    pending = 0;
    targetY = 428;
    blocked = false;
    dashAt = cast = hit = burst = -2000;
    return;
  }
  if (k === 'KeyP') { paused = !paused; keys.clear(); return; }
  if (paused || !['KeyA','KeyD','KeyW','KeyS','Space','KeyJ'].includes(k) || !s.hp || !s.bossHp) return;
  event.preventDefault();
  if (start < 0) start = now;
  keys.add(k);
  if (k === 'Space' && s.dashReady) {
    dashAt = now;
    s.dashReady = false;
    dir = keys.has('KeyA') ? -1 : keys.has('KeyD') ? 1 : 0;
    fromX = s.x;
    fromY = s.y;
  }
  if (k === 'KeyJ' && s.pulseReady) {
    cast = now;
    pending = s.boon === 'echo' ? 2 : 1;
    s.pulseReady = false;
  }
}
window.addEventListener('keydown', keyDown);
window.addEventListener('keyup', event => keys.delete(event.code));

function update(dt: number) {
  if (start < 0 || !s.hp || !s.bossHp) return;
  const dash = now - dashAt, elapsed = now - start;
  s.dashReady = dash >= 800;
  s.pulseReady = now - cast >= 640;
  if (dash < 224) {
    const t = 1 - (1 - dash / 224) ** 2;
    s.x = fromX + dir * 192 * t;
    s.y = fromY + (dir ? 96 : -164) * t;
  } else {
    const dx = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    s.x += dx * dt * 0.29;
    s.y += (Math.abs(dx) * 0.5 + Number(keys.has('KeyS')) - Number(keys.has('KeyW'))) * dt * 0.29;
  }
  s.x = Math.min(1020, Math.max(260, s.x));
  s.y = Math.max(250, Math.min(564, s.y));
  if (s.boon === 'none' && Math.abs(s.y - 524) < 28 && Math.abs(Math.abs(s.x - 640) - 192) < 35) {
    s.boon = s.x < 640 ? 'echo' : 'ward';
    s.shield = s.boon === 'ward';
  }
  if (pending && now - cast >= (pending === 1 && s.hits && now - hit < 400 ? 304 : 96)) {
    pending--;
    hit = now;
    s.hits++;
    s.bossHp--;
  }
  if (!s.bossHp) return;
  if (elapsed >= s.bursts * 1600 + 1000) {
    burst = now;
    s.bursts++;
    blocked = false;
    if (Math.hypot(s.x - s.targetX, (s.y - targetY) * 2) < 150) {
      if (s.shield) { s.shield = false; blocked = true; }
      else s.hp--;
    }
  }
  if (elapsed >= s.bursts * 1600 && elapsed - dt < s.bursts * 1600) {
    s.targetX = s.x;
    targetY = s.y;
  }
}
function text(value: string, x: number, y: number, size = 18, color = ivory, align: CanvasTextAlign = 'center') {
  c.font = 'bold ' + size + 'px "Microsoft YaHei", sans-serif';
  c.fillStyle = color;
  c.textAlign = align;
  c.shadowBlur = 6;
  c.shadowColor = '#000d';
  c.fillText(value,x,y);
  c.shadowBlur = 0;
}
function oval(x: number,y: number,r: number,ry: number,line: string,fill = 'transparent',width = 2) {
  c.beginPath(); c.ellipse(x,y,r,ry,0,0,Math.PI*2);
  c.fillStyle = fill; c.fill(); c.strokeStyle = line; c.lineWidth = width; c.stroke();
}
function path(d: string, fill: string, edge = 'transparent', width = 2) {
  const shape = new Path2D(d);
  c.fillStyle = fill; c.fill(shape); c.strokeStyle = edge; c.lineWidth = width; c.stroke(shape);
}
function rays(x: number,y: number,t: number,color: string) {
  if (t >= 1) return;
  c.save(); c.translate(x,y);
  c.globalAlpha = 1-t;
  for (let i=0;i<18;i++) {
    c.rotate(Math.PI/9);
    c.save(); c.translate(16+t*(70+i%4*24),0); c.scale(1-t,1);
    path('M0 0L34 -5L62 0L27 4Z',color);
    c.restore();
  }
  c.restore();
}
function pulseIcon() {
  path('M0 -25Q5 -5 23 0Q6 4 0 23Q-6 4 -23 0Q-5 -5 0 -25Z',ivory);
  oval(0,0,16,16,gold);
}
function blessing(x: number, echo: boolean) {
  const color = echo ? mint : gold;
  const y = 524;
  oval(x,y,58,23,color,'#09162bb0');
  oval(x,y,47,17,color);
  c.save(); c.translate(x,y-39 + Math.sin(now/310)*4);
  c.shadowColor = color; c.shadowBlur = 14;
  path('M0 -32L29 0L0 32L-29 0Z','#0b1c30',color,3);
  if (echo) path('M-14 -4L0 -17L14 -4L0 -9Z M-14 9L0 -4L14 9L0 3Z',mint);
  else path('M-12 -10L0 -15L12 -10L9 7L0 16L-9 7Z',gold);
  c.restore();
  text(echo ? 'A   回 声' : 'D   结 界',x,y+48,19,color);
}
function draw() {
  const flash = now - hit, boom = now - burst, rush = now - dashAt;
  const time = start < 0 ? 0 : now - start - s.bursts * 1600;
  c.drawImage(sprite('court'),0,0);
  for (let i=0;i<85;i++) {
    const x = (i*313 + now*.04)%1280, y = (i*59 + now*.27)%720;
    c.fillStyle = '#a8f0ff42'; c.fillRect(x,y,1,10);
  }
  oval(844,292,163,45,'transparent','#03132199');
  c.save(); c.translate(851 + (flash < 112 ? 15 : 0),235 + Math.sin(now/340)*7);
  c.rotate(Math.sin(now/430)*.038 + (flash < 112 ? .07 : 0));
  c.save(); c.rotate(.22*Math.sin(now/250));
  path('M-16 -12Q87 -150 181 -128L112 -91L185 -92Q98 -23 -16 -12','#126079','#77dccc',3);
  c.restore();
  c.drawImage(sprite('beast'),-145,-160);
  c.restore();
  if (time >= 0 && s.hp && s.bossHp) {
    const r = 150, x = s.targetX;
    oval(x,targetY,r,r/2,'#ff7365','#d726374f',4);
    oval(x,targetY,136,68,'#ffad71');
    const f = Math.max(0,1-time/1000);
    oval(x,targetY,132*f,66*f,'#ff9559','#ff452a3a',4);
    c.save(); c.translate(x,targetY); c.scale(1,.5);
    for (let i=0;i<16;i++) {
      c.rotate(Math.PI/8);
      path('M-7 -150L0 -131L7 -150Z','#ffdf9e');
    }
    c.restore();
  }
  if (boom < 400) {
    const t = boom/400;
    oval(s.targetX,targetY,148+t*32,74+t*16,blocked ? gold : red,'#ff671843',12*(1-t));
    rays(s.targetX,targetY-30,t,blocked ? gold : red);
  }
  if (s.boon === 'none') { blessing(448,true); blessing(832,false); }
  const leap = rush < 224 ? Math.sin(Math.PI*rush/224) : 0;
  oval(s.x,s.y,43,14,'#9afbff','#07111eaa');
  if (leap) {
    c.save(); c.globalAlpha = .38; c.drawImage(sprite('runner'),fromX-52,fromY-128); c.restore();
  }
  c.save(); c.translate(s.x,s.y-26*leap);
  if (dir < 0 && leap) c.scale(-1,1);
  c.rotate(.38*leap + (now-cast < 144 ? .21 : 0));
  c.translate(0,Math.sin(now/220)*2);
  path('M-10 -70 Q-65 -64 -104 '+(-90+12*Math.sin(now/140))+' Q-63 -89 -60 -94 L-106 -116 Q-53 -102 -10 -87Z','#ed4625','#ffac54');
  c.drawImage(sprite('runner'),-52,-128);
  if (s.shield) oval(0,-58,75,86,gold,'#ffb83a25',4);
  c.restore();
  if (now-cast < 384) {
    const t = (now-cast)%208/96;
    if (t < 1 && (now-cast < 208 || s.boon === 'echo')) {
      c.save(); c.translate(s.x+(800-s.x)*t,s.y-72+(177-s.y)*t); pulseIcon(); c.restore();
    }
  }
  rays(802,248,flash/240,ivory);
  if (flash < 500) text(s.hits+'  段',723,200-flash*.06,28,gold);
  const shade = c.createLinearGradient(0,0,0,720);
  shade.addColorStop(0,'#02091be6'); shade.addColorStop(.19,'#02091b00');
  shade.addColorStop(.79,'#02091b00'); shade.addColorStop(1,'#02091beb');
  c.fillStyle = shade; c.fillRect(0,0,1280,720);
  text('沉 钟 庭    /    07',42,53,23,ivory,'left');
  text('潮 逆     •     雨 祭',43,81,16,gold,'left');
  text('镇 潮 使    ·    蚀 月',640,44,23);
  path('M413 62H867L851 76H429Z','#190f1f',gold);
  c.fillStyle = '#ee5b47'; c.fillRect(428,65,424*s.bossHp/6,8);
  text('R   重试',1226,56,18,ivory,'right');
  for (let i=0;i<3;i++) {
    c.save(); c.translate(72+i*40,649);
    path('M0 -21L16 0L0 21L-16 0Z',s.hp>i ? red : '#14243c',gold);
    path('M0 -14L5 0L0 13L-6 0Z',s.hp>i ? ivory : '#374458');
    c.restore();
  }
  text(s.boon === 'none' ? '夺取一枚潮印' : s.boon === 'echo' ? '回声   /   双响' : s.shield ? '结界   /   护身' : '结界   /   已破',206,657,21,s.shield ? gold : ivory,'left');
  for (const x of [556,724]) {
    c.save(); c.translate(x,644); c.drawImage(sprite('socket'),-40,-40);
    if (x === 556) path('M-20 -14L2 0L-20 14L-12 0Z M-1 -17L24 0L-1 17L8 0Z',mint);
    else pulseIcon();
    const fraction = x === 556 ? rush/800 : (now-cast)/640;
    if (fraction < 1) {
      c.fillStyle = '#000b'; c.fillRect(-30,-30+60*fraction,60,60*(1-fraction));
      text((1-fraction).toFixed(1),0,7,20);
    }
    c.restore();
  }
  text('空格 · 闪避',556,708,17);
  text('J · 脉冲',724,708,17);
  text('W A S D   移动',1226,657,18,ivory,'right');
  if (!s.hp || !s.bossHp) text(s.hp ? '潮 息    /    R 再战' : '沉 没    /    R 再战',640,350,42);
  if (paused) text('暂 停   /   P 继续',640,340,36);
}
function tick(t: number) {
  const delta = Math.min(50,t-last);
  if (!paused) { now += delta; update(delta); }
  last = t;
  draw();
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
