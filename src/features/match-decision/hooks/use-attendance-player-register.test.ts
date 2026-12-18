import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { AttendanceDaySlot } from '@/types/attendance';

import { useAttendancePlayerRegister } from './use-attendance-player-register';

/**
 * 仕様（SPEC_01「対戦決定 > 出欠（調整さん）の反映」/ Issue #208）:
 * 一致する選手がいない名前から選手登録へ移る前に，参加者の選択（selectedParticipantIds）・時間帯（selectedAttendanceChoiceId）と，
 * その時間帯で回答が選手に当たっていた選手 ID（attendanceRegisterKnownPlayerIds）を sessionStorage に保存する．
 * 戻ったら，出欠と選手一覧を読み終えた時点で，保存した ID に無い（登録で新しく当たった）○ の選手だけを参加者に加える
 * （手で外した ○ の選手は選び直さない）
 */

const KNOWN_KEY = 'attendanceRegisterKnownPlayerIds';
const CHOICE_KEY = 'selectedAttendanceChoiceId';
const SELECTED_KEY = 'selectedParticipantIds';

function slot(answers: AttendanceDaySlot['answers'], choiceId = 'c1'): AttendanceDaySlot {
  return { choiceId, sheetId: 's1', sheetTitle: '12月', label: '12/18(金) 18:00-19:30', timeLabel: '18:00-19:30', answers };
}

type Props = { selectedSlot: AttendanceDaySlot | null; ready: boolean; playerIds: Set<string>; initial: string[] };

function setup(initialProps: Props) {
  return renderHook(
    ({ selectedSlot, ready, playerIds, initial }: Props) => {
      const [selectedIds, setSelectedIds] = useState(() => new Set(initial));
      const prepare = useAttendancePlayerRegister({ selectedSlot, ready, playerIds, selectedIds, setSelectedIds });
      return { prepare, selectedIds };
    },
    { initialProps },
  );
}

const ALL = new Set(['p1', 'p2', 'p3', 'p4', 'p5']);

describe('useAttendancePlayerRegister', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  describe('選手登録へ移る前（返り値の関数）', () => {
    test('参加者の選択・時間帯・その時間帯で選手に当たっていた選手 ID を保存する', () => {
      const s = slot({ p1: 1, p2: 2, p3: 3 });
      const { result } = setup({ selectedSlot: s, ready: true, playerIds: ALL, initial: ['p2', 'p4'] });

      act(() => result.current.prepare());

      expect(JSON.parse(sessionStorage.getItem(SELECTED_KEY) ?? 'null')).toEqual(['p2', 'p4']);
      expect(sessionStorage.getItem(CHOICE_KEY)).toBe('c1');
      expect(new Set(JSON.parse(sessionStorage.getItem(KNOWN_KEY) ?? '[]'))).toEqual(new Set(['p1', 'p2', 'p3']));
    });

    test('時間帯を選んでいなければ参加者の選択だけ保存し，時間帯と既知の選手は消す', () => {
      sessionStorage.setItem(CHOICE_KEY, 'old');
      sessionStorage.setItem(KNOWN_KEY, '["x"]');
      const { result } = setup({ selectedSlot: null, ready: true, playerIds: ALL, initial: ['p1'] });

      act(() => result.current.prepare());

      expect(JSON.parse(sessionStorage.getItem(SELECTED_KEY) ?? 'null')).toEqual(['p1']);
      expect(sessionStorage.getItem(CHOICE_KEY)).toBeNull();
      expect(sessionStorage.getItem(KNOWN_KEY)).toBeNull();
    });
  });

  describe('選手登録から戻ったとき', () => {
    test('保存した ID に無い ○ の選手（登録で新しく当たった選手）だけを参加者に加える', () => {
      // 行く前: p1（○）・p2（△）が当たっていた．利用者は p1 を手で外し，p4 を手で選んでいた
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify(['p1', 'p2']));
      // 戻った後: 登録で p3（○）と p5（△）が新しく当たった
      const s = slot({ p1: 1, p2: 2, p3: 1, p5: 2 });
      const { result } = setup({ selectedSlot: s, ready: true, playerIds: ALL, initial: ['p4'] });

      // p3 だけ加わる（手で外した p1 は選び直さない．△ の p5 は選ばない．手で選んだ p4 は残す）
      expect(result.current.selectedIds).toEqual(new Set(['p4', 'p3']));
    });

    test('出欠と選手一覧を読み終える（ready）まで加えず，読み終えたら加える', () => {
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify(['p1']));
      const s = slot({ p1: 1, p3: 1 });
      const { result, rerender } = setup({ selectedSlot: null, ready: false, playerIds: new Set(), initial: [] });

      expect(result.current.selectedIds).toEqual(new Set());

      rerender({ selectedSlot: s, ready: true, playerIds: ALL, initial: [] });

      expect(result.current.selectedIds).toEqual(new Set(['p3']));
    });

    test('選手一覧にいない選手（削除済み等）は加えない', () => {
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify([]));
      const s = slot({ p3: 1, gone: 1 });
      const { result } = setup({ selectedSlot: s, ready: true, playerIds: ALL, initial: [] });

      expect(result.current.selectedIds).toEqual(new Set(['p3']));
    });

    test('加えるのは 1 回だけ（その後に手で外した選手を再び加えない）', () => {
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify([]));
      const s = slot({ p3: 1 });
      const { result, rerender } = setup({ selectedSlot: s, ready: true, playerIds: ALL, initial: [] });
      expect(result.current.selectedIds).toEqual(new Set(['p3']));

      // 再描画しても（別の slot オブジェクトになっても）もう加えない
      rerender({ selectedSlot: slot({ p3: 1, p4: 1 }), ready: true, playerIds: new Set(ALL), initial: [] });
      expect(result.current.selectedIds).toEqual(new Set(['p3']));
    });

    test('保存は読み取ったら消す（次に開いたときに再び加えない）', () => {
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify(['p1']));
      setup({ selectedSlot: slot({ p3: 1 }), ready: true, playerIds: ALL, initial: [] });

      expect(sessionStorage.getItem(KNOWN_KEY)).toBeNull();
    });

    test('保存が無ければ（登録から戻ったのでなければ）選択を変えない', () => {
      const s = slot({ p1: 1, p3: 1 });
      const { result } = setup({ selectedSlot: s, ready: true, playerIds: ALL, initial: ['p2'] });

      expect(result.current.selectedIds).toEqual(new Set(['p2']));
    });

    test('戻ったときに時間帯を選んでいなければ選択を変えない', () => {
      sessionStorage.setItem(KNOWN_KEY, JSON.stringify([]));
      const { result } = setup({ selectedSlot: null, ready: true, playerIds: ALL, initial: ['p2'] });

      expect(result.current.selectedIds).toEqual(new Set(['p2']));
    });

    test('保存が壊れていれば（JSON でない・配列でない）何もしない', () => {
      for (const broken of ['{', '{"a":1}']) {
        sessionStorage.setItem(KNOWN_KEY, broken);
        const { result, unmount } = setup({ selectedSlot: slot({ p3: 1 }), ready: true, playerIds: ALL, initial: [] });
        expect(result.current.selectedIds).toEqual(new Set());
        unmount();
      }
    });
  });
});
