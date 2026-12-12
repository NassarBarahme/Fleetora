import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

/** The parts of a multer file an upload reads. */
export type UploadedDocument = { buffer: Buffer; mimetype: string };

const tooLarge = () => new HttpException({ message: 'The photo is too large', code: 'FILE_TOO_LARGE' }, HttpStatus.PAYLOAD_TOO_LARGE);

/** One `photo` part in memory up to `maxBytes`; multer failures get stable codes (see ProofUploadInterceptor). */
export function documentUploadInterceptor(maxBytes: number): Type<NestInterceptor> {
  const Upload = FileInterceptor('photo', { limits: { fileSize: maxBytes, files: 1, fields: 0, parts: 1 } });
  @Injectable()
  class DocumentUploadInterceptor implements NestInterceptor {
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
          throw new BadRequestException({ message: 'Send exactly one photo in the photo field', code: 'FILE_REQUIRED' });
        throw error;
      }
    }
  }
  return DocumentUploadInterceptor;
}
