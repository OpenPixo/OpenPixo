export const nodes = [
  {name:'引灯台',type:'遭遇',foe:'鹤灵 · 霜翎',art:'shrine',life:12,coins:60,tip:'避开鹤羽落点，获得守御遗物与 60 潮钱。'},
  {name:'栖枫社',type:'遭遇',foe:'火狐 · 丹霞',art:'haven',life:14,coins:70,tip:'横向闪过火狐扑击，获得强攻遗物与 70 潮钱。'},
  {name:'龙骨渊',type:'精英',foe:'渊守 · 玄溟',art:'court',life:23,coins:105,tip:'避开双重潮爆，夺取雷鸣遗物与 105 潮钱。'},
  {name:'玉泉乡',type:'休憩',foe:'',art:'charted',life:0,coins:0,tip:'汲泉恢复生命，或提升生命上限。没有战斗。'},
  {name:'绯雷殿',type:'精英',foe:'妖狐 · 焚天',art:'haven',life:30,coins:90,tip:'躲开交叠的狐火，获得遗物与 90 潮钱，回复 2 点生命。'},
  {name:'浮灯市',type:'商铺',foe:'',art:'charted',life:0,coins:0,tip:'用潮钱交换遗物和药露，可以连续购买。'},
  {name:'沉钟庭',type:'首领',foe:'镇潮使 · 蚀月',art:'court',life:44,coins:120,tip:'半血后潮爆加速，穿过莲印抵挡潮爆，击破镇潮使。'},
];
export const relics = [
  ['焰羽','强攻','脉冲每段伤害 +1','与双鲤同持，两段均增强。'],
  ['双鲤','回声','每次脉冲追加一击','追加的脉冲也能触发焰羽。'],
  ['惊蛰','奔雷','每三次脉冲降下落雷','落雷额外造成 5 点伤害。'],
  ['玄甲','守御','进入战斗获得一层护盾','自动抵挡一次伤害。'],
  ['赤露','滋养','生命上限 +2，回复 3 点','增加的上限持续至本局结束。'],
  ['云翼','身法','闪身冷却缩短至 0.5 秒','闪身时获得短暂无敌。'],
  ['海市钱','聚财','立即获得 80 潮钱','持有每 60 钱，脉冲伤害 +1。'],
  ['心莲','生息','每场胜利回复 1 点生命','获得时也回复 1 点生命。'],
  ['沉香','疾奏','脉冲间隔缩短至 0.4 秒','加快惊蛰的落雷节奏。'],
] as const;
export type Page='map'|'combat'|'loot'|'spring'|'shop'|'won'|'lost';
export class Voyage {
  seed:number;
  hard:boolean;
  page:Page='map';
  path:number[]=[];
  items:number[]=[];
  shelf:number[]=[];
  hp=6;
  maxHp=6;
  shields=0;
  cash=20;
  roll=0;
  cast=0;
  hits=0;
  damage=0;
  hurt=0;
  elapsed=0;
  kills=0;
  constructor(seed:number,hard=false) { this.seed=seed;this.hard=hard; }
  get current(){return this.path.at(-1)??-1;}
  get node(){return nodes[this.current]!;}
  get dashMs(){return this.items.includes(5)?500:900;}
  get castMs(){return this.items.includes(8)?400:640;}
  get power(){return 1+Number(this.items.includes(0))+(this.items.includes(6)?Math.floor(this.cash/60):0);}
  get bossLife(){return Math.ceil(this.node.life*(this.hard?1.5:1));}
  get choices(){return this.path.length===3?[6]:[this.path.length*2,this.path.length*2+1];}
  enter(i:number) {
    if(this.page!=='map'||!this.choices.includes(i)||!nodes[i])return false;
    this.path.push(i);
    this.roll=0;
    this.cast=0;
    this.shields=Number(this.items.includes(3));
    this.page=i===3?'spring':i===5?'shop':'combat';
    if(i===5)this.shelf=this.stock();
    return true;
  }
  attack(){
    this.cast++;
    return {power:this.power,count:this.items.includes(1)?2:1,lightning:this.items.includes(2)&&this.cast%3===0};
  }
  wound(){
    if(this.page!=='combat')return;
    if(this.shields){this.shields--;return;}
    this.hurt++;this.hp--;
    if(!this.hp)this.page='lost';
  }
  heal(amount:number){this.hp=Math.min(this.hp+amount,this.maxHp);}
  clear(){
    if(this.page!=='combat'||this.hp===0)return;
    this.kills++;
    this.cash+=this.node.coins;
    if(this.items.includes(7))this.heal(1);
    if(this.current===4)this.heal(2);
    this.page=this.current===6?'won':'loot';
    this.shields=0;
  }
  // The first slot identifies each island. Other rolls depend only on seed and route.
  stock(){
    if(this.page==='shop'&&this.shelf.length)return [...this.shelf];
    const pool=[0,1,2,3,4,5,6,7,8].filter(id=>!this.items.includes(id));
    const key=this.path.reduce((a,b)=>a*17+b,this.seed);
    const lead=[3,0,2,-1,1,8][this.current];
    let x=key>>>0;
    for(let i=pool.length-1;i>0;i--){
      x=(Math.imul(x,1664525)+1013904223)>>>0;
      const j=x%(i+1);
      [pool[i],pool[j]]=[pool[j]!,pool[i]!];
    }
    if(lead!==undefined&&pool.includes(lead)){
      pool.splice(pool.indexOf(lead),1);pool.unshift(lead);
    }
    return pool.slice(this.roll*3,this.roll*3+3);
  }
  reroll(){
    if(this.page!=='loot'||this.roll!==0||this.cash<30)return false;
    this.cash-=30;this.roll=1;return true;
  }
  private equip(id:number){
    this.items.push(id);
    if(id===4){this.maxHp+=2;this.heal(3);}
    if(id===6)this.cash+=80;
    if(id===7)this.heal(1);
  }
  take(id:number){
    if(this.page!=='loot'||!this.stock().includes(id))return false;
    this.equip(id);this.page='map';return true;
  }
  rest(choice:'grow'|'heal'){
    if(this.page!=='spring')return false;
    if(choice==='grow'){this.maxHp++;this.heal(1);}else this.heal(4);
    this.page='map';return true;
  }
  price(id:number){return id===4?45:65;}
  buy(id:number){
    if(this.page!=='shop'||this.items.includes(id)||!this.stock().includes(id)||this.cash<this.price(id))return false;
    this.cash-=this.price(id);this.equip(id);return true;
  }
  leave(){if(this.page==='shop'){this.shelf=[];this.page='map';}}
}

export function restore(raw:string|null):Voyage|null{
  if(!raw)return null;
  try{
    const data=JSON.parse(raw);
    const v=new Voyage(41021);
    if(Object.keys(v).some(k=>!(Object.hasOwn(data,k)))||Object.keys(data).some(k=>!Object.hasOwn(v,k)))return null;
    Object.assign(v,data);
    if(typeof v.hard!=='boolean'||!Array.isArray(v.path)||!Array.isArray(v.items)||
      ![v.seed,v.hp,v.maxHp,v.cash,v.roll,v.hits,v.hurt,v.damage,v.shields,v.cast,v.kills].every(n=>Number.isSafeInteger(n)&&n>=0)
      || !Number.isFinite(v.elapsed)||v.elapsed<0||v.roll>1||v.hp<1||v.hp>v.maxHp||v.maxHp>9)return null;
    if(v.items.length>5||new Set(v.items).size!==v.items.length||v.items.some(i=>!Number.isInteger(i)||!relics[i]))return null;
    if(!Array.isArray(v.shelf)||v.shelf.length!==(v.page==='shop'?3:0)||new Set(v.shelf).size!==v.shelf.length||
      v.shelf.some(id=>!Number.isInteger(id)||!relics[id]))return null;
    if(v.path.length>4||v.path.some((i,k)=>!Number.isInteger(i)||!nodes[i]||Math.floor(i/2)!==k))return null;
    if(v.page==='map')return v.path.length<4?v:null;
    if(!v.path.length)return null;
    const n=v.current;
    if(n===3||n===5)return v.page===(n===3?'spring':'shop')?v:null;
    return (v.page==='combat'||(v.page==='loot'&&n!==6))?v:null;
  }catch{return null;}
}
