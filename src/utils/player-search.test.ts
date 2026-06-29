import { describe, test, expect } from 'vitest';

import { playerMatchesKeyword } from './player-search';

describe('playerMatchesKeyword', () => {
  const player = { name: '山田太郎', name_kana: 'ヤマダタロウ' };

  test('名前で部分一致する', () => {
    expect(playerMatchesKeyword(player, '太郎')).toBe(true);
  });

  test('カナ名で部分一致する', () => {
    expect(playerMatchesKeyword(player, 'タロウ')).toBe(true);
  });

  test('名前にもカナ名にも含まれない場合は false', () => {
    expect(playerMatchesKeyword(player, '花子')).toBe(false);
  });

  test('英字名は大文字小文字を無視して一致する（キーワードは小文字前提）', () => {
    const en = { name: 'Taro Yamada', name_kana: 'タロウ' };
    expect(playerMatchesKeyword(en, 'taro')).toBe(true);
  });

  test('空キーワードは常に true（includes("") の挙動）', () => {
    expect(playerMatchesKeyword(player, '')).toBe(true);
  });
});
