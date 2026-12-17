/**
 * use-match-decision の状態更新ロジック（純粋関数）のバレル
 *
 * 実体は ./reducers/ 配下のサブモジュールに分割されている。
 * 公開 API（従来この 1 ファイルから export していた関数群）を集約して再エクスポートする。
 */

// pair-helpers は内部専用の findPlayerById を含むため、公開対象のみ明示的に再エクスポートする
export {
  rebuildLockedIndices,
  shiftLockedIndices,
  createPair,
  replacePairPlayer,
} from './reducers/pair-helpers';
export * from './reducers/selection-reducers';
export * from './reducers/pair-reducers';
export * from './reducers/rest-reducers';
export * from './reducers/preference-reducers';
export * from './reducers/team-reducers';
