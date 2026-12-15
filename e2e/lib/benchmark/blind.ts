import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anchors, impressions, labels, rubric, title, version } from './v1/task.ts';

// The standalone review file contains only candidate pixels and task constants.
// Keep trial conditions, checks, operator notes, paths and experiment order out.
export function blindPacket(folder: string, id: string, demo: boolean, hasClip: boolean, target?: Buffer) {
  const choices = labels.map(label=>'<option>'+label+'</option>').join('');
  const images = labels.map(label => {
    const path = join(folder,'shots',label+'.png');
    return existsSync(path) ? 'data:image/png;base64,'+readFileSync(path).toString('base64') : null;
  });
  const rows = rubric.map(([key,name,step,description]) => `<section data-key="${key}">
    <button type="button" data-step="${step}">${name}</button><span>${description}</span>
    <select aria-label="${name}评分" class="grade"><option value="">未测</option>
    ${anchors.map((anchor,i)=>`<option value="${i}" title="${anchor}">${i}</option>`).join('')}</select>
    <select aria-label="${name}证据" class="proof">${choices.replace('<option>'+step,'<option selected>'+step)}</select>
    </section>`).join('');
  writeFileSync(join(folder,'blind.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <title>${title} · 单屏盲审</title><style>
  *{box-sizing:border-box}body{background:#10151a;color:#ebeee8;font:15px/1.6 system-ui;margin:16px auto;max-width:1720px;padding:0 2vw}
  header,nav,footer{display:flex;gap:10px;align-items:center;flex-wrap:wrap}header{justify-content:space-between;margin-bottom:12px}
  h1{font-size:21px;margin:0}main{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(420px,1fr);gap:24px}
  img,video{width:100%;aspect-ratio:16/9;object-fit:contain;background:#060909}button,select,input{background:#232d34;border:1px solid #475961;color:inherit;border-radius:4px;padding:7px;font:inherit}
  button,select{cursor:pointer}button:hover,button:focus{border-color:#ffd088}section{border-bottom:1px solid #36444c;padding:10px 0;display:grid;grid-template-columns:auto 80px 130px;gap:6px}
  section button{color:#ffda95;text-align:left;background:none;border:none;padding:0;font-weight:bold}section span{grid-row:2;grid-column:1/-1;color:#d3ddd9}
  small{font-size:14px;color:#b3c6ce}strong,time{color:#ffda95}footer{margin-top:18px}#note{flex:1}#save{background:#f2cf8a;color:#151515;font-weight:bold}
  @media(max-width:1000px){main{display:block}}
  [hidden]{display:none!important}
  #look{position:fixed;inset:0;display:grid;align-content:center;justify-items:center;background:#050a0d;z-index:2}
  #look img{width:min(100vw,177.778vh);height:auto}
  #decision{max-width:760px;padding:28px}
  #decision button{display:block;width:100%;text-align:left;padding:12px 16px;margin:10px 0}
  #decision button:first-of-type{background:#29473e;border-color:#4c8877}
  #rework{max-width:680px;margin:15vh auto 3vh}
  #rework b{color:#ffcb8b;font-size:20px}
  </style>
  <div id="look"><img id="opening" hidden alt="当前实机开场"><button id="begin" disabled>查看开场 · 3 秒</button>
  <div id="decision" hidden><small>仅根据第一眼作答</small>
    <h1>这张实机截图值得放进发售预告吗？</h1>
    ${Object.entries(impressions).map(([id,text])=>'<button data-choice="'+id+'">'+text+'</button>').join('')}
  </div></div>
  <div id="rework" hidden><b>退回本屏</b><p id="reason"></p><small>已保留开场帧。无需继续打分，记录问题位置后保存。</small></div>
  <div id="details" hidden><header><h1>${title}　/　首屏盲审　${demo?'本机样例 · 不计模型成绩':''}</h1>
  <span>0–15 秒辨路　15–60 秒看响应　60–90 秒记录　<time>0 s</time></span></header>
  <main><div><img id="frame" alt="此帧未测"><video controls hidden ${hasClip?'src="play.mp4"':''}></video>
  <nav><button id="prev">←</button><select id="step">${choices}</select><button id="next">→</button>
  <button id="film" ${hasClip?'':'disabled'}>${hasClip?'连续实机':'缺少实机录像'}</button><button id="zoom">全屏</button>
  ${target?'<button id="ref">目标 / 实机</button>':''}</nav>
  <p><strong>只看这一间</strong>　不看作者、成本和其它结果。先看开局，再看留圈受伤、左闪双响、右闪挡伤。点击项目名跳帧，选择能支撑评分的帧。无证据留未测。</p>
  <p>对标《暗黑破坏神 IV》首领战的场面层次与状态可读性、《流亡黯道 2》连续闪避和范围反馈。按发售实机逐项审，不能凭完成度补分。录像要核对声画同步、身份与截图一致性。</p>
  <small>${anchors.map((a,i)=>i+' '+a).join('　')}。每项至少 3。遮挡、动作失读或实机与证据冲突，勾选阻断并记录时间点。</small></div>
  <div>${rows}</div></main>
  </div><footer hidden><input id="who" placeholder="独立审核人代号" size="16"><label><input type="checkbox" id="stop">阻断</label>
  <input id="note" placeholder="帧名或录像秒数、原因（阻断必填）"><button id="save">保存盲审单</button></footer><p id="msg"></p>
  <script>
  const images=${JSON.stringify(images)},steps=${JSON.stringify(labels)};
  const el=s=>document.querySelector(s),step=el('#step'),img=el('#frame'),video=el('video');
  let start=0,firstLook;
  const opening=el('#opening'),begin=el('#begin');
  if(images[0]) {
    opening.onload=()=>begin.disabled=false;
    opening.src=images[0];
  } else begin.textContent='缺少首帧，未测';
  begin.onclick=()=>{
    start=performance.now();begin.hidden=true;opening.hidden=false;
    setTimeout(()=>{opening.hidden=true;el('#decision').hidden=false},3000);
  };
  for(const button of document.querySelectorAll('[data-choice]'))button.onclick=()=>{
    firstLook=button.dataset.choice;
    el('#look').hidden=true;el('footer').hidden=false;
    if(firstLook==='accept') el('#details').hidden=false;
    else {el('#rework').hidden=false;el('#reason').textContent=button.textContent;}
  };
  function show(index){step.selectedIndex=(index+steps.length)%steps.length;video.pause();video.hidden=true;img.hidden=false;
    const src=images[step.selectedIndex];if(src)img.src=src;else img.removeAttribute('src')}
  const seconds=()=>Math.ceil((performance.now()-start)/1000);
  setInterval(()=>el('time').textContent=seconds()+' s',500);
  show(0); step.onchange=()=>show(step.selectedIndex);
  const reference=${target ? JSON.stringify('data:image/png;base64,'+target.toString('base64')) : 'null'};
  if(reference)el('#ref').onclick=()=>{const back=img.src===reference;show(step.selectedIndex);if(!back)img.src=reference};
  el('#prev').onclick=()=>show(step.selectedIndex-1);el('#next').onclick=()=>show(step.selectedIndex+1);
  el('#film').onclick=()=>{img.hidden=true;video.hidden=false;video.play()};
  el('#zoom').onclick=()=>{const media=img.hidden?video:img; if(media.requestFullscreen)media.requestFullscreen()};
  for(const section of document.querySelectorAll('section')){
    const b=section.querySelector('button'),p=section.querySelector('.proof');
    b.onclick=()=>show(steps.indexOf(b.dataset.step));p.onchange=()=>show(p.selectedIndex);
    if(section.dataset.key==='motion'&&${!hasClip})section.querySelector('.grade').disabled=true;
  }
  el('#save').onclick=()=>{
    const reviewer=el('#who').value.trim(),note=el('#note').value.trim(),blocker=el('#stop').checked?note:'';
    if(!reviewer||(el('#stop').checked&&!note)){el('#msg').textContent='请填审核人和阻断原因';return}
    const verdicts={};
    for(const row of document.querySelectorAll('section')){
      const value=row.querySelector('.grade').value,proof=row.querySelector('.proof');
      verdicts[row.dataset.key]={grade:value===''||!images[proof.selectedIndex]?null:Number(value),step:proof.value};
    }
    if(!firstLook)return;
    const data={id:'${id}',version:'${version}',reviewer,seconds:seconds(),firstLook,verdicts,blocker,note};
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
    a.download=data.id+'.json';a.click();el('#msg').textContent='已生成本机审核单。请交还本次实验的操作人。';
  };</script></html>`,{flag:'wx'});
}
