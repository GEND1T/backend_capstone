import { BadRequestException } from '@nestjs/common';

/**
 * ISO 3779 17-char alphanumeric pattern (excludes I, O, Q).
 * Does NOT enforce North American FMVSS 115 check digit (char 9) so Indonesian CKD VINs pass.
 */
export const VIN_ISO3779_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/;

export const VIN_PREFIX_RULE_REGEX = /^[A-HJ-NPR-Z0-9]{4,9}$/;

/**
 * ISO 3779 Model Year mapping for the modern 2001-2030 cycle (digit 10).
 */
export const ISO3779_YEAR_MAP: Record<string, number> = {
  '1': 2001,
  '2': 2002,
  '3': 2003,
  '4': 2004,
  '5': 2005,
  '6': 2006,
  '7': 2007,
  '8': 2008,
  '9': 2009,
  A: 2010,
  B: 2011,
  C: 2012,
  D: 2013,
  E: 2014,
  F: 2015,
  G: 2016,
  H: 2017,
  J: 2018,
  K: 2019,
  L: 2020,
  M: 2021,
  N: 2022,
  P: 2023,
  R: 2024,
  S: 2025,
  T: 2026,
  V: 2027,
  W: 2028,
  X: 2029,
  Y: 2030,
};

/**
 * Indonesian CKD & popular global World Manufacturer Identifier (WMI) table.
 */
export const WMI_BRAND_MAP: Record<string, string> = {
  // Indonesian CKD / domestic assembly
  MHF: 'Toyota',
  MHK: 'Daihatsu',
  MHR: 'Honda',
  MF3: 'Hyundai',
  MHY: 'Suzuki',
  MK2: 'Mitsubishi',
  MFZ: 'Wuling',
  MHL: 'Chery',
  MHE: 'Mercedes-Benz',
  MHD: 'BMW',

  // ASEAN & global imports
  JTD: 'Toyota',
  JTE: 'Toyota',
  JTM: 'Toyota',
  JTF: 'Toyota',
  JTK: 'Toyota',
  MR0: 'Toyota',
  JDA: 'Daihatsu',
  JHM: 'Honda',
  JHG: 'Honda',
  MRH: 'Honda',
  KMH: 'Hyundai',
  KNA: 'Kia',
  KNM: 'Kia',
  JSA: 'Suzuki',
  JA3: 'Mitsubishi',
  JA4: 'Mitsubishi',
  MMT: 'Mitsubishi',
  MNT: 'Nissan',
  JN1: 'Nissan',
  '1HG': 'Honda',
  '2HG': 'Honda',
  '1FA': 'Ford',
  '1FT': 'Ford',
  '1G1': 'Chevrolet',
  '5YJ': 'Tesla',
  LRW: 'Tesla',
  WBA: 'BMW',
  WBS: 'BMW',
  WDD: 'Mercedes-Benz',
  W1K: 'Mercedes-Benz',
  WAU: 'Audi',
  WVW: 'Volkswagen',
};

export function normalizeVinInput(rawVin: string): string {
  return rawVin.replace(/[\s-]+/g, '').toUpperCase();
}

export function normalizeAndValidateVin(rawVin: string): string {
  const normalized = normalizeVinInput(rawVin);
  if (!VIN_ISO3779_REGEX.test(normalized)) {
    throw new BadRequestException(
      'Format VIN tidak valid. Harus tepat 17 karakter alfanumerik ISO 3779 (tanpa huruf I, O, atau Q)',
    );
  }
  return normalized;
}

export function decodeVinModelYear(vin: string): number | null {
  if (vin.length < 10) {
    return null;
  }
  const code = vin[9]?.toUpperCase();
  if (!code) {
    return null;
  }
  return ISO3779_YEAR_MAP[code] ?? null;
}
