// 利用状況の画面で API ごとの解説・画面ごとの比較・設計の改善案を出すための資料。
// 中身は backend/src の Service と Repository を読んで書いたもの。API を足したら、ここにも足す (テストで確かめる)
import type { RouteLoad } from "@/types/api";

export type Who = "メンバー" | "代表" | "ログイン前" | "自動";

/** 規模の目安。ok: このサービスでは心配ない / watch: 大きくなったら見直す / act: 今も気にかける */
export type ScaleLevel = "ok" | "watch" | "act";

export interface ApiDoc {
  title: string;
  who: Who[];
  /** 呼ばれる画面と、そのきっかけ */
  screens: string[];
  what: string;
  reads?: string[];
  writes?: string[];
  /** 効いているインデックス・制約・ロック */
  mechanisms?: string[];
  /** もし〇〇なら〇〇になる。対策は〇〇 */
  risks?: { if: string; then: string; fix: string }[];
  scale: { level: ScaleLevel; text: string };
  /** 改善案 (あれば) */
  idea?: string;
  /** DB への問い合わせの目安 (コードから数えた回数。ログイン確認の1回を含む)。実測があれば実測を使う */
  queries: number;
}

const AUTH = "users（ログイン確認。主キーで1行）";

export const API_DOCS: Record<string, ApiDoc> = {
  // ---------- 認証 ----------
  "POST /auth/line/login": {
    title: "LINE でログイン", who: ["ログイン前"], screens: ["ログイン画面（LINE でログイン）"],
    what: "LINE の ID トークンを LINE に確かめてもらい、登録済みなら JWT を返す。未登録なら初回登録画面へ進ませる",
    reads: ["users を line_user_id で1行"],
    mechanisms: ["line_user_id の一意制約（裏のインデックスで1行をすぐ引ける）"],
    risks: [{ if: "LINE の検証サーバーが遅い・落ちている", then: "ログインが数秒待たされるか失敗する", fix: "タイムアウトを短めにして、失敗時は再試行を促す（今は LINE 側に依存）" }],
    scale: { level: "ok", text: "1人1回の操作で、DB は1行読むだけ。数万人でも問題ない" },
    idea: "直後に GET /users/me も呼んでいる。ログインの応答にプロフィールを入れれば1本で済む",
    queries: 1,
  },
  "POST /auth/line/register": {
    title: "LINE で初回登録", who: ["ログイン前"], screens: ["初回登録画面（送信）"],
    what: "名前・学年・性別を受け取り users に1行足す。退会した本人なら同じ行を現役に戻す",
    reads: ["users を line_user_id で1行"], writes: ["users に INSERT（または退会者の行を戻す）"],
    mechanisms: ["line_user_id の一意制約（二重登録を DB が止める）", "grade・gender の CHECK 制約"],
    risks: [{ if: "送信が2回届く（ボタンの連打・通信の再送）", then: "2行目は一意制約で弾かれ、409 になる", fix: "DB が止めるので対策済み" }],
    scale: { level: "ok", text: "登録は1人1回。規模の影響を受けない" },
    queries: 2,
  },
  "POST /auth/apple/login": {
    title: "Apple でログイン", who: ["ログイン前"], screens: ["ログイン画面（Apple でサインイン）"],
    what: "Apple の ID トークンと nonce を確かめ、登録済みなら JWT を返す。中身は LINE と同じ",
    reads: ["users を apple_user_id で1行"], mechanisms: ["apple_user_id の一意制約"],
    scale: { level: "ok", text: "LINE と同じで、規模の影響を受けない" },
    idea: "LINE と同じく、応答にプロフィールを入れれば直後の GET /users/me が要らない",
    queries: 1,
  },
  "POST /auth/apple/register": {
    title: "Apple で初回登録", who: ["ログイン前"], screens: ["初回登録画面（送信）"],
    what: "Apple での初回登録。項目と動きは LINE と同じ",
    reads: ["users を apple_user_id で1行"], writes: ["users に INSERT"],
    mechanisms: ["apple_user_id の一意制約"],
    scale: { level: "ok", text: "登録は1人1回。規模の影響を受けない" },
    queries: 2,
  },

  // ---------- 自分・名簿 ----------
  "GET /users/me": {
    title: "自分のプロフィール取得", who: ["メンバー", "代表"],
    screens: ["どの画面でも（ページを開くたびのログイン確認）", "ホームの読み込み", "ログインの直後"],
    what: "ログイン確認で読んだ自分の行をそのまま返す。追加の DB 読み込みはない",
    reads: [AUTH],
    mechanisms: ["主キーのインデックス"],
    scale: { level: "ok", text: "一番多く呼ばれるが、1回は主キーで1行読むだけで1ms もかからない" },
    idea: "呼ばれる回数が最も多い API。負荷が問題になったら、ログイン確認の結果を数十秒だけ覚えておく手があるが、代表を外した直後も古い権限が通るので今は採らない",
    queries: 1,
  },
  "GET /users": {
    title: "名簿の取得", who: ["代表"], screens: ["メンバー管理画面を開いたとき", "結果画面（追加する人の候補）"],
    what: "現役・承認済みのメンバーを、性別→学年→名前の順に返す。件数も数える",
    reads: [AUTH, "users を条件で絞って並べる", "同じ条件で件数を数える"],
    mechanisms: ["ix_users_gender_grade（性別・学年で絞る）"],
    risks: [{ if: "名前の部分一致（ILIKE '%田%'）で探す", then: "先頭が % なので普通のインデックスが使えず、全員を読む", fix: "数千人になったら pg_trgm（文字の断片のインデックス）を入れる" }],
    scale: { level: "ok", text: "今は数十人。全員を読んでも一瞬で、数千人までは今のままでよい" },
    queries: 3,
  },
  "PUT /users/{user_id}/role": {
    title: "代表にする・メンバーに戻す", who: ["代表"], screens: ["メンバー管理画面の「代表にする」"],
    what: "相手の role を書き換える。画面は「代表にする」だけを送り、「メンバーに戻す」は使っていない",
    reads: [AUTH, "users を主キーで1行"], writes: ["users.role を UPDATE"],
    mechanisms: ["role の CHECK 制約"],
    scale: { level: "ok", text: "めったに使わない操作で、規模の影響を受けない" },
    queries: 3,
  },
  "DELETE /users/me": {
    title: "退会", who: ["メンバー", "代表"], screens: ["アカウント画面の退会"],
    what: "自分の行を論理削除する。代表なら、ほかに代表が残るかを確かめてから",
    reads: [AUTH, "代表の行をロックして数える（本人が代表のとき）"], writes: ["users.is_deleted = true"],
    mechanisms: ["行ロック（代表が同時に退会して0人になるのを防ぐ）", "論理削除（過去の参加記録を壊さない）"],
    scale: { level: "ok", text: "めったに使わない操作" },
    queries: 3,
  },
  "DELETE /users/{user_id}": {
    title: "メンバーを外す", who: ["代表"], screens: ["メンバー管理画面の削除"],
    what: "代表が相手の行を論理削除する",
    reads: [AUTH, "users を主キーで1行"], writes: ["users.is_deleted = true"],
    scale: { level: "ok", text: "めったに使わない操作" },
    queries: 3,
  },

  // ---------- 日程 ----------
  "POST /practice-months/batch": {
    title: "月の作成（男女まとめて）", who: ["代表"], screens: ["日程画面の「新しい月」"],
    what: "性別ごとに月を作り、一緒に送られた練習日も足す。全部成功したときだけ確定する",
    reads: [AUTH, "同じ年月の月をロック"], writes: ["practice_months に INSERT（男女で最大2行）", "practices に INSERT"],
    mechanisms: ["(year_month, gender) の一意制約（同時に作っても2つ目は 409）", "1つのトランザクション（男子だけできる、を残さない）"],
    scale: { level: "ok", text: "月に1〜2回の操作" },
    queries: 6,
  },
  "GET /practice-months": {
    title: "月の一覧", who: ["メンバー", "代表"], screens: ["ホームの読み込み（最初に呼ぶ）", "代表の各画面の月の選択"],
    what: "指定した性別の月を新しい順に返す。練習日は含まない",
    reads: [AUTH, "practice_months を性別で絞って新しい順"],
    scale: { level: "ok", text: "月は年に24行しか増えない。何年使っても小さい" },
    idea: "日程画面は男子・女子で2回呼んでいる。性別を省いたら両方返す形にすれば1回で済む",
    queries: 2,
  },
  "GET /practice-months/{pm_id}": {
    title: "月の詳細（練習日と投票数）", who: ["メンバー", "代表"], screens: ["ホームの読み込み", "日程画面", "結果画面", "代表トップ"],
    what: "月1行・その月の練習日・日ごとの投票数を返す",
    reads: [AUTH, "practice_months を主キーで1行", "practices を月で絞って日付順", "votes を練習日ごとに数える"],
    mechanisms: ["ix_practices_month_date（月で絞って日付順がインデックス1本で済む）", "ix_votes_practice（日ごとの投票を数える）"],
    scale: { level: "ok", text: "1か月の投票は多くても数百行。数千人のサークルでも問題ない" },
    queries: 4,
  },
  "PUT /practice-months/{pm_id}": {
    title: "受付期間の変更", who: ["代表"], screens: ["日程画面の受付期間の保存"],
    what: "受付の開始・締切の日時を書き換える",
    reads: [AUTH, "practice_months を主キーで1行"], writes: ["practice_months を UPDATE"],
    risks: [{ if: "締切を縮めた瞬間にメンバーが投票を保存する", then: "締切の判定と保存がずれるおそれ", fix: "対策済み。投票の保存は月の行をロックしてから締切を読み直す" }],
    scale: { level: "ok", text: "月に数回の操作" },
    queries: 3,
  },
  "POST /practices/batch": {
    title: "練習日の追加（男女まとめて）", who: ["代表"], screens: ["日程画面の「練習日を追加」"],
    what: "指定した性別の月に練習日を足す。同じ日があれば更新する",
    reads: [AUTH, "同じ年月の月をロック", "同じ日付の練習日をロック"], writes: ["practices に INSERT か UPDATE"],
    mechanisms: ["行ロック（同じ日を2人が同時に足しても二重にならない）"],
    scale: { level: "ok", text: "月に十数回の操作" },
    queries: 5,
  },
  "GET /practices/suggestions": {
    title: "練習日の入力候補", who: ["代表"], screens: ["日程画面を開いたとき"],
    what: "過去の練習日を場所・時間の組み合わせで数え、多い順に3つ返す",
    reads: [AUTH, "その性別の全期間の practices（数えるのは Python 側）"],
    risks: [{ if: "何年も使って練習日が数千行になる", then: "毎回全期間を読むので少しずつ遅くなる", fix: "直近1年に絞る、または SQL の GROUP BY で数える" }],
    scale: { level: "watch", text: "年に百数十行なので数年は問題ない。5年以上使うなら期間を絞る" },
    queries: 2,
  },
  "GET /practices/{practice_id}/genders": {
    title: "練習日の編集内容の取得", who: ["代表"], screens: ["日程画面で練習日の編集を開いたとき"],
    what: "この練習日が男女どちらに入っているかと、それぞれの版（updated_at）を返す",
    reads: [AUTH, "practices を主キーで1行", "同じ年月の月", "同じ日付の練習日"],
    mechanisms: ["楽観ロックの版として updated_at を渡す"],
    scale: { level: "ok", text: "編集のたびに1回" },
    queries: 5,
  },
  "PUT /practices/{practice_id}/genders": {
    title: "練習日の編集の保存", who: ["代表"], screens: ["日程画面の練習日の保存"],
    what: "練習日の内容と、男女どちらに入れるかを保存する。開いた後に誰かが変えていたら 409",
    reads: [AUTH, "同じ年月の月と同じ日付の練習日をロック", "外す性別の練習日に投票・参加者がいるか（1行だけ探す）"],
    writes: ["practices を UPDATE・INSERT・論理削除"],
    mechanisms: ["楽観ロック（updated_at を比べる）", "行ロック（比べてから書くまでの割り込みを防ぐ）", "ix_votes_practice（投票の有無を LIMIT 1 で探す）"],
    scale: { level: "ok", text: "編集のたびに1回" },
    queries: 8,
  },
  "DELETE /practices/{practice_id}": {
    title: "練習日の削除", who: ["代表"], screens: ["日程画面の削除ボタン"],
    what: "練習日を論理削除する。抽選済みの月なら 409 で確認を求め、force=true で消す",
    reads: [AUTH, "practices を主キーで1行", "その月の有効な抽選があるか"], writes: ["practices.is_deleted = true"],
    mechanisms: ["ix_lottery_executions_month_active（その月の今の抽選を探す）", "論理削除（投票・参加の記録を壊さない）"],
    scale: { level: "ok", text: "めったに使わない操作" },
    queries: 4,
  },

  // ---------- 投票 ----------
  "GET /practice-months/{pm_id}/votes/me": {
    title: "自分の投票の取得", who: ["メンバー"], screens: ["ホームの読み込み（自分の性別の月で受付中のとき）"],
    what: "どの日に投票しているかと、今投票できるかを返す",
    reads: [AUTH, "practice_months を主キーで1行", "その月の practices", "自分の votes"],
    mechanisms: ["(user_id, practice_id) の一意制約の裏のインデックスで、自分の投票をすぐ引ける"],
    scale: { level: "ok", text: "1人分を読むだけ" },
    queries: 4,
  },
  "PUT /practice-months/{pm_id}/votes/me": {
    title: "自分の投票の保存", who: ["メンバー"], screens: ["ホームの投票の保存"],
    what: "選んだ日の一覧を丸ごと受け取り、今の投票と比べて足す・戻す・外す。何度送っても同じ結果（冪等）",
    reads: [AUTH, "practice_months をロックして読み直す", "その月の practices", "自分の votes（取り消した行も）"],
    writes: ["votes を INSERT、または is_deleted を切り替え"],
    mechanisms: ["行ロック（締切の判定と保存をずらさない）", "(user_id, practice_id) の一意制約（1人1日1行。取り消しは行を使い回す）"],
    risks: [{ if: "締切直前に全員が同時に保存する", then: "月の行のロックで1人ずつ順番になる", fix: "1人数ミリ秒なので数百人でも数秒以内。数千人が同時なら、ロックをやめて締切を条件付き UPDATE で判定する" }],
    scale: { level: "ok", text: "数十〜数百人の同時保存なら待ちは一瞬。数千人が同じ秒に押すと待ちが目立つ" },
    queries: 7,
  },

  // ---------- 抽選 ----------
  "GET /practice-months/{pm_id}/vote-summary": {
    title: "日ごと・学年ごとの投票数", who: ["代表"], screens: ["抽選画面を開いたとき"],
    what: "日ごと・学年ごとの投票数と、学年枠のおすすめを返す",
    reads: [AUTH, "月・練習日", "それらの日の votes", "その性別のメンバー", "前月の monthly_member_results"],
    mechanisms: ["ix_votes_practice", "ix_users_gender_grade", "(year_month, gender) の一意制約で前月を1行で引く"],
    scale: { level: "ok", text: "月に数回開く画面" },
    queries: 8,
  },
  "PUT /practice-months/{pm_id}/quotas": {
    title: "学年枠の保存", who: ["代表"], screens: ["抽選画面の枠の保存"],
    what: "日ごとの1〜3年の枠と、その合計の定員を保存する",
    reads: [AUTH, "月の行をロック", "その月の練習日をロック"], writes: ["practices の quota_grade1〜3・capacity を UPDATE"],
    mechanisms: ["行ロック（抽選の実行と同時に走らせない）"],
    scale: { level: "ok", text: "月に数回の操作" },
    queries: 4,
  },
  "POST /practice-months/{pm_id}/lottery": {
    title: "抽選の実行", who: ["代表"], screens: ["抽選画面の「抽選する」"],
    what: "投票と前月の落選数から抽選し、結果を保存する。やり直しは前の結果を論理削除して作り直す",
    reads: [AUTH, "月と練習日をロック", "今の抽選", "lottery_settings", "votes・メンバー・前月の結果"],
    writes: ["lottery_executions（古いものは is_active=false、新しい行を INSERT）", "assignments（古い行を論理削除、新しい行を INSERT）", "practice_months.status = drawn"],
    mechanisms: ["1つのトランザクション（途中で失敗しても前の結果が残る）", "部分一意インデックス assignments (practice_id, user_id) WHERE is_deleted=false（やり直しても衝突しない）", "JSONB のスナップショット（実行時の条件と警告を残す）"],
    risks: [{ if: "参加者が数千人・練習日が数十日になる", then: "当選者を1行ずつ INSERT するので、書き込みの往復が数千回になる", fix: "まとめて INSERT する（微調整の保存はすでにそうしている）" }],
    scale: { level: "watch", text: "今は数十人×十数日で一瞬。数千人規模なら1件ずつの INSERT をまとめる" },
    queries: 14,
  },
  "GET /practice-months/{pm_id}/executions": {
    title: "抽選の実行履歴", who: ["代表"], screens: ["今はどの画面からも呼ばれていない"],
    what: "その月の抽選の実行履歴と警告を返す。警告の ID は名前と練習日に置き換える",
    reads: [AUTH, "月", "lottery_executions", "警告に出る人の名前・練習日"],
    scale: { level: "ok", text: "呼ばれていないので負荷はない" },
    idea: "使っていない API。抽選画面で履歴を見せるなら使い、見せないなら消してもよい",
    queries: 5,
  },

  // ---------- 結果と公開 ----------
  "GET /practice-months/{pm_id}/results/me": {
    title: "自分の結果", who: ["メンバー"], screens: ["ホームの読み込み（自分の性別の月が公開済みのとき）"],
    what: "自分が当たった日を返す",
    reads: [AUTH, "月", "その月の練習日", "公開済みの assignments"],
    mechanisms: ["部分一意インデックス（練習日で参加者を探す）"],
    scale: { level: "ok", text: "1か月分の割当は数百行まで" },
    idea: "参加表（participation）と同じ割当を読み直している。ホームを1本にまとめれば1回で済む",
    queries: 4,
  },
  "GET /practice-months/{pm_id}/participation": {
    title: "練習参加表", who: ["メンバー", "代表"], screens: ["ホームの読み込み（公開済みの月のとき）"],
    what: "誰がどの日に出るかの表を返す。公開前は 404",
    reads: [AUTH, "月", "練習日", "公開済みの assignments", "表に出すメンバー", "votes（投票した人の印）"],
    mechanisms: ["部分一意インデックス", "ix_votes_practice"],
    scale: { level: "ok", text: "表は数十人×十数日。数百人でも問題ない" },
    queries: 6,
  },
  "GET /practice-months/{pm_id}/results": {
    title: "全員の結果（公開前も含む）", who: ["代表"], screens: ["結果画面を開いたとき"],
    what: "公開前も含めた全員の結果、日ごと・人ごとの当選、前月の実績を返す",
    reads: [AUTH, "月", "練習日", "全状態の assignments", "メンバー", "votes", "前月の monthly_member_results"],
    scale: { level: "ok", text: "月に数回開く画面" },
    idea: "結果画面は名簿（GET /users）も別に呼んでいる。人ごとの結果にもう名前・学年が入っているので、候補の条件を揃えれば名簿は要らない",
    queries: 8,
  },
  "PUT /practice-months/{pm_id}/assignments": {
    title: "結果の微調整の保存", who: ["代表"], screens: ["結果画面の保存"],
    what: "入れる・外すの変更をまとめて保存する。開いた後に誰かが変えていたら 409",
    reads: [AUTH, "月をロック（状態を比べる）", "練習日・メンバー・assignments を id 順にロック"],
    writes: ["assignments をまとめて UPDATE と INSERT（それぞれ1往復）"],
    mechanisms: ["楽観ロック（月の状態と割当ごとの版を比べる）", "ロックを id 順に取る（デッドロック防止）", "executemany（何十件でも往復1回）"],
    scale: { level: "ok", text: "何十件の変更でも往復の回数が増えない作りになっている" },
    queries: 7,
  },
  "POST /practice-months/{pm_id}/publish": {
    title: "結果の公開", who: ["代表"], screens: ["結果画面の「公開する」"],
    what: "割当をメンバーに見える状態にし、月ごとの当落を確定し、通知を記録する。送信は応答の後",
    reads: [AUTH, "月をロック", "今の抽選", "練習日・votes・assignments"],
    writes: ["assignments の publish_state", "monthly_member_results（人ごとの当落）", "practice_months を published に", "notifications と notification_deliveries"],
    mechanisms: ["公開と通知の記録を同じトランザクションで確定", "送信は COMMIT の後（配信サーバーが遅くても応答を待たせない）", "(practice_month_id, user_id) の一意制約（再公開しても1人1行）"],
    risks: [{ if: "通知先の端末が数千台になる", then: "同じサーバーの中で順に送るので、送り終わるまでサーバーが忙しくなる", fix: "送信を別の仕組み（キューや別のサーバー）に分ける" }],
    scale: { level: "watch", text: "端末が数百台までは今のままでよい。数千台なら送信を分ける" },
    queries: 10,
  },

  // ---------- 通知 ----------
  "GET /push/config": {
    title: "Web Push の公開鍵の取得", who: ["メンバー", "代表"], screens: ["ブラウザで通知をオンにするとき"],
    what: "設定の公開鍵を返す。DB はログイン確認だけ",
    reads: [AUTH],
    scale: { level: "ok", text: "通知をオンにするときだけ" },
    queries: 1,
  },
  "PUT /users/me/push-subscription": {
    title: "通知を受け取る端末の登録", who: ["メンバー", "代表"], screens: ["通知をオンにしたとき", "アプリを開いたとき（登録を最新にする）"],
    what: "端末の token で探し、あれば上書き、なければ足す。iOS アプリも Web Push も同じ API",
    reads: [AUTH, "push_subscriptions を token で1行"], writes: ["push_subscriptions を INSERT か UPDATE"],
    mechanisms: ["token の一意制約（同じ端末は1行。通知が二重に届かない）"],
    scale: { level: "ok", text: "起動1回に1回。token で1行引くだけ" },
    idea: "アプリを開いたときは POST /users/me/open とあわせて2本になる。1本にまとめる余地はあるが、役割が違うので分けたままでも不自然ではない",
    queries: 3,
  },
  "POST /users/me/push-subscription/delete": {
    title: "通知を受け取る端末の解除", who: ["メンバー", "代表"], screens: ["通知設定でオフ", "ログアウト"],
    what: "本人の端末なら論理削除する。token を URL に載せないため POST",
    reads: [AUTH, "push_subscriptions を token で1行"], writes: ["push_subscriptions.is_deleted = true"],
    scale: { level: "ok", text: "めったに使わない操作" },
    queries: 3,
  },
  "POST /users/me/open": {
    title: "アプリを開いた方法の記録", who: ["メンバー", "代表"], screens: ["アプリの起動（1回の起動につき1回）"],
    what: "最後に開いた方法と時刻を users に上書きする",
    reads: [AUTH], writes: ["users の last_open_mode・last_opened_at"],
    mechanisms: ["last_open_mode の CHECK 制約"],
    scale: { level: "ok", text: "行を増やさず上書きするので、何回開いても DB は大きくならない" },
    queries: 2,
  },
  "POST /internal/notifications/run": {
    title: "定期の通知の実行", who: ["自動"], screens: ["Fly.io の notify-cron（1時間ごと）"],
    what: "受付開始・締切当日の通知を作って送り、送り損ねたものを送り直す",
    reads: ["受付中の月", "その月の通知の有無", "送信待ちの宛先"], writes: ["notifications・notification_deliveries"],
    mechanisms: ["部分一意インデックス（受付開始・締切当日の通知は月に1回だけ。重なっても二重に送らない）", "ix_notification_deliveries_status（送信待ちだけを探す）"],
    scale: { level: "ok", text: "1時間に1回。送る相手が数百人までは数秒で終わる" },
    queries: 4,
  },

  // ---------- 利用状況 ----------
  "GET /usage-metrics": {
    title: "利用状況の集計", who: ["代表"], screens: ["この画面を開いたとき"],
    what: "人数・投票率・通知の配信結果などを1本の SQL で集計する",
    reads: [AUTH, "ほぼ全テーブルを集計"],
    scale: { level: "ok", text: "開発者が見るときだけ。数千人でも1秒以内に収まる見込み" },
    queries: 2,
  },
  "GET /usage-metrics/server": {
    title: "操作ごとの負荷と操作の記録", who: ["代表"], screens: ["この画面を開いたとき・期間の切り替え"],
    what: "直近 N 日の api_request_logs を API ごとに集計し、新しい順に最大3000件を返す",
    reads: [AUTH, "api_request_logs（直近 N 日）", "api_operations", "users"],
    mechanisms: ["ix_api_request_logs_requested_at（直近 N 日に絞る）"],
    risks: [{ if: "1日に数万回呼ばれるようになる", then: "90日で数百万行になり、中央値・95% の計算（percentile）が重くなる", fix: "1日ごとの集計テーブルを作って、それを読む" }],
    scale: { level: "watch", text: "今は1日数百〜数千件で問題ない。1日数万件を超えたら集計テーブルにする" },
    queries: 5,
  },
  "GET /usage-metrics/people": {
    title: "メンバーごとの利用状況", who: ["代表"], screens: ["この画面を開いたとき"],
    what: "メンバーごとの投票・参加・通知の有無、抽選の記録、0回の人を返す",
    reads: [AUTH, "users と、人ごとに votes・assignments・push_subscriptions を数える"],
    mechanisms: ["ix_assignments_user・ix_push_subscriptions_user（人ごとに数える）"],
    risks: [{ if: "メンバーが数千人になる", then: "人ごとに副問い合わせを繰り返すので、人数に比例して遅くなる", fix: "GROUP BY でまとめて数えてから users とつなぐ" }],
    scale: { level: "watch", text: "数百人までは問題ない。数千人なら書き方を変える" },
    queries: 2,
  },

  // ---------- その他 ----------
  "GET /health": {
    title: "ヘルスチェック", who: ["自動"], screens: ["Fly.io のヘルスチェック"],
    what: "生きているかを返す。DB は読まない。記録にも残さない",
    scale: { level: "ok", text: "負荷はない" },
    queries: 0,
  },
};

export const apiKey = (r: { method: string; route: string }) => `${r.method} ${r.route}`;

// ---------- 画面ごとの比較 ----------
export interface ScreenCall { api: string; when?: string }
export interface ScreenDoc {
  name: string;
  who: Who;
  /** ブラウザから見た通信の本数と、その説明 */
  browser: { requests: number; note: string };
  /** バックエンドへの呼び出しを、順番に待つ段ごとに並べたもの */
  waves: ScreenCall[][];
  /** 1本にまとめたら読まなくて済むもの (回数は見積もり) */
  duplicates: { what: string; times: number }[];
  verdict: { level: ScaleLevel; text: string };
}

export const SCREENS: ScreenDoc[] = [
  {
    name: "ホーム（公開後の月）", who: "メンバー",
    browser: { requests: 2, note: "ログイン確認と /api/member/home の2本。Next.js のサーバーがバックエンドへ5本を代わりに呼ぶ" },
    waves: [
      [{ api: "GET /users/me" }, { api: "GET /practice-months" }],
      [{ api: "GET /practice-months/{pm_id}" }, { api: "GET /practice-months/{pm_id}/results/me" }, { api: "GET /practice-months/{pm_id}/participation" }],
    ],
    duplicates: [
      { what: "ログイン確認（users）", times: 4 },
      { what: "月の行を読み直す（practice_months）", times: 3 },
      { what: "その月の練習日を読み直す（practices）", times: 2 },
      { what: "公開済みの割当を読み直す（assignments）", times: 1 },
    ],
    verdict: { level: "watch", text: "一番よく開かれる画面で、減らせる量も一番多い。ブラウザからはすでに2本なので、今の人数では体感の差は小さい" },
  },
  {
    name: "ホーム（受付中の月）", who: "メンバー",
    browser: { requests: 2, note: "ログイン確認と /api/member/home の2本。バックエンドへは4本" },
    waves: [
      [{ api: "GET /users/me" }, { api: "GET /practice-months" }],
      [{ api: "GET /practice-months/{pm_id}" }, { api: "GET /practice-months/{pm_id}/votes/me" }],
    ],
    duplicates: [
      { what: "ログイン確認（users）", times: 3 },
      { what: "月の行を読み直す（practice_months）", times: 2 },
      { what: "その月の練習日を読み直す（practices）", times: 1 },
    ],
    verdict: { level: "watch", text: "公開後と同じく、まとめる価値はあるが急ぐほどではない" },
  },
  {
    name: "ログイン（LINE・Apple）", who: "ログイン前",
    browser: { requests: 1, note: "Next.js のサーバーがログインとプロフィール取得の2本を順に呼ぶ" },
    waves: [[{ api: "POST /auth/line/login" }], [{ api: "GET /users/me" }]],
    duplicates: [{ what: "自分の行を読み直す（users）", times: 1 }],
    verdict: { level: "ok", text: "ログインの応答にプロフィールを入れるだけで1本になる。手間は小さい" },
  },
  {
    name: "アプリの起動", who: "メンバー",
    browser: { requests: 2, note: "開いた方法の記録のあと、通知を受け取る端末なら登録を最新にする（順番に待つ）" },
    waves: [[{ api: "POST /users/me/open" }], [{ api: "PUT /users/me/push-subscription", when: "通知を受け取る端末だけ" }]],
    duplicates: [{ what: "ログイン確認（users）", times: 1 }],
    verdict: { level: "ok", text: "画面の表示を待たせない裏の処理なので、分けたままでよい" },
  },
  {
    name: "代表トップ", who: "代表",
    browser: { requests: 2, note: "月の一覧のあと、選んだ月の詳細" },
    waves: [[{ api: "GET /practice-months" }], [{ api: "GET /practice-months/{pm_id}" }]],
    duplicates: [{ what: "ログイン確認（users）", times: 1 }, { what: "月の行を読み直す（practice_months）", times: 1 }],
    verdict: { level: "ok", text: "開く回数が少なく、まとめても差は小さい" },
  },
  {
    name: "日程画面", who: "代表",
    browser: { requests: 4, note: "男子と女子の月の一覧を別々に取り、選んだ月の詳細と入力候補を取る" },
    waves: [
      [{ api: "GET /practice-months", when: "自分の性別" }, { api: "GET /practice-months", when: "もう一方の性別" }, { api: "GET /practices/suggestions" }],
      [{ api: "GET /practice-months/{pm_id}" }],
    ],
    duplicates: [
      { what: "ログイン確認（users）", times: 3 },
      { what: "月の一覧を男女で2回読む（practice_months）", times: 1 },
      { what: "月の行を読み直す（practice_months）", times: 1 },
    ],
    verdict: { level: "ok", text: "男女の一覧を1本にするのが一番手軽。画面全体を1本にするほどではない" },
  },
  {
    name: "抽選画面", who: "代表",
    browser: { requests: 2, note: "月の一覧のあと、日ごと・学年ごとの投票数" },
    waves: [[{ api: "GET /practice-months" }], [{ api: "GET /practice-months/{pm_id}/vote-summary" }]],
    duplicates: [{ what: "ログイン確認（users）", times: 1 }, { what: "月の行を読み直す（practice_months）", times: 1 }],
    verdict: { level: "ok", text: "今のままでよい" },
  },
  {
    name: "結果画面", who: "代表",
    browser: { requests: 4, note: "月の一覧のあと、月の詳細と全員の結果を同時に取り、詳細が届いてから名簿を取る" },
    waves: [
      [{ api: "GET /practice-months" }],
      [{ api: "GET /practice-months/{pm_id}" }, { api: "GET /practice-months/{pm_id}/results" }],
      [{ api: "GET /users", when: "その月の性別" }],
    ],
    duplicates: [
      { what: "ログイン確認（users）", times: 3 },
      { what: "月の行を読み直す（practice_months）", times: 2 },
      { what: "その月の練習日を読み直す（practices）", times: 1 },
      { what: "メンバーを読み直す（users）", times: 1 },
    ],
    verdict: { level: "ok", text: "名簿の呼び出しを消すのが一番効く。開く回数が少ないので急がない" },
  },
  {
    name: "メンバー管理画面", who: "代表",
    browser: { requests: 1, note: "名簿を1本で取る" },
    waves: [[{ api: "GET /users" }]],
    duplicates: [],
    verdict: { level: "ok", text: "すでに1本" },
  },
  {
    name: "利用状況（この画面）", who: "代表",
    browser: { requests: 3, note: "集計・サーバーの負荷・メンバーごとの3本を同時に取る" },
    waves: [[{ api: "GET /usage-metrics" }, { api: "GET /usage-metrics/server" }, { api: "GET /usage-metrics/people" }]],
    duplicates: [{ what: "ログイン確認（users）", times: 2 }],
    verdict: { level: "ok", text: "開発者しか見ないので今のままでよい" },
  },
];

// ---------- 設計の改善案 ----------
export interface Improvement {
  title: string;
  level: ScaleLevel;
  /** 今どうなっているか */
  now: string;
  /** やると何が良くなるか */
  effect: string;
  /** どの規模から効いてくるか。このサービスではどうか */
  scale: string;
  effort: "小" | "中" | "大";
  apis: string[];
}

export const IMPROVEMENTS: Improvement[] = [
  {
    title: "使っていない API を片付ける",
    level: "act", effort: "小", apis: ["GET /practice-months/{pm_id}/executions"],
    now: "抽選の実行履歴の API は、どの画面からも呼ばれていない",
    effect: "読む人が「どこで使うのか」で迷わなくなる",
    scale: "規模とは関係なく、今片付けられる。抽選画面で履歴を見せたいなら、消さずに画面を足す",
  },
  {
    title: "ログインの応答にプロフィールを入れる",
    level: "ok", effort: "小", apis: ["POST /auth/line/login", "POST /auth/apple/login", "GET /users/me"],
    now: "ログインのあと、すぐに GET /users/me を呼んでいる",
    effect: "ログインの往復が1回減る",
    scale: "ログインは1人たまに1回なので、このサービスでは体感の差はほぼない",
  },
  {
    title: "日程画面の男女の月の一覧を1本にする",
    level: "ok", effort: "小", apis: ["GET /practice-months"],
    now: "男子と女子で GET /practice-months を2回呼んでいる",
    effect: "通信とログイン確認が1回ずつ減る",
    scale: "代表しか開かないので差は小さい。手間も小さいので、ついでにやる程度",
  },
  {
    title: "ホームの API を1本にまとめる",
    level: "watch", effort: "中", apis: ["GET /users/me", "GET /practice-months", "GET /practice-months/{pm_id}", "GET /practice-months/{pm_id}/votes/me", "GET /practice-months/{pm_id}/results/me", "GET /practice-months/{pm_id}/participation"],
    now: "ブラウザからは2本だが、Next.js のサーバーがバックエンドへ4〜5本を呼び、同じ月・練習日を何度も読み直している",
    effect: "DB への問い合わせが1回の表示で約6〜10回減る（画面ごとの比較を参照）。取得中に公開されて食い違う心配もなくなる",
    scale: "今の数十人ではサーバーにも DB にも余裕がある。数百人が締切前に一斉に開くようになったら効いてくる",
  },
  {
    title: "結果画面の名簿の呼び出しをなくす",
    level: "ok", effort: "中", apis: ["GET /users", "GET /practice-months/{pm_id}/results"],
    now: "全員の結果に名前・学年が入っているのに、候補を出すために名簿も別に呼んでいる",
    effect: "通信と DB の読み込みが1回ずつ減る",
    scale: "代表が月に数回開くだけなので急がない。閲覧専用・退会者の扱いを揃える確認が要る",
  },
  {
    title: "抽選の結果の保存をまとめて INSERT にする",
    level: "watch", effort: "中", apis: ["POST /practice-months/{pm_id}/lottery"],
    now: "当選者を1行ずつ INSERT している",
    effect: "書き込みの往復が、当選者の数から1回になる",
    scale: "今は数十〜百数十行で一瞬。数千人規模のサークルなら効いてくる",
  },
  {
    title: "公開の通知の送信を別の仕組みに分ける",
    level: "watch", effort: "大", apis: ["POST /practice-months/{pm_id}/publish"],
    now: "公開の応答のあと、同じサーバーの中で端末に順に送っている",
    effect: "送信中もサーバーが他のリクエストに素早く答えられる",
    scale: "端末が数百台までは数秒で終わる。数千台なら分ける",
  },
  {
    title: "操作の記録を1日ごとに集計しておく",
    level: "watch", effort: "中", apis: ["GET /usage-metrics/server"],
    now: "この画面を開くたびに、直近 N 日の記録を全部読んで中央値を計算している",
    effect: "記録が何百万行になっても、この画面が速いまま",
    scale: "今は90日分でも数万行で問題ない。1日数万件を超えたら必要",
  },
  {
    title: "メンバーごとの利用状況を GROUP BY で数える",
    level: "watch", effort: "小", apis: ["GET /usage-metrics/people"],
    now: "メンバー1人ごとに投票・参加・通知を副問い合わせで数えている",
    effect: "人数が増えても遅くなりにくい",
    scale: "数百人までは問題ない。数千人なら書き換える",
  },
  {
    title: "名簿の名前検索に pg_trgm を入れる",
    level: "watch", effort: "小", apis: ["GET /users"],
    now: "名前の部分一致は全員を読んで探している",
    effect: "部分一致でもインデックスが使える",
    scale: "数十人では不要。数千人なら入れる",
  },
  {
    title: "ログイン確認の結果を短い間だけ覚えておく",
    level: "ok", effort: "中", apis: ["GET /users/me"],
    now: "どの API でも、毎回 users を主キーで1行読んで権限を確かめている",
    effect: "一番多い DB の読み込みが減る",
    scale: "1回1ms 未満で、このサービスでは不要。代表を外した直後に古い権限が通る欠点のほうが大きい",
  },
  {
    title: "バックエンドを2台にする",
    level: "watch", effort: "小", apis: [],
    now: "Fly.io のマシンは1台。落ちたり入れ替えたりしている間は API が止まる",
    effect: "1台が止まっても、もう1台が答える",
    scale: "今は止まっても数十秒で戻るので1台でよい。締切前に止まると困る人が増えたら2台にする（費用は約2倍）",
  },
];

export const SCALE_LABEL: Record<ScaleLevel, string> = {
  ok: "このサービスでは十分",
  watch: "大きくなったら見直す",
  act: "今片付けられる",
};

// ---------- 画面ごとの比較の計算 ----------
/** この期間に記録された DB 問い合わせの中央値。記録がなければコードから数えた目安 */
export function queriesOf(key: string, routes: RouteLoad[]): { n: number; measured: boolean } {
  const r = routes.find((x) => apiKey(x) === key);
  if (r && r.count > 0) return { n: r.db_count_median, measured: true };
  return { n: API_DOCS[key]?.queries ?? 0, measured: false };
}

/** 今の呼び出し本数・段数・DB 問い合わせと、1本にまとめた場合の見積もり */
export function screenNumbers(s: ScreenDoc, routes: RouteLoad[]) {
  const calls = s.waves.flat();
  const q = calls.map((c) => queriesOf(c.api, routes));
  const now = q.reduce((a, x) => a + x.n, 0);
  const saved = Math.max(Math.min(s.duplicates.reduce((a, d) => a + d.times, 0), now - 1), 0);
  return { calls: calls.length, waves: s.waves.length, now, after: now - saved, saved, estimated: q.some((x) => !x.measured) };
}
