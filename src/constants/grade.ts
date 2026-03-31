/** 区分名の最大文字数 */
export const GRADE_LABEL_MAX_LENGTH = 5;

/** プリセットテンプレートの区分選択肢 */
type PresetOption = {
  label: string;
  sortOrder: number;
};

/** プリセットテンプレート定義 */
export type GradePreset = {
  key: string;
  name: string;
  options: PresetOption[];
};

/** 3つのプリセットテンプレート（sort_order は年齢降順） */
export const GRADE_PRESETS: GradePreset[] = [
  {
    key: 'karuta-kai',
    name: 'かるた会用',
    options: [
      { label: '社会人', sortOrder: 1 },
      { label: '大学生', sortOrder: 2 },
      { label: '高校生', sortOrder: 3 },
      { label: '中学生', sortOrder: 4 },
      { label: '小学生', sortOrder: 5 },
    ],
  },
  {
    key: 'chukousei',
    name: '中高生用',
    options: [
      { label: '高3', sortOrder: 1 },
      { label: '高2', sortOrder: 2 },
      { label: '高1', sortOrder: 3 },
      { label: '中3', sortOrder: 4 },
      { label: '中2', sortOrder: 5 },
      { label: '中1', sortOrder: 6 },
    ],
  },
  {
    key: 'daigakusei',
    name: '大学生用',
    options: [
      { label: '院生', sortOrder: 1 },
      { label: '4回生', sortOrder: 2 },
      { label: '3回生', sortOrder: 3 },
      { label: '2回生', sortOrder: 4 },
      { label: '1回生', sortOrder: 5 },
    ],
  },
];
