import { arms, title, version } from './v1/task.ts';
import type { Scored, Submission } from './score.ts';

const cell = (value: unknown) => String(value ?? '未测').replace(/[|\r\n]/g,' ').replaceAll('<','&lt;');
const row = (fields: unknown[]) => '| '+fields.map(cell).join(' | ')+' |';
const fmt = (v:number) => Number(v.toFixed(3));
function stats(values: (number | null | undefined)[]) {
  const ns = values.filter((n): n is number => typeof n === 'number').sort((a,b)=>a-b);
  if (!ns.length) return '未测';
  const middle = (ns[Math.floor((ns.length-1)/2)]!+ns[Math.floor(ns.length/2)]!)/2;
  return fmt(middle)+(ns.length>=2 ? ' ['+fmt(ns[0]!)+'–'+fmt(ns.at(-1)!)+']' : '（单次）')+' '+ns.length+'/'+values.length;
}

export function stratum(game: Scored) {
  const s = game.trial.submission!;
  return JSON.stringify([game.trial.version,game.trial.signature,game.trial.track,s.model,s.runtime,s.settings,
    s.starter,game.trial.recording.browser,game.review?.reviewer ?? null]);
}
const armName = (s: Submission) => s.arm === 'bare' ? '裸模型' : s.build+' · '+(s.arm==='on'?'组件开':'组件关');
const playTime = (g: Scored) => {
  const ms = g.trial.submission?.firstPlayableMs;
  return ms == null ? null : ms/1000;
};

export function compare(games: Scored[]) {
  const groups = new Map<string,Scored[]>();
  for (const g of games) {
    if (!g.trial.submission || g.trial.example) continue;
    const key = stratum(g);
    const list = groups.get(key) ?? [];
    if (list.some(other => {
      const a = other.trial.submission!, b = g.trial.submission!;
      return a.arm === b.arm && a.build === b.build && a.repeat === b.repeat;
    })) throw Error('同条件重复编号冲突，不允许择优或重复计数');
    list.push(g);
    groups.set(key,list);
  }
  return [...groups].map(([key,list]) => {
    const summary = [...new Set(list.map(g=>armName(g.trial.submission!)))].map(arm=>{
      const rows = list.filter(g=>armName(g.trial.submission!)===arm);
      return { arm, n:rows.length, passed:rows.filter(g=>g.status==='通过').length,
        failed:rows.filter(g=>g.status==='失败').length, unknown:rows.filter(g=>g.status==='未测').length,
        visual:stats(rows.map(g=>g.total)), first:stats(rows.map(playTime)), review:stats(rows.map(g=>g.review?.seconds)),
        usd:stats(rows.map(g=>g.trial.submission!.costUSD)), manual:stats(rows.map(g=>g.trial.submission!.manualFixes)) };
    });
    const variants = [...new Set(list.map(g=>g.trial.submission!.build))].filter(b=>b!=='none');
    const pairs = variants.flatMap(build=>[...new Set(list.filter(g=>g.trial.submission!.build===build)
      .map(g=>g.trial.submission!.repeat))].map(repeat=>{
      const triple = arms.map(arm=>list.find(g=>{
        const s = g.trial.submission!;
        return s.repeat===repeat && s.arm===arm && (arm==='bare' || s.build===build);
      }));
      const statuses = triple.map(g=>g?.status ?? '未测');
      const [bare,off,on] = triple;
      const delta = (a?: Scored,b?: Scored) =>
        !triple.every(g=>g?.status==='通过') || a?.total==null || b?.total==null ? null : a.total-b.total;
      return { build,repeat,statuses,vsBare:delta(on,bare),vsOff:delta(on,off) };
    }));
    // Use a stable order even when the trial directories are anonymized.
    const versions = list.flatMap(a=>list.flatMap(b=>{
      const x = a.trial.submission!, y = b.trial.submission!;
      if (x.arm==='bare' || x.arm!==y.arm || x.repeat!==y.repeat || x.build>=y.build) return [];
      const complete = a.status==='通过' && b.status==='通过';
      return [{ from:x.build, to:y.build, arm:x.arm, repeat:x.repeat, before:a.status, after:b.status,
        visual:complete && a.total!==null && b.total!==null ? b.total-a.total : null,
        firstSeconds:complete && x.firstPlayableMs!==null && y.firstPlayableMs!==null ?
          (y.firstPlayableMs-x.firstPlayableMs)/1000 : null }];
    }));
    return { key,summary,pairs,versions };
  });
}

export function markdown(games: Scored[]) {
  const lines = ['# OpenPixo Benchmark '+version+' · '+title,'',
    '先看真实开场。第一眼被否决即退回，不再计算视觉分。缺证留未测，单项低于 3 或任何硬失败拦截。',''];
  if (games.some(g=>g.trial.example)) lines.push('**离线实机样例 · 无模型成绩 · 未经独立审核**','');
  lines.push('## 本次记录','',
    '| 编号 | 版本和组别 | 道次 | 第一眼 | 首屏 | 发行验收 | 构图 / 资产 / 动效 / 联动 | 首玩秒 | 盲审秒 | 美元 | 积分 | 人工修改 / 干预秒 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const g of games) {
    const t = g.trial, s = t.submission;
    lines.push(row([t.id,s ? armName(s) : t.example,s?.repeat,g.impression.status,g.status,g.shipping,g.grades.map(cell).join(' / '),
      playTime(g),g.review?.seconds,s?.costUSD,s?.credits,cell(s?.manualFixes)+' / '+cell(s?.interventionSeconds)]));
  }
  lines.push('','## 配对与波动','','中位数 [最小–最大] 已测/总数。三组同轮全通过才显示组间分差。版本间只对同组同轮通过的两次求差。单次无法判断波动。','');
  const groups = compare(games);
  if (!groups.length) lines.push('裸模型、关闭组件、开启组件均未实跑。','');
  for (const group of groups) {
    lines.push('条件 '+cell(group.key),'','| 组 | 次 | 过 | 败 | 未测 | 视觉 /16 | 首玩秒 | 盲审秒 | 美元 | 修改次数 |',
      '|---|---|---|---|---|---|---|---|---|---|',...group.summary.map(item=>row(Object.values(item))),'',
      '| 版本 | 道次 | 裸 / 关 / 开 | 开减裸 | 开减关 |','|---|---|---|---|---|',
      ...group.pairs.map(p=>row([p.build,p.repeat,p.statuses.join(' / '),p.vsBare,p.vsOff])),'');
    if (group.versions.length) lines.push('版本按标识排序，差值为 B 减 A。','',
      '| 版本 A | 版本 B | 组 | 道次 | A | B | 视觉差 | 首玩秒差 |','|---|---|---|---|---|---|---|---|',
      ...group.versions.map(pair=>row(Object.values(pair))),'');
  }
  for (const g of games) {
    lines.push('## '+g.trial.id+'　'+g.status,'', '[首屏证据](../../runs/'+g.trial.id+'/blind.html) · [原始记录](../../runs/'+g.trial.id+'/trial.json)','',
      '**第一眼　'+g.impression.detail+'** '+cell(g.review?.note ?? ''),'');
    for (const c of [...g.checks,...(g.release??[])]) if (c!==g.impression && c.status!=='通过') lines.push('- '+c.status+'　'+cell(c.name)+' '+cell(c.detail));
    lines.push('');
  }
  return lines.join('\n');
}
