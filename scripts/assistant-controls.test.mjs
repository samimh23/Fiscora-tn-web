import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

function load(file) {
  const source = readFileSync(new URL(`../src/features/assistant/${file}.ts`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = { module: { exports: {} }, AbortController };
  context.exports = context.module.exports;
  vm.runInNewContext(code, context);
  return context.module.exports;
}
const { AssistantRequestFence } = load('request-fence');
const { safeAssistantPath, assistantMode, isDocumentCitation } = load('source-target');
const { answerTopic, followUpSuggestions, readSuggestions } = load('suggestions');
const plainValue = (value) => JSON.parse(JSON.stringify(value));

test('reset/stop invalidates and aborts a request even if its response arrives later', () => {
  const fence = new AssistantRequestFence();
  const old = fence.begin('org:dossier:conversation-one');
  fence.invalidate();
  assert.equal(old.signal.aborted, true);
  assert.equal(fence.isCurrent(old, old.scope), false);
  const next = fence.begin('org:dossier:conversation-two');
  assert.equal(fence.isCurrent(next, next.scope), true);
  assert.equal(fence.isCurrent(old, next.scope), false);
});

test('changing user or dossier rejects an otherwise current response', () => {
  const fence = new AssistantRequestFence();
  const token = fence.begin('user-one:dossier-one');
  assert.equal(fence.isCurrent(token, 'user-two:dossier-one'), false);
  assert.equal(fence.isCurrent(token, 'user-one:dossier-two'), false);
});

test('a newer request wins without aborting itself when an old response settles', () => {
  const fence = new AssistantRequestFence();
  const old = fence.begin('scope');
  const fresh = fence.begin('scope');
  assert.equal(old.signal.aborted, true);
  assert.equal(fresh.signal.aborted, false);
  assert.equal(fence.isCurrent(old, 'scope'), false);
  assert.equal(fence.isCurrent(fresh, 'scope'), true);
});

test('source navigation rejects external, protocol-relative, backslash and control paths', () => {
  for (const path of ['https://example.com', '//example.com', '/\\example.com', '/a\nother', 'javascript:alert(1)']) {
    assert.equal(safeAssistantPath(path), null);
  }
  assert.equal(safeAssistantPath('/factures?dossierId=one'), '/factures?dossierId=one');
});

test('only document UUID citations use the authenticated original viewer', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(isDocumentCitation({ sourceId: id, chunkId: id }), true);
  assert.equal(isDocumentCitation({ sourceId: id, chunkId: 'any', kind: 'DOCUMENT' }), true);
  assert.equal(isDocumentCitation({ sourceId: id, chunkId: id, kind: 'BUSINESS_INVOICE' }), false);
  assert.equal(isDocumentCitation({ sourceId: '../secret', chunkId: id, kind: 'DOCUMENT' }), false);
});

test('answer badges distinguish live records, exact calculations, documents and help', () => {
  assert.match(assistantMode({ scope: 'LIVE_FINANCIAL' }), /actuelles.*lecture seule/);
  assert.match(assistantMode({ model: 'deterministic-accounting-v1' }), /déterministe/);
  assert.match(assistantMode({ citations: [{ kind: 'PRODUCT_HELP' }] }), /Guide/);
  assert.equal(assistantMode({ scope: 'TEAM_TASKS' }), 'Équipe et tâches · lecture seule');
  assert.equal(assistantMode({ citations: [{ kind: 'TASKS' }] }), 'Équipe et tâches · lecture seule');
  assert.match(assistantMode({ scope: 'DOCUMENT' }), /documentaires/);
  assert.match(assistantMode({ scope: 'CLARIFICATION' }), /Précision/);
});

const { answerLines, answerSegments, sourceNumber } = load('answer-format');
// Values built in the test sandbox, compared as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));

test('answers show bold text, lists and numbered source marks instead of raw Markdown', () => {
  const lines = answerLines(
    'To file your taxes, prepare the monthly return.\n\nHere are the steps:\n1.  **Prepare a monthly declaration**:\n    *   [S1] Choose the client file and the fiscal period.\n    *   Validate, then record the filing [S1] [S2].\n\n\nA human review is still required.',
  );
  assert.deepEqual(
    plain(lines.map((line) => line.kind === 'item' ? `${line.kind}:${line.marker}:${line.depth}` : line.kind)),
    ['paragraph', 'gap', 'paragraph', 'item:1.:0', 'item:◦:1', 'item:◦:1', 'gap', 'paragraph'],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(lines[3].segments)), [
    { kind: 'bold', text: 'Prepare a monthly declaration' },
    { kind: 'text', text: ':' },
  ]);
  // A leading mark moves to the end of its sentence.
  assert.deepEqual(JSON.parse(JSON.stringify(lines[4].segments)), [
    { kind: 'text', text: 'Choose the client file and the fiscal period.' },
    { kind: 'cite', label: 'S1', number: 1 },
  ]);
  // Marks sit right after the word, side by side.
  assert.deepEqual(
    JSON.parse(JSON.stringify(lines[5].segments)).map((segment) => segment.kind === 'cite' ? segment.number : segment.text),
    ['Validate, then record the filing', 1, 2, '.'],
  );
  assert.equal(sourceNumber('S12'), '12');
});

test('plain answers, amounts and dashes stay as written', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(answerSegments('Solde : -200,000 DT au 30/11/2026 [S3].'))), [
    { kind: 'text', text: 'Solde : -200,000 DT au 30/11/2026' },
    { kind: 'cite', label: 'S3', number: 3 },
    { kind: 'text', text: '.' },
  ]);
  assert.deepEqual(plain(answerLines('-200 DT restent dus.').map((line) => line.kind)), ['paragraph']);
  assert.deepEqual(plain(answerLines('2026. Exercice clos.').map((line) => line.kind)), ['paragraph']);
});

test('follow-up questions skip what was asked and start with the same subject', () => {
  const pool = [
    { question: 'How much do we owe MYTEK?', topic: 'FINANCE' },
    { question: 'Which tasks are late?', topic: 'TEAM' },
    { question: 'What documents do we have?', topic: 'DOCUMENTS' },
    { question: 'Who works on this file?', topic: 'TEAM' },
    { question: 'How do I upload an invoice and have the AI read it?', topic: 'HELP' },
  ];
  const after = (asked, topic) =>
    plainValue(followUpSuggestions(pool, asked, topic)).map((item) => item.question);
  assert.deepEqual(after(['which tasks are LATE ?'], 'TEAM'), [
    'Who works on this file?',
    'How much do we owe MYTEK?',
    'What documents do we have?',
  ]);
  assert.deepEqual(after(['How much do we owe MYTEK ?'], 'FINANCE'), [
    'Which tasks are late?',
    'What documents do we have?',
    'Who works on this file?',
  ]);
  assert.deepEqual(after([], null).length, 3);
  assert.deepEqual(after(pool.map((item) => item.question), 'TEAM'), []);
});

test('an answer is about the team, live figures, a guide or documents', () => {
  assert.equal(answerTopic({ scope: 'TEAM_TASKS' }), 'TEAM');
  assert.equal(answerTopic({ citations: [{ kind: 'TIME' }] }), 'TEAM');
  assert.equal(answerTopic({ scope: 'LIVE_FINANCIAL' }), 'FINANCE');
  assert.equal(answerTopic({ citations: [{ kind: 'PARTY_BALANCE' }] }), 'FINANCE');
  assert.equal(answerTopic({ citations: [{ kind: 'PRODUCT_HELP' }] }), 'HELP');
  assert.equal(answerTopic({ citations: [{ kind: 'DOCUMENT' }] }), 'DOCUMENTS');
  assert.equal(answerTopic({ citations: [] }), null);
});

test('only well-formed suggestions from the server are shown', () => {
  assert.deepEqual(plainValue(readSuggestions([])), []);
  assert.deepEqual(plainValue(readSuggestions(null)), []);
  assert.deepEqual(
    plainValue(
      readSuggestions({
        suggestions: [
          { question: 'Which tasks are late?', topic: 'TEAM' },
          { question: '  ', topic: 'TEAM' },
          { question: 'Other', topic: 'OTHER' },
          null,
        ],
      }),
    ),
    [{ question: 'Which tasks are late?', topic: 'TEAM' }],
  );
});
