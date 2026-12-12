// The real-agent batch runner answers forms and approves commands with nobody watching;
// these cases are the forms and requests the 2026-12-12 iso batch actually met.
import { splitOnQuestionForms, type QuestionForm } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';

import { isPixoGameCheck, namedStage, offeredNextStage, recommendedAnswer } from '../lib/batch/real-runner.ts';

function form(options: string[]): QuestionForm {
  const markup = `<question-form id="next" title="t">${JSON.stringify({ questions: [{ id: 'a', type: 'radio', label: '下一步', options }] })}</question-form>`;
  const segment = splitOnQuestionForms(markup).find(part => part.kind === 'form');
  if (!segment || segment.kind !== 'form') throw new Error('form did not parse');
  return segment.form;
}

describe('real batch stage detection', () => {
  it('reads Arabic and Chinese stage numbers', () => {
    expect(namedStage('继续第 2 阶段：提灯与灯油挑战')).toBe(2);
    expect(namedStage('继续阶段二：提灯、黑暗与灯油规则')).toBe(2);
    expect(namedStage('Continue to stage 3')).toBe(3);
    expect(namedStage('用图片模型逐帧制作八方向动画')).toBeNull();
  });

  it('counts a stage as finished only when a later stage is offered', () => {
    expect(offeredNextStage([form(['确认，生成素材并完成第 1 阶段', '先修改素材清单'])], 1)).toBeNull();
    expect(offeredNextStage([form(['继续第1阶段，补完实机验证', '先调整当前画面或玩法', '进入第2阶段：开始与重试界面'])], 1)).toBe(2);
    expect(offeredNextStage([form(['继续第1阶段，补完实机验证'])], 1)).toBeNull();
  });

  it('does not mistake a next stage that mentions adjusting for an adjust option', () => {
    expect(offeredNextStage([form(['进入第3阶段：节奏调整与最终验证', '先调整界面或重试流程'])], 2)).toBe(3);
    expect(offeredNextStage([form(['先调整第3阶段的灯光'])], 2)).toBeNull();
  });
});

describe('real batch answers', () => {
  it('takes the recommended option, else the first one that does not ask to adjust', () => {
    expect(recommendedAnswer(form(['方案 B', '方案 A（推荐）'])).picks).toEqual(['下一步: 方案 A（推荐）']);
    expect(recommendedAnswer(form(['先调整当前画面', '用图片模型逐帧制作'])).picks).toEqual(['下一步: 用图片模型逐帧制作']);
  });

  it('prefers the next stage in a build turn', () => {
    const answer = recommendedAnswer(form(['继续第1阶段，补完实机验证', '进入第2阶段：开始与重试界面']), label => (namedStage(label) ?? 0) > 1);
    expect(answer.body).toBe('[form answers — next]\n- 下一步: 进入第2阶段：开始与重试界面');
  });
});

describe('real batch approvals', () => {
  it('accepts only a lone pixo game check', () => {
    expect(isPixoGameCheck('"powershell.exe" -Command "& $env:PIXO_NODE_BIN $env:PIXO_BIN game verify --json"')).toBe(true);
    expect(isPixoGameCheck(JSON.stringify(['powershell.exe', '-Command', '& $env:PIXO_NODE_BIN $env:PIXO_BIN game playtest --json | ConvertFrom-Json | ConvertTo-Json -Depth 6']))).toBe(true);
    expect(isPixoGameCheck('"powershell.exe" -Command "& $env:PIXO_NODE_BIN $env:PIXO_BIN game verify; Remove-Item -Recurse C:\\x"')).toBe(false);
    expect(isPixoGameCheck('"powershell.exe" -Command "npm install"')).toBe(false);
    expect(isPixoGameCheck(null)).toBe(false);
  });
});
