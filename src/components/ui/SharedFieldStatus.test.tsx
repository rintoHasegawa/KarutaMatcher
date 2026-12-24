import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { SharedFieldStatus } from './SharedFieldStatus';

describe('SharedFieldStatus', () => {
  test.each([[{}], [{ typing: null, conflict: null }]])(
    '知らせることが無ければ何も出さない',
    (props) => {
      const { container } = render(<SharedFieldStatus {...props} />);
      expect(container).toBeEmptyDOMElement();
    },
  );

  test('入力中の人だけを出す', () => {
    render(<SharedFieldStatus typing="山田さんが入力中" />);
    expect(screen.getByText('山田さんが入力中')).toBeInTheDocument();
    expect(screen.queryByText(/保存済みの内容/)).not.toBeInTheDocument();
  });

  test('ぶつかったときの保存済みの内容を，入力中の表示と一緒に出せる', () => {
    render(<SharedFieldStatus typing="山田さんが入力中" conflict="B 級" />);
    expect(screen.getByText(/保存済みの内容/)).toHaveTextContent('B 級');
    expect(screen.getByText('山田さんが入力中')).toBeInTheDocument();
  });
});
