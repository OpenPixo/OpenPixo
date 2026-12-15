import { Art, Sound, limit } from './art.ts';
import { Voyage, nodes, relics, restore } from './rules.ts';
import { Fight } from './fight.ts';
import { paint } from './views.ts';

type Modal='pause'|'options'|'guide'|'archive'|'bag'|'replace'|'abandon'|'';
type Button={x:number;y:number;w:number;h:number;action:()=>void};
const namespace='tide.voyage.1.';
export class Game {
  art=new Art();
  audio=new Sound();
  title=true;
  modal:Modal='';
  backTo:Modal='';
  index=0;
  changed=-1000;
  opened=-1000;
  ship={x:-90,y:506};
  aimed=0;
  parentIndex=0;
  route=0;
  pointer={x:-1,y:-1};
  cursor=false;
  pad=false;
  holding=false;
  keys=new Set<string>();
  buttons:Button[]=[];
  shake=true;
  lostStorage=false;
  best=0;
  wins=0;
  plays=0;
  found:number[]=[];
  statsDamage=0;
  hard=false;
  v=new Voyage(41021);
  save:Voyage|null=null;
  fight:Fight|null=null;
  last=0;
  clock=0;
  entered=-1000;
  toast='';
  until=0;
  finish=0;
  previous:boolean[]=[];
  stick={x:0,y:0};
  focused=true;
  page(){return this.title?'title':this.v.page;}
  read(key:string){try{return localStorage.getItem(namespace+key);}catch{this.lostStorage=true;return null;}}
  write(key:string,data:unknown){
    try{if(data===null)localStorage.removeItem(namespace+key);else localStorage.setItem(namespace+key,JSON.stringify(data));}
    catch{this.lostStorage=true;}
  }
  load(){
    const original=this.read('save');
    this.save=restore(original);
    if(original&&!this.save)this.flash('存档无法读取，可重新启程');
    try{
      const p=JSON.parse(this.read('profile')??'{}');
      if([p.wins,p.plays,p.best,p.statsDamage].every(n=>Number.isSafeInteger(n)&&n>=0)){
        this.wins=p.wins;this.plays=p.plays;this.best=p.best;this.statsDamage=p.statsDamage;
      }
      if(Array.isArray(p.found))this.found=p.found.filter((i:number)=>Number.isInteger(i)&&relics[i]);
      this.shake=p.shake!==false;this.audio.music=p.music!==false;this.audio.fx=p.fx!==false;
    }catch{this.flash('局外记录损坏，已恢复默认设置');}
  }
  profile(){
    const {wins,plays,best,statsDamage,found,shake}=this;
    this.write('profile',{wins,plays,best,statsDamage,found,shake,music:this.audio.music,fx:this.audio.fx});
  }
  checkpoint(){
    this.save=restore(JSON.stringify(this.v));
    this.write('save',this.save);
  }
  flash(msg:string){this.toast=msg;this.until=this.clock+1700;}
  nav(){
    this.until=0;
    this.modal='';this.backTo='';this.index=0;this.buttons=[];
    this.keys.clear();this.holding=false;this.entered=this.clock;this.finish=0;
    this.route=this.v.choices[0]??0;
    this.changed=this.clock;
    this.aimed=0;
    this.ship=this.v.current<0?{x:-90,y:490}:{x:0,y:0};
    this.fight=!this.title&&this.v.page==='combat'?new Fight(this.v,this.audio):null;
    if(!this.title)this.checkpoint();
  }
  start(resume=false){
    if(resume&&!this.save)return;
    this.v=resume?restore(JSON.stringify(this.save))!:new Voyage(41021+this.plays,this.hard);
    this.title=false;this.nav();this.audio.bell(resume?392:293);
  }
  returnHome(){this.title=true;this.nav();}
  end(){
    const v=this.v;
    this.plays++;
    this.statsDamage=Math.max(this.statsDamage,v.damage);
    if(v.page==='won'){
      this.wins++;
      this.best=this.best?Math.min(this.best,Math.ceil(v.elapsed)):Math.ceil(v.elapsed);
      this.audio.bell(440);
    }else this.audio.tone(160,1.9,.1,640,0,49);
    this.profile();this.nav();
  }
  enter(id:number){
    if(!this.v.enter(id))return;
    this.audio.bell(246);this.nav();
  }
  claim(id:number){
    const shop=this.page()==='shop';
    if(shop&&this.v.items.includes(id)){this.flash('已购入这件遗物');return;}
    if(shop?!this.v.buy(id):!this.v.take(id)){
      this.audio.tone(133,.32);this.flash('潮钱不足');return;
    }
    if(!this.found.includes(id))this.found.push(id);
    this.profile();this.audio.bell(523);this.flash('获得  ·  '+relics[id]![0]);
    if(shop)this.checkpoint();else this.nav();
  }
  show(m:Modal){
    this.opened=this.changed=this.clock;this.parentIndex=this.index;this.backTo=this.modal;this.modal=m;
    this.index=0;this.buttons=[];this.holding=false;this.keys.clear();
  }
  back(){
    if(this.modal){
      this.changed=this.clock;this.modal=this.backTo;this.index=this.parentIndex;this.backTo='';this.buttons=[];
      this.keys.clear();this.holding=false;
    }else if(this.title)return;
    else if(this.v.page==='lost'||this.v.page==='won')this.returnHome();
    else this.show('pause');
  }
  get inBattle(){return !this.modal&&this.fight!==null&&this.v.page==='combat';}
  zone(x:number,y:number,w:number,h:number,action:()=>void){
    const id=this.buttons.push({x,y,w,h,action})-1;
    return id===this.index;
  }
  hover(){
    return this.buttons.findIndex(b=>Math.abs(this.pointer.x-b.x)<b.w/2&&Math.abs(this.pointer.y-b.y)<b.h/2);
  }
  highlight(i:number){
    if(i===this.index||i<0)return;
    this.changed=this.clock;this.index=i;
    this.audio.tone(588,.087,.023);
  }
  trigger(i:number){
    if(!this.buttons[i])return;
    this.index=i;this.audio.tone(392,.16,.044);
    this.buttons[i]!.action();
  }
  axis(){
    const k=(code:string)=>Number(this.keys.has(code));
    return {x:this.stick.x||k('KeyD')+k('ArrowRight')-k('KeyA')-k('ArrowLeft'),
      y:this.stick.y||k('KeyS')+k('ArrowDown')-k('KeyW')-k('ArrowUp')};
  }
  key(code:string){
    this.audio.init();
    if(this.finish)return;
    if(code==='Escape'||code==='KeyP'){this.back();return;}
    if(code==='KeyB'||code==='Tab'){
      if(this.modal==='bag')this.back();
      else if(!this.title&&!this.modal)this.show('bag');
      return;
    }
    if(code==='KeyF'){this.fullscreen();return;}
    if(this.inBattle){
      const {x,y}=this.axis();
      // Even taps released before the next animation frame must initiate the room.
      if(x||y)this.fight!.begun=true;
      if(code==='Space')this.fight!.evade(x,y);
      if(code==='KeyJ'||code==='Enter')this.fight!.fire();
      return;
    }
    const n=this.buttons.length;
    if(!n)return;
    const step=['KeyW','ArrowUp','KeyA','ArrowLeft'].includes(code)?-1:['KeyS','KeyD','ArrowDown','ArrowRight'].includes(code)?1:0;
    // Title columns are read from right to left. Up/down still follow reading order.
    const reverse=this.title&&!this.modal&&['ArrowLeft','ArrowRight','KeyA','KeyD'].includes(code);
    if(step)this.highlight((this.index+(reverse?-step:step)+n)%n);
    if(['Space','Enter','KeyJ'].includes(code))this.trigger(this.index);
    if(!this.modal){
      if(code==='KeyR'&&['lost','won'].includes(this.page()))this.start();
      else if(code==='KeyR'&&this.page()==='loot')this.roll();
      else if(/^Digit[123]$/.test(code)&&['map','loot','spring','shop'].includes(this.page())){
        const i=Number(code.at(-1))-1;
        const count=this.page()==='map'?this.v.choices.length:this.page()==='spring'?2:3;
        if(i<count)this.trigger(i);
      }
    }
  }
  roll(){
    if(!this.v.reroll())return this.flash(this.v.roll?'本次已重抽':'潮钱不足');
    this.audio.bell(330);this.index=0;this.changed=this.clock;this.entered=this.clock;this.checkpoint();
  }
  fullscreen(){
    (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>this.flash('浏览器未开放全屏'));
  }
  input(){
    const canvas=this.art.canvas;
    const point=(e:PointerEvent)=>{
      const b=canvas.getBoundingClientRect();
      this.pointer={x:(e.clientX-b.left)*1280/b.width,y:(e.clientY-b.top)*720/b.height};
      const hit=this.hover();
      this.cursor=e.pointerType!=='touch';this.pad=false;
      this.highlight(hit);
    };
    canvas.style.cursor='none';
    canvas.addEventListener('pointermove',point);
    canvas.addEventListener('pointerleave',()=>{this.cursor=false;});
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    canvas.addEventListener('pointerdown',e=>{
      this.audio.init();this.pad=false;
      if(this.finish)return;
      point(e);
      if(e.button===2){this.back();return;}
      if(e.button!==0)return;
      const hit=this.hover();
      if(hit>=0){this.trigger(hit);return;}
      if(this.inBattle){
        const {x,y}=this.pointer;
        if(x>680&&x<1100&&y>98&&y<340){this.holding=true;this.fight!.fire();}
        else if(y>185&&y<598)this.fight!.move(x,y);
      }
    });
    addEventListener('pointerup',()=>{this.holding=false;});
    addEventListener('pointercancel',()=>{this.holding=false;});
    addEventListener('keydown',e=>{
      if(e.metaKey||e.ctrlKey||e.altKey)return;
      if(['Space','Tab'].includes(e.code)||e.code.startsWith('Arrow'))e.preventDefault();
      if(!e.repeat){this.cursor=false;this.keys.add(e.code);this.pad=false;this.key(e.code);}
    });
    addEventListener('keyup',e=>this.keys.delete(e.code));
    addEventListener('blur',()=>{
      this.focused=false;this.keys.clear();this.holding=false;
      if(this.inBattle)this.show('pause');
    });
    addEventListener('focus',()=>{this.focused=true;});
    addEventListener('resize',()=>this.art.resize());
  }
  poll(){
    const d=navigator.getGamepads?.()?.find(p=>p?.connected);
    this.stick={x:0,y:0};
    if(!d){
      if(this.pad&&this.inBattle)this.show('pause');
      this.pad=false;this.previous=[];return;
    }
    const axis=(n:number)=>Math.abs(d.axes[n]??0)>.22?d.axes[n]!:0;
    this.stick={x:axis(0),y:axis(1)};
    if(this.stick.x||this.stick.y)this.pad=true;
    for(const [id,key] of [[0,this.inBattle?'Space':'Enter'],[1,'Escape'],[2,'KeyJ'],[3,'Tab'],[9,'KeyP'],[12,'ArrowUp'],[13,'ArrowDown'],[14,'ArrowLeft'],[15,'ArrowRight']] as const){
      const down=!!d.buttons[id]?.pressed;
      if(down&&!this.previous[id]){this.pad=true;this.cursor=false;this.key(key);}
      this.previous[id]=down;
    }
  }
  snapshot(){
    const v=this.v,b=this.fight;
    return {page:this.page(),modal:this.modal,focus:this.index,route:this.route,seed:v.seed,hard:v.hard,
      hp:v.hp,maxHp:v.maxHp,shield:v.shields,items:[...v.items],cash:v.cash,path:[...v.path],
      stock:['loot','shop'].includes(v.page)?v.stock():[],damage:v.damage,hits:v.hits,hurt:v.hurt,kills:v.kills,
      power:v.power,castMs:v.castMs,dashMs:v.dashMs,x:b?.x,y:b?.y,bossHp:b?.life,bursts:b?.burst,
      elapsed:Math.round(v.elapsed),saved:this.save?.page??null,wins:this.wins,plays:this.plays};
  }
  tick(t:number){
    const dt=limit(t-this.last,0,64);this.last=t;
    if(this.focused){
      this.clock+=dt;this.poll();
      this.audio.tick(this.clock,this.inBattle&&!!this.fight?.begun);
      if(this.inBattle){
        const {x,y}=this.axis();
        this.fight!.step(dt,x,y,this.holding||this.keys.has('KeyJ')||!!this.previous[2]);
        if(this.v.page!=='combat'){
          this.finish=this.clock+560;this.holding=false;this.keys.clear();
          if(this.v.page==='loot')this.checkpoint();
          else {this.save=null;this.write('save',null);}
        }
      }
      if(this.finish&&this.clock>=this.finish){
        if(this.v.page==='loot'){this.nav();this.audio.bell(494);}
        else this.end();
      }
    }
    this.buttons=[];paint(this,dt);
    this.index=Math.min(this.index,Math.max(0,this.buttons.length-1));
    requestAnimationFrame(n=>this.tick(n));
  }
  boot(){
    this.art.resize();this.load();this.input();
    Object.assign(window,{openpixoState:()=>this.snapshot()});
    this.tick(performance.now());
  }
}
