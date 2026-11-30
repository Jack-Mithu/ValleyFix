import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// GET /bookings/availability?serviceId=1&addressId=2&date=2026-11-24
export class AvailabilityQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  serviceId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  addressId: number;

  @Matches(DATE, { message: 'date must be in YYYY-MM-DD format' })
  date: string;
}

// POST /bookings
export class CreateBookingDto {
  @IsInt()
  @Min(1)
  serviceId: number;

  @IsInt()
  @Min(1)
  addressId: number;

  @Matches(DATE, { message: 'date must be in YYYY-MM-DD format' })
  date: string;

  @Matches(TIME, { message: 'time must be in HH:mm format' })
  time: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Transform(trim)
  description?: string;
}

// POST /bookings/:id/cancel
export class CancelBookingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  reason?: string;
}

// ----- Extra charges (technician asks, customer approves) -----

const MAX_EXTRA = 5000; // per request; anything bigger should be a new quote

// JSON numbers, or strings from multipart / plain HTML forms ("12.50").
const toMoney = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

// POST /bookings/:id/extra-charges
export class CreateExtraChargeDto {
  @IsString()
  @Transform(trim)
  @MinLength(5, { message: 'Please explain what the extra cost is for (at least 5 characters).' })
  @MaxLength(500)
  reason: string;

  @Transform(toMoney)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Materials cost must be an amount like 12.50.' })
  @Min(0)
  @Max(MAX_EXTRA)
  materialsCost: number;

  @Transform(toMoney)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Labour cost must be an amount like 12.50.' })
  @Min(0)
  @Max(MAX_EXTRA)
  labourCost: number;
}

// POST /bookings/:id/extra-charges/:chargeId/decline
export class DeclineExtraChargeDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(trim)
  note?: string;
}

// POST /bookings/:id/photos (multipart: photo + these fields)
export class UploadPhotoDto {
  @IsIn(['BEFORE', 'AFTER'], { message: 'kind must be BEFORE or AFTER' })
  kind: 'BEFORE' | 'AFTER';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(trim)
  caption?: string;
}
