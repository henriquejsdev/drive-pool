// language: TypeScript, file: src/vault.ts
// *AES-256-GCM box for refresh tokens. The master key file inherits the user-profile ACL on
//  Windows; wrapping that key with DPAPI is the hardening step, not a Phase 0 blocker.*
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Config } from "./config.ts";
import { PoolError } from "./errors.ts";

const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;

export class Vault {
  readonly #key: Buffer;

  constructor(cfg: Config) {
    if (existsSync(cfg.keyPath)) {
      const loaded = readFileSync(cfg.keyPath);
      if (loaded.length !== KEY_LEN) {
        throw new PoolError(
          500,
          `master.key inválida (${loaded.length} bytes, esperado ${KEY_LEN}); restaure o backup ou reconecte as contas`,
        );
      }
      this.#key = loaded;
    } else {
      const key = randomBytes(KEY_LEN);
      try {
        // wx: never overwrite a key another process created in the race
        writeFileSync(cfg.keyPath, key, { mode: 0o600, flag: "wx" });
        this.#key = key;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        // lost the race: another daemon wrote the key first, so read theirs
        const loaded = readFileSync(cfg.keyPath);
        if (loaded.length !== KEY_LEN) {
          throw new PoolError(
            500,
            `master.key inválida (${loaded.length} bytes, esperado ${KEY_LEN}); restaure o backup ou reconecte as contas`,
          );
        }
        this.#key = loaded;
      }
    }
  }

  seal(plain: string): string {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }

  open(sealed: string): string {
    const raw = Buffer.from(sealed, "base64");
    if (raw.length < IV_LEN + TAG_LEN) {
      throw new PoolError(500, "refresh token cifrado corrompido; reconecte a conta");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#key, raw.subarray(0, IV_LEN));
      decipher.setAuthTag(raw.subarray(IV_LEN, IV_LEN + TAG_LEN));
      return Buffer.concat([
        decipher.update(raw.subarray(IV_LEN + TAG_LEN)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new PoolError(500, "não consegui abrir o refresh token (master.key mudou?); reconecte a conta");
    }
  }
}
