// 参加日がない人を隠すトグル (D-081)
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
const toggle=load('src/components/ui/hide-empty-toggle.tsx');

test('withoutEmptyRows removes only rows with no participation days when enabled',()=>{
  const rows=[{id:'a',practice_ids:['p1']},{id:'b',practice_ids:[]}];
  assert.equal(toggle.withoutEmptyRows(rows,false),rows);
  assert.deepEqual(JSON.parse(JSON.stringify(toggle.withoutEmptyRows(rows,true).map(r=>r.id))),['a']);
});

function renderTable(hide){
  const {ParticipationTable}=load('src/components/member/participation-table.tsx',{
    '@/hooks/use-member-row-order':{useMemberRowOrder:()=>({sort:r=>[...r],rowProps:()=>({}),handleProps:()=>({}),error:null})},
    '@/components/ui/row-order-handle':{RowOrderHandle:()=>null},
    '@/components/ui/hide-empty-toggle':{...toggle,useHideEmptyRows:()=>[hide,()=>{}]},
  });
  const data={practices:[{id:'p1',practice_date:'2027-01-04'}],grades:[{grade:2,rows:[
    {user_id:'u1',name:'参加 あり',is_manager:false,practice_ids:['p1']},
    {user_id:'u2',name:'参加 なし',is_manager:false,practice_ids:[]},
  ]}]};
  return renderToStaticMarkup(React.createElement(ParticipationTable,{data,currentUserId:'u1',currentUserGrade:2,currentUserIsManager:false,viewGender:'male'}));
}

test('member participation table hides empty rows only when the toggle is on',()=>{
  const off=renderTable(false);
  assert.match(off,/参加 あり/);assert.match(off,/参加 なし/);
  assert.match(off,/参加日がない人を隠す/);assert.match(off,/aria-checked="false"/);
  const on=renderTable(true);
  assert.match(on,/参加 あり/);assert.doesNotMatch(on,/参加 なし/);
  assert.match(on,/1人を非表示/);
});

test('admin results hides members without votes (keeping manually assigned and edited rows)',()=>{
  const src=readFileSync('src/app/(admin)/admin/results/page.tsx','utf8');
  assert.equal((src.match(/<HideEmptyToggle/g)??[]).length,2);
  assert.match(src,/useHideEmptyRows\("admin"\)/);
  assert.match(src,/keep\(m\.user_id\);/);
  assert.equal((src.match(/label="投票がない人を隠す"/g)??[]).length,2);
  assert.match(src,/m\.votes_count > 0 \|\| m\.practice_ids\.length > 0/);
  assert.match(src,/m\.user_id === openMemberId/);
});
