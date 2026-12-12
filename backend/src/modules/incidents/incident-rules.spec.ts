import { describe, expect, it } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  assertIncidentTransition,
  incidentDescription,
  incidentInjuries,
  incidentLocation,
  incidentOccurredAt,
  incidentRetentionDays,
} from './incident-rules.js';

const now = Temporal.Instant.from('2026-12-12T10:00:00Z');
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { response?: { code?: string } }).response?.code;
  }
  return 'OK';
};

describe('OD-245 incident rules', () => {
  it('description: 10..1000 characters after trimming', () => {
    expect(incidentDescription('   ten chars!   ')).toBe('ten chars!');
    expect(code(() => incidentDescription('  short  '))).toBe('INCIDENT_DESCRIPTION_LENGTH');
    expect(code(() => incidentDescription('x'.repeat(1001)))).toBe('INCIDENT_DESCRIPTION_LENGTH');
    expect(incidentDescription('x'.repeat(1000))).toHaveLength(1000);
  });
  it('time: defaults to now; never in the future; at most 30 days old; needs an offset', () => {
    expect(incidentOccurredAt(undefined, now)).toEqual(now);
    expect(incidentOccurredAt('2026-12-12T09:30:00+02:00', now).toString()).toBe('2026-12-12T07:30:00Z');
    expect(code(() => incidentOccurredAt('2026-12-12T10:05:00Z', now))).toBe('INCIDENT_TIME_FUTURE');
    expect(code(() => incidentOccurredAt('2026-11-12T09:59:00Z', now))).toBe('INCIDENT_TIME_TOO_OLD');
    expect(incidentOccurredAt('2026-11-12T10:01:00Z', now).toString()).toBe('2026-11-12T10:01:00Z');
    expect(code(() => incidentOccurredAt('2026-12-12 09:00', now))).toBe('INCIDENT_TIME_INVALID');
  });
  it('injuries only for an accident', () => {
    expect(incidentInjuries('ACCIDENT', true)).toBe(true);
    expect(incidentInjuries('OTHER', undefined)).toBeNull();
    expect(code(() => incidentInjuries('VEHICLE_BREAKDOWN', false))).toBe('INCIDENT_INJURIES_NOT_ALLOWED');
  });
  it('location: both or none, within range', () => {
    expect(incidentLocation(undefined, undefined)).toBeNull();
    expect(incidentLocation(32.22, 35.26)).toEqual({ latitude: 32.22, longitude: 35.26 });
    for (const [lat, lng] of [[91, 35], [32, 181], [32, undefined], [Number.NaN, 35]] as const)
      expect(code(() => incidentLocation(lat, lng))).toBe('INCIDENT_LOCATION_INVALID');
  });
  it('transitions: NEW → UNDER_REVIEW → RESOLVED; reopen needs a note', () => {
    expect(code(() => assertIncidentTransition('NEW', 'UNDER_REVIEW', undefined))).toBe('OK');
    expect(code(() => assertIncidentTransition('UNDER_REVIEW', 'RESOLVED', undefined))).toBe('OK');
    expect(code(() => assertIncidentTransition('RESOLVED', 'UNDER_REVIEW', ' '))).toBe('INCIDENT_NOTE_REQUIRED');
    expect(code(() => assertIncidentTransition('RESOLVED', 'UNDER_REVIEW', 'New facts'))).toBe('OK');
    for (const [from, to] of [['NEW', 'RESOLVED'], ['UNDER_REVIEW', 'NEW'], ['RESOLVED', 'NEW'], ['NEW', 'NEW']])
      expect(code(() => assertIncidentTransition(from, to, 'x'))).toBe('INVALID_TRANSITION');
  });
  it('retention: default 365, empty or 0 keeps forever', () => {
    expect(incidentRetentionDays(undefined)).toBe(365);
    expect(incidentRetentionDays('')).toBeNull();
    expect(incidentRetentionDays('0')).toBeNull();
    expect(incidentRetentionDays('90')).toBe(90);
    expect(() => incidentRetentionDays('-1')).toThrow();
  });
});
