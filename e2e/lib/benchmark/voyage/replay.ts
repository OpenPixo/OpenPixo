import { strict as assert } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import type { Game } from './game.ts';

// Offline playthrough with real keyboard and pointer events. Only read back public game state.
export async function replayVoyage(dir:string){
  const folder=join(dir,'evidence');
  mkdirSync(folder);
  const cwd=process.cwd();
  process.chdir(folder);
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:720},locale:'zh-CN'});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',r=>errors.push(r.url()));
    const initial=new Date('2026-01-01T00:00:00Z');
    await page.clock.install({time:initial});
    await page.clock.pauseAt(new Date(initial.getTime()+1000));
    await page.goto(pathToFileURL(join(dir,'game/index.html')).href);
    const state=()=>page.evaluate(()=>(window as unknown as {openpixoState:()=>ReturnType<Game['snapshot']>}).openpixoState());
    const steps:Record<string,ReturnType<Game['snapshot']>>={};
    const wait=(ms:number)=>page.clock.runFor(ms);
    const key=async(k:string)=>{await page.keyboard.press(k);await wait(64);};
    async function shot(id:string,expected:string,delay=352){
      await wait(delay);
      const s=await state();
      steps[id]=s;
      writeFileSync(join(folder,'states.json'),JSON.stringify(steps,null,2));
      await page.screenshot({path:join(folder,id+'.png')});
      assert.equal(s.modal||s.page,expected,id+' '+JSON.stringify(s));
      console.log('✓',id);
    }
    await shot('01-title','title');
    await key('ArrowLeft');
    assert.equal((await state()).focus,1);
    await key('ArrowRight');
    assert.equal((await state()).focus,0);
    await page.mouse.click(300,508);
    await shot('02-map','map');
    await page.mouse.move(149,412);
    await wait(320);
    assert.equal((await state()).route,1);
    await page.mouse.click(149,412);
    await wait(64);
    await shot('03-fox','combat');
    await page.keyboard.down('j');
    await wait(560);await key('Escape');await page.keyboard.up('j');
    const frozen=await state();
    await shot('04-pause','pause',640);
    assert.equal((await state()).elapsed,frozen.elapsed);
    await key('Escape');await page.keyboard.down('j');
    for(let i=0;i<10&&(await state()).page==='combat';i++){
      await wait(880);
      if((await state()).page==='combat')await key('Space');
    }
    await page.keyboard.up('j');
    await shot('05-reward','loot',1088);
    assert.deepEqual((await state()).stock,[0,1,3]);
    await page.reload();
    await shot('06-continue','title');
    await key('Enter');await wait(384);
    assert.deepEqual((await state()).stock,steps['05-reward']!.stock);
    await page.mouse.click(315,372);
    await shot('07-path','map',1840);
    assert.equal((await state()).power,2);
    await key('2');await shot('08-spring','spring');
    await key('2');await wait(352);await key('2');
    await shot('09-shop','shop');
    assert.equal((await state()).maxHp,7);
    const before=await state();
    await key('2');await key('2');
    await shot('10-bought','shop',1744);
    const bought=await state();
    assert.equal(bought.cash,before.cash-65);
    assert.deepEqual(bought.items,[0,1]);
    await key('b');await shot('11-bag','bag');
    await page.mouse.click(985,225);await wait(160);
    assert.equal((await state()).modal,'bag');
    assert.equal((await state()).focus,1);
    await key('Escape');
    await page.mouse.click(1120,646);await wait(432);
    await key('1');await shot('12-boss','combat');
    await page.keyboard.down('j');await wait(448);
    assert.equal((await state()).bossHp,40);
    await wait(848);await key('Space');
    await shot('13-dash','combat',96);
    await wait(2352);await shot('14-fury','combat',320);
    await wait(3904);await page.keyboard.up('j');
    await shot('15-won','won',976);
    const win=await state();
    assert.equal(win.saved,null);assert.equal(win.wins,1);assert.deepEqual(win.path,[1,3,5,6]);
    await key('r');await shot('16-again','map');
    const fresh=await state();
    assert.equal(fresh.cash,20);assert.equal(fresh.hp,6);assert.deepEqual(fresh.items,[]);
    await key('1');await shot('17-crane','combat');
    await key('s');await wait(13920);
    await shot('18-lost','lost');
    assert.equal((await state()).saved,null);
    await key('Escape');await wait(384);await key('ArrowDown');await key('Enter');
    await shot('19-archive','archive');
    await key('Escape');await key('ArrowUp');await key('Enter');
    await shot('20-restart','map');
    assert.deepEqual((await state()).path,[]);
    assert.deepEqual(errors,[]);
    writeFileSync(join(folder,'report.md'),['# 潮逆 · 沉钟之海','','离线全程回放已完成。虚拟时钟仅用于逻辑复现。美术盲审、实体手柄、帧时间及发行质量未测。','',
      ...Object.entries(steps).map(([id,s])=>'- ['+id+']('+id+'.png)　'+(s.modal||s.page)+'　生命 '+s.hp+' / '+s.maxHp+'　潮钱 '+s.cash+'　遗物 '+s.items.length)].join('\n'),{flag:'wx'});
  }finally{await browser.close();process.chdir(cwd);}
}
