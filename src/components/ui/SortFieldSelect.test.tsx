import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { SortFieldSelect } from './SortFieldSelect';

const optionLabels = () => screen.getAllByRole('option').map((option) => option.textContent);

describe('SortFieldSelect', () => {
  test('設定の順に項目を並べ，余分な項目は出さない', () => {
    render(<SortFieldSelect value="rank" order={['grade', 'rank', 'name']} onChange={vi.fn()} />);
    expect(optionLabels()).toEqual(['区分順', '級順', '名前順']);
    expect(screen.getByRole('combobox')).toHaveDisplayValue('級順');
  });

  test('当てはまる項目が無いときは placeholder を表示し，どの項目も選べる', async () => {
    const onChange = vi.fn();
    render(<SortFieldSelect value="" placeholder="勝率(降順)" onChange={onChange} />);
    expect(screen.getByRole('combobox')).toHaveDisplayValue('勝率(降順)');
    await userEvent.selectOptions(screen.getByRole('combobox'), '名前順');
    expect(onChange).toHaveBeenCalledWith('name');
  });
});
