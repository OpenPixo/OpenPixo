import { white, gold, jade, coral, brush, limit, duration, tau } from './art.ts';
import { nodes, relics } from './rules.ts';
import type { Game } from './game.ts';

const pins=[[159,180],[152,406],[450,182],[455,402],[758,173],[762,401],[1102,256]] as const;
const chapter=['壹','贰','叁','肆'];
const hues=[coral,jade,'#bcd4ff',jade,coral,jade,gold,jade,'#d8bafe'];
const ease=(ms:number,span=240)=>1-(1-limit(ms/span))**3;

function sweep(u:Game,x:number,y:number,w:number,h:number,vertical=false){
  const a=u.art,k=ease(u.clock-u.changed);
  a.stroke(0,x,y,w*(.52+.48*k),h,.98,vertical?Math.PI/2-.06:-.04);
}
function choice(u:Game,x:number,y:number,label:string,action:()=>void,width=250,px=25){
  const a=u.art,active=u.zone(x,y,width,51,action);
  if(active){
    sweep(u,x,y,width*1.34,77);
    a.prop(5,x-width*.41+5*Math.sin(u.clock/242),y,45,-.26);
  }
  a.text(label,x,y,px+(active?2:0),active?white:'#e2d1ad','center',brush);
}
function titleScreen(u:Game){
  const a=u.art,t=u.clock;
  a.scene('voyage');
  a.fade(0,0,541,720,'#010914c4','transparent',true);
  a.fade(0,720,1280,-126,'#010912a8','transparent');
  a.embers(t,58);
  a.glow(214,200,223,225,'#dfb46322');
  a.g.drawImage(a.art('signature'),70,11,258,387);
  a.script('沉钟之海',336,133,23,gold,1.32);
  a.prop(4,335,261,34,-.18);
  const options:[string,()=>void][]=[
    ['启程',()=>u.save?u.show('replace'):u.start()],
    ['潮汐录',()=>u.show('archive')],
    ['指引',()=>u.show('guide')],
    ['设置',()=>u.show('options')],
  ];
  if(u.save)options.unshift(['续航',()=>u.start(true)]);
  options.forEach(([label,doIt],i)=>{
    const x=300-i*(u.save?60:72),y=472+i*10,chosen=u.zone(x,y+33,u.save?60:72,190,doIt);
    if(chosen){
      a.glow(x,y+32,74,174,'#e080394a');
      sweep(u,x,y+24,256,94,true);
      a.prop(5,x+3*Math.sin(t/250),y-69+5*Math.cos(t/420),58,-.56);
    }
    a.script(label,x,y,chosen?34:25,chosen?white:'#e4d6b6',1.33);
  });
  if(u.save)a.text((u.save.current<0?'海图':u.save.node.name)+'   ·   生命 '+u.save.hp+' / '+u.save.maxHp,211,655,18,gold,'center',brush);
  if(u.wins){
    a.stroke(1,1110,649,385,97,.75);
    choice(u,1110,649,'‹   '+(u.hard?'逆潮':'初潮')+'   ›',()=>u.hard=!u.hard,227,22);
  }
}

function pocket(u:Game,x:number,y:number){
  const a=u.art,on=u.zone(x,y+7,80,86,()=>u.show('bag'));
  if(on)a.glow(x,y,60,70,'#ffbc3a99');
  a.prop(2,x,y,on?62:51,on?.11:0);
  a.text((u.pad?'Y':'B')+' 行囊',x,y+37,16,on?white:gold,'center',brush);
}
function stop(u:Game){
  const a=u.art,on=u.zone(1220,49,79,90,()=>u.show('pause'));
  if(on)a.glow(1220,48,62,65,'#ffbc3a99');
  a.prop(7,1220,47,on?63:53,on?.17:0);
  a.text(u.pad?'Start':'Esc',1220,79,16,on?white:gold,'center',brush);
}
function purse(u:Game){
  const a=u.art;
  a.stroke(1,1140,43,533,166,.85);
  a.item(6,1007,45,46);a.text(String(u.v.cash),1040,48,24,gold,'left',brush);
  pocket(u,1130,42);stop(u);
}
function strip(u:Game,x:number,y:number){
  const a=u.art,v=u.v;
  a.icon(0,x,y,82);a.text('绛 澜',x+52,y-14,22,white,'left',brush);
  a.text(v.hp+' / '+v.maxHp,x+223,y-14,17,white,'right',brush);
  a.hp(x+55,y+15,165,15,v.hp,v.maxHp);
}

// The ship follows the last navigable island, even when focus moves to the inventory.
function sail(u:Game,dt:number){
  const a=u.art,v=u.v,t=u.clock,ship=u.ship;
  const [x,y]=pins[u.route]!,[sx,sy]=pins[v.current]??[-50,389];
  if(!ship.x&&!ship.y){ship.x=sx;ship.y=sy+45;}
  const tx=x-89,ty=y+64;
  const k=1-Math.exp(-dt/95);
  ship.x+=(tx-ship.x)*k;ship.y+=(ty-ship.y)*k;
  const left=v.current<0?-34:sx+72,top=v.current<0?ty+94:sy+87;
  for(let i=0;i<3;i++){
    const g=a.g;
    g.save();g.beginPath();
    g.moveTo(left,top+i*4);
    g.bezierCurveTo(left+68,top+23,tx-63,ty+50+i*6,tx,ty+36);
    g.lineWidth=i===0?2:1;g.strokeStyle=i===0?'#ffeab995':'#98ffff78';g.stroke();g.restore();
  }
  for(let i=0;i<3;i++){
    const t0=(t/1570+i/3)%1;
    a.oval(ship.x,ship.y+34,33+42*t0,5+t0*10,'rgba(204,253,255,'+(.74-t0*.74)+')');
  }
  a.glow(ship.x,ship.y+20,84,60,'#ffb44a72');
  a.prop(0,ship.x,ship.y+Math.sin(t/430)*3,96,Math.sin(t/428)*.044);
}
function mapScreen(u:Game,dt:number){
  const a=u.art,v=u.v,t=u.clock,choices=v.choices;
  a.scene('charted');
  if(u.index>=0&&u.index<choices.length)u.route=choices[u.index]!;
  const next=nodes[u.route]!;
  // Keep the destination and the alternate route bright. Paint moonlit fog over the rest.
  const [cx,cy]=pins[u.route]!;
  const g=a.g;
  const fog=g.createRadialGradient(cx,cy,76,cx,cy,526);
  fog.addColorStop(0,'#04142600');fog.addColorStop(.6,'#04142649');fog.addColorStop(1,'#02132387');
  g.fillStyle=fog;g.fillRect(0,0,1280,720);
  a.fade(0,0,1280,111,'#010a17c7','transparent');
  a.fade(0,720,1280,-198,'#020b14','transparent');
  sail(u,dt);
  pins.forEach(([x,y],i)=>{
    const avail=choices.includes(i),at=i===u.route,visited=v.path.includes(i);
    if(avail)u.zone(x,y+2,274,i===6?320:220,()=>u.enter(i));
    if(at){
      const pulse=Math.sin(t/485);
      a.glow(x,y,143,142,'#ffe89b28');
      a.prop(1,x,y,238+6*pulse,t*.000076,.99);
      a.glow(x,y-95,88,36,'#ffeb7a74');
    }
    const dx=i===6?106:105;
    const px=x+dx,py=y-40;
    a.stroke(at?0:1,px,py+27,181,61,at?1:avail?.96:.75,Math.PI/2+.025);
    a.script(nodes[i]!.name,px,py,at?26:21,at?white:avail?'#ffebbc':visited?jade:'#ddd5bd');
    if(visited)a.prop(4,px,py+83,39,-.17);
    if(avail&&!at)a.prop(8,px,py-42,48,Math.sin(t/400)*.07);
  });
  a.embers(t,18);
  a.text('第'+chapter[v.path.length]+'境',45,39,28,white,'left',brush);
  a.text(v.hard?'逆 潮':'初 潮',159,40,18,gold,'left',brush);
  a.stroke(1,808,636,991,151,.92,-.02);
  strip(u,73,643);
  a.text(next.name,395,607,35,white,'left',brush);
  a.text(next.type+'   '+next.foe,522,609,20,gold,'left',brush);
  a.text(next.tip,395,655,19,white,'left',brush);
  const go=u.zone(1112,638,205,97,()=>u.enter(u.route));
  if(go)sweep(u,1112,638,268,83);
  a.prop(5,1033+4*Math.cos(t/290),635,45,-.2);
  a.text('渡 海',1121,627,29,gold,'center',brush);
  a.text(u.pad?'A  确认':'Enter  确认',1122,663,16,white,'center',brush);
  purse(u);
}

function treasure(u:Game,id:number,x:number,y:number,size:number,selected:boolean,i:number){
  const t=u.clock,a=u.art,g=a.g,c=hues[id]!;
  const rise=ease(t-u.entered-65*i,400);
  const f=selected?ease(t-u.changed,205):0;
  const lift=Math.sin(t/430+i*2)*5-15*f+48*(1-rise);
  const s=size*(.76+.24*f)*(.75+.25*rise);
  g.save();g.globalAlpha*=rise;
  g.translate(x,y+lift);
  a.glow(0,0,s*1.22,s,c+'84');
  if(selected){
    a.prop(6,0,0,s*1.48,t*.00032,.69);
    g.globalCompositeOperation='lighter';
    for(let j=0;j<18;j++){
      const k=(j*.371+t/1950)%1,dx=Math.sin(j*67+k*1.2)*s*.66,dy=(.64-k*1.5)*s;
      a.glow(dx,dy,6,7,'#ffd98590');a.oval(dx,dy,1,1,gold,white);
    }
    g.globalCompositeOperation='source-over';
  }
  g.shadowBlur=12*a.scale;g.shadowColor='#010a18dc';g.shadowOffsetY=6;
  a.item(id,0,0,s);
  g.restore();
}
function rewards(u:Game){
  const a=u.art,v=u.v,stock=v.stock();
  a.scene('offerings');a.embers(u.clock,42);
  a.fade(0,720,1280,-202,'#010917e6','transparent');
  a.text('潮 赐',640,58,45,white,'center',brush);
  a.stroke(2,642,91,232,7,.94);
  a.text(v.node.name+'已平定   ·   潮钱 +'+v.node.coins+'   ·   择一带走',640,123,19,gold,'center',brush);
  stock.forEach((id,i)=>{
    const x=306+i*336;
    const on=u.zone(x,347,282,376,()=>u.claim(id));
    const c=hues[id]!;
    a.glow(x,446,135,39,on?'#ffecacdd':c+'75');
    if(on){
      a.glow(x,392,87,123,c+'69');
      a.oval(x,447,81,6,'#ffec9ebd',c+'3a');
      // Specular rings expand across the water below the lotus.
      const f=(u.clock/1400)%1;
      a.oval(x,492,105+56*f,7+6*f,'rgba(255,237,173,'+(1-f)*.76+')');
    }
    treasure(u,id,x,331,161,on,i);
    a.stroke(on?0:1,x,506,267,72,.98,-.043);
    a.text(relics[id]![0],x,504,on?31:26,on?white:'#efdfc0','center',brush);
  });
  const id=stock[u.aimed]!,[,tag,mid,low]=relics[id]!;
  a.text(tag+'   ·   '+mid,640,589,25,hues[id],'center',brush);
  a.text(low,640,630,19,white,'center',brush);
  strip(u,74,638);
  const over=u.zone(1122,635,250,83,()=>u.roll());
  if(over)sweep(u,1122,635,292,100);
  a.text(v.roll?'已重抽':'重 抽',1122,619,24,v.roll?'#bfaa90':gold,'center',brush);
  if(!v.roll)a.text((u.pad?'A':'R')+'   ·   30 潮钱',1122,653,17,white,'center',brush);
  purse(u);
}

function market(u:Game){
  const a=u.art,v=u.v,stock=v.stock(),focus=stock[u.aimed]!;
  const [,tag,effect,hint]=relics[focus]!;
  a.scene('market');
  a.fade(0,0,805,720,'#060a16dc','transparent',true);
  a.fade(0,720,1280,-173,'#010916f2','transparent');
  a.embers(u.clock,34);
  a.stroke(1,70,130,335,121,.87,Math.PI/2);
  a.script('浮灯市',62,49,36);
  a.prop(4,62,164,34,.14);
  a.text('「 离了码头，便是下一潮了。 」',366,84,22,gold,'center',brush);
  for(const [i,id] of stock.entries()){
    const x=133+204*i,y=i===1?412:372;
    const sold=v.items.includes(id),price=v.price(id);
    const selected=u.zone(x,y-44,201,287,()=>u.claim(id));
    a.glow(x,y+35,127,42,'#000e');
    a.glow(x,y+45,116,15,'#f7be5052');
    a.oval(x,y+40,86,9,'#f0c87167','#bc7d192a');
    a.prop(3,x,y,166);
    if(!sold){
      treasure(u,id,x,y-99,132,selected,i);
      a.glow(x,y-13,78,22,selected?'#ffe389ce':'#ffe3895a');
    }else a.prop(4,x,y-50,86,-.18);
    a.stroke(selected?0:1,x,y+51,196,63,1,-.08);
    a.text(relics[id]![0],x,y+50,25,white,'center',brush);
    if(sold)a.text('已 售',x,y+90,20,white,'center',brush);
    else{
      a.glow(x,y+90,86,31,'#020710fa');
      a.item(6,x-19,y+88,32);a.text(String(price),x+14,y+90,24,v.cash>=price?gold:coral,'center',brush);
    }
  }
  a.stroke(1,553,633,1250,184,.95);
  strip(u,74,639);
  a.text(tag+'   ·   '+effect,362,615,23,white,'left',brush);
  a.text(v.items.includes(focus)?'已收入行囊':v.cash<v.price(focus)?'还缺 '+(v.price(focus)-v.cash)+' 潮钱':hint,364,655,18,gold,'left',brush);
  a.stroke(1,1118,644,404,111,.86,-.065);
  choice(u,1118,644,'离 开 夜 市',()=>{v.leave();u.nav();},234,24);
  purse(u);
}

function spring(u:Game){
  const a=u.art,v=u.v;
  a.scene('spring');a.embers(u.clock,28);
  a.fade(0,0,694,720,'#020b17ca','transparent',true);
  a.fade(0,720,1280,-187,'#00131eeb','transparent');
  a.script('玉泉乡',80,73,42);a.prop(4,80,213,42);
  a.text('「 泉水一掬，所求唯其一。 」',356,122,22,gold,'center',brush);
  for(const i of [0,1]){
    const x=183+275*i,y=452-i*44;
    const over=u.zone(x,y-79,247,298,()=>{
      v.rest(i?'grow':'heal');u.nav();u.audio.bell(523);
      u.flash(i?'生命上限已提升':'已汲取泉水');
    });
    const phase=(u.clock/1500+.5*i)%1;
    a.glow(x,y,155,40,'#4cffe68f');
    a.oval(x,y,95,10,'#9ef9d8d1');
    a.oval(x,y,98+35*phase,12+6*phase,'rgba(221,255,255,'+(1-phase)*.68+')');
    treasure(u,i?7:4,x,y-113,154,over,i);
    a.stroke(over?0:1,x,y+46,241,68,.95,-.035);
    a.text(i?'凝 玉':'汲 泉',x,y+45,29,white,'center',brush);
  }
  const grow=u.aimed===1,hp=Math.min(v.maxHp+Number(grow),v.hp+(grow?1:4));
  a.stroke(1,597,637,580,141,.96,-.04);
  strip(u,74,646);
  a.text(grow?'生命上限 +1，回复 1 点生命':'回复 4 点生命',587,617,24,white,'center',brush);
  a.text('生命   '+v.hp+' / '+v.maxHp+'    →    '+hp+' / '+(v.maxHp+Number(grow)),587,658,19,jade,'center',brush);
  purse(u);
}

function finish(u:Game){
  const a=u.art,v=u.v,win=v.page==='won';
  a.scene(win?'voyage':v.node.art);
  if(!win)a.shade(0,0,1280,720,'#23041084');
  a.fade(0,0,907,720,'#030913ff','transparent',true);
  a.stroke(1,244,380,1660,834,.86,Math.PI/2-.04);
  a.embers(u.clock,61);
  const color=win?gold:'#fc956a';
  a.prop(6,178,163,217,-.32,.25);
  a.script(win?'归岸':'沉没',174,109,91,win?white:'#ffe1bc',1.02);
  a.prop(4,245,253,61,-.13);
  a.text(win?'镇潮使已退，沉钟海上再无风浪。':'止步于 '+v.node.name+'     '+v.node.foe,307,123,22,color,'left',brush);
  a.text('历时   '+duration(v.elapsed)+'      击破   '+v.kills,310,185,21,white,'left',brush);
  a.text('伤害   '+v.damage+'      受伤   '+v.hurt,310,228,21,white,'left',brush);
  a.stroke(2,368,310,597,7,.82,-.015);
  v.path.forEach((id,i)=>{
    const x=131+i*151;
    a.text(nodes[id]!.name,x,352,22,color,'center',brush);
    if(i+1<v.path.length)a.line(x+73,352,61);
  });
  if(!v.items.length)a.text('此行未获遗物',354,462,23,'#d2b998','center',brush);
  v.items.forEach((id,i)=>{
    const x=361+(i-(v.items.length-1)/2)*112;
    a.glow(x,444,74,74,hues[id]+'40');a.item(id,x,443,77);
    a.text(relics[id]![0],x,509,20,white,'center',brush);
  });
  if(win&&u.wins===1)a.text('已解锁「逆潮」难度，可在主界面切换',360,561,18,jade,'center',brush);
  choice(u,208,634,'再启航',()=>u.start(),218,27);
  choice(u,503,634,'返回标题',()=>u.returnHome(),218,24);
}

function bag(u:Game){
  const a=u.art,v=u.v,items=v.items;
  a.scene('inventory');a.embers(u.clock,37);
  a.fade(1280,0,-593,720,'#01091354','transparent',true);
  a.script('绛澜',78,83,54);a.prop(4,74,207,49,-.2);
  a.text('随 身 遗 物',921,78,36,white,'center',brush);
  a.stroke(2,921,111,319,8,.76);
  if(!items.length){
    a.prop(2,916,241,133,Math.sin(u.clock/611)*.04);
    a.text('击破守灵，收取第一件遗物',921,366,23,gold,'center',brush);
  }else{
    items.forEach((id,i)=>{
      const f=i-(items.length-1)/2,x=926+f*114,y=220+f*f*9;
      const focus=u.zone(x,y,113,161,()=>{u.changed=u.clock;});
      if(focus)a.prop(1,x,y,142+17*(1-ease(u.clock-u.changed)),u.clock*.00018);
      a.glow(x,y,99,94,hues[id]+'4a');
      a.item(id,x,y+(focus?4*Math.sin(u.clock/398):0),focus?98:76);
    });
    const id=items[Math.min(u.index,items.length-1)]!,[name,tag,desc,detail]=relics[id]!;
    a.text(name+'  ·  '+tag,921,344,30,hues[id],'center',brush);
    a.text(desc,921,390,24,white,'center',brush);
    a.text(detail,921,426,19,'#d3c7b0','center',brush);
  }
  a.line(925,468,561);
  const pair=items.includes(0)&&items.includes(1),bolt=items.includes(8)&&items.includes(2);
  const value=pair?'焰羽 × 双鲤     '+v.power+' × 2 = '+2*v.power+' 点伤害':bolt?'沉香 × 惊蛰     每 3 发触发落雷':
    '每轮脉冲 '+v.power*(items.includes(1)?2:1)+' 点伤害';
  a.text(value,926,499,23,gold,'center',brush);
  a.text('间隔  '+v.castMs/1000+' 秒      闪身  '+v.dashMs/1000+' 秒      生命  '+v.hp+' / '+v.maxHp,925,546,18,white,'center',brush);
  choice(u,925,636,'收 起',()=>u.back(),200,24);
}

function scroll(u:Game){
  const a=u.art,archive=u.modal==='archive',sable='#382618',red='#7b2117';
  a.scene('folio');
  a.script(archive?'潮汐录':'渡海诀',1096,249,45,sable,1.22);
  a.prop(4,1094,436,64,-.11);
  if(archive){
    const stat='通关  '+u.wins+' / '+u.plays+'       最快   '+(u.best?duration(u.best):'—')+'       最高伤害   '+u.statsDamage+'       遗物  '+u.found.length+' / 9';
    a.text(stat,575,174,19,red,'center',brush);
    relics.forEach(([name,,effect],i)=>{
      const x=190+i%3*288,y=266+Math.floor(i/3)*117;
      const known=u.found.includes(i);
      a.g.save();a.g.globalAlpha=known?1:.43;
      a.item(i,x,y,76);a.g.restore();
      a.text(name,x+51,y-13,25,known?red:sable,'left',brush);
      a.text(known?effect:'尚未寻获',x+51,y+20,16,sable,'left',brush);
    });
  }else{
    const commands=u.pad?['左摇杆','A','按住 X','Y','Start']:['WASD 或点击地面','空格','按住 J 或敌人','B','Esc'];
    ['移动','闪身','脉冲','行囊','暂停'].forEach((label,i)=>{
      const y=223+i*66;
      a.text(label,206,y,24,red,'left',brush);a.text(commands[i]!,298,y,21,sable,'left',brush);
    });
    a.text('每境择一路，遗物随身至此行结束。',764,219,23,sable,'center',brush);
    const hints=['红圈收拢前，跑出范围或迎浪闪身。','终境拾取地上的金莲，可抵挡一次潮爆。','战斗中离开，下次从本场开头继续。'];
    hints.forEach((txt,i)=>{
      a.icon([3,7,5][i]!,570,305+80*i,51);
      a.text(txt,613,306+80*i,20,sable,'left',brush);
    });
  }
  u.zone(638,585,216,64,()=>u.back());
  sweep(u,638,585,282,80);
  a.text('收 卷',638,585,25,white,'center',brush);
}

function menu(u:Game){
  const a=u.art,m=u.modal;
  const k=ease(u.clock-u.opened,235);
  a.shade(0,0,1280,720,'#01081276');
  a.fade(0,0,882,720,'#010817f2','transparent',true);
  a.stroke(1,178-(1-k)*156,353,1513,870,.98,Math.PI/2+.09);
  const prompt=m==='replace'||m==='abandon';
  a.script(m==='pause'?'暂歇':m==='options'?'设置':m==='replace'?'重启':'弃航',114,149,56);
  a.prop(4,113,283,52,-.15);
  const at=(y:number,label:string,fn:()=>void)=>choice(u,363,y,label,fn,319);
  if(prompt){
    a.text('本局航程和遗物将被清空',401,231,25,white,'center',brush);
    a.text('已收集的图鉴与战绩会保留',401,280,19,gold,'center',brush);
    at(381,'保留存档',()=>u.back());
    at(464,m==='replace'?'放弃并启程':'放弃并返回',()=>{
      u.save=null;u.write('save',null);
      if(m==='replace')u.start();else u.returnHome();
    });
  }else if(m==='pause'){
    at(165,'继 续',()=>u.back());
    at(232,'行 囊',()=>u.show('bag'));
    at(299,'指 引',()=>u.show('guide'));
    at(366,'设 置',()=>u.show('options'));
    at(433,u.lostStorage?'暂存并返回标题':'保存并返回标题',()=>u.returnHome());
    at(500,'放弃本局',()=>u.show('abandon'));
    a.text(u.v.page==='combat'?'若返回标题，下次将从本场战斗开头继续。':'当前选择已保留。',349,612,18,gold,'center',brush);
  }else{
    const settings:[string,boolean,()=>void][]=[
      ['音 乐',u.audio.music,()=>u.audio.music=!u.audio.music],
      ['音 效',u.audio.fx,()=>u.audio.fx=!u.audio.fx],
      ['镜头震动',u.shake,()=>u.shake=!u.shake],
      ['全 屏',!!document.fullscreenElement,()=>u.fullscreen()],
    ];
    settings.forEach(([name,enabled,act],i)=>{
      const y=174+i*81;
      const active=u.zone(370,y,331,65,()=>{act();u.audio.init();u.profile();});
      if(active)sweep(u,370,y,457,90);
      a.text(name,240,y,25,active?white:'#dccdae','left',brush);
      a.prop(8,438,y-4,57,Math.sin(u.clock/512+i)*.07,enabled?1:.27);
      a.text(enabled?'开':'关',493,y,24,gold,'center',brush);
    });
    at(545,'返 回',()=>u.back());
  }
}

function stage(u:Game,dt:number){
  const a=u.art,v=u.v,page=u.page();
  if(!u.modal&&u.index>=0&&u.index<(page==='spring'?2:3))u.aimed=u.index;
  if(u.fight){
    u.fight.draw(a,u.clock,u.shake,u.pad);
    stop(u);
    u.zone(556,644,103,88,()=>{const d=u.axis();u.fight!.evade(d.x,d.y);});
    u.zone(724,644,103,88,()=>{u.fight!.fire();u.holding=true;});
    pocket(u,1200,641);
    v.items.forEach((id,i)=>a.item(id,1130-(v.items.length-i-1)*51,647,47));
    if(u.finish)a.shade(0,0,1280,720,'rgba(2,8,16,'+limit(1-(u.finish-u.clock)/560)+')');
  }else if(page==='title')titleScreen(u);
  else if(page==='map')mapScreen(u,dt);
  else if(page==='won'||page==='lost')finish(u);
  else if(page==='shop')market(u);
  else if(page==='spring')spring(u);
  else rewards(u);
}
function pointer(u:Game){
  if(!u.cursor||u.pad)return;
  const a=u.art,g=a.g,{x,y}=u.pointer,hot=u.hover()>=0;
  g.save();g.translate(x,y);
  if(hot)a.glow(4,6,23,23,'#ffc85387');
  g.shadowColor='#030810';g.shadowBlur=3;
  a.path('M0 0 Q6 6 25 13 L14 14 L11 25 Q7 10 0 0Z',hot?'#ffe1a2':'#c6a063','#372614',2);
  g.shadowBlur=0;
  a.path('M1 1L14 14L11 22Z',hot?'#d33d28':'#384457');
  a.path('M1 1L13 12L20 12Z','#fff9dc');
  g.restore();
}
export function paint(u:Game,dt:number){
  const a=u.art,g=a.g;
  if(u.modal==='archive'||u.modal==='guide')scroll(u);
  else if(u.modal==='bag')bag(u);
  else if(u.modal){
    const focus=u.index;
    u.index=-1;stage(u,0);
    u.index=focus;u.buttons=[];menu(u);
  }else stage(u,dt);
  if(!u.modal&&u.until>u.clock){
    const y=u.page()==='shop'?543:u.page()==='loot'?178:68;
    g.save();g.globalAlpha=limit((u.until-u.clock)/290);
    a.stroke(1,640,y,470,73);a.text(u.toast,640,y,22,jade,'center',brush);g.restore();
  }
  if(u.lostStorage)a.text('无法写入存档，关闭窗口后进度会丢失',640,704,15,coral);
  if(u.clock-u.entered<265){
    g.globalAlpha=limit(1-(u.clock-u.entered)/265)**2;a.shade(0,0,1280,720,'#020914');g.globalAlpha=1;
  }
  pointer(u);
}
