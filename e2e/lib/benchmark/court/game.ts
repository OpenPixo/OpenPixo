// One playable encounter. This browser entry is type-stripped into the local offline build.
function runCourt() {
  const canvas = document.querySelector('canvas')!;
  const screen = canvas.getContext('2d',{alpha:false})!;
  const landscape = document.createElement('canvas');
  const trim = document.createElement('canvas');
  let g = screen;
  const texture = (id:string) => document.getElementById(id) as HTMLImageElement;
  const court = texture('court'), hero = texture('runner'), beast = texture('beast');
  const relics = texture('relics'), socket = texture('socket');
  const ivory = '#fff2d2', gold = '#edc887', brass = '#b59158', red = '#ff6840', jade = '#65ffe6';
  const turn = Math.PI*2, clamp = (f:number) => Math.min(1,Math.max(0,f));
  const serif = '"STKaiti","KaiTi","STSong",serif', ui = '"Microsoft YaHei",sans-serif';
  const keys = new Set<string>();
  const cursor = { x:-1,y:-1 };
  const settings = { sound:true, shake:true };
  try { Object.assign(settings,JSON.parse(localStorage.getItem('sunken-court') ?? '{}')); } catch { /* storage optional */ }
  const options = ['继续战斗','操作与潮印','声音','镜头震动','重新挑战'];
  let paused = false, guide = false, selection = 0, pad = false, mouse = false, focusLost = false;
  let destination: {x:number; y:number} | undefined;
  let last = 0, now = 0, size = 1, beat = -1;
  let steerX = 0, steerY = 0;
  const fresh = () => ({
    x:640, y:428, hp:3, bossHp:6, hits:0, boon:'none', shield:false,
    dashReady:true, pulseReady:true, bursts:0, targetX:640, targetY:428,
    started:-1, landed:-3000, dash:-3000, cast:-3000, hit:-3000, burst:-3000, hurt:-3000,
    dx:0, dy:0, originX:0, originY:0, castX:0, castY:0, nextStrike:0, strikes:0,
    blocked:false, moving:false, facing:1, ended:-1,
  });
  let s = fresh();
  const state = () => ({...s,phase:paused?'paused':!s.hp?'defeat':!s.bossHp?'victory':'playing'});
  Object.assign(window,{openpixoState:state});

  // Audio starts only after input. Short attack envelopes distinguish a warning, an impact and a ward.
  let audio: AudioContext | undefined;
  function wake() {
    if (!settings.sound || !window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state==='suspended') void audio.resume().catch(()=>{});
  }
  function note(hz:number, length:number, gain:number, x=640, delay=0, end=hz, type:OscillatorType='sine') {
    if (!audio || !settings.sound || audio.state!=='running') return;
    const t = audio.currentTime+delay;
    const o=audio.createOscillator(), a=audio.createGain(), pan=audio.createStereoPanner();
    pan.pan.value=(x-640)/800;
    o.type=type;
    o.frequency.setValueAtTime(hz,t);
    o.frequency.exponentialRampToValueAtTime(end,t+length);
    a.gain.setValueAtTime(.0001,t);
    a.gain.exponentialRampToValueAtTime(gain,t+.008);
    a.gain.exponentialRampToValueAtTime(.0001,t+length);
    o.connect(a).connect(pan).connect(audio.destination);
    o.start(t); o.stop(t+length+.02);
  }
  function chime(base:number,x:number) {
    [1,1.5,2,2.99].forEach((f,i)=>note(base*f,1.4-i*.15,.078/(1+i),x,i*.044));
  }
  function pause(show:boolean) {
    if (s.ended>=0) return;
    paused=show; guide=false; selection=0;
    keys.clear(); steerX=0; steerY=0; destination=undefined;
    note(show?350:520,.24,.07);
  }
  function reset() {
    s=fresh(); keys.clear(); guide=false; paused=false; beat=-1; selection=0; destination=undefined;
    chime(196,640);
  }
  function select(index:number) {
    if (guide) {guide=false;return;}
    if (index===0) pause(false);
    if (index===1) guide=true;
    if (index===2 || index===3) {
      const key=index===2?'sound':'shake';
      settings[key]=!settings[key];
      if (settings.sound) { wake(); note(523,.3,.06); }
      try { localStorage.setItem('sunken-court',JSON.stringify(settings)); } catch { /* local file */ }
    }
    if (index===4) reset();
  }
  function direction() {
    if (destination && !pad) {
      const dx=destination.x-s.x, dy=destination.y-s.y;
      const distance=Math.hypot(dx,dy);
      if(distance>3) return {x:dx/distance,y:dy/distance};
      destination=undefined;
    }
    const horizontal = Number(keys.has('KeyD'))-Number(keys.has('KeyA'));
    const vertical = Number(keys.has('KeyS'))-Number(keys.has('KeyW'));
    return { x: steerX || horizontal, y:steerY || vertical || (s.boon==='none' && horizontal ? .5 : 0) };
  }
  function act(key:string, runeX?:number) {
    wake();
    if (key==='KeyR' || (s.ended>=0 && key==='Enter')) {reset();return;}
    if (s.ended>=0) return;
    if (key==='KeyP'||key==='Escape') {
      if (guide) guide=false;
      else pause(!paused);
      return;
    }
    if (paused) {
      if (['KeyS','ArrowDown','KeyW','ArrowUp'].includes(key) && !guide) {
        selection=(selection+(['KeyS','ArrowDown'].includes(key)?1:options.length-1))%options.length;
        note(480,.08,.04);
      }
      if (key==='Enter'||key==='Space'||key==='KeyJ') select(selection);
      return;
    }
    if (!['KeyW','KeyS','KeyA','KeyD','KeyJ','Space','Stick','Walk'].includes(key)) return;
    keys.add(key);
    if (s.started<0) { s.started=now; note(164,.8,.08,640,0,82); }
    if (key==='Space' && s.dashReady) {
      const d=direction();
      // Cut a directional dash short at a rune on its path. Walking stays free.
      const target=runeX ?? (d.x<0?448:832);
      const dx=target-s.x, dy=524-s.y, dist=Math.hypot(dx,dy);
      const heading=(dx*d.x+dy*d.y)/(dist*Math.hypot(d.x,d.y));
      if(s.boon==='none' && (runeX!==undefined || (heading>.94 && dist<=242))) {
        const reach=Math.min(1,242/Math.max(dist,1));
        s.dx=dx*reach; s.dy=dy*reach;
      } else {
        s.dx=d.x*192; s.dy=(d.x||d.y) ? d.y*192 : -168;
      }
      destination=undefined;
      s.dash=now; s.dashReady=false;
      s.originX=s.x; s.originY=s.y;
      note(710,.31,.055,s.x+s.dx,0,82,'triangle');
    }
    if (key==='KeyJ' && s.pulseReady) {
      s.cast=now; s.pulseReady=false; s.facing=s.x<804?1:-1;
      s.castX=s.x; s.castY=s.y;
      s.strikes=s.boon==='echo'?2:1;
      s.nextStrike=now+112;
      note(178,.21,.10,s.x,0,846,'triangle');
    }
  }
  window.addEventListener('keydown',e=>{
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code==='Space'||e.code.startsWith('Arrow')) e.preventDefault();
    if (!e.repeat) {pad=false;mouse=false;destination=undefined;act(e.code);}
  });
  window.addEventListener('keyup',e=>keys.delete(e.code));
  window.addEventListener('blur',()=>{
    keys.clear(); focusLost=true;
    if (s.started>=0 && s.ended<0) pause(true);
  });
  window.addEventListener('focus',()=>{focusLost=false;});
  function hover() {
    if (s.ended>=0) return Math.abs(cursor.x-640)<128 && Math.abs(cursor.y-471)<31 ? 'retry':'';
    if (paused) {
      if (guide) return Math.abs(cursor.x-640)<127 && Math.abs(cursor.y-530)<25?'back':'';
      const index=Math.round((cursor.y-272)/56);
      if (Math.abs(cursor.x-640)<155 && Math.abs(cursor.y-272-index*56)<24 && index>=0 && index<5) return 'menu'+index;
      return '';
    }
    if (Math.hypot(cursor.x-1224,cursor.y-49)<30) return 'pause';
    for(const [x,name] of [[556,'dash'],[724,'pulse']] as const)
      if (Math.hypot(cursor.x-x,cursor.y-644)<42) return name;
    if (s.boon==='none') for (const x of [448,832])
      if (Math.hypot(cursor.x-x,cursor.y-502)<49 ||
          (Math.abs(cursor.x-x)<=77 && Math.abs(cursor.y-552)<=17)) return x===448?'echo':'ward';
    return '';
  }
  function point(e: PointerEvent) {
    const box=canvas.getBoundingClientRect();
    cursor.x=(e.clientX-box.left)*1280/box.width;
    cursor.y=(e.clientY-box.top)*720/box.height;
    const hit=hover();
    canvas.style.cursor=hit?'pointer':'default';
    if(hit.startsWith('menu')) selection=Number(hit.slice(4));
  }
  canvas.addEventListener('pointermove',point);
  canvas.addEventListener('pointerleave',()=>{cursor.x=-1;cursor.y=-1;});
  canvas.addEventListener('pointerdown',e=>{
    if (e.button!==0) return;
    pad=false; mouse=true;
    point(e);
    const hit=hover();
    if (hit.startsWith('menu')||hit==='back') select(selection);
    else if(hit==='pause') act('KeyP');
    else if(hit==='retry') act('KeyR');
    else if(hit==='dash'||hit==='pulse') act(hit==='dash'?'Space':'KeyJ');
    else if(hit==='echo'||hit==='ward') act('Space',hit==='echo'?448:832);
    else if (!paused && s.ended<0 && cursor.x>=274 && cursor.x<=1012 && cursor.y>=239 && cursor.y<=562) {
      destination={x:cursor.x,y:cursor.y};
      act('Walk');
    }
  });
  let held:boolean[]=[];
  function pollPad() {
    const device=navigator.getGamepads?.()?.find(p=>p?.connected);
    if (!device) {
      if (pad) {pad=false;held=[];pause(true);}
      steerX=steerY=0;return;
    }
    const axis = (v=0)=>Math.abs(v)<.25 ? 0 : v;
    steerX=axis(device.axes[0]); steerY=axis(device.axes[1]);
    if (!paused && (steerX||steerY)) { pad=true; destination=undefined; if(s.started<0) act('Stick'); }
    for(const [i,key] of [[0,paused||s.ended>=0?'Enter':'Space'],[1,'Escape'],[2,'KeyJ'],[3,'KeyR'],[9,'KeyP'],[12,'ArrowUp'],[13,'ArrowDown']] as const) {
      const down=!!device.buttons[i]?.pressed;
      if (down && !held[i]) {pad=true;act(key);}
      held[i]=down;
    }
  }
  function update(dt:number) {
    if (s.started<0 || s.ended>=0) return;
    const elapsed=now-s.started, dash=now-s.dash;
    s.dashReady=dash>=800; s.pulseReady=now-s.cast>=640;
    const dir=direction();
    s.moving=!!(dir.x||dir.y);
    if (dash<224) {
      const f=1-(1-dash/224)**2;
      s.x=s.originX+s.dx*f; s.y=s.originY+s.dy*f;
      s.facing=s.dx<0?-1:1;
    } else {
      const distance=destination ? Math.min(dt*.29,Math.hypot(destination.x-s.x,destination.y-s.y)) : dt*.29;
      s.x+=dir.x*distance; s.y+=dir.y*distance;
      if (dir.x) s.facing=Math.sign(dir.x);
      else if (!s.moving) s.facing=s.x<840 ? 1 : -1;
    }
    s.x=Math.max(274,Math.min(1012,s.x));
    s.y=Math.max(239,Math.min(562,s.y));
    if (s.boon==='none' && Math.hypot(Math.abs(s.x-640)-192,(s.y-524)*1.45)<41) {
      s.boon=s.x<640?'echo':'ward'; s.shield=s.boon==='ward'; s.landed=now;
      chime(s.shield?330:494,s.x);
    }
    if(s.strikes && now>=s.nextStrike) {
      s.strikes--; s.nextStrike+=208; s.hit=now; s.bossHp--; s.hits++;
      note(160,.24,.13,813,0,44,'triangle'); note(s.strikes?920:1300,.15,.049,813);
    }
    if (s.bossHp && elapsed>=s.bursts*1600+1000) {
      s.burst=now; s.bursts++; s.blocked=false;
      note(88,.57,.19,s.targetX,0,32);
      if (Math.hypot(s.x-s.targetX,2*(s.y-s.targetY))<150) {
        if(s.shield) {s.shield=false;s.blocked=true;chime(554,s.x);}
        else {s.hp--;s.hurt=now;note(181,.35,.088,s.x,0,60,'sawtooth');}
      }
    }
    if(elapsed>=s.bursts*1600 && elapsed-dt<s.bursts*1600) {
      s.targetX=s.x; s.targetY=s.y;
      note(220,.74,.077,s.x,0,414);
    }
    if(!s.hp||!s.bossHp) {
      s.ended=now; s.strikes=0; s.moving=false;
      if(s.hp) {chime(294,s.x);chime(440,640);}
      else note(146,2,.17,s.x,0,40);
    }
    const index=Math.floor(elapsed/400);
    if (index!==beat) {
      beat=index;
      note([73,110,98,147,65,98,110,196][index%8]!,1.7,.045,448);
      if(index%2===0)note(80,.36,.06,640,0,34);
    }
  }

  // All coordinates here are in the same design space as the replay and HUD anchors.
  function label(value:string,x:number,y:number,px:number,color=ivory,align:CanvasTextAlign='center',font=ui) {
    g.save(); g.fillStyle=color; g.font=(font===serif?'600 ':'500 ')+px+'px '+font;
    g.textAlign=align;g.textBaseline='middle';g.shadowColor='#010508';g.shadowBlur=5;
    g.fillText(value,x,y);g.restore();
  }
  function gradient(y:number,h:number,colors:string[]) {
    const fill=g.createLinearGradient(0,y,0,y+h);
    colors.forEach((color,i)=>fill.addColorStop(i/(colors.length-1),color));
    return fill;
  }
  function line(x:number,y:number,w:number,color:string,h=1) {
    const a=g.createLinearGradient(x,y,x+w,y);
    a.addColorStop(0,'transparent'); a.addColorStop(.24,color); a.addColorStop(.76,color); a.addColorStop(1,'transparent');
    g.fillStyle=a;g.fillRect(x,y,w,h);
  }
  function path(d:string,fill:string|CanvasGradient,edge='transparent',w=1) {
    const p=new Path2D(d);g.fillStyle=fill;g.fill(p);g.strokeStyle=edge;g.lineWidth=w;g.stroke(p);
  }
  function oval(x:number,y:number,w:number,h:number,edge:string,fill:string|CanvasGradient='transparent',width=1) {
    g.beginPath();g.ellipse(x,y,w,h,0,0,turn);g.fillStyle=fill;g.fill();g.strokeStyle=edge;g.lineWidth=width;g.stroke();
  }
  function glow(x:number,y:number,w:number,h:number,color:string) {
    g.save();g.translate(x,y);g.scale(1,h/w);
    const p=g.createRadialGradient(0,0,0,0,0,w);p.addColorStop(0,color);p.addColorStop(1,'transparent');
    g.fillStyle=p;g.fillRect(-w,-w,w*2,w*2);g.restore();
  }
  function relic(i:number,x:number,y:number,width:number) {
    g.drawImage(relics,(i%3)*418+2,Math.floor(i/3)*418+2,414,414,x-width/2,y-width/2,width,width);
  }
  function sprite(i:number,x:number,y:number,scale:number,flip=1) {
    const anchors=[[212,396],[211,384],[231,391],[151,408],[196,371],[179,383],[230,371],[200,379],[185,391]];
    const [ax,ay]=anchors[i]!;
    g.save();g.translate(x,y);g.scale(scale*flip,scale);
    g.drawImage(hero,i%3*418,Math.floor(i/3)*418,418,418,-ax!,-ay!,418,418);g.restore();
  }
  function sparks(x:number,y:number,t:number,tint:string,n=24) {
    if (t>=1 || t<0) return;
    g.save();g.globalCompositeOperation='lighter';g.translate(x,y);
    glow(0,0,92*(1-t),89*(1-t),tint+'c0');
    for(let i=0;i<n;i++) {
      g.rotate(2.4);
      const r=9+(1-(1-t)**3)*(28+(i*23)%92);
      g.globalAlpha=1-t;
      g.fillStyle=i%3?tint:ivory;
      g.fillRect(r,0,(4+i%7*4)*(1-t),.7+i%3);
    }
    g.restore();
  }
  function telegraph(left:number) {
    if (s.ended>=0) return;
    const {targetX:x,targetY:y}=s;
    if (left>=0) {
      const f=clamp(left/1000);
      g.save();g.translate(x,y);g.scale(1,.51);
      g.shadowBlur=13;g.shadowColor='#ff2506';
      oval(0,0,150,150,'#ff572d',gradient(-144,288,['#bd271a5a','#c01c1120','#ff461958']),3);
      oval(0,0,144,144,'#ffd0a1aa');
      g.shadowBlur=0;
      g.rotate(now*.00031);
      for(let j=0;j<32;j++) {
        g.rotate(turn/32);
        if(j%4===0)path('M-12 -156L0 -141 12 -156 0 -150Z','#ffa66e');
        else {g.fillStyle='#ef674d';g.fillRect(-1,-153,2,8);}
      }
      g.beginPath();g.arc(0,0,136,-1.57,turn*(s.started<0?.74:1-f)-1.57);
      g.strokeStyle='#ffae6c';g.lineWidth=4;g.stroke();
      if(s.started>=0)oval(0,0,135*f,135*f,'#ff5639', 'transparent',3);
      g.restore();
      glow(x,y,155,78,'#ff381535');
      if(f<.25 && s.started>=0)glow(x,y,164,100,'#ff3c226d');
    }
    const t=(now-s.burst)/445;
    if(t<1) {
      g.save();g.globalAlpha=1-t;
      const r=140*t**.45;
      glow(x,y,190,106,'#ff4427cc');
      oval(x,y,r,r/2,'#ffc18b','#ff5b3228',9*(1-t));
      for(let i=0;i<31;i++){
        const a=i*2.4,bx=x+Math.cos(a)*r,by=y+Math.sin(a)*r*.5;
        g.fillStyle=gradient(by,-80,['#ffb168b5','transparent']);
        g.fillRect(bx,by,3+i%6,-(15+i%5*10));
      }
      g.restore();sparks(x,y-50,t,s.blocked?gold:red);
    }
  }
  function pickup(x:number,index:number) {
    const isEcho=index===6, color=isEcho?jade:'#ffca63';
    const selected=hover()===(isEcho?'echo':'ward');
    const wave=Math.sin(now*.003+index);
    glow(x,523,68,22,color+'88');
    oval(x,524,41,12,color+'ba');
    oval(x,524,49+wave*3,16,color+'68');
    glow(x,490,52,66,color+'53');
    for(let j=0;j<12;j++) {
      const l=(now*.00066+j/12)%1;
      g.fillStyle=color+'bc';
      g.fillRect(x+Math.sin(j*7.8)*27,520-l*70,1.6,1.6);
    }
    relic(index,x,488+wave*4,selected?74:62);
    g.save();g.translate(x,552);
    path('M-77 0L-57 -16H57L77 0L57 16H-57Z','#07141adf',color+'86');
    label(pad ? (isEcho?'↙':'↘') : (isEcho?'A':'D'),-37,1,15,color);
    g.fillStyle=color+'99';g.fillRect(-20,-7,1,14);
    label(isEcho?'回声':'结界',16,1,19,ivory,'center',serif);g.restore();
  }
  function actors(left:number) {
    const flash=now-s.hit,rush=now-s.dash, cast=now-s.cast, pain=now-s.hurt;
    const charge=left>=0 && left<384 && s.started>=0;
    const attacking=now-s.burst<230;
    const pose=flash<176 || !s.bossHp?3:attacking?2:charge?1:0;
    const shift=charge?12:attacking?-16:0;
    const bx=688+shift+Math.max(0,1-flash/180)*26;
    const by=87+Math.sin(now*.0024)*3;
    g.save();
    if(!s.bossHp)g.globalAlpha=clamp(1-(now-s.ended)/600);
    glow(884,320,210,55,'#000000cb');
    glow(880,309,167,42,'#051116af');
    glow(771,339,72,16,'#020914e0');
    glow(952,335,72,15,'#020914e0');
    const paintBoss = ()=>g.drawImage(beast,pose%2*768,Math.floor(pose/2)*512,768,512,bx,by,411,274);
    g.save();g.translate(0,486);g.scale(1,-.39);g.globalAlpha*=.15;paintBoss();g.restore();
    if(charge)glow(836,245,190,140,'#ef503ecc');
    paintBoss();
    if(flash<150) {
      g.save(); g.globalCompositeOperation='lighter';g.globalAlpha*=.64*(1-flash/150);paintBoss();g.restore();
    }
    if(pose===0){
      glow(bx+106,by+176,19,11,'#00ffe7af');glow(bx+133,by+183,21,12,'#6effe69e');
    }
    g.restore();
    const a=Math.sin(Math.PI*clamp(rush/222));
    const form=!s.hp?8:pain<210?7:rush<60?1:rush<206?4:rush<276?6:
      cast<79?1:cast<228?2:s.moving?[3,4,5,1][Math.floor(now/92)%4]!:0;
    const y=s.y-28*a;
    glow(s.x,s.y-3,54,18,'#000000ec');
    g.save();g.translate(s.x,s.y);g.scale(1,-.32);g.globalAlpha=.24;sprite(form,0,0,.334,s.facing);g.restore();
    if(a>0) {
      for(let i=1;i<=3;i++) {
        g.save();g.globalAlpha=.23*a/i;
        sprite(4,s.x-s.dx*i*.18,y-s.dy*i*.18,.34,s.facing);g.restore();
      }
    }
    if(s.shield) {
      glow(s.x,s.y-63,85,97,'#ffbc4263');
      oval(s.x,s.y-64,75,84,'#ffe598a1','#f8b03212',2);
      oval(s.x,s.y-64,69,82,'#ffc3765a');
    }
    if(s.hp)oval(s.x,s.y,35,11,'#ffdf97c9','transparent',1.4);
    const bounce=form===0 ? 1.3*Math.sin(now*.004) : 0;
    g.save();g.shadowBlur=5;g.shadowColor='#ffbe77ac';
    sprite(form,s.x,y+bounce,.36,s.facing);
    g.shadowBlur=0;g.globalCompositeOperation='lighter';g.globalAlpha=.23;
    sprite(form,s.x,y+bounce,.36,s.facing);g.restore();
    if(s.shield)relic(7,s.x,s.y-153,30);
    if(s.boon!=='none') sparks(s.x,s.y-58,(now-s.landed)/410,s.boon==='echo'?jade:gold,17);
    if(s.started>=0 && s.ended<0) {
      const msg=s.blocked && now-s.burst<440?'格 挡':pain<440?'受 击':'';
      if(msg)label(msg,s.x,s.y-157,21,msg==='格 挡'?gold:red,'center',serif);
    }
    for(const offset of s.boon==='echo'?[0,208]:[0]) {
      const t=(cast-offset)/162;
      if(t<0 || t>=1)continue;
      const x=s.castX,y0=s.castY-83,endX=815,endY=245,tint=offset?jade:'#ff9653';
      g.save();g.globalCompositeOperation='lighter';
      const arc=(u:number)=>y0+(endY-y0)*u-Math.sin(u*Math.PI)*(offset?-49:62);
      const u=clamp(t*1.4);
      for(let i=0;i<19;i++) {
        const f=u-i*.038;
        if(f<0)continue;
        g.globalAlpha=1-i/19;
        glow(x+(endX-x)*f,arc(f),14-i*.5,14-i*.5,tint);
      }
      g.restore();
    }
    sparks(815,251,flash/238,s.hits%2?red:jade,32);
    if(flash<480) {
      label(s.hits+'  击',628,216-flash*.065,27,s.hits%2?ivory:gold,'center',serif);
    }
  }

  function panel(x:number,y:number,w:number,h:number,selected=false) {
    g.save();g.translate(x,y);
    const a=w/2,b=h/2;
    path('M'+(-a+10)+' '+(-b)+'H'+(a-10)+'L'+a+' '+(-b+10)+'V'+(b-10)+'L'+(a-10)+' '+b+'H'+(-a+10)+'L'+(-a)+' '+(b-10)+'V'+(-b+10)+'Z',
      gradient(-b,h,selected?['#af854e','#765431']:['#13242dfc','#071219fa']),selected?'#ffdd9f':'#b7925c98');
    line(-a,-b+2,w,selected?'#ffdd9f':'#edc88759');
    g.restore();
  }
  function bar(x:number,y:number,w:number,h:number,value:number,n:number) {
    g.save();g.translate(x,y);
    path('M-10 0L0 -'+h/2+'H'+w+'L'+(w+10)+' 0L'+w+' '+h/2+'H0Z','#180f15','#b49157',1.3);
    const inner=w-2;
    g.fillStyle=gradient(-h/2,h,['#ffce84','#f8754d','#c92e24','#721522','#ef713d']);
    g.fillRect(1,-h/2+2,inner*value,h-4);
    for(let i=1;i<n;i++) {
      const split=inner*i/n;
      g.fillStyle='#3e2117';g.fillRect(split,-h/2+1,2,h-2);
      g.fillStyle='#fed493';g.fillRect(split,-h/2,2,3);
    }
    g.restore();
  }
  function keycap(x:number,y:number,key:string) {
    const w=key.length>1?49:28;
    g.save();g.translate(x,y);g.fillStyle='#0a1018ed';g.strokeStyle='#d4b075';
    g.beginPath();g.roundRect(-w/2,-11,w,22,5);g.fill();g.stroke();
    label(key,0,.5,14,ivory);g.restore();
  }
  function slot(x:number,id:number,t:number) {
    const skill=id===3;
    const over=hover()===(skill?'dash':'pulse') && !paused;
    if(over)glow(x,644,73,62,'#efc777a5');
    g.drawImage(socket,x-40,604,80,80);
    g.save();
    g.beginPath();g.arc(x,644,29,0,turn);g.clip();
    relic(id,x,644,67);
    if(t<1) {
      g.beginPath();g.moveTo(x,644);g.arc(x,644,32,-Math.PI/2+t*turn,Math.PI*1.5);g.closePath();
      g.fillStyle='#020813d9';g.fill();
      label((Math.ceil((1-t)*(skill?8:6.4))/10).toFixed(1),x,644,21,ivory);
    }
    g.restore();
    const key=skill?(pad?'A':'空格'):(pad?'X':'J');
    keycap(x,678,key);
    label(skill?'闪 身':'脉 冲',x+(skill?-52:52),644,18,ivory,skill?'right':'left',serif);
  }
  // Paint the stationary ornaments once per resize. Timers, buttons and health stay live.
  function ornaments() {
    g.fillStyle=gradient(0,125,['#02090cee','#04101a82','transparent']);g.fillRect(0,0,1280,125);
    g.fillStyle=gradient(577,143,['transparent','#020b12ac','#02080def']);g.fillRect(0,577,1280,143);
    relic(5,61,53,56);
    label('沉钟庭',99,42,27,ivory,'left',serif);
    label('第 七 境   ·   雨 祭',100,71,14,gold,'left');
    line(85,88,145,'#ccad6d9e');
    label('镇潮使  ·  蚀月',640,33,25,ivory,'center',serif);
    line(403,74,474,'#c29d63a8');
    relic(2,396,58,60);
    relic(8,866,61,20);
    relic(0,78,641,95);
    label('绛 澜',134,616,23,ivory,'left',serif);
    line(412,673,456,'#ab8857a9');
    relic(8,640,646,24);
    line(948,643,300,'#dcbe83ba');
  }
  function hud() {
    g.save();g.resetTransform();
    for(const y of [0,Math.floor(577*size)]) {
      const height=Math.min(Math.ceil(144*size),canvas.height-y);
      g.drawImage(trim,0,y,canvas.width,height,0,y,canvas.width,height);
    }
    g.restore();
    bar(425,61,430,14,s.bossHp/6,6);
    if (s.started>=0 && s.ended<0) {
      const f=(now-s.started-s.bursts*1600)/1000;
      if(f>=0) {
        line(556,98,168,'#5c2117',2);line(556,98,168*f,'#ffb578',2);
        label('潮 爆',640,85,15,'#ffcc97');
      }
    }
    const over=hover()==='pause';
    oval(1224,49,20,20,over?ivory:brass,'#06121ac4');
    g.fillStyle=over?ivory:gold;g.fillRect(1219,42,3,14);g.fillRect(1226,42,3,14);
    label(pad?'Start':'Esc',1189,50,15,ivory,'right');

    label(s.hp+'  /  3',335,616,16,ivory,'right');
    bar(135,641,201,15,s.hp/3,3);
    const buff=s.boon==='echo', has=s.boon!=='none';
    if(has)relic(buff?6:7,145,671,31);
    label(!has?'尚未绑定潮印':buff?'回声   ·   双重脉冲':s.shield?'结界   ·   护身':'结界   ·   已消耗',has?169:134,672,16,has?(buff?jade:gold):'#e3d4ba','left');
    slot(556,3,(now-s.dash)/800);
    slot(724,4,(now-s.cast)/640);

    const action=has?'击破镇潮使':'择一潮印';
    const hint=pad ? (has?'左杆移动    X  脉冲':'左杆斜向 + A 闪身取印')
      : mouse ? (has?'点地面移动   点脉冲攻击':'点击回声或结界取印')
      : (has?'WASD 移动    J  脉冲':'A 或 D + 空格   闪身取印');
    label(action,1226,623,21,gold,'right',serif);
    label(hint,1226,667,16,ivory,'right');
    const help:Record<string,string>={
      echo:'回声    每次脉冲会追加第二击',ward:'结界    抵挡下一次潮爆',
      dash:'闪身    沿移动方向突进',pulse:'脉冲    向镇潮使释放冲击',
    };
    const hintText=help[hover()];
    if (!paused && hintText) {
      const rune=hover()==='echo'||hover()==='ward';
      const x=rune?(hover()==='echo'?357:923):640, y=rune?411:575;
      panel(x,y,288,40);label(hintText,x,y,16);
    }
  }
  function overlay() {
    if(!paused && s.ended<0)return;
    if(!paused) {
      const win=s.hp>0;
      const a=clamp((now-s.ended)/290);
      g.save();g.globalAlpha=a;g.fillStyle='#010911b3';g.fillRect(0,0,1280,720);
      glow(640,324,508,240,win?'#1b79679f':'#7d261d82');
      relic(win?(s.boon==='ward'?7:s.boon==='echo'?6:5):2,640,216,114);
      line(301,292,678,'#ddbf7f');
      label(win?'潮 息':'沉 没',640,344,59,win?ivory:'#ffbb98','center',serif);
      line(301,395,678,'#ddbf7f');
      label((s.boon==='echo'?'回声':s.boon==='ward'?'结界':'未取潮印')+'    ·    '+s.hits+' 次命中    ·    '+((s.ended-s.started)/1000).toFixed(1)+' 秒',640,422,18);
      panel(640,471,256,49,hover()==='retry');
      label((pad?'Y':'R')+'    再战沉钟庭',640,471,20,ivory,'center',serif);
      g.restore();return;
    }
    g.fillStyle='#010910b5';g.fillRect(0,0,1280,720);
    panel(640,354,439,490);
    g.save();g.globalAlpha=.13;
    g.drawImage(court,0,0,court.naturalWidth,court.naturalHeight,431,119,418,470);g.restore();
    for(const side of [-1,1]) {
      g.save();g.translate(640+side*206,121);g.scale(-side,1);
      path('M0 0H85L38 3L12 12L3 38L0 80Z M7 7L24 5L5 24Z',brass);
      g.restore();
    }
    relic(5,640,120,96);
    label(guide?'操作与潮印':'暂 停',640,196,31,ivory,'center',serif);
    line(446,227,388,brass);
    if(guide) {
      const rows=pad?['左杆  移动','A  闪身','X  脉冲','Start  暂停    Y  重试']:
        ['W A S D  移动','空格  闪身','J  脉冲','P  暂停    R  重试'];
      rows.forEach((value,i)=>label(value,640,255+i*29,17));
      relic(6,495,408,48);relic(7,495,465,48);
      label('回声    脉冲追加一次命中',537,408,17,jade,'left');
      label('结界    替你抵挡一次潮爆',537,465,17,gold,'left');
      panel(640,530,254,47,true);label('返 回',640,531,18);
    } else {
      options.forEach((v,i)=>{
        const y=272+i*56;
        panel(640,y,310,48,i===selection);
        const flag=i===2?settings.sound:i===3?settings.shake:undefined;
        label(v+(flag===undefined?'':flag?'     开':'     关'),640,y,20,ivory,'center',serif);
      });
      label(pad?'方向键选择     A 确认    B 返回':'↑ ↓ 选择    Enter 确认    Esc 返回',640,553,15,gold);
    }
  }
  function resize() {
    size=Math.min(2,Math.max(1,Math.min(innerWidth/1280,innerHeight/720)*devicePixelRatio));
    canvas.width=Math.round(1280*size);canvas.height=Math.round(720*size);
    g.imageSmoothingQuality='high';
    // A ten-pixel bleed keeps the shake inside the pre-scaled background.
    landscape.width=canvas.width+20; landscape.height=canvas.height+20;
    const base=landscape.getContext('2d',{alpha:false})!;
    base.imageSmoothingQuality='high';
    base.drawImage(court,10-5*size,10-5*size,1290*size,730*size);
    trim.width=canvas.width;trim.height=canvas.height;
    g=trim.getContext('2d')!;
    try {
      g.imageSmoothingQuality='high';
      g.scale(size,size);ornaments();
    } finally {g=screen;}
  }
  function paint() {
    const amount=settings.shake?Math.max(0,1-(now-Math.max(s.hurt,s.hit))/138)*4:0;
    const dx=Math.round(Math.sin(now)*amount*size),dy=Math.round(Math.cos(now*.42)*amount*.6*size);
    g.resetTransform();
    g.drawImage(landscape,dx-10,dy-10);
    g.setTransform(size,0,0,size,0,0);
    g.save();
    g.translate(dx/size,dy/size);
    for(let i=0;i<97;i++) {
      const x=(i*213.731+now*.037)%1280,y=(i*159.35+now*.46)%720;
      g.strokeStyle='#d1f7ff33';g.lineWidth=.7;
      g.beginPath();g.moveTo(x,y);g.lineTo(x+1,y+8);g.stroke();
    }
    const left=s.started<0 ? 1000 : s.bursts*1600+1000-(now-s.started);
    telegraph(left);
    if (s.boon==='none' && !paused && s.ended<0) {pickup(448,6);pickup(832,7);}
    if(destination) {
      oval(destination.x,destination.y,17,8,'#fff3b3','#cfbf6330');
      glow(destination.x,destination.y,10,6,'#fffac3db');
    }
    actors(left);
    for(let i=0;i<32;i++) {
      const t=(now*.00031+i*.453)%1;
      g.fillStyle=i%2?'#ffa757d0':'#ffdb8aa6';
      g.fillRect((i%2?1234:230)+Math.sin(i*7.5+t*3)*65,388+i%7*13-t*236,1+i%2,2.3);
    }
    if(now-s.hurt<290){
      const f=clamp(1-(now-s.hurt)/290);
      const vignette=g.createRadialGradient(640,360,295,640,360,712);
      vignette.addColorStop(0,'transparent');vignette.addColorStop(1,'#dd321c');g.globalAlpha=f;
      g.fillStyle=vignette;g.fillRect(0,0,1280,720);
    }
    g.restore();
    if(s.ended<0 && !paused)hud();
    overlay();
  }
  function tick(t:number) {
    const dt=Math.min(60,Math.max(0,t-last));last=t;
    if(!focusLost)pollPad();
    if(!paused){now+=dt;update(dt);}
    paint();requestAnimationFrame(tick);
  }
  window.addEventListener('resize',resize);
  resize();requestAnimationFrame(tick);
}
