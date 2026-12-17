import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

let captured;
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      captured = definition;
    },
  },
};
globalThis.__DSH_REWRITE_TEST__ = true;
await import(`../client.js?test=${Date.now()}`);
assert.equal(captured?.id, '@just-ai/dsh-rewrite');
const plugin = captured.factory(name => {
  if (name === 'react') return {};
  if (name === 'react-dom') return {};
  throw new Error(`unexpected module ${name}`);
});
const { planRewrite, extractEditableText, findCurrentAndLast } = plugin.__test;

const seed = Array.from({ length: 7 }, (_, seq) => ({ type: 'agent-preset/selected', seq, data: {} }));
const turnStart = (seq, turn = 1) => ({ type: 'turn/start', seq, data: { turn } });
const turnEnd = (seq, turn = 1) => ({ type: 'turn/end', seq, data: { turn, reason: { kind: 'completed' } } });
const userMessage = (seq, id, text = 'hello', surfaceOp = 'append') => ({
  type: 'user/message',
  seq,
  surfaceOp,
  data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
});
const inboxSplice = (seq, target, inserted, { start = 0, removedCount = 0, outcome } = {}) => ({
  type: 'agent/inbox/spliced',
  seq,
  data: {
    target,
    start,
    removedCount,
    inserted: inserted.map(id => ({ id, role: 'user', source: { kind: 'user' }, content: [] })),
    ...(outcome === undefined ? {} : { outcome }),
  },
});

test('first turn cuts before its queued input and inherits no pending messages', () => {
  const events = [
    ...seed,
    inboxSplice(7, 'next-turn', ['m1']),
    turnStart(8),
    { type: 'step/start', seq: 10, data: { turn: 1, step: 1 } },
    userMessage(12, 'm1'),
  ];
  assert.deepEqual(planRewrite(events, 'm1'), { atSeq: 6, pending: [] });
});

test('idle follow-up cuts after standalone events but before its queue insert', () => {
  const events = [
    ...seed,
    turnStart(8),
    userMessage(12, 'm1'),
    turnEnd(100),
    { type: 'session-title/generated', seq: 101, data: {} },
    inboxSplice(102, 'next-turn', ['m2']),
    turnStart(103, 2),
    userMessage(105, 'm2'),
  ];
  assert.deepEqual(planRewrite(events, 'm2'), { atSeq: 101, pending: [] });
});

test('a message queued during the previous turn is removed from the inherited inbox', () => {
  const events = [
    ...seed,
    turnStart(8),
    inboxSplice(50, 'next-turn', ['m2']),
    userMessage(12, 'm1'),
    turnEnd(100),
    { type: 'session-title/generated', seq: 101, data: {} },
    turnStart(103, 2),
    userMessage(105, 'm2'),
  ];
  assert.deepEqual(planRewrite(events, 'm2'), { atSeq: 101, pending: ['m2'] });
});

test('all pending next-turn and next-step items are returned for cleanup', () => {
  const events = [
    ...seed,
    turnStart(8),
    inboxSplice(40, 'next-turn', ['a']),
    inboxSplice(41, 'next-step', ['b']),
    inboxSplice(50, 'next-turn', ['c'], { start: 1 }),
    userMessage(12, 'm1'),
    turnEnd(100),
    turnStart(103, 2),
    userMessage(105, 'c'),
  ];
  assert.deepEqual(planRewrite(events, 'c'), { atSeq: 100, pending: ['a', 'c', 'b'] });
});

test('an item removed before the cut is not pending in the child', () => {
  const events = [
    ...seed,
    turnStart(8),
    inboxSplice(50, 'next-turn', ['m2']),
    inboxSplice(60, 'next-turn', [], { removedCount: 1, outcome: 'claimed' }),
    userMessage(12, 'm1'),
    turnEnd(100),
    turnStart(103, 2),
    userMessage(105, 'm2'),
  ];
  assert.deepEqual(planRewrite(events, 'm2'), { atSeq: 100, pending: [] });
});

test('non-user and non-append messages are ignored', () => {
  const events = [
    ...seed,
    turnStart(8),
    { type: 'user/message', seq: 10, surfaceOp: 'append', data: { id: 'ctx', role: 'user', source: { kind: 'time-context' }, content: [] } },
    userMessage(12, 'm1'),
    turnEnd(100),
    userMessage(101, 'm2', 'replacement', 'replace'),
  ];
  assert.deepEqual(planRewrite(events, 'm1'), { atSeq: 6, pending: [] });
  assert.equal(planRewrite(events, 'm2'), undefined);
  assert.equal(planRewrite(events, 'missing'), undefined);
});

test('a message outside an open turn has no cut', () => {
  const events = [
    ...seed,
    turnStart(8),
    userMessage(12, 'm1'),
    turnEnd(100),
    userMessage(101, 'm2'),
  ];
  assert.equal(planRewrite(events, 'm2'), undefined);
});

test('no cut exists when the first input is the first event', () => {
  const events = [
    inboxSplice(0, 'next-turn', ['m1']),
    turnStart(1),
    userMessage(3, 'm1'),
  ];
  assert.equal(planRewrite(events, 'm1'), undefined);
});

test('only non-empty pure-text content is editable', () => {
  assert.equal(extractEditableText([{ type: 'text', text: 'hello' }, { type: 'text', text: ' world' }]), 'hello world');
  assert.equal(extractEditableText([{ type: 'text', text: '  \n ' }]), undefined);
  assert.equal(extractEditableText([]), undefined);
  assert.equal(extractEditableText([{ type: 'text', text: 'hi' }, { type: 'image', attachment: {} }]), undefined);
  assert.equal(extractEditableText([{ type: 'file', attachment: {} }]), undefined);
});

test('only the last ordinary user message is eligible when a steering message follows', () => {
  const user = { kind: 'user', data: { messageId: 'u1', content: [] } };
  const steering = { kind: 'steering', data: { messageId: 's1', content: [] } };
  const nodes = new Map([['u1', user], ['s1', steering]]);
  assert.deepEqual(findCurrentAndLast(['u1', 's1'], nodes, 'u1'), { current: user, isLast: false });
  assert.deepEqual(findCurrentAndLast(['u1'], nodes, 'u1'), { current: user, isLast: true });
  assert.deepEqual(findCurrentAndLast(['u1', 's1'], nodes, 's1'), { current: undefined, isLast: false });
});

test('manifest declares the running DSH version and packaged files', () => {
  const root = new URL('../', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.name, '@just-ai/dsh-rewrite');
  assert.equal(pkg.version, '0.1.9');
  assert.equal(pkg.engines.dsh, '>=0.3.0-rc.3');
  assert.equal(pkg.dsh.client.platform, 'web');
  for (const file of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'README.md']) {
    assert.ok(existsSync(new URL(file, root)), file);
  }
  for (const name of ['en', 'zh']) {
    const { meta } = JSON.parse(readFileSync(new URL(`locale/${name}.json`, root), 'utf8'));
    assert.ok(meta.title && meta.description, name);
  }
});
