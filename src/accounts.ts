// language: TypeScript, file: src/accounts.ts
import type { AccountRow, Db } from "./db.ts";

export function listAccounts(db: Db): AccountRow[] {
  return db.prepare("SELECT * FROM accounts ORDER BY id").all() as unknown as AccountRow[];
}

export function getAccount(db: Db, id: number): AccountRow | undefined {
  return (
    (db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as unknown as
      | AccountRow
      | undefined) ?? undefined
  );
}

export function addAccount(
  db: Db,
  input: { email: string; displayName: string | null; refreshTokenEnc: string; scope: string | null },
): AccountRow {
  const existing = db.prepare("SELECT id FROM accounts WHERE email = ?").get(input.email) as
    | { id: number }
    | undefined;
  if (existing) {
    db.prepare(
      "UPDATE accounts SET refresh_token_enc = ?, scope = ?, status = 'active' WHERE id = ?",
    ).run(input.refreshTokenEnc, input.scope, existing.id);
    return getAccount(db, existing.id)!;
  }
  const res = db
    .prepare(
      "INSERT INTO accounts (email, display_name, refresh_token_enc, scope, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run(input.email, input.displayName, input.refreshTokenEnc, input.scope, Date.now());
  return getAccount(db, Number(res.lastInsertRowid))!;
}

export function updateQuota(db: Db, id: number, limit: number, used: number): void {
  db.prepare(
    "UPDATE accounts SET quota_limit = ?, quota_used = ?, quota_updated_at = ? WHERE id = ?",
  ).run(Math.max(0, Math.trunc(limit)), Math.max(0, Math.trunc(used)), Date.now(), id);
}

export function setAccountStatus(db: Db, id: number, status: string): void {
  db.prepare("UPDATE accounts SET status = ? WHERE id = ?").run(status, id);
}

export function removeAccount(db: Db, id: number): void {
  db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
}
