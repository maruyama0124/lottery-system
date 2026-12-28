import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync('src/app/(admin)/admin/page.tsx', 'utf8') + '\nexports.__test = { currentStep, NextActionCard };\n';
const output = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const exports = {};
const stub = () => null;
vm.runInNewContext(output, { exports, Date, require(name) {
  if (name === 'next/link') return { default:({children,...props})=>React.createElement('a',props,children), __esModule:true };
  if (name.startsWith('@/')) return new Proxy({}, { get: () => stub });
  return require(name);
} });
const { currentStep, NextActionCard } = exports.__test;

const practices = [{ id:'p1', practice_date:'2027-01-04', starts_at:'18:00', ends_at:'21:00', location:'体育館', vote_count:3 }];
const month = (over) => ({ id:'m', year_month:'2027-01', gender:'female', status:'draft', practices,
  vote_starts_at:'2000-01-01T00:00:00Z', vote_ends_at:'2099-01-01T00:00:00Z', ...over });
const ended = { vote_ends_at:'2001-01-01T00:00:00Z' };
const card = (m) => renderToStaticMarkup(React.createElement(NextActionCard, { month: m }));

test('a draft month past its deadline moves to the lottery step and offers the lottery button', () => {
  // バックエンドは状態を draft → drawn → published にしか変えない。締切は受付期間で判定する
  assert.equal(currentStep(month(ended)), 3);
  assert.match(card(month(ended)), /抽選へ進む/);
});

test('waiting states show no message, only action buttons appear', () => {
  assert.equal(currentStep(month({})), 2);
  assert.equal(card(month({})), '');
  assert.equal(card(month({ status:'published', ...ended })), '');
  assert.doesNotMatch(card(month({ status:'drawn', ...ended })), /お待ちください/);
  assert.match(card(month({ status:'drawn', ...ended })), /結果の確認・微調整へ/);
  assert.match(card(month({ practices:[] })), /日程管理へ/);
  assert.equal(currentStep(month({ practices:[], ...ended })), 1);
});
