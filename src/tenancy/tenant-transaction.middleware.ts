import { Injectable, NestMiddleware } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { NextFunction, Request, Response } from 'express';
import { DataSource, QueryRunner } from 'typeorm';
import { TenantContextService } from './tenant-context';

/**
 * Opens one transaction per request and runs the rest of the request inside a
 * tenant context bound to it.
 *
 * `SET LOCAL` is transaction-scoped, which is what makes it safe behind a
 * connection pool: whatever the request sets is discarded when the transaction
 * ends, so a pooled connection cannot carry one tenant's identity into another
 * request. A session-level `SET` would do exactly that.
 *
 * The tenant is not known here — it comes from the JWT, decoded by a guard,
 * and guards run after middleware. The context therefore starts with
 * `companyId: null`, which resolves to no rows under RLS. That is the right
 * default: code reaching the database before the tenant guard sees nothing
 * rather than everything.
 */
@Injectable()
export class TenantTransactionMiddleware implements NestMiddleware {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    void this.handle(req, res, next);
  }

  private async handle(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();

    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();

      // A read-only transaction for safe methods: it costs nothing and turns
      // an accidental write on a read path into an error instead of a change.
      if (req.method === 'GET' || req.method === 'HEAD') {
        await queryRunner.query('SET TRANSACTION READ ONLY');
      }
    } catch (err) {
      await queryRunner.release();
      next(err);
      return;
    }

    // Express drives the rest of the request, so the middleware cannot simply
    // await the handler chain. Settling on the response lifecycle is what ties
    // the transaction's lifetime to the request's.
    const responseSettled = this.waitForResponse(res);

    // `run` keeps the store alive for everything scheduled synchronously by
    // `next()` and for the async continuations that follow from it. It returns
    // the same promise passed back from the callback, so awaiting it here is
    // what ties the transaction's lifetime to the response.
    await this.tenantContext.run(
      {
        companyId: null,
        userId: null,
        bypass: false,
        manager: queryRunner.manager,
      },
      () => {
        next();
        return responseSettled;
      },
    );
    await this.finalise(queryRunner, res);
  }

  private waitForResponse(res: Response): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      // `finish` covers a completed response; `close` covers a client that
      // disconnected mid-flight. Without the latter, an aborted request would
      // leak both a pooled connection and an open transaction.
      res.on('finish', settle);
      res.on('close', settle);
    });
  }

  private async finalise(
    queryRunner: QueryRunner,
    res: Response,
  ): Promise<void> {
    try {
      if (queryRunner.isTransactionActive) {
        // Anything from 4xx up rolls back: a handler that threw after writing
        // must not leave those writes behind. An aborted request (no status
        // written) rolls back for the same reason.
        const failed = !res.writableEnded || res.statusCode >= 400;
        if (failed) {
          await queryRunner.rollbackTransaction();
        } else {
          await queryRunner.commitTransaction();
        }
      }
    } catch {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction().catch(() => undefined);
      }
    } finally {
      await queryRunner.release();
    }
  }
}
