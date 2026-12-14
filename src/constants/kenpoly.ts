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
  return typeof value === 'string' && /^\d{6,12}$/.test(value);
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

export const MARKETPLACE_CATEGORIES = [
  'Clothes',
  'Food',
  'Electronics',
  'Books',
  'Hostel Items',
  'Hair / Beauty',
  'Services',
  'Others',
] as const;

export type MarketplaceCategory = (typeof MARKETPLACE_CATEGORIES)[number];

export function isValidMarketplaceCategory(value: unknown): value is MarketplaceCategory {
  return (
    typeof value === 'string' && (MARKETPLACE_CATEGORIES as readonly string[]).includes(value)
  );
}

export const BORI_LOCATIONS = [
  'Bori Market',
  'Kenpoly Gate',
  'Polytechnic Road',
  'Kenpoly Management Campus',
  'Kenpoly Engineering Campus',
  'Bori Town',
  'Khana LGA Secretariat, Bori',
  'Birabi Memorial Grammar School, Bori',
  'Bori Police Area Command',
  'Kaani',
  'Yeghe',
  'Zaakpon',
  'Betem 3',
] as const;

export const BOOST_PLANS = {
  '3_days': {
    id: '3_days' as const,
    days: 3,
    priceNgn: 1000,
    label: 'Boost for 3 Days = ₦1,000',
    shortLabel: '3 Days (₦1,000)',
  },
  '7_days': {
    id: '7_days' as const,
    days: 7,
    priceNgn: 3000,
    label: 'Boost for 7 Days = ₦3,000',
    shortLabel: '7 Days (₦3,000)',
  },
};

export const ARTIST_CATEGORIES = [
  'Music',
  'Painting',
  'Dance',
  'Photography',
  'Fashion',
  'Comedy',
  'DJ',
] as const;

export type ArtistCategory = (typeof ARTIST_CATEGORIES)[number];

export function isValidArtistCategory(value: unknown): value is ArtistCategory {
  return typeof value === 'string' && (ARTIST_CATEGORIES as readonly string[]).includes(value);
}

export const ARTIST_SKILLS = [
  'Makeup Artist',
  'Nail Tech',
  'Hair Stylist',
  'Barber',
  'Tattoo Artist',
  'Piercing Artist',
  'Lash Tech',
  'Brow Tech',
  'Fashion Designer',
  'Tailor',
  'Photographer',
  'Videographer',
  'Video Editor',
  'Graphic Designer',
  'Painter',
  'Visual Artist',
  'Drawing Artist',
  'Sketch Artist',
  'Sculptor',
  'Musician',
  'Singer',
  'Rapper',
  'Producer',
  'Beat Maker',
  'DJ',
  'Dancer',
  'Choreographer',
  'Comedian',
  'MC',
  'Content Creator',
  'Influencer',
  'Event Planner',
  'Decorator',
  'Baker',
  'Cake Artist',
  'Chef',
  'Food Vendor',
  'Henna Artist',
  'Shoemaker',
  'Bag Maker',
] as const;

export type ArtistSkill = (typeof ARTIST_SKILLS)[number];

export const ARTIST_PRICE_RANGES = [
  { id: 'all', label: 'All Prices' },
  { id: 'under_5k', label: 'Under ₦5,000' },
  { id: '5k_15k', label: '₦5,000 - ₦15,000' },
  { id: '15k_50k', label: '₦15,000 - ₦50,000' },
  { id: '50k_plus', label: '₦50,000+' },
] as const;

export const SINGER_GENRES = [
  'Afrobeats',
  'Gospel',
  'Rap / Hip Hop',
  'R&B / Soul',
  'Pop',
  'Highlife / Afro-fusion',
  'Rock / Alternative',
  'Choir / Vocalist',
] as const;

export type SingerGenre = (typeof SINGER_GENRES)[number];

export function isValidSingerGenre(value: unknown): value is SingerGenre {
  return typeof value === 'string' && (SINGER_GENRES as readonly string[]).includes(value.trim());
}

export const SINGER_VOCAL_TYPES = [
  'Soprano',
  'Alto',
  'Tenor',
  'Bass',
  'Rapper',
] as const;

export type SingerVocalType = (typeof SINGER_VOCAL_TYPES)[number];

export function isValidSingerVocalType(value: unknown): value is SingerVocalType {
  return (
    typeof value === 'string' && (SINGER_VOCAL_TYPES as readonly string[]).includes(value.trim())
  );
}


