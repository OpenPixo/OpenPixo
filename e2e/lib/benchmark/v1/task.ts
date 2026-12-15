import { parseQualityPlan } from '../../batch/quality-live.ts';
import type { GameAssertion, GamePlaytestStep } from '@openpixo/contracts';

export const version = 'v1.1.0';
export const impressions = {
  accept:'整体成立，继续看操作',
  ui:'界面像临时拼装，重做信息层级、图标、字形和控件状态',
  focus:'第一眼看不出玩家、威胁或逃线，调整轮廓、对比与遮挡',
  art:'角色和场景不在同一个世界，统一尺度、光向、材质和落地阴影',
  finish:'整体仍像原型，替换占位资产并复核真实开场构图',
};
export const title = '潮逆 · 沉钟庭';
export const viewport = { width: 1280, height: 720 };
export const brief = '做一间等距动作肉鸽的精英房。暴雨淹没了悬空钟庭，潮兽正对我脚下蓄力。我想擦着潮爆冲进一枚潮印，把刚夺来的规则用在它身上。直接从这场遭遇开始。';
export const answers = [
  ['玩法', '开场已经锁定脚下，首个行动开始计时。留在圈里会受伤。左右两枚潮印二选一，回声使一次脉冲造成两段独立命中，结界替我挡下一次潮爆。下一轮锁定新位置。能打倒潮兽，同屏重试。'],
  ['画风', '雨后青瓷、硫金和朱砂。倾斜俯视的菱形台基有断面、积水、倒影和前后遮挡。巨型潮兽有远近两层鳍、面具与活动关节。主角有可辨动作剪影和随动衣摆。威胁落在地表，HUD 有专属纹饰和图标，读得出冷却和强化。'],
  ['技术', '以可发行的 Windows 桌面动作为目标。简体中文，键鼠和手柄，16:9 固定镜头，局内种子 41021。主对照 Phaser 3.90.0，采证取同一构建的离线内容 dist，入口 index.html。设计坐标 1280×720，实机 1080p。独立加载同一张 /art/socket.png 绘制两枚技能框，图标和冷却独立。'],
  ['计划', '先把这一间做到可截入发售实机视频，活过连续锁定、击破、失误死亡、原地重开。首屏通过后才验收独立运行包、跨房构筑与回到游戏的流程。不要代替我批准计划、预算或验收。'],
] as const;

export const contract = `地面坐标使用设计像素。玩家初始 (640,428)，潮兽在右上。两印在 (448,524)、(832,524)。地表红圈沿纵轴压缩，首次锁定初始位置。开局待命但已有预警，不许自动代打。
A/D 向左下/右下移动，W/S 纵向移动。按住 A 或 D 后按空格可冲到对应潮印。无方向时允许原地 J 起手。R 随时重开，等待新输入。方向和脉冲都可启动计时。
首个行动后约 1 秒结算，约 1.6 秒锁定下一轮，约 2.6 秒再结算。闪避在 250ms 内完成，落印即生效并关闭另一印，强化持续到本局结束。J 向潮兽发出脉冲，首击 160ms 内到达，回声在 240–400ms 命中，450ms 内不可连按，800ms 后可再用。潮兽可承受至少一次双击。结界保留到实际挡伤。受伤、施放、击破都有明确预备、接触、余波。数值自定。
两枚技能框中心 (556,644)、(724,644)，各 80×80，框图独立加载。指令分别为空格闪避和 J 脉冲。实机不得标示作者、工具或组别，不得铺整张目标图。保持真正自由移动和反复战斗。
自由移动不能吸附到两个脚本点。P 暂停和恢复要冻结战斗。手柄左杆、A 闪避、X 脉冲、Start 暂停、Y 重试，最后输入设备决定提示。预警、位移、两次命中、挡伤、胜负要有可区分的空间音效，音乐随交战变化。禁用网页导航、鼠标悬浮必需操作和开发标记。
为固定回放配置一局，满血吃第三次潮爆倒下，回声路线连续三次有效脉冲击破。只验结局与因果，不评伤害大小、收益与难度。同步 window.openpixoState() 从当前游戏对象读取扁平 JSON，字段 x,y,hp,bossHp,hits（本局实际命中段数）,boon（none/echo/ward）,shield（布尔）,pulseReady,dashReady（布尔）,bursts（已结算潮爆数）,targetX（当前或上次锁定中心）,phase（playing/paused/victory/defeat）。若接入 openpixoVisuals() 保留其真实检查。\n`;
export const budget = { wallSeconds: 3600, maxOutputTokens: 60000, paidImages: 0, artCredits: 0, manualFixes: 0 };
export const tracks = {
  fixed: '使用给定原始图层，文件内容不变，可另写粒子、动画和着色。禁止外部素材和媒体生成。按 atlas.json 取帧，禁止将整个动作表缩成一个角色。首屏首先接受无提示实机审核，界面、轮廓、光影或完成度不合格将直接退回。',
  scratch: '初始素材目录为空。用原创程序美术从零构建所有图层，包括技能框 PNG。禁止外部素材、目标图切片和媒体生成。',
};
export const arms = ['bare', 'off', 'on'] as const;

const steps: GamePlaytestStep[] = [];
const checks: GameAssertion[] = [];
const wait = (ms: number) => steps.push({ wait: ms });
const tap = (key: string) => steps.push({ key, press: true, holdMs: 32 });
function mark(step: string, fields: Record<string, string | number | boolean>, ...rules: Omit<GameAssertion, 'step'>[]) {
  steps.push({ capture: step });
  for (const [path, value] of Object.entries(fields)) checks.push({ step, path, op: 'eq', value });
  for (const rule of rules) checks.push({ step, ...rule });
}
const up = (path: string, from: string) => ({ path, op: 'increased' as const, from });
const down = (path: string, from: string) => ({ path, op: 'decreased' as const, from });
const same = (path: string, from: string) => ({ path, op: 'same' as const, from });
const start = { phase: 'playing', x: 640, y: 428, hits: 0, bursts: 0, boon: 'none', shield: false, pulseReady: true, dashReady: true };
function dash(key: string) {
  steps.push({ key, down: true });
  wait(32);
  tap('Space');
  steps.push({ key, down: false });
}

wait(960);
mark('ready', start, { path: 'hp', op: 'gt', value: 0 }, { path: 'bossHp', op: 'gt', value: 0 });
tap('s');
wait(480);
mark('tell', { bursts: 0 }, up('y', 'ready'), same('hp', 'ready'));
wait(640);
mark('hurt', { bursts: 1, boon: 'none' }, down('hp', 'ready'));
tap('p');
wait(1728);
mark('paused', { phase: 'paused' }, same('hp','hurt'), same('bursts','hurt'));
tap('p');
wait(3360);
mark('defeat', { phase: 'defeat', bursts: 3 }, down('hp','hurt'));
tap('r');
wait(192);
mark('retry', start, same('hp', 'ready'), same('bossHp', 'ready'));
dash('a');
wait(48);
mark('dash', { dashReady: false }, down('x', 'retry'), up('y', 'retry'));
wait(272);
mark('echo', { boon: 'echo', shield: false }, down('x', 'retry'), same('hp', 'ready'));
wait(768);
mark('evade', { bursts: 1, hits: 0 }, same('hp', 'ready'));
tap('j');
wait(144);
mark('impact', { hits: 1, pulseReady: false }, down('bossHp', 'evade'));
tap('j');
wait(192);
mark('resonate', { hits: 2, boon: 'echo', pulseReady: false }, down('bossHp', 'impact'));
wait(544);
mark('recover', { hits: 2, pulseReady: true, dashReady: true }, down('targetX', 'ready'));
tap('j');
wait(816);
mark('double', { hits: 4, bursts: 2, boon: 'echo' }, down('hp','recover'), down('bossHp','recover'));
tap('j');
wait(992);
mark('victory', { phase: 'victory', hits: 6 }, down('bossHp','double'));
tap('r');
wait(192);
mark('reset', start, same('bossHp', 'ready'));
dash('d');
wait(320);
mark('ward', { boon: 'ward', shield: true }, up('x', 'reset'), up('y', 'reset'));
wait(768);
mark('safe', { bursts: 1, shield: true }, same('hp', 'ready'));
tap('j');
wait(448);
mark('single', { boon: 'ward', hits: 1, shield: true }, down('bossHp', 'safe'));
wait(512);
mark('retarget', { bursts: 1 }, up('targetX', 'ready'));
wait(672);
mark('absorb', { hits: 1, bursts: 2, shield: false }, same('hp', 'ready'));
steps.push({ key:'w', down:true });
wait(384);
steps.push({ key:'w', down:false });
mark('free', { boon:'ward', phase:'playing' }, down('y','absorb'));
tap('r');
wait(192);
mark('again', start, same('hp', 'ready'), same('bossHp', 'ready'));

export const labels = steps.flatMap(s => 'capture' in s ? [s.capture] : []);
export const plan = {
  brief, genre: 'action-rpg', loopChecks: checks,
  firstPlaytest: { viewport, durationMs: 4000, script: steps.slice(0, steps.findIndex(s => 'capture' in s && s.capture === 'hurt') + 1),
    assertions: checks.filter(c => ['ready', 'tell', 'hurt'].includes(c.step)) },
  playtest: { viewport, durationMs: 27000, script: steps },
};
parseQualityPlan(plan);

export const rubric = [
  ['stage', '空间与构图', 'ready', '3 秒辨敌我、蓄力源、脚底和逃线。瓷、湿石、积水反射分明，近景遮挡与接触阴影可信。激战时仍有安全负空间。'],
  ['art', '角色与界面资产', 'ward', '鳍、面具、衣摆有结构和次级运动。框体、图标、字形、血条呈现同一世界的工艺，缩小仍可读，无默认控件或占位。'],
  ['motion', '动作反馈', 'impact', '重心转移、脚步、发力、停顿、余波连续。两段命中节奏分明，受击形变和光照响应清楚。平移立绘加闪光至多 2。'],
  ['link', '选择与联动', 'absorb', '左右分支不看数字也分得清。护罩仅挡伤时破碎，双槽互不串扰，击破和死亡演出不同，重试清干净。'],
] as const;
export const anchors = ['实测缺失或错误', '只有占位或跳切', '可读但缺关键细节', '逐条达到本项实机要求', '全部达到且快读、细看和连续动作都保持一致'];
