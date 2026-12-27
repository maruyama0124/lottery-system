// メンバー管理 (D-080): 代表権限の付与は2年生のみ、削除は学年を選んでから。名前で検索できる
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const require=createRequire(import.meta.url);
function load(path,mocks={}){
  const exports={};
  const code=ts.transpileModule(readFileSync(path,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  vm.runInNewContext(code,{exports,require:name=>mocks[name]??require(name)});
  return exports;
}
const helpers=load('src/lib/member-admin.ts');
// vm で読み込んだ配列は別の realm のため、比較前に普通の配列へ直す
const ids=list=>JSON.parse(JSON.stringify(list.map(x=>x.id??x)));
const u=(id,name,grade,gender,extra={})=>({id,name,grade,gender,role:'member',is_manager:false,is_observer:false,is_approved:true,...extra});
const roster=[
  u('a','山田 太郎',2,'male'), u('b','佐藤 花子',2,'female'), u('c','鈴木 一郎',1,'male'),
  u('d','高橋 次郎',3,'male'), u('e','伊藤 マネ',2,'female',{is_manager:true}),
  u('rep','代表 自分',2,'male',{role:'representative'}),
];

test('representative candidates are 2nd graders only and searchable by name ignoring spaces',()=>{
  assert.deepEqual(ids(helpers.representativeCandidates(roster,'')),['a','b','e','rep']);
  assert.deepEqual(ids(helpers.representativeCandidates(roster,'山田太郎')),['a']);
  assert.deepEqual(ids(helpers.representativeCandidates(roster,'　花子 ')),['b']);
  assert.deepEqual(ids(helpers.representativeCandidates(roster,'鈴木')),[]); // 1年は出さない
});

test('removal list shows only the chosen grade, excludes self, and searches all grades only with a name',()=>{
  assert.deepEqual(ids(helpers.removalCandidates(roster,'rep',null,'')),[]);
  assert.deepEqual(ids(helpers.removalCandidates(roster,'rep',2,'')),['a','b','e']);
  assert.deepEqual(ids(helpers.removalCandidates(roster,'rep',1,'')),['c']);
  assert.deepEqual(ids(helpers.removalCandidates(roster,'rep',null,'高橋')),['d']);
  assert.deepEqual(ids(helpers.removalCandidates(roster,'rep',1,'高橋')),[]);
});

test('groups split by gender with players before managers',()=>{
  const groups=helpers.groupByGender(roster.filter(x=>x.grade===2));
  assert.deepEqual(ids(groups.map(g=>g.label)),['男子','女子']);
  assert.deepEqual(ids(groups[1].members),['b','e']);
  assert.deepEqual(ids(helpers.groupByGender([u('x','x',1,'female')]).map(g=>g.label)),['女子']);
});

function renderPage(tab){
  const calls=[];
  const {default:Page}=load('src/app/(admin)/admin/members/page.tsx',{
    'next/navigation':{useRouter:()=>({replace(){}}),useSearchParams:()=>new URLSearchParams(tab?`tab=${tab}`:'')},
    '@/components/admin/header':{AdminHeader:({title})=>React.createElement('h1',null,title)},
    '@/components/admin/gender-scope':{useAdminGenderLock:()=>{}},
    '@/components/ui/icons':{SearchIcon:()=>null,XIcon:()=>null},
    '@/components/ui/error-message':{ErrorMessage:()=>null},
    '@/components/ui/loading':{Loading:()=>null},
    '@/lib/api-client':{apiClient:{},ApiClientError:class extends Error{}},
    '@/lib/member-admin':helpers,
    '@/hooks/use-api':{useApi:path=>{calls.push(path);return{data:{items:roster},isLoading:false};}},
    '@/hooks/use-auth':{useRequireRepresentative:()=>({user:roster.at(-1),isLoading:false})},
  });
  return {html:renderToStaticMarkup(React.createElement(Page)),calls};
}

test('representative tab lists 2nd graders by gender; existing representative has no grant button',()=>{
  const {html,calls}=renderPage();
  assert.deepEqual(calls,['/v1/users?per_page=200']);
  assert.match(html,/代表権限を付与できるのは2年生だけです/);
  for(const name of ['山田 太郎','佐藤 花子','伊藤 マネ']) assert.match(html,new RegExp(name));
  assert.doesNotMatch(html,/鈴木 一郎|高橋 次郎/);
  assert.match(html,/男子.*女子/s);
  assert.equal((html.match(/>代表にする</g)??[]).length,3); // 自分（代表）には出さない
  assert.match(html,/名前で検索/);
});

test('remove tab asks for a grade before listing anyone',()=>{
  const {html}=renderPage('remove');
  assert.match(html,/学年を選ぶか、名前で検索してください/);
  assert.doesNotMatch(html,/山田 太郎/);
  assert.match(html,/1年.*2年.*3年/s);
});

test('admin home links to member management and the old settings URL redirects',()=>{
  const home=readFileSync('src/app/(admin)/admin/page.tsx','utf8');
  assert.match(home,/メンバー管理/);
  assert.match(home,/\/admin\/members\?tab=representative/);
  assert.match(home,/\/admin\/members\?tab=remove/);
  assert.doesNotMatch(home,/\/admin\/settings/);
  assert.match(readFileSync('src/app/(admin)/admin/settings/page.tsx','utf8'),/redirect\("\/admin\/members"\)/);
});

test('coefficient removal is intentionally omitted from public release notes',()=>{
  const {releaseNotes}=load('src/lib/release-notes.ts');
  assert.ok(releaseNotes.every(note=>note.id!=='D-071' && !(note.relatedDecisionIds??[]).includes('D-071')));
});
