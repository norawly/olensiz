import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source = fs.readFileSync(new URL('./apps-script.gs', import.meta.url), 'utf8');
let assertions = 0;
const rows = [];
const sheet = {
  getLastRow() { return 1; },
  appendRow(row) { rows.push(row); },
  getRange() { return { getValues() { return []; } }; },
};
const context = vm.createContext({
  console,
  SpreadsheetApp: { getActiveSpreadsheet() { return { getSheetByName() { return sheet; } }; } },
  LockService: { getScriptLock() { return { waitLock() {}, releaseLock() {} }; } },
  Utilities: { formatDate() { return '2026-12-06'; } },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput(text) { return { setMimeType() { return { getContent() { return text; } }; } }; } },
  Logger: { log() {} },
});
vm.runInContext(source, context);
const input = () => ({
  action: 'submit', nick: 'Qonaq Test', score: 9000,
  sessionHash: '0123456789abcdef0123456789abcdef',
  date: '2026-12-06T14:00:00.000Z', v: 3,
  slice: 'random|normal|family',
  rounds: Array.from({ length: 5 }, (_, i) => ({ level: i + 1, step: 1, points: 1800, solved: true })),
});
function eq(actual, expected, name) { assert.equal(actual, expected, name); assertions++; }
function check(mutate, expected, name) {
  const body = input(); mutate(body);
  const result = context.validate(body);
  eq(result.ok, false, name + ' rejected');
  eq(result.error, expected, name + ' error');
}
eq(context.validate(input()).ok, true, 'ordinary v3 client accepted');
const optional = input(); delete optional.v; delete optional.date;
eq(context.validate(optional).ok, true, 'optional metadata compatible');
const emptyNick = input(); emptyNick.nick = '';
eq(context.validate(emptyNick).ok, true, 'guest compatible');
const tests = [
  [b => b.rounds = { length: 5 }, 'bad-rounds', 'rounds must be an array'],
  [b => b.rounds[0] = null, 'bad-rounds', 'round must be an object'],
  [b => b.rounds[0].step = 1.25, 'bad-step', 'step is integer'],
  [b => b.rounds[0].step = '1', 'bad-step', 'step is number'],
  [b => b.rounds[0].step = 7, 'bad-step', 'step bound matches current six-step game'],
  [b => b.rounds[0].level = 2, 'bad-round-level', 'level order'],
  [b => b.rounds[0].level = '1', 'bad-round-level', 'level numeric'],
  [b => b.rounds[0].solved = 'true', 'bad-round-solved', 'solved boolean'],
  [b => delete b.rounds[0].solved, 'bad-round-solved', 'solved required'],
  [b => b.rounds[0].points = '1800', 'bad-round-points', 'points numeric'],
  [b => b.rounds[0].solved = false, 'unsolved-with-points', 'unsolved zero points'],
  [b => b.slice = 'random|unknown|family', 'bad-slice', 'known mode'],
  [b => b.slice = 'random|normal|unknown', 'bad-slice', 'known age'],
  [b => b.slice = 'random|normal|family|extra', 'bad-slice', 'three slice components'],
  [b => b.sessionHash = '', 'bad-session', 'session required'],
  [b => b.sessionHash = 'has space', 'bad-session', 'bounded session alphabet'],
  [b => b.date = 'not a date', 'bad-client-date', 'timestamp type and date'],
  [b => b.v = 'release three', 'bad-version', 'bounded version format'],
  [b => b.nick = { name: 'Qonaq' }, 'nick-invalid', 'nick string'],
];
for (const [mutate, error, label] of tests) check(mutate, error, label);
function post(body) { return JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()); }
for (const body of [null, [], 4, 'text']) eq(post(body).error, 'invalid-body', 'non-object JSON rejected');
eq(context.doPost({ postData: { contents: ' '.repeat(8193) } }).getContent(), '{"ok":false,"error":"body-too-large"}', 'parse work capped');
const before = rows.length;
const result = post(input());
eq(result.ok, true, 'normal submission succeeds in local mock');
eq(rows.length, before + 1, 'one append');
eq(rows.at(-1)[2], 9000, 'score remains numeric');
eq(rows.at(-1)[5], input().date, 'normalized timestamp preserved');
eq(rows.at(-1)[6], '3', 'numeric v3 represented as text');
for (const value of rows.at(-1).slice(1)) {
  if (typeof value === 'string') eq(/^[\s]*[=+\-@]/.test(value), false, 'text cell not interpreted as formula');
}
context.testEndpoints();
eq(rows.length, before + 3, 'manual test accepts honest result and guest');
console.log(JSON.stringify({ status: 'passed', assertions, scope: 'current scripts/apps-script.gs in vm; no HTTP, no real spreadsheet', writtenLocalMockRows: rows.length }, null, 2));

const zero = input(); zero.score=0; zero.rounds.forEach(r=>{r.points=0;r.solved=false;});
const countBefore=rows.length;
const zeroReply=JSON.parse(context.doPost({postData:{contents:JSON.stringify(zero)}}).getContent());
assert.equal(zeroReply.saved,false);assert.equal(rows.length,countBefore);
console.log('Zero score does not append a Sheet row.');
