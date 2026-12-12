import { BadRequestException, ConflictException } from '@nestjs/common';
import { Temporal } from 'temporal-polyfill';

/** OD-245: incident report types and statuses. */
export const INCIDENT_TYPES = [
  'ACCIDENT',
  'TRAFFIC_VIOLATION',
  'VEHICLE_BREAKDOWN',
  'PARCEL_DAMAGE_OR_LOSS',
  'SAFETY_INCIDENT',
  'OTHER',
] as const;
export type IncidentType = (typeof INCIDENT_TYPES)[number];
export const INCIDENT_STATUSES = ['NEW', 'UNDER_REVIEW', 'RESOLVED'] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const MAX_INCIDENT_PHOTOS = 5;
export const INCIDENT_MAX_AGE_DAYS = 30;

const invalid = (code: string, message: string) => new BadRequestException({ message, code });

/** 10 to 1000 characters after trimming. */
export function incidentDescription(raw: string): string {
  const text = raw.trim();
  if (text.length < 10 || text.length > 1000)
    throw invalid('INCIDENT_DESCRIPTION_LENGTH', 'The description must be 10 to 1000 characters');
  return text;
}

/**
 * When it happened: an instant (with an offset or Z), defaulting to now;
 * never in the future (a minute of clock skew is accepted) and at most 30
 * days ago.
 */
export function incidentOccurredAt(raw: string | undefined, now: Temporal.Instant): Temporal.Instant {
  if (raw === undefined || raw.trim() === '') return now;
  let at: Temporal.Instant;
  try {
    at = Temporal.Instant.from(raw.trim());
  } catch {
    throw invalid('INCIDENT_TIME_INVALID', 'occurredAt must be a date and time with an offset');
  }
  if (Temporal.Instant.compare(at, now.add({ minutes: 1 })) > 0)
    throw invalid('INCIDENT_TIME_FUTURE', 'occurredAt cannot be in the future');
  if (Temporal.Instant.compare(at, now.subtract({ hours: 24 * INCIDENT_MAX_AGE_DAYS })) < 0)
    throw invalid('INCIDENT_TIME_TOO_OLD', `occurredAt cannot be more than ${INCIDENT_MAX_AGE_DAYS} days ago`);
  return at;
}

/** Injuries are asked only for an accident. */
export function incidentInjuries(type: IncidentType, injuries: boolean | undefined): boolean | null {
  if (injuries === undefined) return null;
  if (type !== 'ACCIDENT')
    throw invalid('INCIDENT_INJURIES_NOT_ALLOWED', 'Injuries are recorded only for an accident');
  return injuries;
}

/** A one-time location: both coordinates or none, within range. */
export function incidentLocation(
  latitude: number | undefined,
  longitude: number | undefined,
): { latitude: number; longitude: number } | null {
  if (latitude === undefined && longitude === undefined) return null;
  if (
    latitude === undefined ||
    longitude === undefined ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  )
    throw invalid('INCIDENT_LOCATION_INVALID', 'Send both latitude and longitude within range');
  return { latitude, longitude };
}

/**
 * NEW → UNDER_REVIEW → RESOLVED, and RESOLVED → UNDER_REVIEW with a required
 * note. Anything else is 409 INVALID_TRANSITION.
 */
export function assertIncidentTransition(from: string, to: string, note: string | undefined) {
  const allowed =
    (from === 'NEW' && to === 'UNDER_REVIEW') ||
    (from === 'UNDER_REVIEW' && to === 'RESOLVED') ||
    (from === 'RESOLVED' && to === 'UNDER_REVIEW');
  if (!allowed)
    throw new ConflictException({ message: 'This status change is not allowed', code: 'INVALID_TRANSITION' });
  if (from === 'RESOLVED' && !note?.trim())
    throw invalid('INCIDENT_NOTE_REQUIRED', 'Reopening a resolved report needs a note');
}

/** INCIDENT_RETENTION_DAYS: default 365; empty or 0 keeps photos forever. */
export function incidentRetentionDays(value: unknown): number | null {
  if (value === undefined || value === null) return 365;
  const text = String(value).trim();
  if (text === '' || text === '0') return null;
  const days = Number(text);
  if (!Number.isInteger(days) || days < 0) throw new Error('INCIDENT_RETENTION_DAYS must be a whole number of days');
  return days;
}
