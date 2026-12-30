// プライバシーポリシー (D-084)
// App Store の審査ではプライバシーポリシーの URL が必要になるため、ログインせずに読めるページとして置く
// （proxy.ts の matcher に含めない）。記載内容は実装と一致させること:
// 保存項目は backend/src/db/models.py、退会の扱いは UserService.withdraw、Cookie は access_token のみ。
// 操作の記録の保存期間は backend/src/core/perf.py の RETENTION_DAYS。
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "プライバシーポリシー | 練習抽選bot クエーさん",
  description: "練習抽選bot クエーさんが取得する情報と、その利用目的・管理方法を記載しています。",
};

// 問い合わせ先のメールアドレス（公開用としてユーザーが指定: D-084）。null にすると代表者への連絡を案内する
const CONTACT_EMAIL: string | null = "ryoya.maruyama.0124@gmail.com";

// 制定日・改定日。内容を変えたときは更新する
const ESTABLISHED = "2026年12月28日";
const REVISED = "2026年12月30日";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="text-base font-bold text-gray-900">{title}</h2>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-gray-700">{children}</div>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <main className="px-5 py-8">
      <div className="rounded-3xl bg-white p-6 shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">プライバシーポリシー</h1>
        <p className="mt-3 text-sm leading-relaxed text-gray-700">
          練習抽選bot クエーさん（以下「本アプリ」）は、サークルの練習参加者を抽選で決めるためのアプリです。
          本アプリが取得する情報と、その取り扱いを以下のとおり定めます。
        </p>

        <Section title="1. 取得する情報">
          <ul className="list-disc space-y-1 pl-5">
            <li>登録時に入力する情報: 氏名、学年、性別、マネージャー区分</li>
            <li>
              ログインに使うサービスの利用者識別子: LINE でログインした場合は LINE の利用者 ID、Apple
              でサインインした場合は Apple の利用者 ID
            </li>
            <li>LINE でログインした場合の LINE の表示名（登録画面の氏名欄の初期値に使い、保存しません）</li>
            <li>本アプリでの利用記録: 練習日への投票内容、抽選の結果</li>
            <li>通知を受け取る設定にした場合: 端末の通知用の識別子（iPhone のアプリでは Apple が発行するデバイストークン、ブラウザでは購読の情報）と、通知を送った記録</li>
            <li>本アプリを開いた方法（iPhone のアプリ、ホーム画面、ブラウザ、LINE アプリ内のいずれか）と日時</li>
            <li>本アプリでの操作の記録: 操作した日時、操作の種類（投票の保存、結果の表示など）、処理にかかった時間、処理の成否。IP アドレスや端末の情報は記録しません</li>
          </ul>
          <p>
            メールアドレス、電話番号、位置情報、連絡先、写真は取得しません。広告や利用状況の解析のためのツールも使用していません。
          </p>
        </Section>

        <Section title="2. 利用目的">
          <ul className="list-disc space-y-1 pl-5">
            <li>本人の確認とログイン状態の維持</li>
            <li>練習日の投票の受付と、抽選による参加者の決定</li>
            <li>抽選結果と練習の参加者一覧の表示</li>
            <li>投票受付の開始・締切や抽選結果の公開などの通知</li>
            <li>アプリの利用状況の把握（通知を受け取っている人数、開いた方法の内訳）</li>
            <li>処理が遅い操作や不具合の調査と、サーバーの負荷の確認</li>
            <li>サークルの代表者による会員の管理（登録の承認、会員の削除など）</li>
          </ul>
        </Section>

        <Section title="3. 情報を閲覧できる人">
          <p>
            氏名、学年、性別、マネージャー区分と抽選の結果は、本アプリを利用する同じサークルの会員が閲覧できます。
            投票内容、会員の管理に関する情報と操作の記録は、サークルの代表者が閲覧できます。
          </p>
          <p>LINE と Apple の利用者 ID は、会員にも代表者にも表示しません。</p>
        </Section>

        <Section title="4. 第三者への提供">
          <p>法令に基づく場合を除き、取得した情報を本人の同意なく第三者に提供しません。</p>
        </Section>

        <Section title="5. 外部サービスの利用">
          <p>
            本アプリは、次の外部サービスを利用して運営しています。情報はこれらのサービスのサーバーに保存・処理されます。サーバーは日本国外に置かれている場合があります。
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>ログイン: LINE ログイン（LINEヤフー株式会社）、Apple でサインイン（Apple Inc.）</li>
            <li>画面の配信: Vercel</li>
            <li>サーバーの実行: Render</li>
            <li>データベース: Supabase</li>
            <li>通知の配信: Apple Push Notification service（Apple Inc.）、各ブラウザの提供元の配信サービス</li>
          </ul>
        </Section>

        <Section title="6. Cookie と端末への保存">
          <p>
            ログイン状態を維持するため、Cookie にログイン用の情報を保存します。また、表示の設定（空の行を隠すかどうかなど）を端末に保存します。
            これらは本アプリの動作のためだけに使用します。
          </p>
        </Section>

        <Section title="7. 退会と情報の削除">
          <p>
            アカウント画面から退会できます。退会すると、投票と抽選の対象から外れ、本アプリを利用できなくなります。
            参加した月の参加表と抽選結果には、サークルの記録として氏名と参加日が残り、同じサークルの会員と代表者が引き続き閲覧できます。
          </p>
          <p>操作の記録は90日を過ぎると自動で削除します。</p>
          <p>通知はアカウント画面から止められます。ログアウトすると、その端末への通知も止まります。</p>
          <p>登録した情報の削除を希望する場合は、下記の問い合わせ先までご連絡ください。</p>
        </Section>

        <Section title="8. 問い合わせ先">
          {CONTACT_EMAIL ? (
            <p>
              <a href={`mailto:${CONTACT_EMAIL}`} className="font-bold text-brand-700 underline">
                {CONTACT_EMAIL}
              </a>
            </p>
          ) : (
            <p>本アプリに関する問い合わせは、サークルの代表者にご連絡ください。</p>
          )}
        </Section>

        <Section title="9. 改定">
          <p>本ポリシーの内容は、必要に応じて変更することがあります。変更後の内容は本ページに掲載した時点から適用します。</p>
        </Section>

        <p className="mt-8 text-xs text-gray-500">制定日: {ESTABLISHED}　改定日: {REVISED}</p>
      </div>

      <p className="mt-6 text-center">
        <Link href="/" className="text-sm font-bold text-brand-600">
          トップへ戻る
        </Link>
      </p>
    </main>
  );
}
