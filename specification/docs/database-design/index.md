---
hide:
- navigation
doc_type: database-design
version: 1.16.0
last_updated: '2026-12-30'
depends_on:
- requirements/index.md
derived_by:
- api-design/index.md
sync_hash: 71205f119ca8
dependency_hashes:
  requirements/index.md: 3982d450ca5e
---

# DB設計書 — サークル練習参加抽選システム

## 1. 概要

PostgreSQL + SQLAlchemy (ORM) を使用する。設計方針:

- 主キーは `id` (varchar、テーブル別プレフィックス付き ULID。例: `usr_01H...`)
- 全テーブルに `created_at` / `updated_at` を付与（どちらも DB の DEFAULT は `now()`。`updated_at` の更新は SQLAlchemy の onupdate で行い、DB のトリガーは使わない）
- 論理削除は `is_deleted` (boolean)
- JSON型は `jsonb`
- 外部キーに ON DELETE の指定はない（既定の NO ACTION）。行は論理削除するため、物理削除は想定しない。例外は操作の記録 `api_request_logs` で、`is_deleted` を持たず、90日を過ぎた行を物理削除する
- 「月 × 性別」を抽選運用の単位とし、`practice_months` が投票期間・公開状態を持つ。学年ごとの参加人数枠は練習日ごとに `practices` が持つ (D-015)。月単位の枠比率 `grade2_ratio` は D-048 で削除した
- テーブル定義の「DEFAULT」は、特記がない限り SQLAlchemy モデル側の既定値（アプリから INSERT したときに入る値）であり、DB の列定義には DEFAULT が付いていない。DB 側にも DEFAULT があるのは `created_at` / `updated_at`、`users.is_observer`、`users.is_approved`（既定 true）、`practices.is_assignment_locked`、`assignments.publish_state` だけである（いずれも後から列を追加したマイグレーションで server_default を付けたもの）
- 値の範囲は CHECK 制約で縛る。制約名は `ck_<テーブル名>_<列名>` の形（`assigned_via` のみ `ck_assignments_via`）
- 抽選のたびに `lottery_executions` を追加する。再実行では未固定日の割当のみを置換する。固定日の割当は過去の実行に属していても有効であり、参照時に実行の `is_active` で除外しない (D-053)
- 落選救済の入力となる月次集計は `monthly_member_results` に保存する（結果公開時に確定）

## 2. ER図

```mermaid
erDiagram
    users ||--o{ votes : "投票する"
    users ||--o{ assignments : "割当られる"
    users ||--o{ monthly_member_results : "月次実績"
    users ||--o{ lottery_executions : "実行する"
    practice_months ||--o{ practices : "含む"
    practice_months ||--o{ lottery_executions : "抽選される"
    practice_months ||--o{ monthly_member_results : "集計される"
    practices ||--o{ votes : "投票対象"
    practices ||--o{ assignments : "参加割当"
    lottery_executions ||--o{ assignments : "生成する"
    users ||--o{ push_subscriptions : "端末を登録する"
    practice_months ||--o{ notifications : "通知される"
    notifications ||--o{ notification_deliveries : "宛先"
    push_subscriptions ||--o{ notification_deliveries : "送り先"
    users ||--o{ notification_deliveries : "受け取る"
    users |o--o{ api_request_logs : "操作する"
    api_operations ||--o{ api_request_logs : "種類"

    users {
        varchar id PK "usr_"
        varchar line_user_id UK "本人の識別子"
        varchar apple_user_id UK "Apple の識別子"
        varchar name "本名"
        int grade "1-3"
        varchar gender "male / female"
        boolean is_manager
        boolean is_observer "閲覧専用 (D-039)"
        boolean is_approved "管理者の承認 (D-077)"
        varchar role "member / representative"
        boolean is_deleted
        varchar last_open_mode "最後に開いた方法 (D-086)"
        timestamptz last_opened_at
    }
    practice_months {
        varchar id PK "pmn_"
        varchar year_month "YYYY-MM"
        varchar gender
        timestamptz vote_starts_at
        timestamptz vote_ends_at
        varchar status "実装が書き込むのは draft / drawn / published"
        timestamptz published_at
    }
    practices {
        varchar id PK "prc_"
        varchar practice_month_id FK
        date practice_date
        time starts_at
        time ends_at
        varchar location
        int capacity "学年枠合計。未設定NULL"
        jsonb allowed_grades "参加できる学年。NULLは全学年 (D-037)"
        varchar note "備考 (D-041)"
        int quota_grade1 "1年枠"
        int quota_grade2 "2年枠"
        int quota_grade3 "3年枠 合計=定員"
        boolean is_assignment_locked "管理者による確定日の保護 (D-053)"
        boolean is_deleted "練習日の削除（抽選後は警告付き）"
    }
    votes {
        varchar id PK "vot_"
        varchar user_id FK
        varchar practice_id FK
        boolean is_deleted "投票の取消"
    }
    lottery_executions {
        varchar id PK "lot_"
        varchar practice_month_id FK
        varchar executed_by FK
        bigint random_seed
        jsonb settings_snapshot
        boolean is_active
    }
    assignments {
        varchar id PK "asg_"
        varchar practice_id FK
        varchar user_id FK
        varchar lottery_execution_id FK "手動時 NULL"
        varchar assigned_via
        varchar publish_state "pending / published / removing"
        boolean is_deleted "取消・再抽選で破棄"
    }
    monthly_member_results {
        varchar id PK "mmr_"
        varchar practice_month_id FK
        varchar user_id FK
        int votes_count
        int wins_count
        int losses_count "救済係数の入力"
    }
    lottery_settings {
        varchar id PK "set_"
        varchar gender UK
        numeric rescue_alpha "初期値 0.5。画面・APIから変更不可 (D-071)"
    }
    push_subscriptions {
        varchar id PK "psb_"
        varchar user_id FK
        varchar channel "apns / webpush"
        varchar token UK "デバイストークン / endpoint"
        varchar p256dh "Web Push の暗号化用の鍵。apns は NULL"
        varchar auth "Web Push の暗号化用の鍵。apns は NULL"
        varchar platform "ios / android / desktop / other"
        boolean is_deleted "解除・無効"
    }
    notifications {
        varchar id PK "ntf_"
        varchar practice_month_id FK
        varchar kind "vote_started / vote_closing / published / republished"
        timestamptz sent_at
    }
    notification_deliveries {
        varchar id PK "ntd_"
        varchar notification_id FK
        varchar user_id FK
        varchar subscription_id FK
        varchar status "pending / sent / failed / expired"
        int status_code
    }
    api_operations {
        varchar id PK "aop_"
        varchar method "GET / POST など"
        varchar path "ルートの型"
    }
    api_request_logs {
        varchar id PK "arl_"
        varchar user_id FK "ログイン前は NULL"
        varchar operation_id FK
        timestamptz requested_at
        int status
        numeric total_ms
        numeric db_ms
        int db_count
        numeric cpu_ms
        jsonb path_params "パスの中の ID"
    }
```

## 3. テーブル定義

D-064の移行 `c8d4e2a6b913` はcapacityのNULLと0を許可し、未固定・学年枠設定済みの日程だけ合計へ補正する。固定日と枠未設定の既存値は維持する。ローカルはリポジトリルートから `docker compose -f backend/docker-compose.yaml exec api alembic upgrade head` を実行してから新UIを利用する。本番Dockerfileは起動時に `alembic upgrade head` を実行する。NULL・0が存在する状態でのdowngradeは停止するため、任意の仮値へ自動変換はしない。

### users — メンバー

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `usr_` + ULID |
| line_user_id | varchar(50) | NULL 許容, UNIQUE | LINE のユーザーID。本人特定に使う。**最も機微な識別子のため API レスポンスにも画面にも出さない** (D-021 / NFR-002.2) |
| apple_user_id | varchar(255) | NULL 許容, UNIQUE | Apple でサインインのユーザーID（ID トークンの sub）。Apple で登録した人の本人特定に使う。line_user_id と同じく API レスポンスにも画面にも出さない。LINE と Apple は連携せず、各行はどちらか一方を持つ (D-078) |
| name | varchar(100) | NOT NULL | 本名。LINE の表示名はニックネームが多いため別に入力させる (D-021) |
| grade | integer | NOT NULL, CHECK (1〜3) | 学年 |
| gender | varchar(10) | NOT NULL, CHECK (male / female) | 抽選グループの決定に使用 |
| is_manager | boolean | NOT NULL, DEFAULT false | マネージャー区分（定員外・全参加） |
| is_observer | boolean | NOT NULL, DEFAULT false（DB にも DEFAULT あり） | 閲覧専用（開発者・OB・引退者等）。名簿・抽選の対象外で投票不可。公開済み割当がある月は結果・参加表に残す (D-039 / D-070) |
| is_approved | boolean | NOT NULL, DEFAULT true（DB にも DEFAULT あり）。新規登録・再登録はアプリが false を入れる | 管理者の承認。false の間は投票不可で、抽選・名簿・手動割当・結果表の対象外。承認は管理者が DB で true にする (D-077) |
| role | varchar(20) | NOT NULL, DEFAULT 'member', CHECK (member / representative) | member / representative（代表。男女双方の月を管理できる: D-068） |
| is_deleted | boolean | NOT NULL, DEFAULT false | 退会（論理削除）。代表による無効化 (REQ-007.3) と本人の退会 (REQ-007.4) の両方で使う。退会済みの本人が LINE または Apple で再登録すると同じ行を false に戻し、role は member にする (D-076) |
| last_open_mode | varchar(20) | NULL 許容, CHECK (ios_app / standalone / browser / line) | 最後にどの方法で開いたか。iOS アプリ・ホーム画面のアプリ・ブラウザ・LINE アプリ内を区別する。利用状況の集計だけに使う (D-086) |
| last_opened_at | timestamptz | NULL 許容 | last_open_mode を記録した日時 (D-086) |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(gender, grade)`, `(role)` ／ 一意制約: `line_user_id`, `apple_user_id`

住所・電話番号・メールアドレス・学部学科・学籍番号は本システムでは保持しない (D-021)。抽選に必要な氏名・学年・性別・マネージャー区分に限定している。メール + パスワード認証の廃止 (D-042) 後に残っていた `email` / `password_hash` / `verification_*` の各列は D-047 で削除した。

### practice_months — 月別抽選単位（月 × 性別）

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `pmn_` + ULID |
| year_month | varchar(7) | NOT NULL | 'YYYY-MM' |
| gender | varchar(10) | NOT NULL, CHECK (male / female) | 男女で独立した抽選単位 (REQ-005.1) |
| vote_starts_at | timestamptz | NOT NULL | 投票受付開始 (REQ-003.3) |
| vote_ends_at | timestamptz | NOT NULL | 投票締切。以降は投票変更不可 |
| status | varchar(20) | NOT NULL, DEFAULT 'draft', CHECK (draft / voting / closed / drawn / published) | 抽選・公開の進行状態。下記参照 |
| published_at | timestamptz | NULL | 結果公開日時 (REQ-006.4)。再抽選で drawn に戻すときは NULL にする |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

一意制約: `(year_month, gender)`

`status` の遷移: 実装が書き込む値は次の3つである。

- `draft`：月の作成時
- `drawn`：抽選の実行時（再抽選を含む）。固定日 (D-053) がある公開済みの月では、固定日の公開を保つため `published` のまま変えない
- `published`：結果の公開・再公開時。同時に `published_at` を記録する

`voting` / `closed` は CHECK 制約とフロントの型では許容しているが、現在の実装は書き込まない。投票を受け付けるかどうかは `status` ではなく、`vote_starts_at` / `vote_ends_at` と現在時刻の比較で判定する（公開済みの月でも固定日がある場合は受付期間中の投票を認める: D-054）。

### practices — 練習日

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `prc_` + ULID |
| practice_month_id | varchar(30) | NOT NULL, FK → practice_months | — |
| practice_date | date | NOT NULL | 練習日 |
| starts_at | time | NOT NULL | 開始時刻 |
| ends_at | time | NOT NULL | 終了時刻 |
| location | varchar(255) | NOT NULL | 練習場所 |
| capacity | integer | NULL許容, CHECK (>= 0) | 未設定はNULL。学年枠保存時に合計を確定（マネージャーを含まない）。日程更新では変更しない (D-064) |
| allowed_grades | jsonb | NULL 許容 | 参加できる学年の配列（例: `[1]` は1年限定）。NULL は全学年 (D-037)。対象外学年の投票は抽選の入力から除外する |
| note | varchar(255) | NULL 許容 | 備考。「練習試合の予定」などの一言をメンバーにも表示する (D-041) |
| quota_grade1 | integer | NULL 許容 | 1年の参加人数枠。抽選前に代表が設定 (REQ-005.3 / D-015) |
| quota_grade2 | integer | NULL 許容 | 2年の参加人数枠 |
| quota_grade3 | integer | NULL 許容 | 3年の参加人数枠。3学年の合計が実際の参加上限で、保存時に capacity へ反映する (D-064)。未固定日で NULL がある、または capacity と合計が一致しない場合は抽選不可（409）。0 以上の検証は API で行い、DB の CHECK はない |
| is_assignment_locked | boolean | NOT NULL, DEFAULT false（DB にも DEFAULT あり） | 管理者がSQLで設定。固定日の投票・当選は残りの日程の抽選入力から除外し、割当と公開状態を保護 (D-053)。APIから設定不可 |
| is_deleted | boolean | NOT NULL, DEFAULT false | 抽選後の削除は警告付き (REQ-003.4) |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(practice_month_id, practice_date)`

### votes — 投票

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `vot_` + ULID |
| user_id | varchar(30) | NOT NULL, FK → users | — |
| practice_id | varchar(30) | NOT NULL, FK → practices | — |
| is_deleted | boolean | NOT NULL, DEFAULT false | 投票の取消（締切前のみ: REQ-004.3） |
| created_at / updated_at | timestamptz | NOT NULL | — |

一意制約: `(user_id, practice_id)` ／ インデックス: `(practice_id)`

投票の保存は月内の全置換である（`PUT /votes/me`）。取り消した日は行を消さずに `is_deleted = true` にし、同じ日に投票し直したときは同じ行を `false` に戻して再利用する。一意制約が `is_deleted` を含まない (user_id, practice_id) の組にかかっているため、新しい行は作れない。

### lottery_executions — 抽選実行履歴 (REQ-005.11)

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `lot_` + ULID |
| practice_month_id | varchar(30) | NOT NULL, FK → practice_months | — |
| executed_by | varchar(30) | NOT NULL, FK → users | 実行した代表 |
| random_seed | bigint | NOT NULL | 同一シードで結果を再現可能 |
| settings_snapshot | jsonb | NOT NULL | 実行時のスナップショット。下記の4つのキーを持つ |
| is_active | boolean | NOT NULL, DEFAULT true | 再実行時 (REQ-005.12) は旧実行を false にする |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(practice_month_id, is_active)`

`settings_snapshot` のキー:

- `rescue_alpha`：実行時の落選救済係数 α
- `warnings`：抽選エンジンが出した警告（空席、保証失敗、内部検証）の文字列の配列。実行履歴の API はここから警告を返す
- `quotas`：抽選対象にした練習日ごとの学年別枠。`{practice_id: {"3": 3年枠, "2": 2年枠, "1": 1年枠}}` (D-015)
- `locked_practice_ids`：抽選から除外した固定日の ID の配列 (D-053)

### assignments — 参加割当（抽選結果）

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `asg_` + ULID |
| practice_id | varchar(30) | NOT NULL, FK → practices | — |
| user_id | varchar(30) | NOT NULL, FK → users | — |
| lottery_execution_id | varchar(30) | NULL, FK → lottery_executions | 代表の手動調整 (REQ-006.3) 時は NULL |
| assigned_via | varchar(20) | NOT NULL, CHECK (manager / grade3 / guaranteed / distribution / overflow / manual) | 割当の由来。下記参照 |
| publish_state | varchar(20) | NOT NULL, DEFAULT 'pending'（DB にも DEFAULT あり）, CHECK (pending / published / removing) | pending (追加予定) / published (公開済み) / removing (削除予定)。公開後の微調整を再公開まで保留する (D-044) |
| is_deleted | boolean | NOT NULL, DEFAULT false | 微調整での取消、公開時の removing の確定、再抽選時の前回結果（未固定日の手動調整分を含む）の破棄に使用 |
| created_at / updated_at | timestamptz | NOT NULL | — |

一意制約: `(practice_id, user_id)`（is_deleted = false の行に対する部分一意インデックス `uq_assignments_practice_user_active`）／ インデックス: `(user_id)`

`assigned_via` はアルゴリズムのどの Phase で割当られたかを記録する（公平性の事後検証用）。Phase の番号は抽選エンジン（`backend/src/domain/lottery.py`）の区分に合わせている:

| 値 | 由来 |
|----|------|
| manager | Phase 0: マネージャー（定員外。投票した日すべて） |
| grade3 | D-015 以前の「3年生全通し」。現在の抽選エンジンは出力しない。過去データのために CHECK 制約の許容値として残している |
| guaranteed | Phase 1: 最低1回保証の1席目（1-a 自学年の枠内、1-b 他学年の余り枠も使用） |
| distribution | Phase 1-c: 前月不遇者の2席目 (D-035)、Phase 2: 学年内の残枠配分、Phase 3-a: 同学年での余り枠の充当 |
| overflow | Phase 3-b: 学年をまたいだ余り枠の再配分 (D-027) |
| manual | 代表の手動微調整。`lottery_execution_id` は NULL |

### monthly_member_results — 月次メンバー実績（落選救済の入力: REQ-005.9）

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `mmr_` + ULID |
| practice_month_id | varchar(30) | NOT NULL, FK → practice_months | — |
| user_id | varchar(30) | NOT NULL, FK → users | — |
| votes_count | integer | NOT NULL | その月の投票数 |
| wins_count | integer | NOT NULL | 当選数 |
| losses_count | integer | NOT NULL | 落選数（votes_count − wins_count）。翌月の救済係数 1 + α × losses_count に使用 |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

一意制約: `(practice_month_id, user_id)`。結果の公開・再公開のたびに計算し直して上書き保存する（既存行は更新し、`is_deleted` を false に戻す）。

- 対象は、その月に1日以上投票したマネージャー以外のメンバー
- `votes_count` は月内の全練習日（固定日を含む: D-053）への有効な投票数、`wins_count` は公開時点で有効な割当の数
- 翌月の抽選では、前月の `votes_count` と `losses_count` を読み、2席目の確保 (D-035)、合算当選率による並び順 (D-034)、重み `1 + α × losses_count` に使う

### lottery_settings — 抽選設定 (NFR-004.1)

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `set_` + ULID |
| gender | varchar(10) | NOT NULL, UNIQUE, CHECK (male / female) | 性別グループごとに独立した設定 |
| rescue_alpha | numeric(3,2) | NOT NULL, DEFAULT 0.5 | 落選救済係数 α (D-032) |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

行はシードスクリプトが男女2行を作る。抽選の実行時に該当する性別の行がなければ、その場で `rescue_alpha = 0.5` の行を作る。`rescue_alpha` を画面や API から変更する手段はなく (D-071)、変えるときは管理者が DB を直接更新する。

### push_subscriptions — 通知の送り先の端末 (D-086)

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `psb_` + ULID |
| user_id | varchar(30) | NOT NULL, FK → users | 端末を登録した人。同じ端末を別の人が登録し直すと付け替える |
| channel | varchar(10) | NOT NULL, CHECK (apns / webpush) | apns は iOS アプリ、webpush はブラウザ |
| token | varchar(1024) | NOT NULL, UNIQUE | apns はデバイストークン、webpush は購読の endpoint URL |
| p256dh / auth | varchar(255) | NULL 許容 | Web Push の本文を暗号化する鍵（ブラウザが発行する公開情報）。apns では NULL |
| platform | varchar(10) | NOT NULL, CHECK (ios / android / desktop / other) | 端末の種類。集計用 |
| is_deleted | boolean | NOT NULL, DEFAULT false | 通知を止めた・ログアウトした、または配信サーバーが無効と返した端末 |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(user_id)` ／ 一意制約: `token`

### notifications — 送った通知 (D-086)

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `ntf_` + ULID |
| practice_month_id | varchar(30) | NOT NULL, FK → practice_months | どの月の通知か |
| kind | varchar(20) | NOT NULL, CHECK (vote_started / vote_closing / published / republished) | 受付開始・締切当日・結果公開・結果更新 |
| sent_at | timestamptz | NOT NULL | 送った日時 |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

部分一意インデックス: `(practice_month_id, kind) WHERE kind IN ('vote_started', 'vote_closing')`。定期実行が重なっても受付開始と締切当日は月ごとに1回だけにする。結果公開は再抽選のあとにもう一度送るため、結果更新は変更のたびに送るため、一意にしない。

### notification_deliveries — 通知の宛先 (D-086)

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `ntd_` + ULID |
| notification_id | varchar(30) | NOT NULL, FK → notifications | どの通知か |
| user_id | varchar(30) | NOT NULL, FK → users | 誰宛か |
| subscription_id | varchar(30) | NOT NULL, FK → push_subscriptions | どの端末か |
| status | varchar(10) | NOT NULL, DEFAULT 'pending', CHECK (pending / sent / failed / expired) | pending は送信待ち。sent は配信サーバー (APNs / ブラウザの配信サーバー) が受け付けた。本人が見たかどうかは記録しない |
| status_code | integer | NULL 許容 | 配信サーバーの応答（200、201、410 など） |
| is_deleted | boolean | NOT NULL, DEFAULT false | — |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(notification_id)`, `(status)`

利用状況は SQL で集計する。通知を受け取っている人数は push_subscriptions の有効な行の user_id を重複なく数える。ある通知が届いた人数は notification_deliveries の status = 'sent' の user_id を重複なく数える。開いた方法の内訳は users.last_open_mode で数える。

### api_operations — API の操作の一覧

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `aop_` + ULID |
| method | varchar(10) | NOT NULL | GET / POST / PUT / DELETE |
| path | varchar(255) | NOT NULL | ルートの型（例: `/practice-months/{pm_id}/results`）。実際の ID は入れない |
| created_at / updated_at | timestamptz | NOT NULL | — |

一意制約: `(method, path)`。初めて呼ばれた操作を記録するときに行を足す（ON CONFLICT DO NOTHING）。操作の記録が長いパスを毎行持たないように分けている。

### api_request_logs — 操作の記録

| カラム | 型 | 制約 | 説明 |
|--------|----|------|------|
| id | varchar(30) | PK | `arl_` + ULID |
| user_id | varchar(30) | NULL 許容, FK → users | 操作した人。ログイン前の操作（ログイン・登録など）は NULL。名前や学年は持たず、表示するときに users から引く |
| operation_id | varchar(30) | NOT NULL, FK → api_operations | どの操作か |
| requested_at | timestamptz | NOT NULL | 受け付けた日時 |
| status | integer | NOT NULL | 応答の状態コード |
| total_ms | numeric(9,1) | NOT NULL | 受け付けてから応答するまでの時間 (ms) |
| db_ms | numeric(9,1) | NOT NULL | そのうち DB を待った時間 (ms) |
| db_count | integer | NOT NULL | DB への問い合わせの回数 |
| cpu_ms | numeric(9,1) | NOT NULL | サーバーの CPU 時間 (ms)。プロセス全体の差分なので、同時に処理した操作の分が少し混ざる |
| path_params | jsonb | NULL 許容 | パスの中の ID（例: `{"pm_id": "pmn_..."}`）。代表が見る画面では、どの月・どの練習日・どの人かに置き換えて出し、ID そのものは返さない。ID のない API は NULL |
| created_at / updated_at | timestamptz | NOT NULL | — |

インデックス: `(requested_at)`, `(user_id, requested_at)`

- 1回の API の呼び出しが1行。IP アドレス・端末の情報・トークン・リクエストの中身は保存しない。死活確認 (`/health`)・HEAD・OPTIONS と、どの API にも当たらないアクセスは記録しない
- 書き込みはレスポンスを返した後に、バックエンドのスレッドが10秒ごとにまとめて行う（`backend/src/core/perf.py`）
- 環境変数 `PERF_EXCLUDE_USER_IDS`（users.id のカンマ区切り）に入れた利用者の操作は保存しない。この利用者は、利用状況の画面の人数・投票・名前などすべての数字からも除く（開発者自身）
- 90日を過ぎた行は、書き込みのついでに1時間に1回物理削除する。`is_deleted` は持たない
- 代表だけが読める。読むときは、見ている代表自身の操作を除く

## 4. DBML スキーマ

[schema.dbml](schema.dbml) を参照。

## 5. マイグレーション方針

- Alembic を使用する。モデルの正本は `backend/src/db/models.py` の SQLAlchemy モデルで、本書と DBML はそれに合わせる。backend 系 skills（Drizzle 前提）は使わない (D-010)
- マイグレーションファイルは `backend/migrations/versions/` に置き、自動生成した場合も必ず内容をレビューする
- 適用: ローカルは `docker compose -f backend/docker-compose.yaml exec api alembic upgrade head`。本番 (Fly.io) は起動時に Dockerfile の CMD が `alembic upgrade head` を実行する
- 初期データは `python -m src.db.seed` で投入する。常に作るのは `lottery_settings` の男女2行だけで、開発用の代表アカウント（`dev_rep_male` / `dev_rep_female`）は `--with-dev-reps` を付けたときだけ作る。本番では代表アカウントを作らない (D-040)
- 破壊的変更（カラム削除・型変更）は expand → migrate → contract の3段階で行う

## 6. 要件トレーサビリティ

| 要件 | 対応するテーブル / カラム |
|------|--------------------------|
| REQ-001 (認証) | users.line_user_id, users.apple_user_id (REQ-001.8) |
| REQ-002 (プロフィール) | users.name, grade, gender, is_manager（住所などは保持しない: D-021） |
| REQ-003 (練習日程管理) | practice_months (vote_starts_at, vote_ends_at), practices (practice_date, starts_at, ends_at, location, allowed_grades, note) |
| REQ-003.2 (定員の確定: D-064) | practices.capacity（学年枠保存時に quota_grade1〜3 の合計を保存） |
| REQ-004 (投票) | votes, practice_months.vote_starts_at / vote_ends_at（受付期間の判定） |
| REQ-005.1 (男女独立) | practice_months.gender, lottery_settings.gender |
| REQ-005.2 (マネージャー定員外) | users.is_manager, assignments.assigned_via = 'manager' |
| REQ-005.3 (学年別の参加人数: D-015) | practices.quota_grade1〜3, practices.capacity, lottery_executions.settings_snapshot.quotas |
| REQ-005.4 (学年ごとの独立抽選) | users.grade, practices.quota_grade1〜3, assignments.assigned_via = 'overflow'（余りを他学年へ: D-027） |
| REQ-005.5 (学年別の投票状況) | votes, users.grade, practices.quota_grade1〜3 |
| REQ-005.6〜8 (保証・比例・平準化) | assignments.assigned_via (guaranteed / distribution) |
| REQ-005.9 (落選救済) | monthly_member_results (votes_count, losses_count), lottery_settings.rescue_alpha |
| REQ-005.10 (余剰枠流し込み) | assignments.assigned_via = 'overflow' |
| REQ-005.11 (実行履歴・再現性) | lottery_executions (executed_by, random_seed, settings_snapshot, created_at) |
| REQ-005.12 (再実行) | lottery_executions.is_active, assignments.is_deleted, practices.is_assignment_locked（固定日の保護: D-053） |
| REQ-006.3 (手動微調整) | assignments.assigned_via = 'manual', lottery_execution_id = NULL, publish_state |
| REQ-006.4 (公開制御) | practice_months.status, published_at, assignments.publish_state (D-044) |
| REQ-007.2 (代表権限) | users.role |
| D-086 (通知) | push_subscriptions, notifications, notification_deliveries, users.last_open_mode / last_opened_at |
| サーバーの負荷の確認（代表） | api_operations, api_request_logs |
| REQ-007.3 (退会・論理削除) | users.is_deleted |
| D-039 (閲覧専用) | users.is_observer |
| REQ-001.7 (新規登録者の承認: D-077) | users.is_approved |
| NFR-004.1 (学年別人数の設定) | practices.quota_grade1〜3（救済係数は画面・APIから変更しない: D-071） |
