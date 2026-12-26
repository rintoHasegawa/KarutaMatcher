// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { createPlayerWithGrade } from '@/test-utils/fixtures/player';

import { buildPlayerListCsv } from './player-list-csv';

const HEADER = '名前,よみ,級,区分,種別,所属かるた会名,状態';

function lines(csv: string) {
  return csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
}

describe('buildPlayerListCsv', () => {
  test('受け取った順に，画面と同じ表記で出す', () => {
    const csv = buildPlayerListCsv([
      createPlayerWithGrade({ name: '佐藤', name_kana: 'さとう', rank: 'B' }, { id: 'g', label: '社会人', sort_order: 1 }),
      createPlayerWithGrade({ name: '青木', name_kana: 'あおき', rank: 'A', is_active: false }),
      createPlayerWithGrade({ name: '客人', name_kana: 'きゃくじん', is_guest: true, guest_org_name: '他会' }),
      createPlayerWithGrade({ name: '旅人', name_kana: 'たびびと', is_guest: true }),
    ]);

    expect(lines(csv)).toEqual([
      HEADER,
      '佐藤,さとう,B級,社会人,正規,,アクティブ',
      '青木,あおき,A級,未設定,正規,,非アクティブ',
      '客人,きゃくじん,C級,未設定,ゲスト,他会,アクティブ',
      '旅人,たびびと,C級,未設定,ゲスト,,アクティブ',
    ]);
  });

  test('名前の数式は，表計算ソフトで実行されない形にする', () => {
    const csv = buildPlayerListCsv([createPlayerWithGrade({ name: '=1+1', name_kana: 'あ' })]);

    expect(lines(csv)[1]).toMatch(/^'=1\+1,/);
  });
});
