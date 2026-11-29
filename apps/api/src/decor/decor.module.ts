import { Module } from '@nestjs/common'
import { DecorController } from './decor.controller'
import { DecorService } from './decor.service'

@Module({
  controllers: [DecorController],
  providers: [DecorService],
})
export class DecorModule {}
