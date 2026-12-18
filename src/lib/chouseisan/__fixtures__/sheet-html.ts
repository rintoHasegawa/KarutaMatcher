/**
 * 調整さんの出欠表ページを模した合成の HTML（テスト用）．
 * 実ページの形（2026-12-17 時点）の癖を再現する:
 *   - `"choices" :` のようにキーの後ろに空白がある
 *   - トップレベル・オブジェクトの末尾にカンマがある（JSON としては不正）
 * 名前はすべて架空のもの
 */

export type FixtureMember = {
  id: number | string;
  name: string;
  comment?: string;
  kouho: number[];
};

export type FixtureChoice = { num: number; choice: string; fixed?: number };

/** kouho（1=○ 2=△ 3=× 0=未回答）から attend の文字列を作る（実ページと同じく同内容を持つ） */
function attendOf(kouho: number[]): string {
  const marks: Record<number, string> = { 0: '', 1: '○', 2: '△', 3: '×' };
  return kouho.map((k) => marks[k] ?? '').join(',');
}

/** メンバーの JSON（実ページに近い項目を含む） */
export function memberJson(m: FixtureMember, num: number): string {
  return JSON.stringify({
    id: m.id,
    num,
    name: m.name,
    comment: m.comment ?? '',
    kouho: m.kouho,
    attend: attendOf(m.kouho),
  });
}

/**
 * 出欠表ページの HTML を作る
 * @param options.eventName - イベント名
 * @param options.choices - 候補
 * @param options.members - 回答者
 * @param options.updDatetime - 最終更新日時
 * @param options.dataOverride - `window.Chouseisan = ` の右辺を差し替える
 */
export function buildSheetHtml(options: {
  eventName?: string;
  choices?: FixtureChoice[];
  members?: FixtureMember[];
  updDatetime?: string;
  dataOverride?: string;
}): string {
  const choices = options.choices ?? [];
  const members = options.members ?? [];
  const choicesJson = JSON.stringify(choices.map((c) => ({ num: c.num, choice: c.choice, fixed: c.fixed ?? 0 })));
  const event = `{"id": 12345, "name": ${JSON.stringify(options.eventName ?? '練習日程')}, "detail": "詳細 } , { です", "upd_datetime": ${JSON.stringify(options.updDatetime ?? '2026-12-10 21:30:00')}, "choices": ${choicesJson}, "members": [${members.map((m, i) => memberJson(m, i + 1)).join(',')}]}`;
  const data =
    options.dataOverride ??
    `{
      "event": ${event},
      "added_member": null,
      "is_owner" : false,
      "choices" : ${choicesJson},
      "messages": {"ok": "保存しました}"},
    }`;
  return `<!DOCTYPE html>
<html lang="ja">
<head><title>調整さん</title>
<script>var other = { "event": "dummy" };</script>
</head>
<body>
<div id="app">{ not json }</div>
<script>
  window.Chouseisan = ${data};
  window.Other = { "x": 1 };
</script>
</body>
</html>`;
}
