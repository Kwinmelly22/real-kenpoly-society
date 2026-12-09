export const KENPOLY_DEPARTMENTS = [
  'Accountancy',
  'Banking and Finance',
  'Business Administration and Management',
  'Marketing',
  'Insurance',
  'Office Technology and Management',
  'Mass Communication',
  'Public Administration',
  'Computer Science',
  'Science Laboratory Technology',
  'Statistics',
  'Civil Engineering',
  'Electrical/Electronic Engineering',
  'Mechanical Engineering',
  'Chemical Engineering',
  'Petroleum Engineering',
  'Industrial Safety and Environmental Engineering',
  'Welding and Fabrication Engineering',
  'Estate Management',
  'Urban and Regional Planning',
  'Surveying and Geo-Informatics',
  'Architectural Technology',
  'Environmental Management Technology',
] as const;

export type KenpolyDepartment = (typeof KENPOLY_DEPARTMENTS)[number];

export const KENPOLY_LEVELS = [
  'Pre-ND',
  'ND1',
  'ND2',
  'IT/SIWES',
  'HND1',
  'HND2',
  'Graduates',
] as const;

export type KenpolyLevel = (typeof KENPOLY_LEVELS)[number];

export function isValidDepartment(value: unknown): value is KenpolyDepartment {
  return typeof value === 'string' && (KENPOLY_DEPARTMENTS as readonly string[]).includes(value);
}

export function isValidLevel(value: unknown): value is KenpolyLevel {
  return typeof value === 'string' && (KENPOLY_LEVELS as readonly string[]).includes(value);
}

export function isValidPin(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}$/.test(value);
}

export function isValidNickname(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 2 &&
    value.length <= 30 &&
    !/\s/.test(value) &&
    /^[a-zA-Z0-9_.-]+$/.test(value)
  );
}
