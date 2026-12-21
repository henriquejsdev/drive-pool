// language: TypeScript, file: src/errors.ts
export class PoolError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "PoolError";
  }
}
