/**
 * Powody zgłoszenia treści AI. Klucze to kontrakt z serwerem (`server/src/reports.ts`, REPORT_REASONS) —
 * nieznany klucz serwer odrzuca (400), więc obie listy zmieniamy razem; zgodności pilnuje `npm test` w server/.
 */
export const REPORT_REASONS = [
  { key: 'sexual', label: 'SEXUAL CONTENT' },
  { key: 'violence', label: 'VIOLENCE OR GORE' },
  { key: 'hate', label: 'HATE OR HARASSMENT' },
  { key: 'child_safety', label: 'CHILD SAFETY' },
  { key: 'deceptive', label: 'FAKE OR MISLEADING' },
  { key: 'other', label: 'SOMETHING ELSE' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['key'];
