// language: TypeScript, file: src/router.ts
// *Placement: filter to accounts that can hold the file above the reserve, then the policy
//  decides. most_free is the safe default; round_robin spreads; affinity keeps a folder on
//  one account so reads are not scattered.*
import { listAccounts } from "./accounts.ts";
import type { AccountRow, Db } from "./db.ts";
import { PoolError } from "./errors.ts";
import type { QuotaOracle } from "./quota.ts";
import { getRaw, readSettings, setRaw } from "./settings.ts";
import { dirnameOf, escapeLike } from "./util.ts";

export interface Placement {
  account: AccountRow;
  free: number;
}

export class PlacementEngine {
  readonly #db: Db;
  readonly #quota: QuotaOracle;

  constructor(db: Db, quota: QuotaOracle) {
    this.#db = db;
    this.#quota = quota;
  }

  async pick(size: number, virtualPath = "/", exclude?: ReadonlySet<number>): Promise<Placement> {
    const accounts = listAccounts(this.#db).filter(
      (a) => a.status === "active" && !exclude?.has(a.id),
    );
    if (accounts.length === 0) {
      throw new PoolError(412, "nenhuma conta conectada: rode `npm run cli -- connect`");
    }

    const settings = readSettings(this.#db);
    const reserve = settings.reserveMb * 1024 * 1024;

    const live: Placement[] = [];
    for (const account of accounts) {
      try {
        const refreshed = await this.#quota.refresh(account);
        live.push({ account: refreshed, free: refreshed.quota_limit - refreshed.quota_used });
      } catch (err) {
        if (err instanceof PoolError) continue;
        throw err;
      }
    }
    if (live.length === 0) throw new PoolError(502, "nenhuma conta respondeu");

    const eligible = live.filter((c) => c.free - size >= reserve);
    if (eligible.length === 0) {
      const best = Math.max(...live.map((c) => c.free));
      throw new PoolError(
        507,
        `sem espaço: maior conta livre tem ${best} bytes, arquivo tem ${size} + reserva ${reserve}`,
      );
    }

    const byFree = [...eligible].sort((a, b) => b.free - a.free);

    switch (settings.placementPolicy) {
      case "round_robin": {
        const counter = Number(getRaw(this.#db, "round_robin_counter") ?? 0);
        const ordered = [...eligible].sort((a, b) => a.account.id - b.account.id);
        const pick = ordered[counter % ordered.length];
        setRaw(this.#db, "round_robin_counter", String(counter + 1));
        return pick;
      }
      case "affinity": {
        const folder = dirnameOf(virtualPath);
        const rows = (
          folder === "/"
            ? this.#db
                .prepare(
                  "SELECT account_id, COUNT(*) AS n FROM files WHERE deleted_at IS NULL GROUP BY account_id",
                )
                .all()
            : this.#db
                .prepare(
                  "SELECT account_id, COUNT(*) AS n FROM files WHERE deleted_at IS NULL AND virtual_path LIKE ? ESCAPE '\\' GROUP BY account_id",
                )
                .all(`${escapeLike(folder)}/%`)
        ) as { account_id: number; n: number }[];
        const counts = new Map(rows.map((r) => [Number(r.account_id), Number(r.n)]));
        const scored = [...eligible].sort(
          (a, b) => (counts.get(b.account.id) ?? 0) - (counts.get(a.account.id) ?? 0) || b.free - a.free,
        );
        return (counts.get(scored[0].account.id) ?? 0) > 0 ? scored[0] : byFree[0];
      }
      default:
        return byFree[0];
    }
  }
}
