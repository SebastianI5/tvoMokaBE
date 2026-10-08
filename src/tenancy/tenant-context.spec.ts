import { InternalServerErrorException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantContextService } from './tenant-context';

const fakeManager = {} as EntityManager;

describe('TenantContextService', () => {
  let service: TenantContextService;

  beforeEach(() => {
    service = new TenantContextService();
  });

  it('throws rather than returning a default when no context is active', () => {
    expect(() => service.get()).toThrow(InternalServerErrorException);
    expect(service.getOrNull()).toBeNull();
    expect(service.isBypass()).toBe(false);
  });

  it('exposes the context inside run()', async () => {
    await service.run(
      {
        companyId: 'company-a',
        userId: 'user-1',
        bypass: false,
        manager: fakeManager,
      },
      () => {
        expect(service.get().companyId).toBe('company-a');
        expect(service.requireCompanyId()).toBe('company-a');
        expect(service.manager()).toBe(fakeManager);
        return Promise.resolve();
      },
    );
  });

  it('does not leak the context after run() resolves', async () => {
    await service.run(
      {
        companyId: 'company-a',
        userId: null,
        bypass: false,
        manager: fakeManager,
      },
      () => Promise.resolve(),
    );
    expect(service.getOrNull()).toBeNull();
  });

  it('keeps concurrent contexts isolated from each other', async () => {
    const seen: string[] = [];

    const run = (companyId: string, delayMs: number) =>
      service.run(
        { companyId, userId: null, bypass: false, manager: fakeManager },
        async () => {
          await new Promise((r) => setTimeout(r, delayMs));
          // The whole point of AsyncLocalStorage: this must still be the
          // company this call started with, not whichever ran most recently.
          seen.push(service.requireCompanyId());
        },
      );

    await Promise.all([run('company-a', 20), run('company-b', 5)]);
    expect(seen.sort()).toEqual(['company-a', 'company-b']);
  });

  it('narrows the active context with set()', async () => {
    await service.run(
      { companyId: null, userId: null, bypass: false, manager: fakeManager },
      () => {
        service.set({
          companyId: 'company-a',
          userId: 'user-1',
          bypass: false,
          manager: fakeManager,
        });
        expect(service.requireCompanyId()).toBe('company-a');
        return Promise.resolve();
      },
    );
  });

  it('refuses set() outside a context instead of starting one', () => {
    expect(() =>
      service.set({
        companyId: 'company-a',
        userId: null,
        bypass: false,
        manager: fakeManager,
      }),
    ).toThrow(InternalServerErrorException);
  });

  it('refuses requireCompanyId() when the tenant is unresolved', async () => {
    await service.run(
      { companyId: null, userId: null, bypass: false, manager: fakeManager },
      () => {
        // Returning every tenant's rows would be the dangerous default here.
        expect(() => service.requireCompanyId()).toThrow(
          InternalServerErrorException,
        );
        return Promise.resolve();
      },
    );
  });
});
