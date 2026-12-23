// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { safeOrgReturnPath } from './return-path';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';

describe('safeOrgReturnPath', () => {
  describe('受け付ける戻り先（アクティブなかるた会の中のパス）', () => {
    test('かるた会のトップ', () => {
      expect(safeOrgReturnPath(`/o/${ORG}`, ORG)).toBe(`/o/${ORG}`);
    });

    test('かるた会の中の画面', () => {
      expect(safeOrgReturnPath(`/o/${ORG}/matches`, ORG)).toBe(`/o/${ORG}/matches`);
    });

    test('深い階層の画面', () => {
      const path = `/o/${ORG}/attendance/33333333-3333-4333-8333-333333333333`;
      expect(safeOrgReturnPath(path, ORG)).toBe(path);
    });

    test('クエリとハッシュは保つ', () => {
      const path = `/o/${ORG}/matches?tab=team&x=1#participants`;
      expect(safeOrgReturnPath(path, ORG)).toBe(path);
    });

    test('かるた会の中にとどまる .. は解決したパスを返す', () => {
      expect(safeOrgReturnPath(`/o/${ORG}/players/../matches`, ORG)).toBe(`/o/${ORG}/matches`);
    });
  });

  describe('受け付けない戻り先（オープンリダイレクト対策）', () => {
    test.each([
      ['null', null],
      ['空文字', ''],
      ['相対パス（/ 始まりでない）', `o/${ORG}/matches`],
      ['プロトコル相対 URL', '//evil.example'],
      ['プロトコル相対 URL（かるた会のパス付き）', `//evil.example/o/${ORG}/matches`],
      ['絶対 URL', 'https://evil.example'],
      ['絶対 URL（かるた会のパス付き）', `https://evil.example/o/${ORG}/matches`],
      ['同じ形の絶対 URL でも不可', `http://localhost/o/${ORG}/matches`],
      ['バックスラッシュ始まり', '/\\evil.example'],
      ['バックスラッシュを含む', `/o/${ORG}\\..\\..\\evil`],
      ['javascript スキーム', 'javascript:alert(1)'],
      ['他のかるた会', `/o/${OTHER_ORG}/matches`],
      ['かるた会の外のパス', '/login'],
      ['ルート', '/'],
      ['かるた会 ID の後ろに続く文字（前方一致の悪用）', `/o/${ORG}evil/matches`],
      ['.. でかるた会の外へ出る', `/o/${ORG}/../${OTHER_ORG}/matches`],
      ['.. でルートへ出る', `/o/${ORG}/../../evil`],
      ['エンコードした .. でかるた会の外へ出る', `/o/${ORG}/%2e%2e/${OTHER_ORG}`],
      ['エンコードした .. （大文字）でかるた会の外へ出る', `/o/${ORG}/%2E%2E/%2E%2E/evil`],
      ['改行を含む', `/o/${ORG}/matches\n//evil.example`],
      ['タブを含む', `/\t/evil.example`],
      ['NUL を含む', `/o/${ORG}/matches\u0000`],
      ['DEL を含む', `/o/${ORG}/matches\u007f`],
    ])('%s: null', (_label, raw) => {
      expect(safeOrgReturnPath(raw, ORG)).toBeNull();
    });
  });
});
