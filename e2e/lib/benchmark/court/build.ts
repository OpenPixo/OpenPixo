import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const art = join(import.meta.dirname,'../../../../assets/benchmark/sunken-court');
const images = ['court','runner','beast','relics','socket'];

// The socket is an independent texture so the same removal test applies to both slots.
// This unpacks one unmodified atlas cell. Icons and the other relics are sampled at draw time.
export function makeCourt(folder: string, includeGame: boolean) {
  const dest = join(folder,'art');
  mkdirSync(dest,{recursive:true});
  for (const id of images.slice(0,-1)) copyFileSync(join(art,id+'.png'),join(dest,id+'.png'));
  const atlas = PNG.sync.read(readFileSync(join(art,'relics.png')));
  const socket = new PNG({width:418,height:418});
  PNG.bitblt(atlas,socket,418,0,418,418,0,0);
  writeFileSync(join(dest,'socket.png'),PNG.sync.write(socket),{flag:'wx'});
  const inventory = {
    version:1, design:[1280,720], order:'row-major', directory:'art',
    court:{file:'court.png', fit:'cover', purpose:'沉钟庭战场底层'},
    runner:{file:'runner.png',cell:[418,418],columns:3,
      states:['ready','windup','cast','strideA','dash','strideB','land','hurt','defeat'],
      feet:[[212,396],[211,384],[231,391],[151,408],[196,371],[179,383],[230,371],[200,379],[185,391]]},
    beast:{file:'beast.png',cell:[768,512],columns:2,states:['ready','charge','burst','stagger']},
    relics:{file:'relics.png',cell:[418,418],columns:3,
      states:['portrait','socketSource','bossCrest','dash','pulse','roomBell','echo','ward','ruby']},
    socket:{file:'socket.png',instances:[
      {id:'dash-slot',bounds:[516,604,80,80]}, {id:'pulse-slot',bounds:[684,604,80,80]}],
      states:['ready','hover','cooldown'], binding:'分别叠加技能图标、按键和冷却，不能在底图烘焙文字。'},
    screens:['encounter','pause','guide','victory','defeat'],
  };
  writeFileSync(join(folder,'atlas.json'),JSON.stringify(inventory,null,2)+'\n',{flag:'wx'});
  if (!includeGame) return;
  const { stripTypeScriptTypes } = nodeModule as unknown as {stripTypeScriptTypes:(source:string)=>string};
  const script = stripTypeScriptTypes(readFileSync(join(import.meta.dirname,'game.ts'),'utf8'));
  writeFileSync(join(folder,'index.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>潮逆 · 沉钟庭</title>
<style>*{box-sizing:border-box}body{margin:0;background:#03090d;display:grid;height:100dvh;place-items:center;overflow:hidden}
canvas{display:block;width:min(100vw,177.77778dvh);touch-action:none;user-select:none;outline:none}</style></head>
<body><canvas width="1280" height="720" tabindex="0" aria-label="潮逆 · 沉钟庭。A 或 D 配合空格闪避，J 脉冲，P 暂停，R 重试。"></canvas>
${images.map(id=>'<img hidden id="'+id+'" src="art/'+id+'.png" alt="">').join('')}
<script>window.addEventListener('load',()=>{${script}\nrunCourt()})</script></body></html>`,{flag:'wx'});
}
