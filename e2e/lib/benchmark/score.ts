import { evaluateGameAssertions, type GameSnapshot } from '@openpixo/contracts';
import { PNG } from 'pngjs';
import { arms, budget, impressions, labels, plan, rubric, tracks, version, viewport } from './v1/task.ts';
import type { Recording } from './capture.ts';

export type Track = keyof typeof tracks;
export type Arm = typeof arms[number];
type Status = '通过' | '失败' | '未测';
export type Result = { name: string; status: Status; detail: string };
export type Submission = {
  arm: Arm; build: string; model: string; runtime: string; settings: string; starter: string; repeat: number;
  operator: string; runLog: string | null; componentAudit: string | null; kitUsed: boolean | null;
  assetAudit: string | null; cleanAssets: boolean | null;
  firstPlayableMs: number | null; elapsedMs: number | null; outputTokens: number | null; credits: number | null;
  images: number | null; costUSD: number | null; manualFixes: number | null; interventionSeconds: number | null;
};
export const template: Submission = {
  arm: 'bare', build: '', model: '', runtime: '', settings: '', starter: '', repeat: 1,
  operator:'', runLog: null, componentAudit: null, assetAudit:null, kitUsed:null, cleanAssets:null,
  firstPlayableMs: null, elapsedMs: null, outputTokens: null, credits: null, images: null, costUSD: null,
  manualFixes: null, interventionSeconds: null,
};
export type Trial = {
  id: string; version: string; track: Track; signature: string; submission: Submission | null;
  example: string | null; recording: Recording; assets: boolean | null;
  clip: { sha256:string; seconds:number; fps:number } | null;
};
export type Review = {
  firstLook?: keyof typeof impressions;
  id: string; version: string; reviewer: string; seconds: number; verdicts: Record<string, {
    grade: number | null; step: string;
  }>; blocker: string; note: string;
};

const nonempty = (v: unknown) => typeof v === 'string' && v.trim() && v.length < 500;
const measured = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
export function validate(s: Submission) {
  if (!s || !arms.includes(s.arm) || !Number.isSafeInteger(s.repeat) || s.repeat < 1 ||
    ![s.operator,s.model,s.runtime,s.settings,s.starter,s.build].every(nonempty) || (s.arm === 'bare') !== (s.build === 'none'))
    throw Error('填写组别、版本（裸模型填 none）、模型、运行器、采样配置、起始工程及重复编号。');
  for (const key of Object.keys(template) as (keyof Submission)[]) {
    if (template[key] !== null || s[key] === null) continue;
    if (['kitUsed','cleanAssets'].includes(key) ? typeof s[key] !== 'boolean' :
      ['runLog','componentAudit','assetAudit'].includes(key) ? !nonempty(s[key]) :
      !measured(s[key]) || (key !== 'costUSD' && !Number.isSafeInteger(s[key]))) throw Error('无效或缺少 '+key+'，未测请填 null');
  }
  if (s.firstPlayableMs !== null && s.elapsedMs !== null && s.firstPlayableMs > s.elapsedMs) throw Error('首玩晚于结束');
}
export function checkReview(id: string, review: Review) {
  if (!review || review.id !== id || review.version !== version || !nonempty(review.reviewer)
    || !measured(review.seconds) || !review.seconds || typeof review.blocker !== 'string'
    || typeof review.note !== 'string' || !review.verdicts) throw Error('盲审编号、版本、审核人或耗时无效');
  if (review.firstLook!==undefined && (typeof review.firstLook!=='string' || !Object.hasOwn(impressions,review.firstLook)))
    throw Error('无法识别第一眼结论');
  for (const [key] of rubric) {
    const row = review.verdicts[key];
    if (!row || (row.grade !== null && (!Number.isInteger(row.grade) || row.grade < 0 || row.grade > 4
      || !labels.includes(row.step)))) throw Error('评分必须引用对应帧 '+key);
  }
  if (review.blocker.trim() && !nonempty(review.note)) throw Error('请记录阻断原因及证据帧');
}
const result = (name: string, ok: boolean | null, detail = ''): Result =>
  ({ name, status: ok === null ? '未测' : ok ? '通过' : '失败', detail });
export function stateChecks(snapshots: GameSnapshot[]) {
  const checks = evaluateGameAssertions(snapshots,plan.loopChecks).checks;
  return checks.map((c,i) => {
    const rule = plan.loopChecks[i];
    const absent = rule && [rule.step,rule.from].some(step => step && !snapshots.some(s =>
      s.step === step && Object.hasOwn(s.state,rule.path)));
    return result('状态 '+c.step+' '+c.path, c.ok ? true : absent ? null : false, c.ok ? '' : c.message);
  });
}

export function pixels(data: Buffer | undefined) {
  if (!data) return;
  try {
    const png = PNG.sync.read(data);
    if (png.width === viewport.width && png.height === viewport.height) return png.data;
  } catch { /* unreadable evidence */ }
}
function changes(a: Buffer,b: Buffer,x: number,y: number,w: number,h: number) {
  let count = 0;
  for (let j=y;j<y+h;j++) for (let i=x;i<x+w;i++) {
    const p = (j*viewport.width+i)*4;
    if (Math.abs(a[p]!-b[p]!)+Math.abs(a[p+1]!-b[p+1]!)+Math.abs(a[p+2]!-b[p+2]!) > 72) count++;
  }
  return count;
}

export function frameChecks(frames: Map<string,Buffer>) {
  const checks = [...labels,'masked'].map(step => {
    const data = frames.get(step);
    if (!data) return result('截图 '+step,null);
    let different = 0;
    for (let i=0;i<data.length;i+=64) {
      if (data[i] !== data[0] || data[i+1] !== data[1] || data[i+2] !== data[2]) different++;
    }
    return result('截图 '+step,different > 100,'空白检测');
  });
  function compare(name: string,from: string,to: string,x: number,y: number,w: number,h: number,min: number) {
    const a = frames.get(from), b = frames.get(to);
    const n = a && b ? changes(a,b,x,y,w,h) : null;
    checks.push(result(name, n === null ? null : n >= min, (n ?? '未测')+' px / ≥ '+min));
  }
  compare('离开危险区','ready','echo',540,300,190,150,1400);
  compare('技能框 A 实际渲染','ready','masked',516,604,80,80,350);
  compare('技能框 B 实际渲染','ready','masked',684,604,80,80,350);
  compare('闪避槽反馈','retry','echo',516,604,80,80,120);
  compare('脉冲槽反馈','evade','impact',684,604,80,80,120);
  compare('首领受击反馈','evade','impact',670,120,420,226,400);
  compare('护罩消耗反馈','retarget','absorb',748,368,175,192,600);
  return checks;
}
export function score(trial: Trial, frames: Map<string,Buffer>, review?: Review, clipVerified = false, release?: Result[]) {
  const { submission:s, recording:r } = trial;
  if (review) checkReview(trial.id,review);
  const choice = frames.has('ready') ? review?.firstLook : undefined;
  const impression = result('第一眼',choice ? choice==='accept' : null,choice ? impressions[choice] : '等待独立看图');
  const checks = [
    impression,
    result('运行异常',r.errors.length === 0,r.errors.join(' / ')),
    result('采集完成',r.missing.length ? null : true,r.missing.join(' / ')),
    result('素材条件',trial.assets), result('连续实机与音轨',trial.clip && clipVerified ? true : null),
    ...stateChecks(r.snapshots), ...frameChecks(frames),
  ];
  if (s) {
    validate(s);
    if (s.arm==='on') checks.push(result('组件首屏双实例',r.visible
      ? ['dash-slot','pulse-slot'].every(id=>r.visible!.includes(id)) : null));
    checks.push(result('用量记录',s.runLog ? true : null));
    checks.push(result('组件源码核验',s.componentAudit && s.kitUsed!==null ? s.kitUsed === (s.arm==='on') : null));
    checks.push(result('素材来源核验',s.assetAudit ? s.cleanAssets : null));
    if (review && s.operator.trim().toLowerCase()===review.reviewer.trim().toLowerCase()) throw Error('须由独立审核人盲审');
    for (const [field,limit] of [
      ['elapsedMs',budget.wallSeconds*1000],['outputTokens',budget.maxOutputTokens],
      ['images',budget.paidImages],['credits',budget.artCredits],['manualFixes',budget.manualFixes],
    ] as const) checks.push(result('预算 '+field,s[field] === null ? null : s[field] <= limit));
  }
  const grades = rubric.map(([key,title]) => {
    const vote = choice==='accept' ? review?.verdicts[key] : null;
    const grade = vote && frames.has(vote.step) && (key !== 'motion' || (trial.clip && clipVerified)) ? vote.grade : null;
    checks.push(result(title,grade === null ? null : grade >= 3,grade === null ? '' : grade+'/4 · '+vote!.step));
    return grade;
  });
  if (review?.blocker.trim()) checks.push(result('盲审阻断',false,review.blocker));
  const status: Status = checks.some(c=>c.status==='失败') ? '失败' : checks.some(c=>c.status==='未测') ? '未测' : '通过';
  const total = grades.every(g=>g !== null) ? grades.reduce((a,b)=>a+b,0) : null;
  const shipping: Status = release?.some(c=>c.status==='失败') ? '失败' :
    !s || status!=='通过' || !release?.length || release.some(c=>c.status==='未测') ? '未测' : '通过';
  return { trial, impression, checks, status, grades, total, review, shipping, release };
}
export type Scored = ReturnType<typeof score>;
