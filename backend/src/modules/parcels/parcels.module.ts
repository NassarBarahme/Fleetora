import { Module } from '@nestjs/common';
import { MerchantPricingModule } from '../merchant-pricing/merchant-pricing.module.js';
import { ProofsModule } from '../proofs/proofs.module.js';
import { ParcelStore } from './parcel-store.js';
import { ParcelLedger } from './parcel-ledger.js';
import { ParcelOperationsRepository } from './parcel-operations.repository.js';
import { ParcelFinanceRepository } from './parcel-finance.repository.js';
import { ParcelDashboardRepository } from './parcel-dashboard.repository.js';
import { ParcelsController } from './parcels.controller.js';
import { ReturnsController } from './returns.controller.js';
import {
  CollectionsController,
  FinancialController,
  SettlementsController,
} from './parcel-finance.controller.js';
import { ParcelDashboardController } from './parcel-dashboard.controller.js';
import { OverviewController } from './overview.controller.js';
import { OverviewRepository } from './overview.repository.js';
import { LookupController } from './lookup.controller.js';
import { LookupRepository } from './lookup.repository.js';
import { GlobalSearchController } from './global-search.controller.js';
import { GlobalSearchRepository } from './global-search.repository.js';
import { SearchLimiter } from './global-search.limiter.js';
@Module({
  imports: [MerchantPricingModule, ProofsModule],
  controllers: [
    LookupController,
    GlobalSearchController,
    ParcelsController,
    ReturnsController,
    CollectionsController,
    FinancialController,
    SettlementsController,
    ParcelDashboardController,
    OverviewController,
  ],
  providers: [
    LookupRepository,
    GlobalSearchRepository,
    { provide: SearchLimiter, useFactory: () => new SearchLimiter() },
    ParcelStore,
    ParcelLedger,
    ParcelOperationsRepository,
    ParcelFinanceRepository,
    ParcelDashboardRepository,
    OverviewRepository,
  ],
  exports: [ParcelOperationsRepository, ParcelFinanceRepository, ParcelStore],
})
export class ParcelsModule {}
