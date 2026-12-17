declare module 'node:sqlite' {
  export interface StatementSync {
    get(...params: Array<string | number | Uint8Array | null>): unknown;
    all(...params: Array<string | number | Uint8Array | null>): unknown[];
    setReturnArrays(enabled: boolean): void;
    run(...params: Array<string | number | Uint8Array | null>): {
      changes: number | bigint;
      lastInsertRowid: number | bigint;
    };
  }

  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
  }
}
