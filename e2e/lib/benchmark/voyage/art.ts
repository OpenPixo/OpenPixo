export const ink='#06121b', white='#fff4d9', gold='#ecc583', jade='#83e6d7', coral='#ff926e';
export const brush='"STKaiti","KaiTi","Kaiti SC","STSong",serif';
export const font='"Microsoft YaHei","PingFang SC",sans-serif';
export const limit=(v:number,a=0,b=1)=>Math.max(a,Math.min(b,v));
export const tau=Math.PI*2;
export const duration=(ms:number)=>[Math.floor(ms/60000),Math.floor(ms/1000)%60].map(n=>String(n).padStart(2,'0')).join('∶');
const cell=(n:number)=>[418*(n%3)+2,Math.floor(n/3)*418+2,414,414] as const;
// The treasures have uneven padding. Exclude the next row's tassels and flame tips.
const crops=[[26,1,387,401],[427,5,375,378],[878,0,353,397],[20,405,375,394],
  [433,391,373,436],[856,400,393,397],[27,810,374,433],[408,831,420,356],[853,798,390,412]];
// Trim each painted prop separately. The bottom row reaches into its neighbours' cells.
const props=[[23,0,390,390],[419,0,417,403],[870,10,354,396],
  [1,448,416,313],[457,426,342,337],[848,411,398,370],
  [1,788,387,410],[392,805,470,447],[887,784,323,469]] as const;
export class Art {
  canvas=document.querySelector('canvas')!;
  g=this.canvas.getContext('2d',{alpha:false})!;
  scale=1;
  layers=new Map<string,HTMLCanvasElement>();
  art=(id:string)=>document.getElementById(id) as HTMLImageElement;
  resize(){
    this.scale=limit(Math.min(innerWidth/1280,innerHeight/720)*devicePixelRatio,1,2);
    this.canvas.width=Math.round(1280*this.scale);this.canvas.height=Math.round(720*this.scale);
    this.g.imageSmoothingQuality='high';this.g.scale(this.scale,this.scale);
    this.layers.clear();
  }
  scene(id:string){
    let c=this.layers.get(id);
    if(!c){
      if(this.layers.size>=3)this.layers.delete(this.layers.keys().next().value!);
      c=document.createElement('canvas');c.width=this.canvas.width+20;c.height=this.canvas.height+20;
      const base=c.getContext('2d',{alpha:false})!;
      base.imageSmoothingQuality='high';base.drawImage(this.art(id),0,0,c.width,c.height);
      this.layers.set(id,c);
    }
    const g=this.g;
    g.drawImage(c,-10/this.scale,-10/this.scale,c.width/this.scale,c.height/this.scale);
  }
  icon(id:number,x:number,y:number,size:number,treasure=false){
    const image=this.art(treasure?'treasures':'relics');
    const [sx,sy,w,h]=treasure?crops[id]! as [number,number,number,number]:cell(id);
    const f=size/Math.max(w,h);
    this.g.drawImage(image,sx,sy,w,h,x-w*f/2,y-h*f/2,w*f,h*f);
  }
  item(id:number,x:number,y:number,size:number){this.icon(id,x,y,size,true);}
  text(t:string,x:number,y:number,px=18,color=white,align:CanvasTextAlign='center',face=font){
    const g=this.g;
    g.save();g.font=(face===brush?'bold ':'500 ')+px+'px '+face;
    g.textAlign=align;g.textBaseline='middle';if(color[0]==='#'&&parseInt(color.slice(1,3),16)>125){
      g.shadowBlur=5*this.scale;g.shadowColor='#000e';g.shadowOffsetY=this.scale;
    }
    g.fillStyle=color;g.fillText(t,x,y);g.restore();
  }
  shade(x:number,y:number,w:number,h:number,c:string){this.g.fillStyle=c;this.g.fillRect(x,y,w,h);}
  fade(x:number,y:number,w:number,h:number,from:string,to:string,across=false){
    const g=this.g;
    const l=g.createLinearGradient(x,y,x+(across?w:0),y+(across?0:h));
    l.addColorStop(0,from);l.addColorStop(1,to);g.fillStyle=l;g.fillRect(x,y,w,h);
  }
  glow(x:number,y:number,r:number,h:number,c:string){
    const g=this.g;g.save();g.translate(x,y);g.scale(1,h/r);
    const l=g.createRadialGradient(0,0,0,0,0,r);l.addColorStop(0,c);l.addColorStop(1,'transparent');
    g.fillStyle=l;g.fillRect(-r,-r,r*2,r*2);g.restore();
  }
  oval(x:number,y:number,w:number,h:number,stroke:string,fill='transparent',width=1){
    const g=this.g;g.beginPath();g.ellipse(x,y,w,h,0,0,tau);g.strokeStyle=stroke;
    g.lineWidth=width;g.fillStyle=fill;g.fill();g.stroke();
  }
  path(d:string,fill:string,line='transparent',width=1){
    const g=this.g,p=new Path2D(d);g.fillStyle=fill;g.fill(p);g.strokeStyle=line;g.lineWidth=width;g.stroke(p);
  }
  line(x:number,y:number,w:number,c=gold){
    this.fade(x-w/2,y,w/2,1,'transparent',c,true);this.fade(x,y,w/2,1,c,'transparent',true);
  }
  jewel(x:number,y:number,r=5,c=gold){
    const g=this.g;g.save();g.translate(x,y);g.rotate(Math.PI/4);g.strokeStyle=c;
    g.lineWidth=1;g.strokeRect(-r,-r,r*2,r*2);g.fillStyle=c;g.fillRect(-r/2,-r/2,r,r);g.restore();
  }
  prop(id:number,x:number,y:number,size:number,angle=0,opacity=1){
    const [sx,sy,w,h]=props[id]!,s=size/Math.max(w,h),g=this.g;
    g.save();g.translate(x,y);g.rotate(angle);g.globalAlpha*=opacity;
    g.drawImage(this.art('trappings'),sx,sy,w,h,-w*s/2,-h*s/2,w*s,h*s);g.restore();
  }
  stroke(id:0|1|2,x:number,y:number,w:number,h:number,opacity=1,angle=0){
    const g=this.g;
    g.save();g.translate(x,y);g.rotate(angle);g.globalAlpha*=opacity;
    g.drawImage(this.art('inkwork'),0,[53,375,694][id]!,1536,292,-w/2,-h/2,w,h);g.restore();
  }
  script(value:string,x:number,y:number,size:number,c=white,spacing=1.13){
    Array.from(value).forEach((ch,i)=>this.text(ch,x,y+i*size*spacing,size,c,'center',brush));
  }
  embers(t:number,count=34){
    const g=this.g;
    for(let j=1;j<=count;j++){
      const f=(j*.73+t*.0001*(.6+j%4*.24))%1;
      const x=(j*381.27)%1280+Math.sin(f*5+j)*32;
      g.fillStyle=j%4?'#ffbe63':'#ffeccd';g.globalAlpha=Math.sin(f*Math.PI)*.7;
      g.fillRect(x,720*(1-f),1+j%3,1+j%2);
    }
    g.globalAlpha=1;
  }
  hp(x:number,y:number,w:number,h:number,hp:number,max:number,boss=false){
    const g=this.g;g.save();g.translate(x,y-h/2);
    this.path('M-8 '+h/2+'L0 0H'+w+'L'+(w+8)+' '+h/2+'L'+w+' '+h+'H0Z','#2a1720','#dba659',1.4);
    this.fade(0,2,w*hp/max,h-4,boss?'#ff8467':'#f45149','#891423');
    this.shade(0,2,w*hp/max,2,'#ffd6a8a8');
    const n=boss?4:max;
    for(let i=1;i<n;i++)this.shade(i*w/n-1,1,2,h-2,'#2e1619c9');
    g.restore();
  }
}
export class Sound {
  ctx?:AudioContext;
  music=true;
  fx=true;
  pulse=0;
  next=0;
  init(){
    if(!window.AudioContext||(!this.fx&&!this.music))return;
    this.ctx??=new AudioContext();
    if(this.ctx.state==='suspended')void this.ctx.resume().catch(()=>{});
  }
  tone(hz:number,len=.2,gain=.06,x=640,delay=0,end=hz,song=false){
    const a=this.ctx;
    if(!a||a.state!=='running'||(song?!this.music:!this.fx))return;
    const o=a.createOscillator(),env=a.createGain(),pan=a.createStereoPanner(),t=a.currentTime+delay;
    pan.pan.value=limit((x-640)/800,-1,1);o.type=hz<160?'triangle':'sine';
    o.frequency.setValueAtTime(hz,t);o.frequency.exponentialRampToValueAtTime(end,t+len);
    env.gain.setValueAtTime(.0001,t);env.gain.exponentialRampToValueAtTime(gain,t+.012);
    env.gain.exponentialRampToValueAtTime(.0001,t+len);o.connect(env).connect(pan).connect(a.destination);o.start(t);o.stop(t+len+.02);
  }
  bell(n=392){[1,1.5,2.02,2.98].forEach((h,i)=>this.tone(n*h,1.6-i*.22,.073/(i+1),640,i*.054));}
  tick(t:number,battle:boolean){
    if(t<this.next||!this.music)return;
    this.next=t+(battle?320:605);
    const j=this.pulse++%16;
    const notes=[293.66,440,587,659,523,440,330,293.66,261.6,330,392,440,587,523,392,330];
    if(j%4===0)this.tone(notes[j]!/4,2.7,.049,640,0,notes[j]!/4,true);
    if(j%3!==2)this.tone(notes[j]!*(battle?.5:1),1.35,.027,390+j*32,0,notes[j]!*(battle?.5:1),true);
    if(battle&&j%2===0)this.tone(118,.35,.049,630,0,43,true);
  }
}
