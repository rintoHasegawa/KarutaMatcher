'use client';

/** 2〜4 個の選択肢から 1 つを選ぶ，横並びのボタン */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  /** 何を選ぶものかの説明（読み上げ用） */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-lg bg-gray-100 p-1">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`min-h-11 flex-1 rounded-md px-1 text-sm ${
              selected ? 'bg-surface font-bold text-accent shadow-sm' : 'text-gray-600'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
