import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';

@Catch()
export class ProblemJsonFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemJsonFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : null;

    let detail: string | string[] =
      typeof exceptionResponse === 'string'
        ? exceptionResponse
        : ((exceptionResponse as { message?: string | string[] } | null)
            ?.message ?? 'Internal server error');

    // Never leak stack/driver strings on 500s (HttpException or raw Error)
    if (status >= 500) {
      detail = 'Internal server error';
    }

    // The response deliberately says little; the log has to say enough to
    // diagnose. Without this, a failure that surfaces as a bare 401 or 500
    // leaves nothing behind to work from.
    if (status >= 500 || !(exception instanceof HttpException)) {
      this.logger.error(
        exception instanceof Error ? exception.stack : String(exception),
        'Unhandled exception',
      );
    } else if (status === 401) {
      this.logger.debug(
        `401: ${exception instanceof Error ? exception.message : ''}`,
      );
    }

    response
      .status(status)
      .type('application/problem+json')
      .json({
        type: 'about:blank',
        title: HttpStatus[status] ?? 'Error',
        status,
        detail: Array.isArray(detail) ? detail.join(', ') : detail,
      });
  }
}
