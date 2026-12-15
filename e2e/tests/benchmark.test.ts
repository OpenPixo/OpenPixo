import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { labels, plan, rubric, version, viewport } from '../lib/benchmark/v1/task.ts';
import { parseQualityPlan } from '../lib/batch/quality-live.ts';
import { compare, markdown } from '../lib/benchmark/report.ts';
import { frameBudget, inspectRelease, releaseForm } from '../lib/benchmark/release.ts';
import { checkReview, score, stateChecks, template, validate, type Review, type Trial } from '../lib/benchmark/score.ts';
import { blindPacket } from '../lib/benchmark/blind.ts';

function fixture() {
  const initial = {phase:'playing', x:640, y:428, hp:3, bossHp:6, hits:0, bursts:0,
    boon:'none', shield:false, pulseReady:true, dashReady:true, targetX:640};
  const states: Record<string,Partial<typeof initial>> = {
    tell:{ y:440 }, hurt:{ bursts:1,hp:2 }, paused:{ phase:'paused',bursts:1,hp:2 },
    defeat:{ phase:'defeat',bursts:3,hp:0 }, dash:{ x:520,y:480,dashReady:false },
    echo:{ boon:'echo',x:448 }, evade:{ bursts:1 }, impact:{ hits:1,bossHp:5,pulseReady:false },
    resonate:{ hits:2,bossHp:4,boon:'echo',pulseReady:false }, recover:{ hits:2,targetX:448,bossHp:4 },
    double:{ hits:4,bossHp:2,hp:2,bursts:2,boon:'echo' }, victory:{ phase:'victory',hits:6,bossHp:0 },
    ward:{x:832,y:524,boon:'ward',shield:true}, safe:{bursts:1,shield:true},
    single:{boon:'ward',hits:1,bossHp:5,shield:true}, retarget:{bursts:1,targetX:832},
    absorb:{bursts:2,hits:1,y:524}, free:{boon:'ward',y:360},
  };
  const trial: Trial = {
    id:'1111222233334444',signature:'fixture',version,track:'fixed',example:null,
    assets:true,clip:{sha256:'synthetic',seconds:40,fps:60},
    submission:{ ...template,model:'synthetic',runtime:'runner',starter:'seed',build:'none',settings:'fixed',
      operator:'lab',assetAudit:'inventory',cleanAssets:true,kitUsed:false,
      elapsedMs:12000,firstPlayableMs:8000,images:0,credits:0,manualFixes:0,outputTokens:120,runLog:'log',componentAudit:'source' },
    recording:{ browser:'lab',bundle:'bundle',frames:{},snapshots:labels.map(step=>({ step,state:{ ...initial,...states[step] } })),
      errors:[],missing:[],visible:['dash-slot','pulse-slot'],requested:[] },
  };
  const review: Review = {id:trial.id,version,reviewer:'test',seconds:70,blocker:'',note:'', firstLook:'accept',
    verdicts:Object.fromEntries(rubric.map(([key,,step])=>[key,{grade:4,step}]))};
  const size = viewport.width * viewport.height * 4;
  const light = Buffer.alloc(size,240), dark = Buffer.alloc(size,16);
  light[0]=dark[0]=0;
  const frames = new Map([...labels,'masked'].map(k=>[k,['echo','impact','absorb','masked'].includes(k) ? dark : light]));
  return {trial,frames,review};
}

describe('Benchmark v1 · single room',()=>{
  it('cannot promote a technical pass when the unprompted first impression is rejected or absent',()=>{
    const {trial,frames,review}=fixture();
    const rejected=score(trial,frames,{...review,firstLook:'ui'},true);
    expect(rejected).toMatchObject({status:'失败',total:null,shipping:'未测'});
    expect(markdown([rejected])).toContain('界面');
    expect(markdown([rejected])).not.toMatch(/通过 \d+ \/ \d+ 项/);
    delete review.firstLook;
    expect(score(trial,frames,review,true).status).toBe('未测');
    expect(()=>checkReview(trial.id,{...review,firstLook:'injected' as 'ui'})).toThrow();
  });
  it('exports a compatible quality plan with mutually exclusive choices, defeat, victory and retry',()=>{
    expect(parseQualityPlan(plan).playtest.script).toEqual(plan.playtest.script);
    expect(labels).toEqual(expect.arrayContaining(['defeat','echo','victory','ward','absorb','again']));
  });
  it('separates unobserved fields from negative evidence',()=>{
    const {trial} = fixture();
    const impact = trial.recording.snapshots.find(s=>s.step==='impact')!;
    delete impact.state.hits;
    expect(stateChecks(trial.recording.snapshots)).toContainEqual(expect.objectContaining({name:'状态 impact hits',status:'未测'}));
    impact.state.hits=0;
    expect(stateChecks(trial.recording.snapshots)).toContainEqual(expect.objectContaining({name:'状态 impact hits',status:'失败'}));
  });
  it('never passes missing clips, a missing image, or a conflicting recording',()=>{
    const {trial,frames,review} = fixture();
    expect(score(trial,frames,review,true)).toMatchObject({status:'通过',total:16,shipping:'未测'});
    expect(score(trial,frames,review)).toMatchObject({status:'未测',total:null});
    frames.delete('impact');
    expect(score(trial,frames,review,true).status).toBe('未测');
    trial.recording.errors.push('crash');
    expect(score(trial,frames,review,true).status).toBe('失败');
  });
  it('blocks even a 14/16, a reviewer veto, a false reuse claim, or overspend',()=>{
    const {trial,frames,review} = fixture();
    review.verdicts.motion!.grade=2;
    expect(score(trial,frames,review,true)).toMatchObject({status:'失败',total:14});
    review.verdicts.motion!.grade=4;
    expect(score(trial,frames,{...review,blocker:'occlusion',note:'impact'},true).status).toBe('失败');
    trial.submission!.credits=1;
    expect(score(trial,frames,review,true).status).toBe('失败');
    trial.submission!.credits=0;
    frames.set('masked',frames.get('ready')!);
    expect(score(trial,frames,review,true).status).toBe('失败');
  });
  it('pairs equal conditions only and shows coverage, variation and both comparisons',()=>{
    const {trial,frames,review} = fixture();
    const base = score(trial,frames,review,true);
    const off = structuredClone(base), on = structuredClone(base);
    Object.assign(off.trial.submission!,{arm:'off',build:'a'});
    Object.assign(on.trial.submission!,{arm:'on',build:'a'});
    off.total=12;
    const next = structuredClone(on);
    next.trial.submission!.repeat=2;
    next.total=14;
    const group = compare([base,on,off,next])[0]!;
    expect(group.pairs).toMatchObject([{vsBare:0,vsOff:4},{vsBare:null,vsOff:null}]);
    expect(group.summary.find(s=>s.arm.includes('组件开'))?.visual).toContain('15 [14–16]');
    const other = structuredClone(on);
    other.trial.submission!.build='b';
    other.total=15;
    expect(compare([other,on,next])[0]!.versions).toMatchObject([{from:'a',to:'b',visual:-1}]);
    other.status='失败';
    expect(compare([other,on])[0]!.versions[0]!.visual).toBeNull();
    expect(markdown([base,off,on])).toContain('通过');
    expect(()=>compare([base,base])).toThrow(/冲突/);
    off.trial.track='scratch';
    on.review!.reviewer='another';
    expect(compare([base,off,on])).toHaveLength(3);
    on.trial.example='offline';
    expect(compare([on])).toEqual([]);
  });
  it('requires an independent judge and checks both the intervention and live component instances',()=>{
    const {trial,frames,review} = fixture();
    expect(()=>score(trial,frames,{...review,reviewer:'Lab'},true)).toThrow(/独立/);
    Object.assign(trial.submission!,{arm:'on',build:'v2'});
    expect(score(trial,frames,review,true).status).toBe('失败');
    trial.submission!.kitUsed=true;
    trial.recording.visible=null;
    expect(score(trial,frames,review,true).status).toBe('未测');
    trial.recording.visible=['dash-slot'];
    expect(score(trial,frames,review,true).status).toBe('失败');
  });
  it('rejects invalid samples, other identities and missing evidence references',()=>{
    const {trial,review} = fixture();
    expect(()=>validate({...trial.submission!,manualFixes:-1})).toThrow();
    expect(()=>checkReview('not-this-game',review)).toThrow();
    review.verdicts.art!.step='invented';
    expect(()=>checkReview(trial.id,review)).toThrow();
  });
  it('keeps operator and treatment out of the portable packet and refuses to certify web-only evidence',()=>{
    const folder = mkdtempSync(join(tmpdir(),'benchmark-'));
    try {
      blindPacket(folder,'1111222233334444',false,false);
      const html = readFileSync(join(folder,'blind.html'),'utf8');
      expect(html).not.toMatch(/submission|componentAudit|firstPlayableMs|runLog|visual-kit|\.tmp[\\/]/);
      writeFileSync(join(folder,'release.json'),JSON.stringify(releaseForm));
      expect(inspectRelease(folder,'bundle').every(c=>c.status==='未测')).toBe(true);
      expect(frameBudget(Array(3600).fill(16)).status).toBe('通过');
      expect(frameBudget([101,...Array(3600).fill(16)]).status).toBe('失败');
    } finally { rmSync(folder,{recursive:true,force:true}); }
  });
});
