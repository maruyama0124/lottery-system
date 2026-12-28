// ホームの通知の案内 (D-087)。まだ通知を受け取っていない人にだけ出し、押したときだけ許可を求める
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const code=ts.transpileModule(readFileSync('src/components/member/notification-prompt.tsx','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

// useState と useEffect だけを持つ最小の描画。効果は最初の描画の後に1回だけ実行する
function mount({state='off',enableResult='on',storage={}}={}){
  const states=[];let index=0;const effects=[];const calls=[];
  const react={
    useState:init=>{const k=index++;if(!(k in states))states[k]=init;return[states[k],v=>{states[k]=typeof v==='function'?v(states[k]):v;}];},
    useEffect:fn=>{effects.push(fn);},
  };
  const push={
    getPushState:async()=>{calls.push('state');return state;},
    enablePush:async()=>{calls.push('enable');return enableResult;},
  };
  const localStorage={getItem:k=>storage[k]??null,setItem:(k,v)=>{storage[k]=v;}};
  const exports={};
  vm.runInNewContext(code,{exports,localStorage,require:name=>({react,'@/lib/push':push})[name]??require(name)});
  let mounted=false;
  const render=()=>{
    index=0;const el=exports.NotificationPrompt();
    if(!mounted){mounted=true;effects.splice(0).forEach(f=>f());}
    return el;
  };
  return {render,calls,storage,key:exports.NOTIFICATION_PROMPT_HIDDEN_KEY};
}
const html=el=>el?renderToStaticMarkup(el):'';
const settle=()=>new Promise(r=>setTimeout(r,0));
function button(el,label){
  const walk=n=>{
    if(!n||typeof n!=='object')return null;
    if(Array.isArray(n))return n.map(walk).find(Boolean)??null;
    if(n.type==='button'&&[].concat(n.props.children).join('').includes(label))return n;
    return walk(n.props?.children);
  };
  return walk(el);
}

test('offers notifications only after confirming this device can receive them and has not',async()=>{
  const {render}=mount();
  assert.equal(render(),null);
  await settle();
  const out=html(render());
  assert.match(out,/投票受付の開始、締切当日、抽選結果の公開をお知らせします。/);
  assert.match(out,/通知を受け取る<\/button>/);
  for(const state of ['on','denied','line','unsupported']){
    const m=mount({state});m.render();await settle();
    assert.equal(m.render(),null,state);
  }
});

test('enabling asks for permission from the button and then stops offering',async()=>{
  const m=mount();m.render();await settle();
  button(m.render(),'通知を受け取る').props.onClick();await settle();
  assert.deepEqual(m.calls,['state','enable']);
  assert.match(html(m.render()),/通知を受け取る設定にしました。止める場合はアカウント画面から変更できます。/);
  assert.equal(m.storage[m.key],'1');
});

test('denied permission explains the device setting',async()=>{
  const m=mount({enableResult:'denied'});m.render();await settle();
  button(m.render(),'通知を受け取る').props.onClick();await settle();
  assert.match(html(m.render()),/端末の設定で通知が許可されていません。/);
});

test('closing hides the offer on this device without asking for permission',async()=>{
  const m=mount();m.render();await settle();
  button(m.render(),'閉じる').props.onClick();
  assert.equal(m.render(),null);
  assert.deepEqual(m.calls,['state']);
  const again=mount({storage:m.storage});again.render();await settle();
  assert.equal(again.render(),null);
  assert.deepEqual(again.calls,[]);
});
