import { formatFormAnswers } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';

import {
  answersFromArgv,
  answersFromJson,
  listConversationMessages,
  messageView,
  planFormAnswer,
  startFormAnswerRun,
  type MessageView,
} from '../src/conversation-forms-cli.js';
import { RunWaitTimeout, runWaitSummary, waitForRunEnd } from '../src/run-wait-cli.js';

const FORM = `第 2 步 / 共 5 步：画风

<question-form id="art-choice" title="画风">
{"questions": [
  {"id": "style", "label": "选哪张作为后续美术参考？", "type": "radio", "required": true,
   "options": ["方案二：水彩", "方案一：厚涂奇幻（推荐）"]},
  {"id": "extras", "label": "要加哪些？", "type": "checkbox", "options": ["雾", "雨", "雪"]},
  {"id": "note", "label": "还有要补充的吗？", "type": "text"}
]}
</question-form>`;

function conversation(reply = FORM, status = 'succeeded'): MessageView[] {
  return [
    messageView({ id: 'u1', role: 'user', content: '做一个图书馆小游戏' }),
    messageView({ id: 'a1', role: 'assistant', content: reply, runStatus: status }),
  ];
}

describe('pixo conversation messages', () => {
  it('lists messages without run events and parses the forms a reply asks', async () => {
    const fetchImpl = (async (url: string) => {
      expect(url).toBe('http://daemon/api/projects/p1/conversations/c1/messages');
      return new Response(JSON.stringify({ messages: [
        { id: 'u1', role: 'user', content: 'hi', events: [{ kind: 'text' }] },
        { id: 'a1', role: 'assistant', content: FORM, runId: 'r1', runStatus: 'succeeded', events: [{ kind: 'text' }] },
      ] }), { status: 200 });
    }) as typeof fetch;
    const messages = await listConversationMessages({ base: 'http://daemon', projectId: 'p1', conversationId: 'c1', fetchImpl });
    expect(messages[0]).not.toHaveProperty('events');
    expect(messages[0]).not.toHaveProperty('questionForms');
    expect(messages[1]!.questionForms?.map((form) => form.id)).toEqual(['art-choice']);
    expect(messages[1]!.questionForms?.[0]!.questions.map((question) => question.id)).toEqual(['style', 'extras', 'note']);
  });

  it('does not treat a form inside a code fence as asked', () => {
    const fenced = '```\n<question-form id="x">{"questions":[{"id":"a","label":"A","type":"text"}]}</question-form>\n```';
    expect(messageView({ id: 'a', role: 'assistant', content: fenced }).questionForms).toBeUndefined();
  });
});

describe('pixo chat answer', () => {
  it('picks the option marked recommended and renders the chat\'s own answer text', () => {
    const plan = planFormAnswer(conversation());
    expect(plan.form.id).toBe('art-choice');
    expect(plan.answers).toEqual({ style: '方案一：厚涂奇幻（推荐）', extras: ['雾'] });
    expect(plan.message).toBe(formatFormAnswers(plan.form, plan.answers));
    expect(plan.message.split('\n')[0]).toBe('[form answers — art-choice]');
    expect(plan.message).toContain('- 还有要补充的吗？: (skipped)');
  });

  it('takes given answers by label, several for a checkbox, and --pick first ignores the mark', () => {
    const plan = planFormAnswer(conversation(), { pick: 'first', given: { extras: ['雨', '雪'], note: '灯光要暖' } });
    expect(plan.answers).toEqual({ style: '方案二：水彩', extras: ['雨', '雪'], note: '灯光要暖' });
  });

  it('refuses when the newest message is not a finished agent reply with that form', () => {
    expect(() => planFormAnswer([...conversation(), messageView({ id: 'u2', role: 'user', content: 'x' })]))
      .toThrow(expect.objectContaining({ code: 'no-open-form' }));
    expect(() => planFormAnswer(conversation(FORM, 'running'))).toThrow(expect.objectContaining({ code: 'run-active' }));
    expect(() => planFormAnswer(conversation(), { formId: 'tech' })).toThrow(expect.objectContaining({ code: 'form-not-found' }));
    expect(() => planFormAnswer(conversation('no form here'))).toThrow(expect.objectContaining({ code: 'form-not-found' }));
    expect(() => planFormAnswer(conversation(), { given: { colour: 'red' } })).toThrow(expect.objectContaining({ code: 'unknown-question' }));
  });

  it('refuses to skip a required question it cannot pick for', () => {
    const textOnly = '<question-form id="name">{"questions":[{"id":"title","label":"Title","type":"text","required":true}]}</question-form>';
    expect(() => planFormAnswer(conversation(textOnly))).toThrow(expect.objectContaining({ code: 'answer-required' }));
    expect(planFormAnswer(conversation(textOnly), { given: { title: 'Night Library' } }).message)
      .toBe('[form answers — name]\n- Title: Night Library');
  });

  it('reads repeated --answer flags and --answers-json', () => {
    expect(answersFromArgv(['--answer', 'extras=雨', '--answer=extras=雪', '--json', '--answer', 'note=a=b']))
      .toEqual({ extras: ['雨', '雪'], note: 'a=b' });
    expect(() => answersFromArgv(['--answer', 'oops'])).toThrow(expect.objectContaining({ code: 'bad-answer' }));
    expect(answersFromJson('{"style":"方案二：水彩","extras":["雨"],"count":3}')).toEqual({ style: '方案二：水彩', extras: ['雨'], count: '3' });
    expect(() => answersFromJson('[1]')).toThrow(expect.objectContaining({ code: 'bad-answer' }));
  });

  it('sends the answer as the next turn of that conversation', async () => {
    const posted: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      posted.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ runId: 'r2' }), { status: 202 });
    }) as typeof fetch;
    const plan = planFormAnswer(conversation());
    const started = await startFormAnswerRun({ base: 'http://daemon', projectId: 'p1', conversationId: 'c1', plan, fetchImpl });
    expect(started.runId).toBe('r2');
    expect(posted[0]).toEqual({ projectId: 'p1', conversationId: 'c1', message: plan.message, currentPrompt: plan.message });
  });
});

function sse(frames: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

describe('pixo run wait', () => {
  it('follows the event stream to its end and reports the final status', async () => {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/events')) {
        return sse([
          'event: start\ndata: {"runId":"r1"}\n\n',
          'event: agent\ndata: {"type":"text_delta"}\n\nevent: agent\ndata: {"type":"text_delta"}\n\n',
          'event: end\ndata: {}\n\n',
        ]);
      }
      return new Response(JSON.stringify({ id: 'r1', status: 'succeeded' }), { status: 200 });
    }) as typeof fetch;
    const result = await waitForRunEnd({ base: 'http://daemon', runId: 'r1', fetchImpl });
    expect(result.status).toBe('succeeded');
    expect(result.events).toEqual({ start: 1, 'agent:text_delta': 2, end: 1 });
    expect(result.run).toEqual({ id: 'r1', status: 'succeeded' });
  });

  it('says when a limit cut the run short, although the run succeeded', () => {
    const result = { runId: 'r1', status: 'succeeded', waitedMs: 1_500, events: {}, run: {} };
    expect(runWaitSummary(result)).toBe('[run] r1 succeeded after 1.5 s');
    expect(runWaitSummary({ ...result, run: { cutShort: 'output_limit' } }))
      .toBe('[run] r1 succeeded after 1.5 s\n[run] stopped early at the output limit, the work may not be finished');
    expect(runWaitSummary({ ...result, run: { cutShort: 'step_limit' } })).toContain('stopped early at the step limit');
  });

  it('gives up after the timeout', async () => {
    const fetchImpl = (async (_url: string, init?: RequestInit) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(init.signal!.reason));
      },
    }), { status: 200 })) as typeof fetch;
    await expect(waitForRunEnd({ base: 'http://daemon', runId: 'r1', timeoutMs: 20, fetchImpl })).rejects.toBeInstanceOf(RunWaitTimeout);
  });
});
