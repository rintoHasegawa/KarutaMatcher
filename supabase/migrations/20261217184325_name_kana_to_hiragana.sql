-- ============================================================
-- 選手の読み（players.name_kana）をカタカナからひらがなに変える
-- ============================================================
-- 目的:
--   読み欄の入力をひらがなに統一した（画面・API ともひらがなと「ー」以外を受け付けない）ため，
--   既存の読みをひらがなに直す．列名 name_kana は変えない．
--   ひらがな以外の文字が残ると，編集画面で警告が出て更新ボタンが押せなくなるため，
--   旧 UI / API が通していたカタカナ以外の文字もここで片付ける．
--
-- 変換の規則（アプリの src/utils/kana.ts の normalizeLegacyNameKana と同じ）:
--   - ァ〜ヶ（U+30A1〜U+30F6）と ヽヾ を，対応するひらがな ぁ〜ゖ と ゝゞ に置き換える
--     （ヴ → ゔ，ヵヶ → ゕゖ を含む）
--   - 対応するひらがなの無い ヷヸヹヺ は，濁点を外した わ・ゐ・ゑ・を に寄せる
--   - ヿ（こと の合字）は こと にする
--   - 中黒「・」，二重ハイフン「゠」，空白類（全角空白を含む）は削除する
--   - 長音符「ー」はひらがなの読みでも使うのでそのまま残す
--
-- 方針:
--   - 論理削除済みの選手も直す（過去の対戦の表示・並べ替えで読みを使うため）
--   - 変わらない行は更新しない（変更履歴に余計な行を出さない）．
--     変わる行は変更履歴（audit_log_changes トリガー）に操作者「システム」の更新として記録される
--   - 変換後もひらがな以外（英字等）が残る行は自動では直せないのでそのままにし，件数を NOTICE で出す
-- ============================================================

CREATE FUNCTION pg_temp.normalize_name_kana(p_kana text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(
    replace(
      translate(
        p_kana,
        'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶヽヾヷヸヹヺ',
        'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖゝゞわゐゑを'
      ),
      'ヿ',
      'こと'
    ),
    '[・゠[:space:]　]',
    '',
    'g'
  )
$$;

UPDATE public.players p
SET name_kana = pg_temp.normalize_name_kana(p.name_kana)
WHERE p.name_kana IS DISTINCT FROM pg_temp.normalize_name_kana(p.name_kana);

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.players
  WHERE name_kana !~ '^[ぁ-ゖゝゞー]+$';

  IF v_count > 0 THEN
    RAISE NOTICE 'name_kana にひらがな以外の文字が残っている（または空の）選手が % 件あります．画面から読みを直してください', v_count;
  END IF;
END;
$$;

DROP FUNCTION pg_temp.normalize_name_kana(text);
