import { Module } from '@nestjs/common';
import {
  LocalStorageAdapter,
  StorageAdapter,
  StorageService,
} from './storage.service';

@Module({
  providers: [
    LocalStorageAdapter,
    { provide: 'StorageAdapter', useExisting: LocalStorageAdapter },
    {
      provide: StorageService,
      useFactory: (adapter: StorageAdapter) => new StorageService(adapter),
      inject: [LocalStorageAdapter],
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
