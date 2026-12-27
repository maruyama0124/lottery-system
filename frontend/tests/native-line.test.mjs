// iOS アプリ内の LINE ログイン (D-079)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

function load(capacitor) {
  const code = ts.transpileModule(readFileSync(resolve("src/lib/native-line.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, window: { Capacitor: capacitor }, Error });
  return exports;
}

const ios = (nativePromise) => ({ isNativePlatform: () => true, getPlatform: () => "ios", nativePromise });

test("only the iOS app counts as native", () => {
  assert.equal(load(undefined).isNativeApp(), false);
  assert.equal(load({ isNativePlatform: () => false, getPlatform: () => "web" }).isNativeApp(), false);
  assert.equal(load(ios(async () => ({}))).isNativeApp(), true);
});

test("returns the ID token from the LineLogin plugin", async () => {
  const calls = [];
  const mod = load(ios(async (...args) => { calls.push(args); return { idToken: "tok" }; }));
  assert.equal(await mod.nativeLineIdToken(), "tok");
  assert.deepEqual(calls[0].slice(0, 2), ["LineLogin", "login"]);
});

test("old app without the plugin falls back to LIFF; cancel is shown as an error", async () => {
  const old = load(ios(async () => { throw Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }); }));
  await assert.rejects(old.nativeLineIdToken(), (err) => err instanceof old.NativeLineUnavailableError);
  const cancel = load(ios(async () => { throw Object.assign(new Error("LINE でのログインを中止しました"), { code: "CANCELLED" }); }));
  await assert.rejects(cancel.nativeLineIdToken(), (err) => !(err instanceof cancel.NativeLineUnavailableError) && /中止/.test(err.message));
});

test("LINE page uses the native login in the app and does not time it out", () => {
  const page = readFileSync(resolve("src/app/(auth)/line/page.tsx"), "utf8");
  assert.match(page, /nativeLineIdToken\(\)/);
  assert.match(page, /if \(cancelled \|\| native\) return;/);
});
