import path from 'node:path';

import ts from 'typescript';

/**
 * アクセス制御の静的検査（src/app/access-guard.test.ts）で使う，ソースの読み取り。
 * 文字列の検索ではなく構文木で読む（コメントや書式の違いに左右されないため）。
 */

export const HTTP_METHODS = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/** authenticate() に渡してよいロールの定数（src/lib/auth/roles.ts） */
const ROLE_CONSTANTS = ['WRITE_ROLES', 'ORG_SETTINGS_ROLES', 'MANAGE_ROLES'] as const;

/**
 * ハンドラーの認証のしかた。
 * - ALL_MEMBERS: authenticate()（そのかるた会のメンバー全員）
 * - 〜_ROLES: authenticate(〜_ROLES)
 * - LOGIN: getLoginUser() でログインだけを確かめる（かるた会を問わない）
 * - NONE: 共通の認証を使わない（公開，または独自の認証）
 */
export type HandlerAccess = 'ALL_MEMBERS' | (typeof ROLE_CONSTANTS)[number] | 'LOGIN' | 'NONE';

/** 読み取った結果。約束の形でなければ「違反: 理由」 */
export type DetectedAccess = HandlerAccess | `違反: ${string}`;

/** かるた会を問わない・公開のルートは，そうしてよい理由を書く */
export type ExpectedAccess =
  | Exclude<HandlerAccess, 'LOGIN' | 'NONE'>
  | { access: 'LOGIN' | 'NONE'; reason: string };

function parse(source: string, fileName = 'source.tsx'): ts.SourceFile {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
}

/** 構文木のどこかに条件を満たすノードがあるか */
function some(node: ts.Node, predicate: (node: ts.Node) => boolean): boolean {
  return predicate(node) || (ts.forEachChild(node, (child) => some(child, predicate) || undefined) ?? false);
}

/** `name(...)` の形の呼び出しか */
function isCallTo(node: ts.Node | undefined, name: string): node is ts.CallExpression {
  return !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
}

/** `const 変数 = await 式` の変数名（分割代入なら null）と式 */
function readAwaitedConst(statement: ts.Statement | undefined) {
  if (!statement || !ts.isVariableStatement(statement)) return null;
  const { declarations } = statement.declarationList;
  const [{ name, initializer }] = declarations;
  if (declarations.length !== 1 || !initializer || !ts.isAwaitExpression(initializer)) return null;
  return { name: ts.isIdentifier(name) ? name.text : null, awaited: initializer.expression };
}

/** `if (条件) return 値;`（波括弧があってもよい）の条件と戻り値 */
function readIfReturn(statement: ts.Statement | undefined) {
  if (!statement || !ts.isIfStatement(statement)) return null;
  const { thenStatement } = statement;
  const first = ts.isBlock(thenStatement) ? thenStatement.statements[0] : thenStatement;
  if (!first || !ts.isReturnStatement(first)) return null;
  return { condition: statement.expression, returned: first.expression };
}

/** `if (変数 instanceof NextResponse) return 変数;` か */
function returnsErrorResponse(statement: ts.Statement | undefined, name: string): boolean {
  const found = readIfReturn(statement);
  if (!found?.returned || !ts.isBinaryExpression(found.condition)) return false;
  const { left, operatorToken, right } = found.condition;
  return (
    operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
    left.getText() === name &&
    right.getText() === 'NextResponse' &&
    found.returned.getText() === name
  );
}

/** `if (!変数) return …;` か */
function returnsWhenMissing(statement: ts.Statement | undefined, name: string): boolean {
  const found = readIfReturn(statement);
  return !!found?.returned && found.condition.getText() === `!${name}`;
}

/** `const … = await params;`（`await context.params` も可）か */
function isParamsAwait(statement: ts.Statement): boolean {
  const awaited = readAwaitedConst(statement)?.awaited;
  if (!awaited) return false;
  return ts.isPropertyAccessExpression(awaited)
    ? awaited.name.text === 'params'
    : ts.isIdentifier(awaited) && awaited.text === 'params';
}

/** 名前を，別名を付けずに指定のモジュールから import しているか（同じ名前の別物を見分ける） */
function importsFrom(file: ts.SourceFile, name: string, modules: string[]): boolean {
  return file.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      modules.includes(s.moduleSpecifier.text) &&
      !!s.importClause?.namedBindings &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some((e) => e.name.text === name && !e.propertyName),
  );
}

function detectAccess(file: ts.SourceFile, body: ts.Block): DetectedAccess {
  const statements = [...body.statements];

  if (some(body, (node) => isCallTo(node, 'authenticate'))) {
    const index = statements.findIndex((s) => !isParamsAwait(s));
    const first = readAwaitedConst(statements[index]);
    if (!first?.name || !isCallTo(first.awaited, 'authenticate')) {
      return '違反: authenticate() を最初に `const auth = await authenticate(…)` の形で呼んでいない';
    }
    if (!returnsErrorResponse(statements[index + 1], first.name)) {
      return '違反: authenticate() の直後に，NextResponse の結果を return していない';
    }
    if (!importsFrom(file, 'authenticate', ['@/lib/auth/authenticate'])) {
      return '違反: authenticate が @/lib/auth/authenticate のものではない';
    }
    const args = first.awaited.arguments;
    if (args.length === 0) return 'ALL_MEMBERS';
    const role = ROLE_CONSTANTS.find((name) => name === args[0].getText());
    if (!role || !importsFrom(file, role, ['@/lib/auth/session', '@/lib/auth/roles'])) {
      return `違反: authenticate() に共通のロールの定数以外（${args[0].getText()}）を渡している`;
    }
    return role;
  }

  if (some(body, (node) => isCallTo(node, 'getLoginUser'))) {
    const index = statements.findIndex((s) => isCallTo(readAwaitedConst(s)?.awaited, 'getLoginUser'));
    const name = readAwaitedConst(statements[index])?.name;
    if (!name || !returnsWhenMissing(statements[index + 1], name)) {
      return '違反: getLoginUser() の直後に，未ログインのときの return が無い';
    }
    if (!importsFrom(file, 'getLoginUser', ['@/lib/auth/login-user'])) {
      return '違反: getLoginUser が @/lib/auth/login-user のものではない';
    }
    return 'LOGIN';
  }

  return 'NONE';
}

/** ファイルの直下で宣言された関数（function 宣言・`const x = () => {…}`）の本体 */
function findFunctionBody(file: ts.SourceFile, name: string): ts.Block | null {
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.body ?? null;
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name: declared, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declared) || declared.text !== name || !initializer) continue;
      if (!ts.isArrowFunction(initializer) && !ts.isFunctionExpression(initializer)) return null;
      return ts.isBlock(initializer.body) ? initializer.body : null;
    }
  }
  return null;
}

function bindingNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)));
}

/** export された名前 -> ファイルの中での名前（別のファイルから export し直したものは null） */
function readExports(file: ts.SourceFile): Map<string, string | null> {
  const exports = new Map<string, string | null>();
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const { exportClause, moduleSpecifier } = statement;
      if (!exportClause) exports.set('*', null);
      else if (ts.isNamedExports(exportClause)) {
        for (const e of exportClause.elements) {
          exports.set(e.name.text, moduleSpecifier ? null : (e.propertyName ?? e.name).text);
        }
      }
      continue;
    }
    const exported =
      ts.canHaveModifiers(statement) &&
      ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      exports.set(statement.name.text, statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const { name } of statement.declarationList.declarations) {
        for (const text of bindingNames(name)) exports.set(text, text);
      }
    }
  }
  return exports;
}

/** ルートのソースから，export された HTTP メソッドごとの認証のしかたを読む */
export function readRouteAccess(source: string): Record<string, DetectedAccess> {
  const file = parse(source);
  const result: Record<string, DetectedAccess> = {};
  for (const [exported, local] of readExports(file)) {
    if (exported !== '*' && !HTTP_METHODS.some((method) => method === exported)) continue;
    const body = local && findFunctionBody(file, local);
    result[exported] = body
      ? detectAccess(file, body)
      : '違反: ハンドラーの中身を読み取れない（同じファイルに関数として書く）';
  }
  return result;
}

/** 一覧と実際の違いを，直し方の分かる文で返す（一致なら空） */
export function compareRouteAccess(
  expected: Record<string, Record<string, ExpectedAccess>>,
  actual: Record<string, Record<string, DetectedAccess>>,
): string[] {
  const problems: string[] = [];
  for (const [route, methods] of Object.entries(actual)) {
    for (const [method, detected] of Object.entries(methods)) {
      const entry = expected[route]?.[method];
      if (!entry) {
        problems.push(
          `${method} ${route}: 一覧に無い（今の実装は ${detected}）。SPEC_02「権限ごとの操作範囲」でロールを決めて ROUTE_ACCESS に足す`,
        );
        continue;
      }
      const wanted = typeof entry === 'string' ? entry : entry.access;
      if (detected !== wanted) {
        problems.push(`${method} ${route}: 仕様は ${wanted}，実装は ${detected}。どちらが正しいか仕様で確かめる`);
      }
    }
  }
  for (const [route, methods] of Object.entries(expected)) {
    for (const method of Object.keys(methods)) {
      if (!actual[route]?.[method]) problems.push(`${method} ${route}: 一覧にあるが実装に無い。一覧から消す`);
    }
  }
  return problems;
}

/**
 * 指定のファイル（src からの相対パス．拡張子なし）を実行時に読み込むか。
 * import・export … from・import()・require() を見る。型だけの import は数えない
 */
export function importsModule(source: string, fileName: string, target: string): boolean {
  const resolvesToTarget = (specifier: ts.Node | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return false;
    const { text } = specifier;
    const resolved = text.startsWith('@/')
      ? text.slice(2)
      : text.startsWith('.')
        ? path.posix.join(path.posix.dirname(fileName), text)
        : text;
    return resolved.replace(/\.[jt]sx?$/, '') === target;
  };
  return some(parse(source, fileName), (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly =
        clause?.isTypeOnly ||
        (!!bindings &&
          !clause?.name &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((e) => e.isTypeOnly));
      return !typeOnly && resolvesToTarget(node.moduleSpecifier);
    }
    if (ts.isExportDeclaration(node)) return !node.isTypeOnly && resolvesToTarget(node.moduleSpecifier);
    if (ts.isCallExpression(node)) {
      const loads = node.expression.kind === ts.SyntaxKind.ImportKeyword || isCallTo(node, 'require');
      return loads && resolvesToTarget(node.arguments[0]);
    }
    return false;
  });
}

/** 識別子・文字列のどこかに指定の文字を含むか（コメントは見ない） */
export function mentions(source: string, text: string): boolean {
  return some(
    parse(source),
    (node) =>
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) &&
      node.text.includes(text),
  );
}

/** ログインの確認に使える Supabase Auth のメソッド */
const AUTH_LOOKUPS = ['getUser', 'getClaims', 'getSession'];

/**
 * Supabase Auth のログインの確認（`….auth.getUser()` 等）を直接使うか。
 * `['getUser']`・`const { getUser } = ….auth`・`const { auth } = supabase; auth.getUser()` も見つける
 */
export function usesAuthLookup(source: string): boolean {
  return some(parse(source), (node) => {
    if (ts.isPropertyAccessExpression(node)) return AUTH_LOOKUPS.includes(node.name.text);
    if (ts.isElementAccessExpression(node)) {
      return ts.isStringLiteralLike(node.argumentExpression) && AUTH_LOOKUPS.includes(node.argumentExpression.text);
    }
    return ts.isBindingElement(node) && AUTH_LOOKUPS.includes((node.propertyName ?? node.name).getText());
  });
}

/** サーバーアクションの 'use server'（ファイルの先頭・関数の中）があるか */
export function hasServerAction(source: string): boolean {
  return some(
    parse(source),
    (node) =>
      ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === 'use server',
  );
}

/** ブラウザに配られる NEXT_PUBLIC_ の環境変数のうち，秘密の値と分かる名前のもの */
export function findPublicSecrets(text: string): string[] {
  return text.match(/NEXT_PUBLIC_\w*(?:SERVICE_ROLE|SECRET)\w*/g) ?? [];
}
