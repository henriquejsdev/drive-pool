// language: TypeScript, file: src/settings.ts
// *Key/value settings in SQLite so the daemon owns them; placement and update behavior
//  change live, no restart.*
import type { Db } from "./db.ts";
import { PoolError } from "./errors.ts";

export type PlacementPolicy = "most_free" | "round_robin" | "affinity";

export interface Settings {
  placementPolicy: PlacementPolicy;
  reserveMb: number;
  autoUpdate: boolean;
}

const POLICIES: PlacementPolicy[] = ["most_free", "round_robin", "affinity"];
const DEFAULTS: Settings = { placementPolicy: "most_free", reserveMb: 100, autoUpdate: true };

export function getRaw(db: Db, key: string): string | undefined {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function setRaw(db: Db, key: string, value: string): void {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
}

export function readSettings(db: Db): Settings {
  const policy = getRaw(db, "placement_policy") as PlacementPolicy | undefined;
  const reserve = Number(getRaw(db, "reserve_mb") ?? DEFAULTS.reserveMb);
  return {
    placementPolicy: policy && POLICIES.includes(policy) ? policy : DEFAULTS.placementPolicy,
    reserveMb: Number.isFinite(reserve) ? reserve : DEFAULTS.reserveMb,
    autoUpdate: (getRaw(db, "auto_update") ?? "1") === "1",
  };
}

export function writeSettings(db: Db, patch: Partial<Settings>): Settings {
  if (patch.placementPolicy !== undefined) {
    if (!POLICIES.includes(patch.placementPolicy)) {
      throw new PoolError(400, `placementPolicy inválida (use: ${POLICIES.join(", ")})`);
    }
    setRaw(db, "placement_policy", patch.placementPolicy);
  }
  if (patch.reserveMb !== undefined) {
    const n = Math.trunc(patch.reserveMb);
    if (!Number.isFinite(n) || n < 0 || n > 102400) {
      throw new PoolError(400, "reserveMb fora do intervalo 0..102400");
    }
    setRaw(db, "reserve_mb", String(n));
  }
  if (patch.autoUpdate !== undefined) {
    if (typeof patch.autoUpdate !== "boolean") {
      throw new PoolError(400, "autoUpdate precisa ser true ou false");
    }
    setRaw(db, "auto_update", patch.autoUpdate ? "1" : "0");
  }
  return readSettings(db);
}
