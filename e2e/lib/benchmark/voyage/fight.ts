import { Art, Sound, white, gold, jade, coral, brush, limit, tau } from './art.ts';
import type { Voyage } from './rules.ts';

interface Point {x:number;y:number}
interface Strike {start:number;power:number;color:string;lightning:boolean;from:Point;landed:boolean}
const feet=[[212,396],[211,384],[231,391],[151,408],[196,371],[179,383],[230,371],[200,379],[185,391]];
export class Fight {
  v:Voyage;
  sound:Sound;
  t=0;
  x=467;y=438;
  face=1;
  life:number;
  moving=false;
  begun=false;
  walking?:Point|undefined;
  dash=-2000;cast=-2000;hit=-2000;pain=-2000;
  dodged=-2000;broken=-2000;
  dir={x:0,y:0};
  dashFrom={x:0,y:0};
  attacks:Strike[]=[];
  feedback:{value:string;color:string;time:number}[]=[];
  burst=0;
  due=1500;
  locked=0;
  source=[{x:this.x,y:this.y}];
  targets:Point[]=[];
  mark=-2000;
  ward=true;
  constructor(v:Voyage,sound:Sound){this.v=v;this.life=v.bossLife;this.sound=sound;}
  get furious(){return this.v.current===6&&this.life<=this.v.bossLife/2;}
  get fox(){return this.v.current===1||this.v.current===4;}
  get boss(){return this.v.current===6||this.v.current===2;}
  get cd(){return (this.furious?1480:this.boss?1810:this.fox?2090:2310)*(this.v.hard?.87:1);}
  get radius(){return this.boss?153:this.fox?128:111;}
  get ready(){return this.t-this.dash>=this.v.dashMs;}
  get pulse(){return this.t-this.cast>=this.v.castMs;}
  move(x:number,y:number){this.walking={x:limit(x,226,1050),y:limit(y,296,563)};this.begun=true;}
  evade(dx:number,dy:number){
    if(!this.ready)return;
    this.begun=true;
    if(!dx&&!dy&&this.walking){dx=this.walking.x-this.x;dy=this.walking.y-this.y;}
    if(!dx&&!dy)dx=this.x>=640?-1:1;
    const m=Math.hypot(dx,dy);
    this.dir={x:dx/m*211,y:dy/m*158};
    this.walking=undefined;this.face=dx<0?-1:1;this.dash=this.t;this.dashFrom={x:this.x,y:this.y};
    this.sound.tone(710,.29,.055,this.x,0,86);
  }
  fire(){
    if(!this.pulse)return;
    this.begun=true;this.cast=this.t;
    const a=this.v.attack();
    for(let i=0;i<a.count+Number(a.lightning);i++) {
      const lightning=i===a.count;
      this.attacks.push({start:this.t+i*116,power:lightning?5:a.power,color:lightning?'#92bcff':i?jade:'#ff9b62',
        lightning,from:{x:this.x+47,y:this.y-80},landed:false});
    }
    this.sound.tone(186,.21,.08,this.x,0,730);
  }
  lock(){
    this.locked=this.t;
    this.source=[{x:this.x,y:this.y}];
    const x=this.x>640?-1:1;
    if(this.boss)this.source.push({x:this.x+x*240,y:this.y+26});
    if(this.v.current===4)this.source.push({x:this.x+x*168,y:this.y+(this.y<420?111:-111)});
    if(this.furious)this.source.push({x:this.x-x*230,y:this.y-48});
    this.sound.tone(170,.8,.075,this.x,0,375);
  }
  get width(){return this.fox&&this.burst%2===1?this.radius*1.7:this.radius;}
  get height(){return this.fox&&this.burst%2===1?49:this.radius*.55;}
  explode(){
    const w=this.width,h=this.height;
    this.mark=this.t;this.burst++;this.targets=this.source;this.source=[];
    this.sound.tone(92,.66,.18,this.x,0,30);
    if(this.t-this.dash<258||!this.targets.some(p=>Math.hypot((this.x-p.x)/w,(this.y-p.y)/h)<1)){
      this.dodged=this.t;this.sound.tone(800,.18,.05,this.x);
    }else{
      if(this.v.shields){this.broken=this.t;this.sound.bell(493);}
      else {this.pain=this.t;this.sound.tone(167,.48,.14,this.x,0,55);}
      this.v.wound();
    }
    this.due=this.t+this.cd;
  }
  step(dt:number,dx:number,dy:number,held:boolean){
    if(this.v.page!=='combat')return;
    if(dx||dy){this.walking=undefined;this.begun=true;}
    if(held)this.fire();
    if(!this.begun)return;
    this.t+=dt;this.v.elapsed+=dt;
    const rush=this.t-this.dash;
    if(this.walking){
      dx=this.walking.x-this.x;dy=this.walking.y-this.y;
      if(Math.hypot(dx,dy)<dt*.33){dx=0;dy=0;this.walking=undefined;}
    }
    this.moving=!!(dx||dy);
    if(rush<216){
      const f=1-(1-rush/216)**2;
      this.x=this.dashFrom.x+this.dir.x*f;this.y=this.dashFrom.y+this.dir.y*f;
    }else{
      const speed=dt*.31/(Math.hypot(dx,dy)||1);
      this.x+=dx*speed;this.y+=dy*speed*.84;
      this.face=this.t-this.cast<245||!dx?1:Math.sign(dx);
    }
    this.x=limit(this.x,226,1050);this.y=limit(this.y,296,563);
    if(this.ward&&this.v.current===6&&Math.hypot(this.x-712,(this.y-520)*1.5)<48){
      this.ward=false;this.v.shields++;this.sound.bell(329);
    }
    for(const shot of this.attacks){
      if(shot.landed||this.t<shot.start+150)continue;
      shot.landed=true;this.hit=this.t;
      this.v.hits++;this.v.damage+=Math.min(this.life,shot.power);
      this.life=Math.max(0,this.life-shot.power);
      this.feedback.push({value:(shot.lightning?'惊蛰  ':'')+shot.power,color:shot.color,time:this.t});
      this.sound.tone(shot.lightning?90:234,.22,.12,845,0,54);
      this.sound.tone(shot.lightning?1370:860,.16,.055,845);
      if(!this.life){this.v.clear();return;}
    }
    this.attacks=this.attacks.filter(s=>s.start+395>this.t);
    this.feedback=this.feedback.filter(f=>this.t-f.time<525);
    if(!this.source.length&&this.due-this.t<=this.cd*.59)this.lock();
    if(this.t>=this.due)this.explode();
  }
  draw(a:Art,clock:number,shake:boolean,pad:boolean){
    const {g}=a,v=this.v,t=this.t;
    const rush=t-this.dash,hurt=t-this.pain,hit=t-this.hit;
    g.save();
    const kick=shake?Math.max(0,1-Math.min(hurt,hit)/132)*4:0;
    g.translate(Math.sin(t)*kick,Math.cos(t)*kick*.6);
    a.scene(v.node.art);
    if(this.fox)a.embers(clock,43);
    else for(let i=0;i<80;i++)a.shade((i*182.12+clock*.04)%1280,(i*162.43+clock*.46)%720,1,8,'#deffff32');
    if(this.walking)a.oval(this.walking.x,this.walking.y,21,9,white,'#fff67955');
    const remaining=limit((this.due-t)/(this.due-this.locked));
    const r=this.radius;
    for(const p of this.source){
      const {x,y}=p;
      g.save();g.translate(x,y);g.scale(this.width/r,this.height/(r*.55));g.translate(-x,-y);
      a.glow(x,y,r+30,r*.63,'#ff352d6b');
      a.oval(x,y,r,r*.55,'#ff582b','#cf1e1146',3);
      a.oval(x,y,r-6,(r-6)*.55,'#ffb26acc');
      a.oval(x,y,r*remaining*.87,r*remaining*.48,'#ffbc7b','#ff4f252b',2.4);
      g.save();g.translate(x,y);g.scale(1,.55);g.rotate(clock*.0006);
      for(let i=0;i<12;i++){g.rotate(tau/12);a.path('M-9 -'+(r+6)+'L0 -'+(r-7)+'L9 -'+(r+6)+'L0 -'+r+'Z','#ffc186');}
      g.restore();
      g.restore();
    }
    const after=limit((t-this.mark)/425);
    if(after<1)for(const p of this.targets){
      g.save();g.globalAlpha=1-after;
      a.glow(p.x,p.y-8,r*1.42,122,'#ff6034ea');
      a.oval(p.x,p.y,r*Math.sqrt(after),r*.55*Math.sqrt(after),'#ffe1aa','#f963413a',8*(1-after));
      for(let j=0;j<28;j++){
        const x=p.x+Math.cos(j*2.4)*r*after,y=p.y+Math.sin(j*2.4)*r*.56*after;
        a.fade(x,y,4,-(35+j*71%91),'#ffcc84','transparent');
      }
      g.restore();
    }
    if(this.ward&&v.current===6){
      a.oval(712,520,44,13,gold,'#ffdc5470');a.glow(712,512,61,49,'#edac4ca5');
      a.icon(7,712,484+Math.sin(clock*.004)*5,61);
      a.text('护身莲',712,545,16,gold);
    }
    const phase=t-this.mark<285;
    const wind=this.source.length>0&&remaining<.34;
    const pose=this.boss?(hit<139?3:phase?2:wind?1:0):(this.fox?0:2)+Number(phase||wind);
    const enemy=a.art(this.boss?'beast':'phantoms');
    const w=this.boss?425:this.fox?344:325;
    const lunge=phase?Math.sin((t-this.mark)/285*Math.PI):0;
    const bx=893-w/2-lunge*110+(wind?15:0)+Math.max(0,1-hit/140)*19;
    const by=350-w/1.5+Math.sin(clock*.003)*3+lunge*55;
    const beast=()=>g.drawImage(enemy,pose%2*768+2,Math.floor(pose/2)*512+2,764,508,bx,by,w,w/1.5);
    a.glow(bx+w/2,333,w*.52,54,'#000c');
    g.save();g.translate(0,459);g.scale(1,-.35);g.globalAlpha=.17;beast();g.restore();
    if(wind)a.glow(820,240,193,142,'#ff682daf');
    beast();
    if(hit<145){
      g.save();g.globalAlpha=Math.max(0,.69*(1-hit/145));g.globalCompositeOperation='lighter';beast();g.restore();
    }
    const d=t-this.cast;
    const form=v.hp===0?8:hurt<184?7:rush<53?1:rush<196?4:rush<265?6:d<66?1:d<236?2:this.moving?[3,4,5,1][Math.floor(t/91)%4]!:0;
    const [ax,ay]=feet[form]!;
    const sprite=()=>g.drawImage(a.art('runner'),form%3*418,Math.floor(form/3)*418,418,418,-ax!,-ay!,418,418);
    const y=this.y-24*Math.sin(Math.PI*limit(rush/217));
    if(v.shields){
      a.glow(this.x,this.y-65,96,101,'#68fff841');
      a.oval(this.x,this.y-68,78,90,'#f5d796ad','#ffcd420d',2);
    }
    a.glow(this.x,this.y,58,18,'#000e');a.oval(this.x,this.y,39,11,'#ffd892','#ffda4512',1.6);
    g.save();g.translate(this.x,this.y);g.scale(this.face*.36,-.11);g.globalAlpha=.23;sprite();g.restore();
    if(rush<215){
      for(let i=1;i<4;i++){
        g.save();g.translate(this.x-this.dir.x*i*.17,y-this.dir.y*i*.17);
        g.globalAlpha=.36*(1-rush/215);g.scale(this.face*.36,.36);sprite();g.restore();
      }
    }
    g.save();g.translate(this.x,y+(form===0?Math.sin(clock/220):0));g.scale(.36*this.face,.36);
    g.shadowColor='#ffcf7a';g.shadowBlur=4;sprite();g.restore();
    for(const shot of this.attacks){
      if(t<shot.start)continue;
      const pct=limit((t-shot.start)/150);
      g.save();g.globalCompositeOperation='lighter';
      if(pct<1){
        for(let j=0;j<16;j++){
          const f=pct-j*.037;if(f<0)continue;
          const from=shot.lightning?{x:846,y:63}:shot.from;
          const x=from.x+(811-from.x)*f+(shot.lightning?Math.sin(f*25)*17:0);
          const yy=from.y+(251-from.y)*f-Math.sin(f*Math.PI)*(shot.lightning?0:shot.color===jade?-58:64);
          g.globalAlpha=1-j/16;a.glow(x,yy,18-j*.65,17-j*.65,shot.color);
        }
      }else{
        const f=limit((t-shot.start-150)/245);
        g.globalAlpha=1-f;a.glow(811,251,101,95,shot.color);
        g.translate(811,251);
        for(let j=0;j<28;j++){g.rotate(2.41);a.shade(5+f*(61+j*7%86),0,22*(1-f),2,j%2?shot.color:white);}
      }
      g.restore();
    }
    for(const f of this.feedback){
      const q=(t-f.time)/525;g.globalAlpha=1-q*q;
      a.text(f.value,760+60*Math.sin(f.time),213-q*87,32,f.color,'center',brush);
    }
    g.globalAlpha=1;
    if(hurt<380){
      a.fade(0,0,1280,85,'#d11d21af','transparent');a.fade(0,720,1280,-90,'#d11d21af','transparent');
    }
    const msg=t-this.broken<430?'护盾抵挡':t-this.dodged<360?'闪 避':hurt<400?'受 击':'';
    if(msg)a.text(msg,this.x,this.y-166,22,hurt<400?coral:gold,'center',brush);
    g.restore();
    a.fade(0,0,1280,126,'#010810ed','transparent');a.fade(0,720,1280,-153,'#030810fa','transparent');
    a.icon(5,57,49,55);a.text(v.node.name,98,39,26,white,'left',brush);a.text('第 '+v.path.length+' 境    ·    '+v.node.type,98,68,15,gold,'left');
    a.text(v.node.foe,640,30,25,white,'center',brush);
    a.hp(427,59,426,14,this.life,v.bossLife,true);a.icon(2,399,54,60);a.icon(8,864,59,22);
    if(this.source.length){
      const type=this.furious?'狂潮 · 三重潮爆':this.fox?'狐 火':this.boss?'双重潮爆':'鹤羽';
      a.text(type,640,84,16,'#ffcea1');a.line(640,99,190,'#902415');a.line(545+95*(1-remaining),99,190*(1-remaining),coral);
    }
    a.icon(0,77,646,94);a.text('绛 澜',137,620,23,white,'left',brush);
    a.text(v.hp+' / '+v.maxHp,334,618,17,white,'right');a.hp(137,643,196,17,v.hp,v.maxHp);
    a.text(v.shields?'护盾  × '+v.shields:'潮钱  '+v.cash,137,675,16,v.shields?jade:gold,'left');
    for(const i of [0,1]){
      const x=556+i*168,p=limit(i?d/v.castMs:rush/v.dashMs);
      g.drawImage(a.art('socket'),x-40,604,80,80);
      g.save();g.beginPath();g.arc(x,644,29,0,tau);g.clip();a.icon(i+3,x,644,67);
      if(p<1){
        g.beginPath();g.moveTo(x,644);g.arc(x,644,33,-Math.PI/2+p*tau,Math.PI*1.5);g.fillStyle='#010610d9';g.fill();
        a.text((Math.ceil((1-p)*(i?v.castMs:v.dashMs)/100)/10).toFixed(1),x,644,19);
      }
      g.restore();
      a.text(i?'脉 冲':'闪 身',x+(i?72:-72),644,19,white,'center',brush);
      a.stroke(1,x,684,85,39);a.text(pad?(i?'X':'A'):(i?'J':'空格'),x,684,16,gold,'center',brush);
    }
    if(!this.begun){
      a.stroke(1,640,560,672,76,.94);a.text(pad?'左杆移动     A 闪身     按住 X 攻击':'WASD 移动     空格闪身     按住 J 连续脉冲',640,560,18,white,'center',brush);
    }
  }
}
