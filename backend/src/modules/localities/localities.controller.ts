import {
  Controller,
  Get,
  Header,
  Inject,
  Query,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccessTokenGuard } from '../auth/guards/access-token.guard.js';
import { parcelValidation } from '../parcels/parcel-http.js';
import {
  LocalityMatchDto,
  LocalityNearestDto,
  LocalitySearchDto,
} from './localities.dto.js';
import { LocalitiesService } from './localities.service.js';

/** OD-105: read-only platform locality reference list for authenticated users. */
@ApiTags('localities')
@ApiBearerAuth()
@UseGuards(AccessTokenGuard)
@UsePipes(parcelValidation)
@Controller('localities')
export class LocalitiesController {
  constructor(
    @Inject(LocalitiesService) private readonly localities: LocalitiesService,
  ) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  search(@Query() query: LocalitySearchDto) {
    return this.localities.search(query);
  }
  @Get('nearest')
  @Header('Cache-Control', 'private, no-store')
  nearest(@Query() query: LocalityNearestDto) {
    return this.localities.nearest(query);
  }
  @Get('match')
  @Header('Cache-Control', 'private, no-store')
  match(@Query() query: LocalityMatchDto) {
    return this.localities.match(query);
  }
}
