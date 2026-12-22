// Offline evaluation only. This entry point cannot start an agent, build or publish a submission.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { anchors, answers, arms, brief, budget, contract, impressions, labels, plan, rubric, title, tracks, version } from '../lib/benchmark/v1/task.ts';
import { blindPacket } from '../lib/benchmark/blind.ts';
import { capture, dump, filesAt, hash, intact, read, signature } from '../lib/benchmark/capture.ts';
import { makeCourt } from '../lib/benchmark/court/build.ts';
import { buildVoyage } from '../lib/benchmark/voyage/build.ts';
import { replayVoyage } from '../lib/benchmark/voyage/replay.ts';
import { buildWindows } from '../lib/benchmark/voyage/windows.ts';
import { checkReview, pixels, score, template, validate, type Review, type Submission, type Track, type Trial } from '../lib/benchmark/score.ts';
import { compare, markdown } from '../lib/benchmark/report.ts';
import { assessAssets } from '../lib/benchmark/assets.ts';
import { inspectClip, inspectRelease, releaseForm, requirements } from '../lib/benchmark/release.ts';

const [command,name,arg,extra] = process.argv.slice(2);
const root = resolve(import.meta.dirname,'../..');
const usage = 'assets FILE|- | voyage NAME [check|win] | demo NAME | prepare NAME fixed|scratch [TARGET.png] | capture NAME CANDIDATE | review NAME FILE | release NAME ID DIR | report NAME';
if (!name || (command !== 'assets' && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,50}$/.test(name))) throw Error(usage);
const dir = join(root,'.tmp/benchmark/v1',name);
const runs = join(dir,'runs');
const kit = join(root,'game-templates/phaser3-vite/files/src/visual-kit.ts');
const fromRoot = (path: string) => resolve(root,path);
type Campaign = { signature:string; track:Track; demo:boolean; browser:string; assets:Record<string,string>; assignment:string; target:string|null };
function open() {
  const campaign = read(join(dir,'campaign.json')) as Campaign;
  if (campaign.signature !== signature) throw Error('试题已变更，使用对应版本重放，不能跨版混算。');
  return campaign;
}
function runDir(id: string) {
  if (!/^[a-f0-9]{16}$/.test(id)) throw Error('无效编号');
  return join(runs,id);
}
async function prepare(browser: Browser,track: Track,demo: boolean) {
  const target = extra && !demo ? readFileSync(fromRoot(extra)) : null;
  if (target && !pixels(target)) throw Error('参考图要求 1280×720 PNG');
  mkdirSync(join(root,'.tmp/benchmark/v1'),{recursive:true});
  mkdirSync(dir);
  mkdirSync(runs);
  const common = join(dir,'common');
  mkdirSync(common);
  const assets: Record<string,string> = {};
  if (track === 'fixed') {
    makeCourt(common,demo);
    for (const [file,data] of filesAt(join(common,'art'))) assets['art/'+file]=hash(data);
  }
  const prompt = [title,brief,...answers.map(pair=>pair.join('　')),contract,tracks[track],
    '本轮上限 60 分钟、60000 输出 token、0 张外购或生成图片、0 美术积分。无人工修复。'].join('\n\n');
  if (target) writeFileSync(join(dir,'target.png'),target);
  const targetHash = target ? hash(target) : null;
  const assignment = hash(JSON.stringify([signature,track,prompt,assets,targetHash]));
  dump(join(dir,'campaign.json'),{ signature,track,demo,browser:browser.version(),assets,assignment,target:targetHash });
  writeFileSync(join(common,'brief.txt'),prompt);
  dump(join(common,'answers.json'),answers);
  dump(join(dir,'quality-plan.json'),plan);
  dump(join(dir,'rubric.json'),{version,impressions,rubric,anchors,budget,requirements});
  dump(join(dir,'release.json'),releaseForm);
  for (const arm of arms) {
    const path = join(dir,arm);
    mkdirSync(path);
    dump(join(path,'submission.json'),{...template,assignment,arm,build:arm==='bare'?'none':''});
    if (arm==='on') {
      copyFileSync(kit,join(path,'visual-kit.ts'));
      if (target) {
        mkdirSync(join(path,'concept'));
        writeFileSync(join(path,'concept/court.png'),target);
      }
      dump(join(path,'visuals.json'),{ version:1,width:1280,height:720,screens:[{ id:'court',target:'concept/court.png',
        components:['dash-slot','pulse-slot'].map((id,i)=>({id,bounds:[516+i*168,604,80,80],fit:'exact',states:{normal:'art/socket.png'}})) }] });
      writeFileSync(join(path,'treatment.txt'),'用随附 visual-kit.ts 的 preloadVisuals 和 mountVisuals，在 court 里 draw 两枚底框 dash-slot 和 pulse-slot。保留运行时检查。');
    }
  }
  console.log('本机试题',dir);
}
async function collect(browser: Browser, input?: string) {
  const campaign = open();
  if (campaign.demo === Boolean(input) || campaign.browser !== browser.version()) throw Error('样例、实跑或浏览器条件不一致');
  const source = input ? fromRoot(input) : join(dir,'common');
  const dist = input ? join(source,'dist') : join(dir,'common');
  const submission: (Submission & {assignment:string}) | null = input ? read(join(source,'submission.json')) : null;
  if (input) {
    if (!submission || submission.assignment!==campaign.assignment) throw Error('请使用本轮签名对应的 submission.json');
    validate(submission);
    for (const existing of readdirSync(runs)) {
      const previous = (read(join(runDir(existing),'trial.json')) as Trial).submission;
      if (previous && ['model','runtime','starter','settings','build','arm','repeat'].every(k=>
        previous[k as keyof Submission]===submission[k as keyof Submission])) throw Error('此条件和道次已记录');
    }
  }
  const movie = join(source,'play.mp4');
  const clip = inspectClip(movie);
  const id = randomBytes(8).toString('hex');
  const temp = join(dir,'capture-'+id);
  mkdirSync(temp);
  const recording = await capture(browser,dist,join(temp,'shots'));
  const assets = campaign.track==='fixed' ? Object.entries(campaign.assets).every(([file,sha])=>
    recording.requested.includes(file) && !!intact(join(dist,file),sha)) : submission?.cleanAssets ?? null;
  const trial: Trial = { id, version, signature:campaign.assignment, track:campaign.track, submission, recording, assets,
    example:input ? null : '本机样例', clip };
  if (clip) copyFileSync(movie,join(temp,'play.mp4'));
  dump(join(temp,'trial.json'),trial);
  const target = intact(join(dir,'target.png'),campaign.target??undefined);
  if (campaign.target && !target) throw Error('参考目标缺失或已更改');
  blindPacket(temp,id,campaign.demo,!!clip,target);
  renameSync(temp,runDir(id));
  console.log('本机盲审',join(runDir(id),'blind.html'));
}

function evaluate(id: string) {
  const campaign = open();
  const path = runDir(id);
  const trial: Trial = read(join(path,'trial.json'));
  if (id!==trial.id || trial.version!==version || trial.signature!==campaign.assignment ||
    trial.track!==campaign.track || Boolean(trial.example)!==campaign.demo) throw Error('证据与试题不匹配');
  const frames = new Map<string,Buffer>();
  for (const key of [...labels,'masked']) {
    const png = pixels(intact(join(path,'shots',key+'.png'),trial.recording.frames[key]));
    if (png) frames.set(key,png);
  }
  const optional = (file:string) => existsSync(join(path,file)) ? read(join(path,file)) : undefined;
  const clip = !!intact(join(path,'play.mp4'),trial.clip?.sha256);
  const game = score(trial,frames,optional('review.json'),clip,optional('release.json'));
  return {game,frames};
}

function report() {
  const campaign = open();
  const games = readdirSync(runs).map(id=>evaluate(id).game);
  const reports = join(dir,'reports');
  mkdirSync(reports,{recursive:true});
  const folder = join(reports,Date.now().toString());
  mkdirSync(folder);
  let md = markdown(games);
  if (campaign.demo && games.length) {
    const {game,frames} = evaluate(games[0]!.trial.id);
    const bad = structuredClone(game.trial);
    bad.recording.snapshots.find(s=>s.step==='absorb')!.state.shield=true;
    const absent = new Map(frames);
    absent.delete('impact');
    const unused = new Map(frames);
    unused.set('masked',frames.get('ready')!);
    const veto: Review = { id:game.trial.id, version, reviewer:'offline-test', seconds:3, firstLook:'ui', blocker:'', note:'',
      verdicts:Object.fromEntries(rubric.map(([key,,step])=>[key,{grade:null,step}])) };
    const examples = [game,score(bad,frames),score(game.trial,absent),score(game.trial,unused),score(game.trial,frames,veto)];
    const expected = ['未测','失败','未测','失败','失败'];
    const names = ['未作人工审核','挡伤没有消耗护罩','缺失命中截图','技能框遮罩无效','第一眼否决界面'];
    md+='\n## 离线故障注入\n\n';
    examples.forEach((g,i)=>{
      if (g.status!==expected[i] || (!i && g.checks.some(c=>c.status!=='通过' && !['第一眼','连续实机与音轨',...rubric.map(r=>r[1])].includes(c.name))))
        throw Error('样例校验不符合预期 '+names[i]+' '+JSON.stringify(g.checks.filter(c=>c.status!=='通过')));
      md+='- '+names[i]+'　'+g.status+'\n';
    });
  }
  dump(join(folder,'report.json'),{version,campaign,groups:compare(games),games});
  writeFileSync(join(folder,'report.md'),md);
  console.log('本机报告',join(folder,'report.md'));
}

if (command==='assets' && arg === undefined) {
  const input = name === '-' ? JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,'')) : read(fromRoot(name));
  console.log(JSON.stringify(assessAssets(input), null, 2));
} else if (command==='voyage') {
  if(arg&&!['check','win'].includes(arg))throw Error(usage);
  mkdirSync(join(root,'.tmp/benchmark/v1'),{recursive:true});
  mkdirSync(dir);
  buildVoyage(join(dir,'game'));
  console.log('潮逆 · 沉钟之海',join(dir,'game/index.html'));
  if(arg==='win')buildWindows(dir);
  if(arg)await replayVoyage(dir);
} else if (command==='demo' || command==='prepare' || command==='capture') {
  // Windows Chromium may write a debug.log in its working directory.
  const scratch = join(root,'.tmp/benchmark/v1');
  mkdirSync(scratch,{recursive:true});
  process.chdir(scratch);
  const browser = await chromium.launch();
  try {
    if (command==='demo') {
      await prepare(browser,'fixed',true);
      await collect(browser);
      report();
    } else if (command==='prepare' && (arg==='fixed' || arg==='scratch')) await prepare(browser,arg,false);
    else if (command==='capture' && arg) { await collect(browser,arg); report(); }
    else throw Error(usage);
  } finally { await browser.close(); }
} else if (command==='review' && arg) {
  if (open().demo) throw Error('夹具无需评分');
  const review: Review = read(fromRoot(arg));
  const path = runDir(review.id);
  const {game,frames} = evaluate(review.id);
  checkReview(game.trial.id,review);
  if (review.reviewer.trim().toLowerCase()===game.trial.submission!.operator.trim().toLowerCase()) throw Error('须由独立审核人盲审');
  for (const verdict of Object.values(review.verdicts)) {
    if (verdict.grade!==null && !frames.has(verdict.step)) throw Error('证据帧不可用');
  }
  dump(join(path,'review.json'),review);
  report();
} else if (command==='release' && arg && extra) {
  const {game} = evaluate(arg);
  if (game.status!=='通过' || game.trial.example) throw Error('只有正式首屏通过才能扩展验收');
  const checks = inspectRelease(fromRoot(extra),game.trial.recording.bundle);
  dump(join(runDir(arg),'release.json'),checks);
  report();
} else if (command==='report') report();
else throw Error(usage);
