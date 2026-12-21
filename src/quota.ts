// language: TypeScript, file: src/quota.ts
// *about.get returns numbers as strings and counts Gmail/Photos usage too, so free space is
//  limit - usage (total), not limit - usageInDrive.*
import { getAccount, listAccounts, setAccountStatus, updateQuota } from "./accounts.ts";
import type { Config } from "./config.ts";
import type { AccountRow, Db } from "./db.ts";
import { fetchQuota, DriveError } from "./drive.ts";
import { PoolError } from "./errors.ts";
import type { OAuthManager } from "./oauth.ts";

export class QuotaOracle {
  readonly #db: Db;
  readonly #oauth: OAuthManager;
  readonly #cfg: Config;

  constructor(db: Db, oauth: OAuthManager, cfg: Config) {
    this.#db = db;
    this.#oauth = oauth;
    this.#cfg = cfg;
  }

  async refresh(account: AccountRow, force = false): Promise<AccountRow> {
    const fresh = Date.now() - account.quota_updated_at < this.#cfg.quotaCacheTtlMs;
    if (!force && fresh && account.quota_limit > 0) return account;

    let token: string;
    try {
      token = await this.#oauth.accessTokenFor(account);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("invalid_grant")) {
        setAccountStatus(this.#db, account.id, "reauth");
        throw new PoolError(401, `conta ${account.email} precisa reconectar (refresh token morto)`);
      }
      throw err;
    }

    try {
      const q = await fetchQuota(token);
      updateQuota(this.#db, account.id, q.limit, q.usage);
      return { ...account, quota_limit: q.limit, quota_used: q.usage, quota_updated_at: Date.now() };
    } catch (err) {
      // granular consent lets a user uncheck Drive: the token is alive but useless here.
      // Rate-limit 403s are transient and must not flip the account to "reauth".
      const rateLimited = err instanceof DriveError && /rateLimit|dailyLimit/i.test(err.reason ?? "");
      if (err instanceof DriveError && (err.status === 401 || (err.status === 403 && !rateLimited))) {
        setAccountStatus(this.#db, account.id, "reauth");
        throw new PoolError(
          401,
          `conta ${account.email}: sem acesso ao Drive (${err.status}) — reconecte marcando o acesso ao Drive`,
        );
      }
      throw err;
    }
  }

  async refreshAll(force = false): Promise<AccountRow[]> {
    const out: AccountRow[] = [];
    for (const account of listAccounts(this.#db)) {
      if (account.status !== "active") {
        out.push(account);
        continue;
      }
      try {
        out.push(await this.refresh(account, force));
      } catch (err) {
        if (err instanceof PoolError) {
          out.push(getAccount(this.#db, account.id) ?? account);
          continue;
        }
        throw err;
      }
    }
    return out;
  }

  credit(accountId: number, bytes: number): void {
    this.#db
      .prepare("UPDATE accounts SET quota_used = quota_used + ?, quota_updated_at = ? WHERE id = ?")
      .run(bytes, Date.now(), accountId);
  }
}
