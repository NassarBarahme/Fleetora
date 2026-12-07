import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';

type ExceptionBody = {
  message?: string | string[];
  code?: unknown;
  details?: unknown;
  retryAfterSeconds?: unknown;
};

const MAX_RETRY_AFTER_SECONDS = 86_400;

/** 429 only: a positive whole number of seconds the client should wait. */
function retryAfter(status: number, body: ExceptionBody | null) {
  const value = body?.retryAfterSeconds;
  return status === HttpStatus.TOO_MANY_REQUESTS &&
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= MAX_RETRY_AFTER_SECONDS
    ? value
    : undefined;
}

@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const status = exception.getStatus();
    const exceptionResponse = exception.getResponse() as string | ExceptionBody;
    const body =
      typeof exceptionResponse === 'object' && exceptionResponse !== null
        ? exceptionResponse
        : null;
    const message = body ? (body.message ?? exception.message) : exception.message;
    const retryAfterSeconds = retryAfter(status, body);
    if (retryAfterSeconds !== undefined)
      response.setHeader('Retry-After', String(retryAfterSeconds));

    response.status(status).json({
      success: false,
      data: null,
      message,
      // OD-90: optional stable error code and structured details; absent otherwise.
      ...(body && typeof body.code === 'string' ? { code: body.code } : {}),
      ...(body && typeof body.code === 'string' && body.details && typeof body.details === 'object'
        ? { details: body.details }
        : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      timestamp: new Date().toISOString(),
    });
  }
}
