import { Global, Module } from '@nestjs/common';
import { CaslAbilityFactory } from '../../common/casl/casl-ability.factory.js';
import { RbacCacheService } from './rbac-cache.service.js';

@Global()
@Module({
  providers: [RbacCacheService, CaslAbilityFactory],
  exports: [RbacCacheService, CaslAbilityFactory],
})
export class RbacModule {}
