import { FilesInterceptor } from '@nestjs/platform-express';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { INCIDENT_PHOTO_LIMITS } from '../files/document-photo.policy.js';
import { MAX_INCIDENT_PHOTOS } from './incident-rules.js';

/** The parts of a multer file the incident upload reads. */
export type UploadedIncidentPhoto = { buffer: Buffer; mimetype: string };

export const incidentPhotoTooLarge = () =>
  new HttpException({ message: 'Each photo must be 1.5 MB or smaller', code: 'FILE_TOO_LARGE' }, HttpStatus.PAYLOAD_TOO_LARGE);
export const tooManyPhotos = () =>
  new BadRequestException({ message: `Send at most ${MAX_INCIDENT_PHOTOS} photos`, code: 'INCIDENT_TOO_MANY_PHOTOS' });

// OD-245: memory storage; the photos field (one more than allowed, so the
// service can say "too many" plainly) and the report's text fields.
const Upload = FilesInterceptor('photos', MAX_INCIDENT_PHOTOS + 1, {
  limits: {
    fileSize: INCIDENT_PHOTO_LIMITS.maxBytes,
    files: MAX_INCIDENT_PHOTOS + 1,
    fields: 12,
    fieldSize: 4096,
    parts: MAX_INCIDENT_PHOTOS + 13,
  },
});

/** Maps multer failures to stable codes (see ProofUploadInterceptor). */
@Injectable()
export class IncidentUploadInterceptor implements NestInterceptor {
  private readonly upload = new Upload();
  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await this.upload.intercept(context, next);
    } catch (error) {
      if (error instanceof HttpException) {
        if (error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE) throw incidentPhotoTooLarge();
        if (/unexpected field|too many/i.test(error.message)) throw tooManyPhotos();
        throw new BadRequestException({ message: 'The upload is not valid', code: 'INCIDENT_UPLOAD_INVALID' });
      }
      const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
      if (code === 'LIMIT_FILE_SIZE') throw incidentPhotoTooLarge();
      if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') throw tooManyPhotos();
      if (typeof code === 'string' && /^(LIMIT|MISSING|INVALID|STREAM)_/.test(code))
        throw new BadRequestException({ message: 'The upload is not valid', code: 'INCIDENT_UPLOAD_INVALID' });
      throw error;
    }
  }
}
