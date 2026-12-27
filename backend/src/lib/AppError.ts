export interface AppErrorOptions {
  readonly retryAfterSec?: number | null;
  readonly isOperational?: boolean;
}

export class AppError extends Error {
  public readonly status: number;
  public readonly statusCode: number;
  public readonly code: string;
  public readonly retryAfterSec: number | null;
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string = code,
    options: AppErrorOptions = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.status = statusCode;
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSec = options.retryAfterSec ?? null;
    this.isOperational = options.isOperational ?? true;
  }
}
