// Apple でサインイン (D-078) の BFF 補助関数と、ログイン画面の導線
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

function load(path) {
  const code = ts.transpileModule(readFileSync(resolve(path), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, Buffer, JSON, process, require: () => ({}) });
  return exports;
}
const apple = load("src/lib/auth/apple.ts");

test("pending Apple sign-in round-trips and rejects malformed cookies", () => {
  const raw = apple.encodePending({ id_token: "t", nonce: "n", name: "山田 花子" });
  assert.deepEqual({ ...apple.decodePending(raw) }, { id_token: "t", nonce: "n", name: "山田 花子" });
  for (const bad of [undefined, "", "not-base64-json", Buffer.from(JSON.stringify({ id_token: 1 })).toString("base64url")]) {
    assert.equal(apple.decodePending(bad), null);
  }
});

test("callback page navigates on the client so SameSite=Strict login cookie is sent", () => {
  const html = apple.htmlRedirect("/apple/register");
  assert.match(html, /location\.replace\("\/apple\/register"\)/);
  assert.match(html, /http-equiv="refresh" content="0;url=\/apple\/register"/);
});

test("Apple sign-in is unavailable until both client id and redirect URI are set", () => {
  const saved = { ...process.env };
  try {
    delete process.env.APPLE_CLIENT_ID; delete process.env.APPLE_REDIRECT_URI;
    assert.equal(apple.appleConfig(), null);
    process.env.APPLE_CLIENT_ID = "web.id"; process.env.APPLE_REDIRECT_URI = "https://example.com/api/auth/apple/callback";
    assert.deepEqual({ ...apple.appleConfig() }, { clientId: "web.id", redirectUri: "https://example.com/api/auth/apple/callback" });
  } finally {
    process.env = saved;
  }
});

test("login page offers LINE and Apple with the same size, and protected pages redirect to it", () => {
  const page = readFileSync(resolve("src/app/(auth)/login/page.tsx"), "utf8");
  assert.match(page, /LINEでログイン/);
  assert.match(page, /Appleでサインイン/);
  const sizes = [...page.matchAll(/className="flex w-full items-center justify-center gap-2 rounded-full ([^"]+)"/g)].map((m) => m[1].replace(/bg-\S+ /, ""));
  assert.equal(sizes.length, 2);
  assert.equal(sizes[0], sizes[1]); // Apple のボタンを LINE より目立たなくしない
  assert.match(readFileSync(resolve("src/proxy.ts"), "utf8"), /new URL\("\/login"/);
  assert.match(readFileSync(resolve("src/hooks/use-auth.ts"), "utf8"), /redirectTo = "\/login"/);
});

test("Apple state/nonce cookies use SameSite=None and the callback verifies state", () => {
  const start = readFileSync(resolve("src/app/api/auth/apple/start/route.ts"), "utf8");
  assert.match(start, /sameSite: "none"/);
  assert.match(start, /secure: true/);
  const callback = readFileSync(resolve("src/app/api/auth/apple/callback/route.ts"), "utf8");
  assert.match(callback, /state !== store\.get\(STATE_COOKIE\)\?\.value/);
  assert.doesNotMatch(callback, /NextResponse\.redirect/); // Strict Cookie が落ちるサーバーリダイレクトは使わない
});
