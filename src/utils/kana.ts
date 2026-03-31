/** ひらがなをカタカナに変換する */
export function toKatakana(str: string): string {
  return str.replace(/[\u3041-\u3096]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) + 0x60),
  );
}

/** カタカナのみで構成されているか判定する（空文字はtrue） */
export function isKatakanaOnly(str: string): boolean {
  return str === '' || /^[\u30A0-\u30FF\u30FC]+$/.test(str);
}
