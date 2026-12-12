import { Global, Module } from '@nestjs/common';
import { StoredFilesService } from './stored-files.service.js';

/** OD-241: encrypted document storage shared by drivers and incidents. */
@Global()
@Module({
  providers: [StoredFilesService],
  exports: [StoredFilesService],
})
export class FilesModule {}
