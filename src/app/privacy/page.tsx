import type { Metadata } from 'next';
import Link from 'next/link';

import {
  PRIVACY_CONTACT_EMAIL,
  PRIVACY_POLICY_ENACTED_DATE,
  PRIVACY_POLICY_REVISED_DATE,
} from '@/constants/privacy';

export const metadata: Metadata = {
  title: 'プライバシーポリシー | KarutaMatcher',
};

/**
 * プライバシーポリシー（未ログインでも閲覧できる公開ページ）。
 * 記載内容は実装の事実（Supabase のテーブル・認証 Cookie・sessionStorage の利用、
 * アクセス解析・広告を使っていないこと）に合わせている。収集するデータや外部サービスを
 * 変えたときは本ページも見直すこと
 */
export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-12">
      <h1 className="text-2xl font-bold">プライバシーポリシー</h1>
      <p className="mt-4 text-sm leading-7 text-gray-700">
        {'KarutaMatcher（以下「本サービス」）は、競技かるたの練習会で対戦の組み合わせを決めるための' +
          ' Web アプリケーションです。本サービスの運営者である KarutaMatcher（以下「運営者」）は、' +
          '利用者の情報を以下のとおり取り扱います。'}
      </p>

      <Section title="1. 取得する情報">
        <ul className="list-disc space-y-2 pl-6">
          <li>
            Google アカウントの情報：Google
            でログインしたときに、メールアドレス・名前などのプロフィール情報を取得します。
          </li>
          <li>
            かるた会の情報：かるた会の名前、かるた会のメンバー（ユーザー）とその権限、メンバーとして招待した相手のメールアドレス。
          </li>
          <li>
            選手の情報：かるた会の利用者が登録する選手の名前・ふりがな・区分・級（ゲスト選手の場合は元の所属かるた会名）。
          </li>
          <li>対戦記録：対戦日・試合番号・対戦した選手・勝敗・枚数差・休みの記録。</li>
          <li>
            出欠の情報：かるた会の利用者が作成した出欠表の回答用 URL から回答された、または登録した「調整さん」（chouseisan.com）の出欠表から取り込む、出欠表の名前・候補の日時・回答者の名前・各候補への回答（○△×）・コメントと、名前から照合した選手との対応。回答用 URL からの回答は、ログインせず（本サービスの利用者でなくても）できます。
          </li>
          <li>
            変更ログ：選手や対戦記録などを、どのユーザーがいつどのように変更したか（変更前後の内容を含む）。そのかるた会のメンバー全員が閲覧できます。1
            年間保存し、それより古いものは自動で削除します。
          </li>
        </ul>
      </Section>

      <Section title="2. 利用目的">
        <ul className="list-disc space-y-2 pl-6">
          <li>ログイン時の本人確認</li>
          <li>
            かるた会ごとのデータの管理（所属するかるた会のデータだけを閲覧・操作できるようにするため）
          </li>
          <li>対戦の組み合わせの自動決定、対戦結果の記録、統計の表示</li>
          <li>練習日の出欠の表示と、対戦の参加者の選択への反映</li>
          <li>
            かるた会のデータの変更履歴の表示（誤操作や意図しない変更に気づくため）と、変更を元に戻すこと
          </li>
        </ul>
        <p className="mt-2">取得した情報を上記以外の目的で利用することはありません。</p>
      </Section>

      <Section title="3. Cookie などの利用">
        <ul className="list-disc space-y-2 pl-6">
          <li>Cookie は、ログインした状態を維持するためにのみ使用します。</li>
          <li>
            対戦の組み合わせを決める途中の状態（参加者の選択など）を、ブラウザのセッションストレージに一時的に保存します。この情報はブラウザのタブを閉じると消えます。
          </li>
          <li>アクセス解析ツールや広告は使用していません。</li>
        </ul>
      </Section>

      <Section title="4. 第三者への提供">
        <p>法令に基づく場合を除き、取得した情報を第三者に提供することはありません。</p>
        <p className="mt-2">
          {'ただし、かるた会の利用者が出欠表の回答用 URL を共有した場合、その URL を知っている人には、' +
            'かるた会の名前・出欠表の名前と候補・全員の回答（名前・○△×・コメント）と、名前の入力候補に出す選手の名前が表示されます' +
            '（調整さん等の日程調整サービスと同じ扱いです）。それ以外の情報（選手のふりがな・級・対戦記録等）は表示しません。' +
            '回答用 URL は推測できない文字列で作り、作り直すと前の URL は使えなくなります。また、検索エンジンに載らないようにしています。'}
        </p>
      </Section>

      <Section title="5. 外部サービスへの委託（データの保存先）">
        <p>本サービスは、以下の外部サービスを利用して運営しています。</p>
        <ul className="mt-2 list-disc space-y-2 pl-6">
          <li>Supabase：データベース（上記「1. 取得する情報」の保存先）と認証</li>
          <li>
            Netlify：本サービスのホスティング（サービスの提供にあたり、アクセスログ（IP
            アドレス等）が記録される場合があります）
          </li>
          <li>Google：ログイン（Google アカウントによる認証）</li>
        </ul>
        <p className="mt-2">
          また、かるた会の利用者が登録した出欠表に限り、「調整さん」（chouseisan.com）の公開ページから出欠を読み取ります。調整さんへは出欠表のページを取得するだけで、本サービスが取得した情報を送ることはありません。取り込んだ出欠は、調整さんで回答した人が本サービスの利用者でなくても上記「1. 取得する情報」として保存されます。調整さんで回答を消したり名前を変えたりした場合、次に取り込んだときに本サービスの内容も置き換わります。
        </p>
      </Section>

      <Section title="6. データの削除・開示の求め">
        <p>
          ご自身に関する情報の開示・訂正・削除を希望される場合は、下記の問い合わせ先にご連絡ください。内容を確認のうえ対応します。
        </p>
        <p className="mt-2">
          選手の情報は、かるた会で編集権限を持つメンバーがアプリ上で削除できます。なお、削除した選手は一覧に表示されなくなりますが、過去の対戦記録を表示するために名前などの情報は残ります。また、変更ログには削除した選手の情報も最長 1 年間残ります。完全な削除を希望される場合は、問い合わせ先にご連絡ください。
        </p>
      </Section>

      <Section title="7. 問い合わせ先">
        <p>
          KarutaMatcher 運営者
          <br />
          メールアドレス：
          <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`} className="text-blue-600 underline">
            {PRIVACY_CONTACT_EMAIL}
          </a>
        </p>
      </Section>

      <Section title="8. 改定">
        <p>本ポリシーを改定する場合は、このページでお知らせします。</p>
      </Section>

      <p className="mt-10 text-sm text-gray-600">制定日：{PRIVACY_POLICY_ENACTED_DATE}</p>
      <p className="text-sm text-gray-600">改定日：{PRIVACY_POLICY_REVISED_DATE}</p>

      <p className="mt-8 text-sm">
        <Link href="/" className="text-blue-600 underline">
          トップページへ戻る
        </Link>
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="mt-3 text-sm leading-7 text-gray-700">{children}</div>
    </section>
  );
}
