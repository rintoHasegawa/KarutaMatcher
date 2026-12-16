import { render, screen, within } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { readGuide } from '@/features/help/utils/read-guide';

import { GuideMarkdown } from './GuideMarkdown';

const SAMPLE = [
  '# タイトル',
  '',
  '> 要約の文',
  '',
  '## 節見出し',
  '',
  '本文の **強調** と `コード` と [リンク](https://example.com/)．',
  '',
  '- 項目 A',
  '- 項目 B',
  '',
  '1. 手順 1',
  '2. 手順 2',
  '',
  '| 権限 | 説明 |',
  '| --- | --- |',
  '| マスター | すべての操作 |',
  '| 閲覧 | 見るだけ |',
].join('\n');

describe('GuideMarkdown', () => {
  test('見出しが h1・h2 として描画される', () => {
    render(<GuideMarkdown markdown={SAMPLE} />);

    expect(screen.getByRole('heading', { level: 1, name: 'タイトル' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '節見出し' })).toBeInTheDocument();
  });

  test('箇条書き・番号付きリストがリストとして描画される', () => {
    render(<GuideMarkdown markdown={SAMPLE} />);

    const lists = screen.getAllByRole('list');
    expect(lists).toHaveLength(2);
    expect(lists[0].tagName).toBe('UL');
    expect(within(lists[0]).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '項目 A',
      '項目 B',
    ]);
    expect(lists[1].tagName).toBe('OL');
    expect(within(lists[1]).getAllByRole('listitem')).toHaveLength(2);
  });

  test('GFM の表が table として描画される', () => {
    render(<GuideMarkdown markdown={SAMPLE} />);

    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '権限',
      '説明',
    ]);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByRole('cell', { name: 'マスター' })).toBeInTheDocument();
  });

  test('引用・強調・コード・リンクが対応する要素になる', () => {
    const { container } = render(<GuideMarkdown markdown={SAMPLE} />);

    expect(container.querySelector('blockquote')).toHaveTextContent('要約の文');
    expect(container.querySelector('strong')).toHaveTextContent('強調');
    expect(container.querySelector('code')).toHaveTextContent('コード');
    expect(screen.getByRole('link', { name: 'リンク' })).toHaveAttribute(
      'href',
      'https://example.com/',
    );
  });

  test('生の Markdown 記号（#・|・**・>）が本文に残らない', () => {
    const { container } = render(<GuideMarkdown markdown={SAMPLE} />);
    const text = container.textContent ?? '';

    expect(text).not.toMatch(/(^|\n)#/);
    expect(text).not.toContain('|');
    expect(text).not.toContain('**');
    expect(text).not.toContain('---');
    expect(text).not.toContain('>');
  });

  test('構文木（node）が DOM の属性として出力されない', () => {
    const { container } = render(<GuideMarkdown markdown={SAMPLE} />);

    expect(container.querySelector('[node]')).toBeNull();
  });

  test('実際のガイドを描画すると H1 が 1 つ・表が 1 つ以上あり，表の区切り記号が残らない', async () => {
    const markdown = await readGuide();

    const { container } = render(<GuideMarkdown markdown={markdown} />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain('| --- |');
    expect(container.textContent).not.toMatch(/(^|\n)## /);
  });
});
