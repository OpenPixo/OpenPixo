import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as nodeModule from 'node:module';
import { makeCourt } from '../court/build.ts';

const extras=['voyage','charted','shrine','haven','treasures','phantoms','market','spring','signature','inkwork','offerings','inventory','trappings','folio'];
const base=['court','runner','relics','beast','socket'];
export function buildVoyage(folder:string){
  makeCourt(folder,false);
  const assets=join(import.meta.dirname,'../../../../assets/benchmark/voyage');
  for(const key of extras)copyFileSync(join(assets,key+'.png'),join(folder,'art',key+'.png'));
  const { stripTypeScriptTypes }=nodeModule as unknown as {stripTypeScriptTypes:(src:string)=>string};
  // A closed set of local modules with named declarations. No imports or fetches on file:.
  const modules=['rules','art','fight','views','game'];
  const source=modules.map(name=>{
    const input=readFileSync(join(import.meta.dirname,name+'.ts'),'utf8');
    const js=stripTypeScriptTypes(input)
      .replace(/^import (?:type )?\{[^}]+\} from '\.\/[a-z]+\.ts';/gm,'')
      .replace(/^export (?=class|function|const)/gm,'');
    if(/^(import|export)\s/m.test(js))throw Error('Unsupported offline module declaration in '+name);
    return js;
  }).join('\n');
  writeFileSync(join(folder,'index.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>潮逆 · 沉钟之海</title>
<style>*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;background:#030b13;color:#ecd49d;height:100dvh;overflow:hidden}
canvas{display:block;width:min(100vw,177.777778dvh);touch-action:none;outline:none;user-select:none}p{position:fixed;text-align:center;font:22px KaiTi,serif;letter-spacing:6px}</style></head>
<body><canvas width="1280" height="720" tabindex="0" aria-label="潮逆 · 沉钟之海。方向键选择，回车确认，Esc 返回。"></canvas>
<p id="loading">潮 声 渐 近</p>${[...base,...extras].map(k=>'<img hidden id="'+k+'" src="art/'+k+'.png" alt="">').join('')}
<script>'use strict';
${source}
addEventListener('load',()=>{
  const label=document.getElementById('loading');
  if([...document.images].some(i=>!i.naturalWidth)){label.textContent='素材缺失，请完整解压后再启动';return;}
  label.remove();new Game().boot();
});</script></body></html>`,{flag:'wx'});
}
