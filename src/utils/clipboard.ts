/**
 * 文字列をクリップボードにコピーする
 * @returns コピーできたか（権限が無い・navigator.clipboard が無い環境では false）
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 端末・ブラウザの設定で起こりうる失敗のため，ログには出さず，どう案内するかを呼び出し側に任せる
    return false;
  }
}
