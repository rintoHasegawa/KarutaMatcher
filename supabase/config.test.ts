// @vitest-environment node
/**
 * Supabase の認証設定（supabase/config.toml）の回帰テスト
 *
 * ローカル（[auth]）のログイン後の戻り先の許可リストに，ワークツリーで使う開発サーバーのポート
 * （3000〜3005）が 127.0.0.1・localhost の両方で含まれていること，
 * staging・本番（[remotes.*.auth]）の許可リストにローカルの URL が混ざっていないことを守る．
 * 手順・理由は docs/02_ENV/ENV_04_開発コマンド.md「ワークツリーでの開発サーバー」．
 * TOML パーサーは依存に無いため，必要な部分だけをテキストとして読み取る．
 */
import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, test } from 'vitest';

const configPath = path.resolve(__dirname, 'config.toml');

/** 行コメントを取り除く（この検査で扱う値の文字列には # が含まれない前提） */
function stripComment(line: string): string {
  return line.replace(/#.*$/, '').trim();
}

/** テーブル名（[auth] 等）ごとに，そのテーブル直下の行（コメント除去済み）をまとめる */
function parseTables(toml: string): Map<string, string[]> {
  const tables = new Map<string, string[]>();
  let current = '';
  tables.set(current, []);
  for (const raw of toml.split('\n')) {
    const line = stripComment(raw);
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      current = header[1].trim();
      tables.set(current, []);
      continue;
    }
    if (line !== '') tables.get(current)!.push(line);
  }
  return tables;
}

/** テーブル内のキーの値（文字列または文字列の配列．配列は複数行も可）を取り出す */
function readValue(lines: string[], key: string): string | string[] | undefined {
  const start = lines.findIndex((line) => line.startsWith(`${key} =`) || line.startsWith(`${key}=`));
  if (start === -1) return undefined;
  let text = lines[start].slice(lines[start].indexOf('=') + 1).trim();
  if (text.startsWith('[')) {
    let i = start;
    while (!text.includes(']')) {
      i += 1;
      if (i >= lines.length) throw new Error(`${key} の配列が閉じられていない`);
      text += lines[i];
    }
    return [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  }
  const str = text.match(/^"([^"]*)"$/);
  return str ? str[1] : text;
}

const tables = parseTables(readFileSync(configPath, 'utf8'));

function redirectUrls(table: string): string[] {
  const lines = tables.get(table);
  if (!lines) throw new Error(`[${table}] が無い`);
  const value = readValue(lines, 'additional_redirect_urls');
  if (!Array.isArray(value)) throw new Error(`[${table}] の additional_redirect_urls が配列でない`);
  return value;
}

const DEV_PORTS = [3000, 3001, 3002, 3003, 3004, 3005];
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];
const isLocalUrl = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);

describe('supabase/config.toml の認証設定', () => {
  describe('ローカル（[auth]）', () => {
    test.each(DEV_PORTS.flatMap((port) => LOCAL_HOSTS.map((host) => [host, port] as const)))(
      'http://%s:%i/** が戻り先として許可されている',
      (host, port) => {
        expect(redirectUrls('auth')).toContain(`http://${host}:${port}/**`);
      },
    );

    test('許可しているのはローカルの 3000〜3005 だけである（範囲外のポート・外部ホストを含まない）', () => {
      const expected = DEV_PORTS.flatMap((port) =>
        LOCAL_HOSTS.map((host) => `http://${host}:${port}/**`),
      );
      expect([...redirectUrls('auth')].sort()).toEqual([...expected].sort());
    });

    test('重複した URL が無い', () => {
      const urls = redirectUrls('auth');
      expect(new Set(urls).size).toBe(urls.length);
    });

    test('site_url はローカルの 3000 のままである（範囲外のポートのときの既定の戻り先）', () => {
      expect(readValue(tables.get('auth')!, 'site_url')).toBe('http://127.0.0.1:3000');
    });
  });

  describe.each(['staging', 'production'])('%s（[remotes.%s.auth]）', (remote) => {
    const table = `remotes.${remote}.auth`;

    test('additional_redirect_urls を独自に定義している（ローカルの許可リストを引き継がない）', () => {
      expect(redirectUrls(table).length).toBeGreaterThan(0);
    });

    test('ローカルの URL（127.0.0.1・localhost）を含まない', () => {
      expect(redirectUrls(table).filter(isLocalUrl)).toEqual([]);
    });

    test('https の URL だけを許可している', () => {
      for (const url of redirectUrls(table)) {
        expect(url).toMatch(/^https:\/\//);
      }
    });

    test('site_url がローカルの URL でない', () => {
      const siteUrl = readValue(tables.get(table)!, 'site_url');
      expect(typeof siteUrl).toBe('string');
      expect(isLocalUrl(siteUrl as string)).toBe(false);
    });
  });
});
