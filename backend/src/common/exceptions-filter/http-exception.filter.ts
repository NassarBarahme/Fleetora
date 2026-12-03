import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
} from '@nestjs/common';
import { Response } from 'express';

type ExceptionBody = {
  message?: string | string[];
  code?: unknown;
  details?: unknown;
};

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

    response.status(status).json({
      success: false,
      data: null,
      message,
      // OD-90: optional stable error code and structured details; absent otherwise.
      ...(body && typeof body.code === 'string' ? { code: body.code } : {}),
      ...(body && typeof body.code === 'string' && body.details && typeof body.details === 'object'
        ? { details: body.details }
        : {}),
      timestamp: new Date().toISOString(),
    });
  }
}
