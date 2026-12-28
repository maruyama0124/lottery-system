// アカウント画面のログイン方法の表示 (D-082)
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const require=createRequire(import.meta.url);
function render(user){
  const exports={};
  const code=ts.transpileModule(readFileSync('src/app/(member)/account/page.tsx','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
  }).outputText;
  const mocks={
    'next/link':{default:({children,href})=>React.createElement('a',{href},children)},
    'next/navigation':{useRouter:()=>({push(){}})},
    '@/components/ui/error-message':{ErrorMessage:()=>null},
    '@/components/ui/loading':{Loading:()=>null},
    '@/components/member/notification-settings':{NotificationSettings:()=>null},
    '@/lib/api-client':{apiClient:{},ApiClientError:class extends Error{}},
    '@/hooks/use-auth':{useAuth:()=>({user,isLoading:false,logout:async()=>{}})},
  };
  vm.runInNewContext(code,{exports,require:name=>mocks[name]??require(name)});
  return renderToStaticMarkup(React.createElement(exports.default));
}
const base={id:'u',name:'山田 太郎',grade:2,gender:'male',is_manager:false,is_observer:false,is_approved:true,role:'member'};

test('shows the login method and names it in the re-registration guide',()=>{
  const html=render({...base,login_method:'apple'});
  assert.match(html,/ログイン<\/dt><dd[^>]*>Apple</);
  assert.match(html,/次回もAppleでログインしてください/);
  assert.match(html,/再度利用する場合は、Appleでもう一度登録すると同じアカウントに戻ります。再登録後は、管理者の承認が済むまで投票できません。/);
  assert.match(render({...base,login_method:'line'}),/再度利用する場合は、LINEでもう一度登録すると/);
});

test('falls back to the generic guide when the method is unknown',()=>{
  const html=render({...base,login_method:null});
  assert.doesNotMatch(html,/ログイン<\/dt>/);
  assert.match(html,/登録したときと同じ方法（LINE または Apple）でもう一度登録すると/);
});
