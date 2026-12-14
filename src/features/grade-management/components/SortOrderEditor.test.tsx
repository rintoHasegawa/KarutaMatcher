import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { SortField } from '@/constants/sort';

import { SortOrderEditor } from './SortOrderEditor';

const order: SortField[] = ['name', 'rank', 'grade'];

/** ラベルのテキストから行要素（並べ替え単位の div）を取得する */
function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).parentElement;
  if (!row) throw new Error(`row not found: ${text}`);
  return row;
}

const ROW_HEIGHT = 30;

/** jsdom はレイアウトを持たないため，行の高さ・コンテナの位置を固定値で返すようにする */
function stubLayout() {
  return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ top: 0, left: 0, right: 100, bottom: ROW_HEIGHT, width: 100, height: ROW_HEIGHT, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
  );
}

/** from の行を掴んで to の行の位置まで動かし，コンテナにドロップする */
function simulateDrag(fromText: string, toText: string) {
  const from = rowOf(fromText);
  const to = rowOf(toText);
  const container = from.parentElement as HTMLElement;
  const toIndex = Array.from(container.children).indexOf(to);
  const clientY = toIndex * ROW_HEIGHT + ROW_HEIGHT / 2;
  const dataTransfer = { setData: vi.fn(), getData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(from, { dataTransfer });
  // jsdom の DragEvent は clientY を init から受け取らないため，イベントに直接定義する
  const dragOver = createEvent.dragOver(container, { dataTransfer });
  Object.defineProperty(dragOver, 'clientY', { value: clientY });
  fireEvent(container, dragOver);
  fireEvent.drop(container, { dataTransfer });
  fireEvent.dragEnd(from, { dataTransfer });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SortOrderEditor', () => {
  test('見出しと全ソート項目が指定順に表示される', () => {
    render(<SortOrderEditor label="ソート項目の並び順" order={order} onChange={vi.fn()} />);

    expect(screen.getByText('ソート項目の並び順')).toBeInTheDocument();
    const labels = ['名前順', '級順', '区分順'].map((t) => screen.getByText(t));
    // DOM 上の並びが order と一致する
    for (let i = 0; i < labels.length - 1; i++) {
      expect(labels[i].compareDocumentPosition(labels[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  test('order の並びが変わると表示順も変わる', () => {
    render(<SortOrderEditor label="並び順" order={['grade', 'name', 'rank']} onChange={vi.fn()} />);

    const grade = screen.getByText('区分順');
    const name = screen.getByText('名前順');
    expect(grade.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('通常時はドラッグハンドルが表示され，各行が draggable で cursor-grab が付く', () => {
    render(<SortOrderEditor label="並び順" order={order} onChange={vi.fn()} />);

    expect(screen.getAllByText('⠿')).toHaveLength(3);
    ['名前順', '級順', '区分順'].forEach((t) => {
      const row = rowOf(t);
      expect(row).toHaveAttribute('draggable', 'true');
      expect(row).toHaveClass('cursor-grab');
    });
  });

  test('通常時はドラッグで並べ替えると新しい並び順で onChange が呼ばれる', () => {
    stubLayout();
    const onChange = vi.fn();
    render(<SortOrderEditor label="並び順" order={order} onChange={onChange} />);

    simulateDrag('名前順', '区分順');

    expect(onChange).toHaveBeenCalledWith(['rank', 'grade', 'name']);
  });

  describe('readOnly（viewer 向け表示のみ）', () => {
    test('全ソート項目のラベルは表示される', () => {
      render(<SortOrderEditor label="ソート項目の並び順" order={order} onChange={vi.fn()} readOnly />);

      expect(screen.getByText('ソート項目の並び順')).toBeInTheDocument();
      expect(screen.getByText('名前順')).toBeInTheDocument();
      expect(screen.getByText('級順')).toBeInTheDocument();
      expect(screen.getByText('区分順')).toBeInTheDocument();
    });

    test('ドラッグハンドルが表示されない', () => {
      render(<SortOrderEditor label="並び順" order={order} onChange={vi.fn()} readOnly />);

      expect(screen.queryByText('⠿')).not.toBeInTheDocument();
    });

    test('各行はドラッグできず，cursor-grab も付かない', () => {
      const { container } = render(<SortOrderEditor label="並び順" order={order} onChange={vi.fn()} readOnly />);

      ['名前順', '級順', '区分順'].forEach((t) => {
        const row = rowOf(t);
        expect(row).toHaveAttribute('draggable', 'false');
        expect(row).not.toHaveClass('cursor-grab');
      });
      expect(container.querySelector('[draggable="true"]')).toBeNull();
      expect(container.querySelector('.cursor-grab')).toBeNull();
    });

    test('ドラッグ操作を試みても onChange は呼ばれない', () => {
      stubLayout();
      const onChange = vi.fn();
      render(<SortOrderEditor label="並び順" order={order} onChange={onChange} readOnly />);

      simulateDrag('名前順', '区分順');

      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
