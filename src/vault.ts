// language: TypeScript, file: src/vault.ts
// *AES-256-GCM box for refresh tokens. The master key file inherits the user-profile ACL on
//  Windows; wrapping that key with DPAPI is the hardening step, not a Phase 0 blocker.*
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Config } from "./config.ts";

export class Vault {
  readonly #key: Buffer;

  constructor(cfg: Config) {
    if (existsSync(cfg.keyPath)) {
      this.#key = readFileSync(cfg.keyPath);
    } else {
      this.#key = randomBytes(32);
      writeFileSync(cfg.keyPath, this.#key, { mode: 0o600 });
    }
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  }

  open(sealed: string): string {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.#key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  }
}
