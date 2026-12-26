'use client';

/** 検索欄 */
export function SearchInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete="off"
      enterKeyHint="search"
      className="min-h-11 w-full rounded-lg border border-gray-300 px-3 placeholder:text-gray-500"
    />
  );
}
