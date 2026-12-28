// 通知の受け取り (D-086)。iOS アプリはブリッジ経由で APNs に、ブラウザは Web Push で登録する
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// vm の中で作られた値は別の realm なので、比べる前に普通のオブジェクトに直す
const plain=v=>JSON.parse(JSON.stringify(v));

function load({ua='Mozilla/5.0 (iPhone)', native=false, permission='granted', standalone=false, storage={}}={}){
  const calls=[];
  const listeners={};
  const capacitor={
    nativePromise:async(plugin,method)=>{
      calls.push(['native',plugin,method]);
      if(method==='checkPermissions'||method==='requestPermissions')return{receive:permission};
      if(method==='register')queueMicrotask(()=>listeners.registration?.({value:'apns-token'}));
      return{};
    },
    addListener:(plugin,event,cb)=>{listeners[event]=cb;return{remove:async()=>{delete listeners[event];}};},
  };
  const window={matchMedia:()=>({matches:standalone}),Capacitor:capacitor};
  const navigator={userAgent:ua};
  const localStorage={getItem:k=>storage[k]??null,setItem:(k,v)=>{storage[k]=v;},removeItem:k=>{delete storage[k];}};
  const apiClient={
    get:async path=>{calls.push(['GET',path]);return{vapid_public_key:null};},
    put:async(path,body)=>{calls.push(['PUT',path,body]);},
    post:async(path,body)=>{calls.push(['POST',path,body]);},
  };
  const exports={};
  const code=ts.transpileModule(readFileSync('src/lib/push.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(code,{exports,window,navigator,localStorage,setTimeout,clearTimeout,queueMicrotask,
    require:name=>({'@/lib/api-client':{apiClient},'@/lib/native-line':{isNativeApp:()=>native}})[name]});
  return {push:exports,calls,storage};
}

test('open mode distinguishes the iOS app, LINE, home screen and browser',()=>{
  assert.equal(load({native:true}).push.openMode(),'ios_app');
  assert.equal(load({ua:'Mozilla/5.0 (iPhone) Safari Line/14.0'}).push.openMode(),'line');
  assert.equal(load({standalone:true}).push.openMode(),'standalone');
  assert.equal(load().push.openMode(),'browser');
});

test('LINE in-app browser and browsers without Web Push cannot receive notifications',async()=>{
  assert.equal(await load({ua:'Mozilla/5.0 Line/14.0'}).push.getPushState(),'line');
  assert.equal(await load().push.getPushState(),'unsupported');
});

test('iOS app registers the APNs token after permission and stops on disable',async()=>{
  const {push,calls,storage}=load({native:true});
  assert.equal(await push.getPushState(),'off');
  assert.equal(await push.enablePush(),'on');
  assert.deepEqual(plain(calls.filter(c=>c[0]==='PUT')),[['PUT','/v1/users/me/push-subscription',{channel:'apns',token:'apns-token',platform:'ios'}]]);
  assert.ok(calls.some(c=>c[2]==='requestPermissions')&&calls.some(c=>c[2]==='register'));
  assert.equal(await push.getPushState(),'on');
  await push.disablePush();
  assert.deepEqual(plain(calls.at(-1)),['POST','/v1/users/me/push-subscription/delete',{token:'apns-token'}]);
  assert.equal(storage['lottery:push:apns-token'],undefined);
});

test('iOS app reports denied permission without registering',async()=>{
  const {push,calls}=load({native:true,permission:'denied'});
  assert.equal(await push.getPushState(),'denied');
  assert.equal(await push.enablePush(),'denied');
  assert.ok(!calls.some(c=>c[0]==='PUT'));
});

test('opening the iOS app records the mode and refreshes an enabled token',async()=>{
  const {push,calls}=load({native:true,storage:{'lottery:push:apns-token':'old'}});
  await push.reportOpen();
  assert.deepEqual(plain(calls[0]),['POST','/v1/users/me/open',{mode:'ios_app'}]);
  assert.ok(calls.some(c=>c[0]==='PUT'&&c[2].token==='apns-token'));
});
