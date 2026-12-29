export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
  TOKEN_ENC_KEY: string;
  APP_PIN?: string;
  GEMINI_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export interface SessionPayload {
  sub: 'owner';
  iat: number;
  exp: number;
}

export interface AppVariables {
  session: SessionPayload;
}
