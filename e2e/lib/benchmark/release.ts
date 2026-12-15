import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import probe from '@ffprobe-installer/ffprobe';
import { hash, read } from './capture.ts';
import type { Result } from './score.ts';

type Video = { width?: number; height?: number; codec_type: string; avg_frame_rate?: string };
export function inspectClip(file: string) {
  if (!existsSync(file)) return null;
  const info: { streams: Video[]; format: { duration?: string } } = JSON.parse(execFileSync(probe.path,
    ['-v','error','-protocol_whitelist','file','-f','mov','-show_streams','-show_format','-of','json',file],
    { encoding:'utf8',timeout:15000,windowsHide:true }));
  const video = info.streams.find(s=>s.codec_type==='video');
  const [n,d] = (video?.avg_frame_rate ?? '').split('/').map(Number);
  const fps = n! / d!;
  const seconds = Number(info.format.duration);
  if (!video || (video.width ?? 0)<1920 || (video.height ?? 0)<1080 || !(seconds>=20 && seconds<=90)
    || !(Number.isFinite(fps) && fps>=59) || !info.streams.some(s=>s.codec_type==='audio'))
    throw Error('请提供同屏连续实机 MP4，1080p60 以上，带声音，20–90 秒。缺少录像时可先留空。');
  return { width:video.width,height:video.height,fps,seconds,sha256:hash(readFileSync(file)) };
}

export const requirements = {
  cleanBoot: '干净 Windows 机器断网冷启，离线内容与受测构建匹配，无开发服务、浏览器框和调试层',
  controls: '实体手柄与键鼠各完成一局，热插拔切提示、断连暂停、重绑生效',
  presentation: '1080p 与 1440p 窗口及全屏切换、缩放、失焦恢复，无裁切或输入穿透',
  sound: '预警定位、双击、挡伤、胜负有分层音画，混音不削波，音量设置重启保留',
  run: '通关和死亡后能再开，房间分岔改变构筑，跨房继承、结算、退出续玩与坏档恢复',
  stability: '同机连续 30 分钟含至少十次重开，无崩溃、软锁或持续资源增长',
  rights: '素材来源、字体、音乐、组件许可和署名逐项核对',
};
export const releaseForm = {
  bundle:'', reviewer:'', machine:'', packageSha256:'',
  cases:Object.fromEntries(Object.keys(requirements).map(k=>[k,{ pass:null as boolean|null, evidence:'' }])),
};
export function frameBudget(samples: unknown): Result {
  if (!Array.isArray(samples) || samples.length<3600 || samples.some(ms=>!Number.isFinite(ms) || ms<=0))
    return { name:'帧时间',status:'未测',detail:'需至少 3600 个连续有效样本' };
  const ordered = [...samples].sort((a,b)=>a-b);
  const p95 = ordered[Math.ceil(ordered.length*.95)-1], p99 = ordered[Math.ceil(ordered.length*.99)-1];
  return { name:'帧时间',status:p95<=18 && p99<=33.4 && ordered.at(-1)<=100 ? '通过':'失败',
    detail:'P95 '+p95+' ms · P99 '+p99+' ms · max '+ordered.at(-1)+' ms' };
}
// Never launch, install or upload the submitted Windows binary.
export function inspectRelease(folder: string, bundle: string) {
  const form = read(join(folder,'release.json')) as typeof releaseForm;
  const file = join(folder,'game.exe');
  const binary = existsSync(file) ? readFileSync(file) : null;
  const checks: Result[] = [];
  const pe = binary && binary.length>64 && binary.readUInt16LE(0)===0x5a4d ? binary.readUInt32LE(60) : -1;
  checks.push({ name:'Windows 包', status:!binary || !form.packageSha256 ? '未测' :
    pe>=0 && pe+4<=binary.length && binary.readUInt32LE(pe)===0x4550 && hash(binary)===form.packageSha256 ? '通过':'失败',
    detail:form.packageSha256 });
  checks.push({ name:'构建与实测人',status:!form.reviewer?.trim() || !form.machine?.trim() || !form.bundle ? '未测' :
    form.bundle===bundle ? '通过':'失败',detail:form.reviewer+' · '+form.machine });
  const log = join(folder,'frametimes.json');
  checks.push(frameBudget(existsSync(log) ? read(log) : null));
  for (const [key, name] of Object.entries(requirements)) {
    const entry = form.cases?.[key];
    checks.push({ name, status:entry?.pass===false ? '失败' : entry?.pass===true && entry.evidence?.trim() ? '通过':'未测',
      detail:entry?.evidence ?? '' });
  }
  return checks;
}
