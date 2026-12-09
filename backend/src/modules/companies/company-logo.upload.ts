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
import { LOGO_MAX_BYTES } from './company-logo.policy.js';

/** The only part of a multer file the logo upload reads. */
export type UploadedLogo = { buffer: Buffer };

// OD-215: memory storage (multer's default), one file named logo, no other fields, 1 MB.
const Upload = FileInterceptor('logo', { limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0, parts: 1 } });

/**
 * Runs the multer upload and maps its failures by their stable `code`. Nest's own mapper
 * compares message text, which multer 2.5 reworded, so an unexpected file field would
 * otherwise surface as a 500 instead of a refusal.
 */
@Injectable()
export class LogoUploadInterceptor implements NestInterceptor {
  private readonly upload = new Upload();

  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await this.upload.intercept(context, next);
    } catch (error) {
      if (error instanceof HttpException) {
        if (error.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE) throw tooLarge();
        throw error;
      }
      const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
      if (code === 'LIMIT_FILE_SIZE') throw tooLarge();
      if (typeof code === 'string' && /^(LIMIT|MISSING|INVALID|STREAM)_/.test(code))
        throw new BadRequestException({ message: 'Send exactly one image in the logo field', code: 'LOGO_INVALID' });
      throw error;
    }
  }
}

const tooLarge = () =>
  new HttpException({ message: 'The logo must be 1 MB or smaller', code: 'LOGO_TOO_LARGE' }, HttpStatus.PAYLOAD_TOO_LARGE);
