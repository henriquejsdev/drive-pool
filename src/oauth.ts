// language: TypeScript, file: src/oauth.ts
// *PKCE flow against a Desktop-app OAuth client. Gotcha: while the consent screen is in
//  "Testing" status Google expires every refresh token after 7 days; publish it (even
//  unverified) to keep tokens alive.*
import { createHash, randomBytes } from "node:crypto";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import type { Config } from "./config.ts";
import type { AccountRow } from "./db.ts";
import { PoolError } from "./errors.ts";
import type { Vault } from "./vault.ts";

interface PendingAuth {
  verifier: string;
  createdAt: number;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

export interface ConnectedIdentity {
  email: string;
  displayName: string | null;
  refreshToken: string;
  scope: string | null;
}

export class OAuthManager {
  readonly #cfg: Config;
  readonly #vault: Vault;
  readonly #pending = new Map<string, PendingAuth>();
  readonly #tokens = new Map<number, CachedToken>();

  constructor(cfg: Config, vault: Vault) {
    this.#cfg = cfg;
    this.#vault = vault;
  }

  #client(): OAuth2Client {
    if (!this.#cfg.clientId || !this.#cfg.clientSecret) {
      throw new PoolError(412, "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET ausentes no .env");
    }
    return new OAuth2Client({
      clientId: this.#cfg.clientId,
      clientSecret: this.#cfg.clientSecret,
      redirectUri: this.#cfg.redirectUri,
    });
  }

  startFlow(): string {
    const client = this.#client();
    const state = randomBytes(16).toString("hex");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    for (const [key, value] of this.#pending) {
      if (Date.now() - value.createdAt > 10 * 60_000) this.#pending.delete(key);
    }
    // cap pending flows so a spammed connect button cannot grow the map forever
    while (this.#pending.size >= 32) {
      const oldest = this.#pending.keys().next().value;
      if (oldest === undefined) break;
      this.#pending.delete(oldest);
    }
    this.#pending.set(state, { verifier, createdAt: Date.now() });
    return client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: this.#cfg.scopes,
      state,
      code_challenge: challenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
  }

  async completeFlow(code: string, state: string): Promise<ConnectedIdentity> {
    const pending = this.#pending.get(state);
    if (!pending || Date.now() - pending.createdAt > 10 * 60_000) {
      throw new PoolError(400, "state inválido ou expirado; rode connect de novo");
    }
    this.#pending.delete(state);
    const client = this.#client();
    const { tokens } = await client.getToken({ code, codeVerifier: pending.verifier });
    if (!tokens.refresh_token) {
      throw new PoolError(
        502,
        "Google não devolveu refresh_token; revogue o acesso do app na conta e conecte de novo",
      );
    }
    if (!tokens.access_token) throw new PoolError(502, "Google não devolveu access_token");
    // granular consent: the user can uncheck Drive and still click through
    const granted = (tokens.scope ?? "").split(" ");
    if (!granted.includes("https://www.googleapis.com/auth/drive")) {
      throw new PoolError(
        400,
        "o acesso ao Drive não foi marcado na tela de consentimento; repita o connect e marque a caixa do Google Drive",
      );
    }
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!res.ok) throw new PoolError(502, `userinfo: ${res.status} ${await res.text()}`);
    const info = (await res.json()) as { email?: string; name?: string };
    if (!info.email) throw new PoolError(502, "userinfo sem email");
    return {
      email: info.email,
      displayName: info.name ?? null,
      refreshToken: tokens.refresh_token,
      scope: tokens.scope ?? null,
    };
  }

  async accessTokenFor(account: AccountRow): Promise<string> {
    const cached = this.#tokens.get(account.id);
    if (cached && cached.expiresAt - Date.now() > 60_000) return cached.token;

    const client = this.#client();
    client.setCredentials({ refresh_token: this.#vault.open(account.refresh_token_enc) });
    try {
      const { token } = await client.getAccessToken();
      if (!token) throw new PoolError(502, `conta ${account.email}: sem access token`);
      // google-auth-library exposes the expiry in ms; refresh a bit early
      const expiresAt =
        typeof client.credentials.expiry_date === "number"
          ? client.credentials.expiry_date
          : Date.now() + 5 * 60_000;
      this.#tokens.set(account.id, { token, expiresAt });
      return token;
    } catch (err) {
      if (err instanceof PoolError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("invalid_grant")) {
        this.#tokens.delete(account.id);
        throw new PoolError(401, `conta ${account.email} precisa reconectar (invalid_grant)`);
      }
      throw new PoolError(502, `token de ${account.email}: ${msg.slice(0, 300)}`);
    }
  }

  invalidate(accountId: number): void {
    this.#tokens.delete(accountId);
  }

  seal(refreshToken: string): string {
    return this.#vault.seal(refreshToken);
  }
}
