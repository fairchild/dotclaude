/** Stands in for the module only the Workers runtime provides, so tests can import the hosted adapter. */
import { mock } from "bun:test";

mock.module("cloudflare:workers", () => ({
  DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} },
  WorkerEntrypoint: class { constructor(protected ctx: unknown, protected env: unknown) {} },
}));
