import { Module } from '@nestjs/common';
import { ParcelStore } from '../parcels/parcel-store.js';
import { MerchantPricingController } from './merchant-pricing.controller.js';
import { MerchantPricingRepository } from './merchant-pricing.repository.js';
import { MerchantPricingService } from './merchant-pricing.service.js';
import { MerchantPricingVersions } from './merchant-pricing-versions.js';

@Module({
  controllers: [MerchantPricingController],
  providers: [ParcelStore, MerchantPricingRepository, MerchantPricingVersions, MerchantPricingService],
  exports: [MerchantPricingService, MerchantPricingVersions],
})
export class MerchantPricingModule {}
