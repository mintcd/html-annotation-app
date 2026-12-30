// Cloudflare Worker env accessor injected by worker/index.ts.

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ success: boolean; results: T[] }>;
  run<T = Record<string, unknown>>(): Promise<{ success: boolean; results: T[] }>;
}

export interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[],
  ): Promise<{ success: boolean; results: T[] }[]>;
}

export interface R2ObjectBodyBinding {
  text(): Promise<string>;
}

export interface R2BucketBinding {
  get(key: string): Promise<R2ObjectBodyBinding | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface Env {
  DB: D1DatabaseBinding;
  WEBPAGES_BUCKET: R2BucketBinding;
  ASSETS: { fetch(request: Request): Promise<Response> };
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
  BROWSER_WORKER_URL?: string;
  BROWSER_WORKER_TOKEN?: string;
  [key: string]: unknown;
}

declare global {
  var __env: Env | undefined;
  var __origin: string | undefined;
}

export function getEnv(): Env {
  const env = globalThis.__env;
  if (!env) throw new Error("Cloudflare env not available (missing globalThis.__env)");
  return env;
}
