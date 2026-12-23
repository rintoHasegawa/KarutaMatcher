// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { formatErrorMessage } from './error-message';

describe('formatErrorMessage', () => {
  it('Error インスタンスのときは message を返す', () => {
    expect(formatErrorMessage(new Error('保存に失敗しました'), 'fallback')).toBe(
      '保存に失敗しました',
    );
  });

  it('Error のサブクラスでも message を返す', () => {
    expect(formatErrorMessage(new TypeError('型エラー'), 'fallback')).toBe('型エラー');
  });

  it('Error でない値（文字列）のときは fallback を返す', () => {
    expect(formatErrorMessage('just a string', 'エラーが発生しました')).toBe(
      'エラーが発生しました',
    );
  });

  it('null / undefined のときは fallback を返す', () => {
    expect(formatErrorMessage(null, 'fallback')).toBe('fallback');
    expect(formatErrorMessage(undefined, 'fallback')).toBe('fallback');
  });

  it('Error 風のオブジェクト（instanceof Error でない）でも fallback を返す', () => {
    expect(formatErrorMessage({ message: 'なりすまし' }, 'fallback')).toBe('fallback');
  });

  it('message が空文字の Error のときは空文字を返す', () => {
    expect(formatErrorMessage(new Error(''), 'fallback')).toBe('');
  });
});
