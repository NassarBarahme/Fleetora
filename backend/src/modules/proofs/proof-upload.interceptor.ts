import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { PROOF_MAX_BYTES } from './proof-photo.policy.js';

/** The parts of a multer file the proof upload reads. */
export type UploadedProof = { buffer: Buffer; mimetype: string };

// OD-235: memory storage, one file named photo, no other parts, 1.5 MB (like the OD-215 logo upload).
const Upload = FileInterceptor('photo', { limits: { fileSize: PROOF_MAX_BYTES, files: 1, fields: 0, parts: 1 } });

export const proofTooLarge = () =>
  new HttpException({ message: 'The photo must be 1.5 MB or smaller', code: 'PROOF_TOO_LARGE' }, HttpStatus.PAYLOAD_TOO_LARGE);

/** Maps multer failures by their stable code (see LogoUploadInterceptor). */
@Injectable()
export class ProofUploadInterceptor implements NestInterceptor {
  private readonly upload = new Upload();

  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await this.upload.intercept(context, next);
    } catch (error) {
      if (error instanceof HttpException) {
        if (error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE) throw proofTooLarge();
        throw error;
      }
      const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
      if (code === 'LIMIT_FILE_SIZE') throw proofTooLarge();
      if (typeof code === 'string' && /^(LIMIT|MISSING|INVALID|STREAM)_/.test(code))
        throw new BadRequestException({ message: 'Send exactly one photo in the photo field', code: 'PROOF_FILE_REQUIRED' });
      throw error;
    }
  }
}
