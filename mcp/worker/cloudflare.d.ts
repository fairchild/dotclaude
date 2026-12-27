/** The Workers runtime surface this adapter uses. */
declare module "cloudflare:workers" {
  export class DurableObject<Env = unknown> {
    protected ctx: DurableObjectState;
    protected env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}
interface DurableObjectState {
  storage: {
    sql: { exec(query: string, ...bindings: Array<string | number | null | ArrayBuffer>): Iterable<Record<string, string | number | null | ArrayBuffer>> };
    transactionSync<T>(work: () => T): T;
  };
}
