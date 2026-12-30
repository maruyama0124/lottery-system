# App Store 提出用の入力内容（下書き）

限定公開（Unlisted App Distribution）で出すときに App Store Connect へ入力する内容。D-075 / D-084。
秘密情報（パスワード・鍵・個人の連絡先）はここに書かない。

## App 情報

- 名前: 練習抽選bot クエーさん（使われている場合は付け足して調整する）
- サブタイトル（30文字以内）: サークル練習の参加者を抽選
- カテゴリ: 仕事効率化（Productivity）
- 年齢制限: すべての質問に「なし」と答える（4+）
- プライバシーポリシー URL: https://lottery-system-blond.vercel.app/privacy
- 著作権: 2026 （提出者の氏名またはサークル名）

## 説明文

```
サークルの練習日ごとの参加者を、抽選で公平に決めるためのアプリです。
サークルの会員だけが利用できます。

・参加したい練習日を選んで投票できます
・締切後、代表が抽選を行い、結果と参加者一覧を確認できます
・前月に参加できなかった人を優先する仕組みがあり、月に最低1回は参加できるよう調整されます
・LINE または Apple のアカウントでログインできます

新しく登録した方は、代表の承認が済むと練習日程の確認と投票ができるようになります。
```

## キーワード（100文字以内、カンマ区切り）

```
サークル,練習,抽選,出欠,参加,投票,部活,スケジュール
```

## App のプライバシー（データの収集）

「データを収集する」と答え、次の項目を選ぶ。どれも「ユーザーに関連付けられる」「トラッキングに使用しない」、目的は「App の機能」。

- 連絡先情報 > 名前（登録時に入力する本名）
- ID > ユーザ ID（LINE / Apple の利用者 ID と、アプリ内の会員 ID）
- ユーザコンテンツ > その他のユーザコンテンツ（練習日への投票）
- その他のデータ > その他のデータの種類（学年・性別・マネージャー区分）
- 使用状況データ > 製品の操作（最後にどの方法でアプリを開いたか。D-086。操作の記録 api_request_logs の日時と操作の種類）。目的に「アナリティクス」も選ぶ
- 診断データ > パフォーマンスデータ（操作の記録の処理時間）。目的は「App の機能」と「アナリティクス」

メールアドレス、位置情報、連絡先、写真、クラッシュデータは収集していない。解析・広告のツールも入っていない。

## 暗号化

Info.plist に ITSAppUsesNonExemptEncryption = NO を入れてある。通信は OS 標準の HTTPS だけなので、アップロード時の輸出コンプライアンスの質問は出ない。

## App Review に関する情報（審査担当者向けメモ）

- サインインが必要: チェックを入れる。ユーザー名とパスワードの欄は空にし、メモに下の文を書く
- 連絡先: 審査中に連絡が取れる氏名・電話番号・メールアドレスを入力する（このファイルには書かない）

```
This app is a private tool for members of a university club. It is distributed as an Unlisted App.

How to sign in:
1. Tap "Appleでサインイン" (Sign in with Apple) on the first screen.
2. Fill in the registration form (name, grade 1-3, gender) and tap the register button.
3. New accounts must be approved by a club representative before they can vote.
   During the review period we check for new registrations frequently and approve them manually,
   usually within a few hours. After approval, please reopen the app.
   Before approval, the app shows only a notice that the account is waiting for approval,
   because the schedule, practice locations and member names are shared only with approved members.

Main features:
- Vote for the practice dates you want to attend.
- After the deadline, representatives run a lottery; the results and participant list appear on the home screen.
- Notifications: tap "通知を受け取る" on the notice at the top of the home screen, or Home > "アカウント" > "通知を受け取る". Notifications are sent when voting opens, on the deadline day, and when lottery results are published or changed.
- Account deletion: Home > "アカウント" (the link next to your name at the top) > "退会する".

The privacy policy is available at https://lottery-system-blond.vercel.app/privacy
```

## 審査中にやること

- 審査担当者が登録すると、承認待ちのユーザーが増える。承認は DB で行う（D-077）。Supabase で is_approved が false のユーザーをこまめに確かめ、true にする
- 審査が終わったら、審査担当者のアカウントを削除する
