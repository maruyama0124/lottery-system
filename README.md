# サークル練習参加抽選システム

サークルの練習日ごとに「参加したい日」をメンバーが投票し、定員を超えた日は学年ごとの枠に基づいて抽選で参加者を決め、結果を公開するまでを一つの Web アプリで行う。
従来は代表が LINE で希望を集めて手作業で選んでいた（毎月 1 時間以上）作業を、投票から公開まで 10 分以内に収めることを目的に作った。

- 利用者: サークルのメンバー約 120 名（LINE ログインまたは Apple でサインイン。新規登録は管理者の承認後に投票可能）と、代表（2年生。男女どちらも管理できる）
- 提供形態: Web（LINE アプリ内・ブラウザ）と、同じ画面を包んだ iOS アプリ（Capacitor。`mobile/`）
- 公開先: フロント Vercel ／ API Fly.io (東京) ／ DB Supabase (PostgreSQL・東京)
- 設計書: https://maruyama0124.github.io/lottery-system/docs/
- 利用者向け説明書: https://maruyama0124.github.io/lottery-system/

## 全体構成

```
ブラウザ (LINE アプリ内 / PC) ・ iOS アプリ (Capacitor。本番の画面を表示)
   │  Cookie (httpOnly JWT)
   ▼
frontend  Next.js 16 (App Router)  ── Vercel
   │  /api/* を BFF が中継 (Cookie → Authorization ヘッダ)
   ▼
backend   FastAPI + SQLAlchemy 2.0 + Alembic ── Fly.io
   │
   ▼
PostgreSQL 17 ── Supabase
```

フロントとバックエンドは別サービスに分けている。ブラウザは直接 API を叩かず、Next.js の Route Handler（`frontend/src/app/api/`）が Cookie の JWT を取り出して API に転送する。

## ディレクトリ

| パス | 内容 |
|------|------|
| `backend/` | FastAPI。REST API と抽選エンジン |
| `backend/src/api/` | エンドポイント。受け取って service を呼ぶだけ |
| `backend/src/services/` | 業務ルール（権限・状態遷移・409 の判定など） |
| `backend/src/repositories/` | SQL（SQLAlchemy の select / insert） |
| `backend/src/domain/lottery.py` | 抽選エンジン。DB にも API にも依存しない純粋な関数 |
| `backend/src/db/` | モデル定義・セッション・初期データ |
| `backend/migrations/` | Alembic マイグレーション（本番の起動時に自動適用） |
| `backend/tests/` | pytest。API 結合テストとエンジンの単体テスト |
| `backend/scripts/sim/` | 抽選エンジンの大量シミュレーション・ファジング |
| `backend/scripts/admin/` | 管理者が DB で実行する SQL（新規登録者の承認 `approve_users.sql`） |
| `frontend/` | Next.js。メンバー画面と代表用の管理画面 |
| `frontend/src/app/(member)/` | メンバー画面（投票・結果・参加表） |
| `frontend/src/app/(admin)/admin/` | 代表画面（日程・抽選・結果調整と公開・メンバー管理） |
| `frontend/src/app/(auth)/` | ログイン方法の選択（`/login`）・LINE ログイン（`/line`）・Apple での登録 |
| `frontend/src/app/api/` | BFF。Cookie の JWT を API に中継する。LINE・Apple のログインもここで受ける |
| `mobile/` | iOS アプリ（Capacitor）。本番の Web 画面を表示する |
| `mobile/plugins/line-login/` | iOS アプリ内で LINE アプリ経由のログインを行う自作プラグイン（LINE SDK for iOS） |
| `frontend/src/types/api.ts` | API レスポンスの型。backend の schemas と対応 |
| `specification/` | MkDocs の設計書サイト（要件・API・DB・画面・インフラ） |
| `manual.html` | 利用者向け説明書（GitHub Pages のトップ） |
| `CLAUDE.md` | 開発時の進め方・コマンド実行ルール |

## 月次の流れ

1. 代表が月の練習日程（日付・時刻・場所・定員）と投票期間を作る
2. メンバーが参加したい日に投票する（期間内は何度でも変更可）
3. 締切後、代表が日ごと・学年ごとの参加人数を確認・調整して抽選を実行する
4. 代表が結果を確認し、必要なら手で入れ替える（公開前は即時、公開後は「再公開」でまとめて反映）
5. 公開するとメンバーの画面に結果と参加表が出る

## 抽選の考え方

`backend/src/domain/lottery.py` に集約している。シードを固定すれば同じ結果が再現できる。

- 男女は完全に別の抽選単位。学年（1〜3 年）も互いに独立して、代表が日ごとに決めた枠の中で抽選する
- マネージャーは定員外で、投票した日すべてに参加する
- 投票者全員にまず月 1 回の参加を保証し、残りの枠は「当選数 ÷ 投票数」が小さい人を優先して配る
- 前月に落選した人は重み `1 + α × 前月落選数` で当たりやすくする（α の既定は 0.5。画面からは変更できず、変える場合は管理者が DB の `lottery_settings` を更新する: D-071）
- 投票者が足りずに余った枠は空席にせず、同学年 → 他学年の順で再配分する

詳細と採用理由は設計書の「抽選アルゴリズム仕様」と Decision Log（D-015, D-027, D-034 など）にある。

## ローカルでの起動

前提: Docker Desktop、Node.js 20 以上。Python は手元に入れず、すべて Docker 経由で動かす。

### バックエンド

```bash
cp backend/.env.example backend/.env       # 初回のみ
docker compose -f backend/docker-compose.yaml up -d --build
docker compose -f backend/docker-compose.yaml exec api alembic upgrade head
docker compose -f backend/docker-compose.yaml exec api python -m src.db.seed --with-dev-reps
```

- API: http://localhost:8010 、Swagger: http://localhost:8010/api/v1/docs
- `--with-dev-reps` は開発用の代表アカウント（line_user_id が `dev_rep_male` / `dev_rep_female`）を作る。本番では付けない
- LINE ログインは LIFF の Endpoint URL が本番のため、ローカルでは最後まで進まない（/line は10秒で打ち切ってエラーを出す）。Apple でサインインも本番の Return URL に戻るため使えない。ローカルでログイン状態にするには JWT を直接発行して Cookie に入れる

```bash
docker compose -f backend/docker-compose.yaml exec api python -c \
  "from src.core.security import create_access_token; print(create_access_token('<users.id>', 'representative', 'male'))"
```

出力されたトークンを、ブラウザの開発者ツール（Application → Cookies → `http://localhost:3000`）で名前 `access_token` の Cookie として追加すると、その代表としてログインした状態になる。

### フロントエンド

```bash
cd frontend
cp .env.example .env.local                  # 初回のみ
npm install
npx next dev                                # http://localhost:3000
```

### 設計書

```bash
docker compose -f specification/docker-compose.yaml up mkdocs-serve   # http://localhost:8000
```

## テスト

```bash
docker compose -f backend/docker-compose.yaml exec api pytest -q
```

テスト用 DB `lottery_test` はモデル定義から自動で作られる。モデルを変更したあとは一度 DROP してから実行する。

```bash
docker compose -f backend/docker-compose.yaml exec postgres psql -U postgres -c "DROP DATABASE IF EXISTS lottery_test"
```

抽選エンジン単体の大量試行は `backend/scripts/sim/` にある（`lottery_sim.py` は本番から SELECT で吸い出したデータを入力に同じエンジンを回して結果を確かめるもの、`fuzz.py` はランダム入力で最低 1 回保証と定員充足が破れないかを検証するもの）。どちらも DB には書き込まない。

### 手動テスト（月次運用の通し確認）

空の DB から、代表とメンバーの両方の立場で「日程作成 → 投票 → 抽選 → 調整 → 公開 → 結果確認」を一通り確認する手順。前提として、「ローカルでの起動」の手順でバックエンドとフロントエンドが動いていること。

#### 1. DB を初期状態に戻す

```bash
docker compose -f backend/docker-compose.yaml exec -T postgres psql -U postgres -d lottery_db -c \
"TRUNCATE assignments, monthly_member_results, lottery_executions, votes, practices, practice_months, users, lottery_settings CASCADE;"
docker compose -f backend/docker-compose.yaml exec -T api python -m src.db.seed --with-dev-reps
```

実行後に残るのは、開発用の代表2人（`dev_rep_male` / `dev_rep_female`）と抽選設定だけになる。

#### 2. テスト用メンバーを作る

メンバー登録は LINE 経由でしか行えないため、ローカルでは SQL で直接作る。抽選の挙動を見るため、定員より多い人数を学年を分けて作る。

```bash
docker compose -f backend/docker-compose.yaml exec -T postgres psql -U postgres -d lottery_db -c "
INSERT INTO users (id, line_user_id, name, grade, gender, is_manager, is_observer, role, is_deleted) VALUES
 ('usr_test_m1', 'test-m1', 'テスト1年A', 1, 'male', false, false, 'member', false),
 ('usr_test_m2', 'test-m2', 'テスト1年B', 1, 'male', false, false, 'member', false),
 ('usr_test_m3', 'test-m3', 'テスト2年A', 2, 'male', false, false, 'member', false),
 ('usr_test_m4', 'test-m4', 'テスト2年B', 2, 'male', false, false, 'member', false),
 ('usr_test_m5', 'test-m5', 'テスト3年A', 3, 'male', false, false, 'member', false),
 ('usr_test_m6', 'test-m6', 'テストMG', 2, 'male', true, false, 'member', false);"
```

#### 3. 2つの立場でログインする

ログインは Cookie の `access_token` で決まる（「ローカルでの起動」の JWT 発行手順を参照）。通常ウィンドウを代表用、シークレットウィンドウをメンバー用にすると、両方を並べて確認できる。

- 代表: `dev_rep_male` の `users.id` で、role を `representative` にしてトークンを発行する
- メンバー: `usr_test_m1` などで、role を `member` にしてトークンを発行する。メンバーを切り替えるときは Cookie を差し替える

```bash
docker compose -f backend/docker-compose.yaml exec api python -c \
  "from src.core.security import create_access_token; print(create_access_token('usr_test_m1', 'member', 'male'))"
```

#### 4. 確認項目

【代表】日程を作る（/admin/schedule）
- [ ] 月と練習日を作成できる。投票開始は今より前、締切は今より後にする
- [ ] 定員を小さめ（例: 各日3人）にしておくと、抽選で落選する人が出る状態を作れる

【メンバー】投票する（/）
- [ ] 作成した練習日が表示され、参加したい日を選んで投票できる
- [ ] 投票期間中は何度でも変更できる
- [ ] 複数のメンバーで投票する。手作業が面倒な場合は、全メンバーにランダムに投票させるスクリプトを使う

```bash
docker compose -f backend/docker-compose.yaml run --rm api \
  python -m scripts.dev.import_votes_random <YYYY-MM> male
```

【代表】締め切って抽選する（/admin/schedule → /admin/lottery）
- [ ] 締切を今より前に変更すると、抽選できる状態になる
- [ ] 日ごと・学年ごとの投票数と枠が表示され、枠を調整できる
- [ ] 抽選を実行できる。再実行するときは確認が出る

【代表】結果を確認・調整して公開する（/admin/results）
- [ ] 公開前であることが表示されている
- [ ] 参加者の追加と削除ができる。定員を超えると警告が出る
- [ ] 公開すると、公開済みの表示に変わる
- [ ] 公開後に調整した内容は、再公開するまでメンバーには反映されない

【メンバー】結果を確認する（/）
- [ ] 公開前は結果が表示されない
- [ ] 公開後に再読み込みすると、自分の参加日と参加表が表示される
- [ ] 全員が月1回以上参加できていること（最低1回保証）。マネージャーは投票した日すべてに入っている

権限と性別スコープ
- [ ] メンバーのトークンで /admin を開いても、管理画面には入れない
- [ ] 代表は管理画面上部の「男子を管理／女子を管理」で対象を切り替えられ、選んだ性別の日程・結果だけが表示される（D-068）

【追加機能】
- [ ] 承認待ち: `UPDATE users SET is_approved = false WHERE id = 'usr_test_m2';` のあと、そのメンバーでは投票画面が選択できず「管理者の承認待ちです」が出る。代表の抽選・メンバー管理の一覧にも出ない
- [ ] 退会: メンバーのホームの「アカウント」から退会でき、以後そのトークンでは入れない
- [ ] メンバー管理（/admin/members）: 代表権限の付与は2年生だけが並び、削除は学年を選ぶとその学年だけが並ぶ。名前で検索できる
- [ ] 表の絞り込み: メンバーの参加表は「参加日がない人を隠す」、代表の結果画面は「投票がない人を隠す」で行が減る

#### うまくいかないとき

- 画面が古い・崩れる: ハードリロード（Cmd+Shift+R）
- ログイン状態にならない: Cookie の名前が `access_token` か、ドメインが `localhost:3000` か、トークンの期限が切れていないかを確認する
- 抽選できない: 投票締切がまだ未来になっていないか確認する
- コンテナが落ちた: `docker ps` で状態を見てから、`docker compose -f backend/docker-compose.yaml up -d`

## 設計書と設計判断

`specification/docs/` が仕様の正本で、要件定義書 → API 設計書 / DB 設計書 / 画面設計書 の順に派生している。各文書の frontmatter にハッシュを持ち、`specification/scripts/sync_checker.py check` で派生元との整合性を確認する。

仕様を決めた・変えたときは、要件定義書末尾の **Decision Log（D-001〜）** に「決定」と「背景」を必ず残している。コードのコメントに `D-044` のような番号が出てきたら、この Log を引くと経緯が分かる。

## 運用

### 新規登録者の承認（D-077）

LINE・Apple で新しく登録した人と、退会後に再登録した人は承認待ちになり、練習日程の閲覧だけができる。承認の画面はなく、管理者が Supabase の SQL Editor で `backend/scripts/admin/approve_users.sql` を実行する（冒頭の SELECT で承認待ちを確認し、DO ブロックのユーザーIDを書き換えて実行）。存在しない・退会済み・承認済みの ID が混ざると何も更新せずに止まる。LINE と Apple は別アカウントになるため、同じ名前の二重登録がないかもここで確認する。

### メンバー管理（D-080）

代表権限の付与（2年生のみ表示）とメンバーの削除（論理削除。学年・名前で絞り込み）は、管理ホームの「メンバー管理」から行う。本人も「アカウント」画面から退会できる（D-076）。最後の代表は退会できない。

## iOS アプリ（D-075 / D-079）

`mobile/` は本番の Web 画面（Vercel）を表示する Capacitor のアプリで、画面のビルド成果物は同梱しない。Web の変更は Vercel へのデプロイだけでアプリにも反映される。アプリ内の LINE ログインは、自作プラグイン（`mobile/plugins/line-login`）が LINE SDK で LINE アプリを開いて行う。

```bash
cd mobile
npm install
npm run sync      # capacitor.config.ts やプラグインを変えたとき
npm run open      # Xcode で開き、Team を選んで実機で実行（シミュレーターには LINE アプリが入らない）
```

- Bundle ID は `com.ryoyamaruyama.lottery-system`。LINE Developers の LINE ログインのチャネルにも同じ Bundle ID を登録しておく
- Capacitor はハイフン入りの App ID を `cap add ios` の時だけ拒否する。iOS プロジェクトを作り直す場合は D-075 の手順に従う

## デプロイ

- `main` への push で Vercel（frontend）が自動デプロイされる。バックエンドは `backend/` で `fly deploy --ha=false` を実行してデプロイする（push では動かない）。起動時に `alembic upgrade head` を実行するので、マイグレーションはデプロイで本番に反映される (D-093)
- `manual.html` と `specification/docs/` の変更は GitHub Actions（`.github/workflows/pages.yml`）で GitHub Pages に公開される
- 環境変数は `backend/.env.example` と `frontend/.env.example` を参照。本番の値はそれぞれのホスティング側に設定してあり、リポジトリには含めない
- Apple でサインインを有効にするには、Vercel に `APPLE_CLIENT_ID`（Services ID）と `APPLE_REDIRECT_URI`（`https://<本番ドメイン>/api/auth/apple/callback`）、バックエンド（`fly secrets set`）に `APPLE_CLIENT_IDS` を設定する。未設定の間はボタンを押すと「利用できません」と表示する（D-078）
- 通知（D-086）を送るには、バックエンド（`fly secrets set`）に `APNS_KEY_ID`・`APNS_TEAM_ID`・`APNS_PRIVATE_KEY`（APNs の .p8 の中身）、`VAPID_PUBLIC_KEY`・`VAPID_PRIVATE_KEY`、`CRON_SECRET` を設定する。受付開始・締切当日の通知は、Fly.io の定期実行の Machine（`notify-cron`）が1時間ごとに送る（作り方はインフラ設計書 7章: D-094）。`.github/workflows/notifications.yml` は手動で動かす予備で、Actions の Secrets に `NOTIFICATIONS_API_URL`（バックエンドの URL）と `CRON_SECRET`（同じ値）を登録して使う。未設定の送り先には送らない

## レビューするときの読む順番

1. `backend/src/db/models.py` — テーブルの形。設計書の ER 図と対応
2. `backend/src/api/deps.py` と `core/errors.py` — 認証・権限・エラー変換の共通部品
3. `backend/src/api/practice_months.py` の投票エンドポイント → `services/vote_service.py` → `repositories/vote_repository.py` — 層構造の最小例
4. `backend/src/domain/lottery.py` と `tests/test_lottery_engine.py` — 本体
5. `backend/src/services/lottery_service.py` — 抽選実行・手動調整・公開（publish_state による保留）
6. `frontend/src/types/api.ts` → `app/(member)/page.tsx` → `app/(admin)/admin/results/page.tsx`

