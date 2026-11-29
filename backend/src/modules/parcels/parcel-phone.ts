import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ValidateBy } from 'class-validator';
import { normalizeDriverPhone } from '../drivers/driver-phone.js';

/** Reuse the driver mobile rules while keeping invalid inputs in field validation. */
export function ParcelMobilePhone(): PropertyDecorator {
  return (target, propertyKey) => {
    Transform(({ value }: { value: unknown }) => {
      if (typeof value !== 'string') return value;
      try {
        return normalizeDriverPhone(value);
      } catch (error) {
        if (error instanceof BadRequestException) return value;
        throw error;
      }
    })(target, propertyKey);
    ValidateBy({
      name: 'isParcelMobilePhone',
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return false;
          try {
            return normalizeDriverPhone(value) === value;
          } catch (error) {
            if (error instanceof BadRequestException) return false;
            throw error;
          }
        },
        defaultMessage: () =>
          '$property must be a valid Palestinian or Israeli mobile number',
      },
    })(target, propertyKey);
  };
}
