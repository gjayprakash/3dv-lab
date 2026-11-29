import { Global, Module } from '@nestjs/common'
import { StorageService } from './storage.service'

/** Global like Prisma: every library that keeps a file reaches the bucket the same way. */
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
