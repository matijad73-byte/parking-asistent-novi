import { CityData, ParkingZone, ZoneDetectionResult, CustomLocationOverride } from '../types';
import { REGIONAL_CITIES } from '../data/citiesData';
import { VALJEVO_PARKING_JSON, matchValjevoStreet } from '../data/valjevoParkingData';
import { CITY_ZONE_STREETS, STREET_BORDER_RULES } from '../data/cityStreetsData';
import {
  BELGRADE_ZONE_POLYGONS,
  ALL_CITY_ZONE_POLYGONS,
  VALJEVO_ZONE_POLYGONS,
  CityZonePolygon,
} from '../data/zonePolygons';
import { getStoredLocationOverrides } from './storage';

/**
 * Transliterates Serbian Cyrillic characters to Latin script
 */
export function cyrillicToLatin(text: string): string {
  if (!text) return '';
  const cyrMap: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ђ: 'dj', е: 'e',
    ж: 'z', з: 'z', и: 'i', ј: 'j', к: 'k', л: 'l', љ: 'lj',
    м: 'm', н: 'n', њ: 'nj', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', ћ: 'c', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'c',
    џ: 'dz', ш: 's',
    А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Ђ: 'Dj', Е: 'E',
    Ж: 'Z', З: 'Z', И: 'I', Ј: 'J', К: 'K', Л: 'L', Љ: 'Lj',
    М: 'M', Н: 'N', Њ: 'Nj', О: 'O', П: 'P', Р: 'R', С: 'S',
    Т: 'T', Ћ: 'C', У: 'U', Ф: 'F', Х: 'H', Ц: 'C', Ч: 'C',
    Џ: 'Dz', Ш: 'S',
  };
  return text.replace(/[\u0400-\u04FF]/g, (ch) => cyrMap[ch] || ch);
}

/**
 * Normalizes Serbian Latin and Cyrillic text for robust substring matching
 */
export function normalizeStreetSearch(text: string): string {
  const latinText = cyrillicToLatin(text || '');
  return latinText
    .toLowerCase()
    .replace(/đ/g, 'dj')
    .replace(/ž/g, 'z')
    .replace(/č/g, 'c')
    .replace(/ć/g, 'c')
    .replace(/š/g, 's')
    .replace(/\b(ulica|ulice|ulici|ul)\b\.?/g, ' ')
    .replace(/^u\.\s*/g, '')
    .replace(/[,\.\-\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Finds a city from the regional database matching by official name or alias
 * (e.g. "Ruma", "Opština Ruma", "Grad Šabac", "Novi Beograd", "Zemun", "Petrovaradin")
 */
export function findCityByAliasOrName(
  query: string | undefined,
  allCities: CityData[] = REGIONAL_CITIES
): CityData | null {
  if (!query) return null;
  const norm = normalizeStreetSearch(query);
  if (norm.length < 2) return null;

  for (const c of allCities) {
    const cNorm = normalizeStreetSearch(c.name);
    if (norm === cNorm || norm.startsWith(cNorm + ' ') || norm.endsWith(' ' + cNorm)) {
      return c;
    }
    if (c.aliases) {
      for (const a of c.aliases) {
        const aNorm = normalizeStreetSearch(a);
        if (norm === aNorm || norm.startsWith(aNorm + ' ') || norm.endsWith(' ' + aNorm) || norm.includes(aNorm)) {
          return c;
        }
      }
    }
  }

  // Fallback: simple inclusion if norm length >= 4
  if (norm.length >= 4) {
    for (const c of allCities) {
      const cNorm = normalizeStreetSearch(c.name);
      if (norm.includes(cNorm) || cNorm.includes(norm)) {
        return c;
      }
    }
  }

  return null;
}

/**
 * Extracts normalized street name and numeric house number from address string and optional house number hint.
 */
export function extractStreetAndHouseNumber(
  streetOrAddress: string | undefined,
  houseNumberHint?: string | number
): {
  cleanStreet: string;
  rawStreet: string;
  houseNumber?: number;
  houseNumberSuffix?: string;
} {
  if (!streetOrAddress) {
    return { cleanStreet: '', rawStreet: '' };
  }
  const rawStreet = cyrillicToLatin(streetOrAddress).trim();

  let houseNumber: number | undefined = undefined;
  let houseNumberSuffix: string | undefined = undefined;

  if (houseNumberHint !== undefined && houseNumberHint !== null && String(houseNumberHint).trim() !== '') {
    const numMatch = String(houseNumberHint).match(/(\d+)\s*(?:[-\/]\s*)?([a-zA-ZčćžšđČĆŽŠĐ]+)?/);
    if (numMatch) {
      const parsed = parseInt(numMatch[1], 10);
      if (!Number.isNaN(parsed)) {
        houseNumber = parsed;
        houseNumberSuffix = numMatch[2]?.toLowerCase();
      }
    }
  }

  const streetWithoutCity = rawStreet
    .replace(/,\s*(?:\d{5}\s*)?[a-zA-ZčćžšđČĆŽŠĐ\s]+$/, '') // remove trailing city/postal
    .trim();

  if (houseNumber === undefined) {
    // Skip ordinal numbers with trailing dot (e.g. "27." in "27. marta"), capture house numbers like "14", "14a", "14/2"
    const numMatch = streetWithoutCity.match(/(?:^|\s)(\d+)(?!\.)(?:\s*[-\/]?\s*([a-zA-ZčćžšđČĆŽŠĐ]+))?(?=\s|$|,|;)/);
    if (numMatch) {
      const parsed = parseInt(numMatch[1], 10);
      if (!Number.isNaN(parsed)) {
        houseNumber = parsed;
        houseNumberSuffix = numMatch[2]?.toLowerCase();
      }
    }
  }

  const cleanStreet = normalizeStreetSearch(
    streetWithoutCity
      .replace(/(?:^|\s)\d+(?!\.)(?:\s*[-\/]?\s*[a-zA-ZčćžšđČĆŽŠĐ]+)?(?=\s|$|,|;)/g, ' ') // remove non-ordinal house numbers
      .replace(/\b(ulica|ulice|ulici|ul|bulevar|bulevara|bulevaru|trg|trga|trgu|kej|keja|keju|venac|venca|avenija|cesta|put|prolaz)\b\.?/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  return { cleanStreet, rawStreet, houseNumber, houseNumberSuffix };
}

/**
 * Priority Rule 1: Resolves exact address and house number using statutory street-border rules.
 * Guarantees that exact addresses (e.g. Svetogorska 47) always receive the official zone and never
 * get misassigned due to boundary polygon overlap or edge proximity.
 */
export function resolveAddressWithBorderRules(
  streetOrAddress: string | undefined,
  city: CityData,
  houseNumberHint?: string | number
): {
  zone: ParkingZone;
  streetMatched: string;
  isBorderZone: boolean;
  alternativeZone: ParkingZone | null;
  borderExplanation?: string;
  confidence: 'high' | 'medium';
  isAmbiguous?: boolean;
  matchingZones?: ParkingZone[];
} | null {
  if (!streetOrAddress) return null;
  const { cleanStreet, houseNumber } = extractStreetAndHouseNumber(streetOrAddress, houseNumberHint);
  if (!cleanStreet || cleanStreet.length < 3) return null;

  // Check explicit border rules first (for boundary streets like Svetogorska, Takovska, Bulevar, etc.)
  const cityBorderRules = STREET_BORDER_RULES.filter((r) => r.cityId === city.id);
  for (const rule of cityBorderRules) {
    const ruleStreetNorm = normalizeStreetSearch(rule.streetName);
    if (cleanStreet === ruleStreetNorm || cleanStreet.includes(ruleStreetNorm) || ruleStreetNorm.includes(cleanStreet)) {
      let matchedZoneId = rule.defaultZoneId;
      let rangeExplanation = rule.borderExplanation;
      let rangeMatched = false;

      if (rule.numberRanges && houseNumber !== undefined) {
        for (const range of rule.numberRanges) {
          const minOk = range.min === undefined || houseNumber >= range.min;
          const maxOk = range.max === undefined || houseNumber <= range.max;
          let parityOk = true;
          if (range.parity === 'odd') parityOk = houseNumber % 2 !== 0;
          if (range.parity === 'even') parityOk = houseNumber % 2 === 0;

          if (minOk && maxOk && parityOk) {
            matchedZoneId = range.zoneId;
            rangeMatched = true;
            if (range.description) {
              rangeExplanation = `${range.description} (${houseNumber}).`;
            }
            break;
          }
        }
      }

      const targetZone = city.zones.find((z) => z.id === matchedZoneId) || city.zones[0];
      const altZone = rule.alternativeZoneId
        ? city.zones.find((z) => z.id === rule.alternativeZoneId) || null
        : null;

      // Collect all possible zones when a split-number street has no house number provided (or no range matched)
      const rangeZoneIds = rule.numberRanges
        ? Array.from(new Set(rule.numberRanges.map((r) => r.zoneId)))
        : [rule.defaultZoneId];
      const matchingZones = rangeZoneIds
        .map((id) => city.zones.find((z) => z.id === id))
        .filter((z): z is ParkingZone => Boolean(z));
      const isMissingNumberForSplit = Boolean(
        rule.numberRanges && rule.numberRanges.length > 0 && (houseNumber === undefined || !rangeMatched)
      );

      const numStr = houseNumber ? ` ${houseNumber}` : '';
      return {
        zone: targetZone,
        streetMatched: `${rule.streetName}${numStr}`,
        isBorderZone: rule.isBorder || isMissingNumberForSplit,
        alternativeZone: altZone || (matchingZones.length > 1 ? matchingZones[1] : null),
        borderExplanation: isMissingNumberForSplit
          ? `Ulica „${rule.streetName}“ prelazi kroz više zona (${matchingZones.map((z) => z.name).join(', ')}), a kućni broj nije preciziran. Proverite tablu i izaberite zonu ručno.`
          : rangeExplanation || (rule.isBorder
            ? `Nalazite se na adresi „${rule.streetName}${numStr}“ (${targetZone.name}). Nalazite se blizu granice sa drugom zonom.`
            : undefined),
        confidence: isMissingNumberForSplit ? 'medium' : 'high',
        isAmbiguous: isMissingNumberForSplit,
        matchingZones: isMissingNumberForSplit && matchingZones.length > 1 ? matchingZones : undefined,
      };
    }
  }

  return null;
}

/**
 * Dedicated zone detection for Street-List based cities (e.g. Valjevo - JKP "Vidrak").
 * JKP Vidrak does NOT use spatial polygons; parking is charged exclusively on a statutory
 * list of streets. Any street not on that list is 100% free parking.
 */
export function detectStreetListZone(
  streetOrAddress: string | undefined,
  lat: number,
  lng: number,
  city: CityData,
  addressDetails?: { streetName?: string; houseNumber?: string; suburbName?: string; fullAddress?: string }
): ZoneDetectionResult {
  const redZone = city.zones.find((z) => z.id === 'va-1' || z.code === '1') || city.zones[0];
  const blueZone =
    city.zones.find((z) => z.id === 'va-plava' || z.code === '2') ||
    (city.zones.length > 1 ? city.zones[1] : city.zones[0]);

  const raw = streetOrAddress?.trim() || '';
  const norm = normalizeStreetSearch(raw);

  // 1. STREET NAME RECOGNITION FIRST (The official municipal street list is the primary source of truth!)
  if (norm.length >= 2) {
    if (city.id === 'valjevo') {
      // 1a. Check with dedicated JKP Vidrak official street & house-number matcher
      const valjevoMatch = matchValjevoStreet(raw, addressDetails?.houseNumber);
      if (valjevoMatch) {
        if (valjevoMatch.isFreeArea) {
          return {
            city,
            zone: null,
            isOutsidePaidZone: true,
            detectionMethod: 'street_list',
            reason: valjevoMatch.reason,
            streetName: addressDetails?.streetName || raw,
            houseNumber: addressDetails?.houseNumber,
            address: addressDetails?.fullAddress,
            streetMatched: valjevoMatch.matchedName,
          };
        }
        const targetZone =
          city.zones.find((z) => z.id === valjevoMatch.zoneId) ||
          (valjevoMatch.zoneId === 'va-1' ? redZone : blueZone);
        const isBorder =
          Boolean(valjevoMatch.isBorderZone) ||
          (valjevoMatch.matchedName.toLowerCase().includes('karadjordjev') &&
            (raw.toLowerCase().includes('nusic') || raw.toLowerCase().includes('uzun mirkov') || raw.toLowerCase().includes('jadar')));
        return {
          city,
          zone: targetZone,
          isOutsidePaidZone: false,
          detectionMethod: 'street_list',
          reason: valjevoMatch.reason,
          streetName: addressDetails?.streetName || raw,
          houseNumber: addressDetails?.houseNumber,
          address: addressDetails?.fullAddress,
          streetMatched: valjevoMatch.matchedName,
          isBorderZone: isBorder,
          alternativeZone: isBorder ? (targetZone.id === 'va-1' ? blueZone : redZone) : null,
          borderExplanation: isBorder
            ? 'Nalazite se na delu ulice u Valjevu gde se zona menja prema kućnom broju. Proverite dopunsku tablu na saobraćajnom znaku.'
            : undefined,
        };
      }

      // Also check subparts from reverse geocode (e.g. "Karađorđeva 14, Valjevo" or "Vuka Karadžića, Kolubarski okrug")
      if (raw.includes(',') || raw.includes(';') || raw.includes('-')) {
        const parts = raw.split(/[,;\-]+/);
        for (const p of parts) {
          const subMatch = matchValjevoStreet(p.trim(), addressDetails?.houseNumber);
          if (subMatch) {
            if (subMatch.isFreeArea) {
              return {
                city,
                zone: null,
                isOutsidePaidZone: true,
                detectionMethod: 'street_list',
                reason: subMatch.reason,
                streetName: raw,
                streetMatched: subMatch.matchedName,
              };
            }
            const targetZone =
              city.zones.find((z) => z.id === subMatch.zoneId) ||
              (subMatch.zoneId === 'va-1' ? redZone : blueZone);
            return {
              city,
              zone: targetZone,
              isOutsidePaidZone: false,
              detectionMethod: 'street_list',
              reason: subMatch.reason,
              streetName: raw,
              streetMatched: subMatch.matchedName,
            };
          }
        }
      }

      // If a street name was detected or entered for Valjevo and is NOT on JKP Vidrak's official list of paid streets,
      // it is 100% VAN ZONE NAPLATE (Besplatan parking)!
      // Never fall through to GPS radius guessing when a street name is present.
      return {
        city,
        zone: null,
        isOutsidePaidZone: true,
        detectionMethod: 'street_list',
        reason: `Ulica „${raw}“ nije na zvaničnom spisku ulica pod naplatom JKP Vidrak Valjevo (Besplatan parking)`,
        streetName: addressDetails?.streetName || raw,
        houseNumber: addressDetails?.houseNumber,
        address: addressDetails?.fullAddress,
      };
    } else {
      // Non-Valjevo cities: check explicit free-parking suburbs/facilities first
      if (
        isKnownFreeParkingArea(addressDetails?.suburbName) ||
        isKnownFreeParkingArea(addressDetails?.streetName) ||
        isKnownFreeParkingArea(addressDetails?.fullAddress)
      ) {
        const areaName = addressDetails?.suburbName || addressDetails?.streetName || raw;
        return {
          city,
          zone: null,
          isOutsidePaidZone: true,
          detectionMethod: 'street_list',
          reason: `Besplatan parking: ${areaName} nije u sistemu naplate parkinga`,
          streetName: addressDetails?.streetName || raw,
          houseNumber: addressDetails?.houseNumber,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }

      // Match against official street lists & house-number rules
      let streetMatch = findZoneByStreetName(raw, city, addressDetails?.houseNumber);

      // Also check subparts from reverse geocode (e.g. "Kneza Miloša 14, Čačak" or "Bulevar Nemanjića, Niš")
      if (!streetMatch && (raw.includes(',') || raw.includes(';') || raw.includes('-'))) {
        const parts = raw.split(/[,;\-]+/);
        for (const p of parts) {
          const subMatch = findZoneByStreetName(p.trim(), city, addressDetails?.houseNumber);
          if (subMatch) {
            streetMatch = subMatch;
            break;
          }
        }
      }

      if (streetMatch) {
        // If multiple zones match the street name (or a split range has no house number), avoid blindly picking one
        if (streetMatch.isAmbiguous) {
          const cityPolygons = ALL_CITY_ZONE_POLYGONS[city.id];
          if (cityPolygons && cityPolygons.length > 0 && lat && lng && lat > 0 && lng > 0) {
            const polyMatch = detectZoneByPolygons(lat, lng, cityPolygons, city);
            const allowedIds = new Set((streetMatch.matchingZones || [streetMatch.zone]).map((z) => z.id));
            if (polyMatch && !polyMatch.isBorderZone && allowedIds.has(polyMatch.zone.id)) {
              return {
                city,
                zone: polyMatch.zone,
                isOutsidePaidZone: false,
                detectionMethod: 'polygon',
                reason: `Ulica „${streetMatch.streetMatched}“ potvrđena poligonom: ${polyMatch.zone.name}`,
                streetName: addressDetails?.streetName || raw,
                houseNumber: addressDetails?.houseNumber,
                suburbName: addressDetails?.suburbName,
                address: addressDetails?.fullAddress,
                streetMatched: streetMatch.streetMatched,
                isBorderZone: true,
                alternativeZone: streetMatch.alternativeZone || (polyMatch.zone.id !== streetMatch.zone.id ? streetMatch.zone : null),
                borderExplanation: streetMatch.borderExplanation,
              };
            }
          }

          const zoneNames = (streetMatch.matchingZones || [streetMatch.zone, streetMatch.alternativeZone].filter(Boolean))
            .map((z) => z!.name)
            .join(' / ');
          return {
            city,
            zone: null,
            isOutsidePaidZone: false,
            detectionMethod: 'street_list',
            reason: `Ulica „${streetMatch.streetMatched}“ odgovara više zona (${zoneNames}) — izaberite zonu ručno`,
            streetName: addressDetails?.streetName || raw,
            houseNumber: addressDetails?.houseNumber,
            suburbName: addressDetails?.suburbName,
            address: addressDetails?.fullAddress,
            streetMatched: streetMatch.streetMatched,
            isBorderZone: true,
            alternativeZone: streetMatch.alternativeZone || streetMatch.zone,
            borderExplanation: streetMatch.borderExplanation,
          };
        }

        return {
          city,
          zone: streetMatch.zone,
          isOutsidePaidZone: false,
          detectionMethod: 'street_list',
          reason: `Ulica na zvaničnom spisku naplate: ${streetMatch.streetMatched} (${streetMatch.zone.name} - ${city.operator || city.name})`,
          streetName: addressDetails?.streetName || raw,
          houseNumber: addressDetails?.houseNumber,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
          streetMatched: streetMatch.streetMatched,
          isBorderZone: streetMatch.isBorderZone,
          alternativeZone: streetMatch.alternativeZone,
          borderExplanation: streetMatch.borderExplanation,
        };
      }
      // Street not found in partial list: continue to polygon check (do not assume free parking yet)
    }
  }

  // 2. CHECK GPS WAYPOINTS / STREET SEGMENTS (When street name was not provided or reverse geocoding returned generic coordinates)
  if (lat && lng && lat > 0 && lng > 0) {
    if (city.id === 'valjevo') {
      let closestSegment: (typeof VALJEVO_PARKING_JSON.placene_ulice_segmenti)[number] | null = null;
      let minDistanceMeters = Infinity;

      for (const seg of VALJEVO_PARKING_JSON.placene_ulice_segmenti) {
        const d = calculateDistanceMeters(lat, lng, seg.lat, seg.lng);
        if (d < minDistanceMeters) {
          minDistanceMeters = d;
          closestSegment = seg;
        }
      }

      // Safe GPS buffer: strictly respect segment maxDistMeters (max 60m), never force an overly wide radius like 170m
      const safeThreshold = closestSegment ? Math.min(closestSegment.maxDistMeters, 65) : 50;
      if (closestSegment && minDistanceMeters <= safeThreshold) {
        const targetZone =
          city.zones.find((z) => z.id === closestSegment!.zonaId) ||
          (closestSegment!.zonaId === 'va-1' ? redZone : blueZone);
        return {
          city,
          zone: targetZone,
          isOutsidePaidZone: false,
          detectionMethod: 'street_list',
          reason: `GPS lokacija na potezu ulične naplate: ${closestSegment.naziv} (${targetZone.name})`,
          streetName: closestSegment.naziv,
          streetMatched: closestSegment.naziv,
        };
      }
    }
  }

  // 3. SPATIAL POLYGON CHECK (Precise GIS bounds for non-Valjevo cities)
  if (lat && lng && lat > 0 && lng > 0 && typeof isPointInPolygon === 'function') {
    // For Valjevo, parking is strictly street-based (no spatial polygons defined by JKP Vidrak)
    const polygonsToCheck = city.id === 'valjevo' ? [] : ALL_CITY_ZONE_POLYGONS[city.id];
    if (polygonsToCheck && polygonsToCheck.length > 0) {
      // Check Red Zone polygon FIRST so central zone takes priority!
      const polyMatch = detectZoneByPolygons(lat, lng, polygonsToCheck, city);
      if (polyMatch) {
        return {
          city,
          zone: polyMatch.zone,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: polyMatch.reason,
          streetName: addressDetails?.streetName || raw || polyMatch.polygonName,
          houseNumber: addressDetails?.houseNumber,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
          streetMatched: polyMatch.polygonName,
          isBorderZone: polyMatch.isBorderZone,
          alternativeZone: polyMatch.alternativeZone,
          borderExplanation: polyMatch.borderExplanation,
        };
      }

      // Edge snapping within 45m for boundary coordinates
      let closestPoly: (typeof polygonsToCheck)[0] | null = null;
      let minPolyDist = Infinity;
      for (const poly of polygonsToCheck) {
        const d = distanceToPolygonMeters(lat, lng, poly.coordinates);
        if (d < minPolyDist) {
          minPolyDist = d;
          closestPoly = poly;
        }
      }
      if (closestPoly && minPolyDist <= 45) {
        const targetZone = city.zones.find(
          (z) => z.id === closestPoly!.zoneId || z.code === closestPoly!.code || z.smsNumber === closestPoly!.smsNumber
        );
        if (targetZone) {
          return {
            city,
            zone: targetZone,
            isOutsidePaidZone: false,
            detectionMethod: 'polygon',
            reason: `Detektovano u neposrednoj zoni: ${closestPoly.name}`,
            streetName: addressDetails?.streetName || raw || closestPoly.name,
            houseNumber: addressDetails?.houseNumber,
            suburbName: addressDetails?.suburbName,
            address: addressDetails?.fullAddress,
            streetMatched: closestPoly.name,
            isBorderZone: true,
            borderExplanation: `Nalazite se na granici zone ${targetZone.name}. Proverite tablu na stubu.`,
          };
        }
      }
    }
  }

  // Valjevo remains strictly free parking when not on JKP Vidrak's official street list / segments.
  if (city.id === 'valjevo') {
    return {
      city,
      zone: null,
      isOutsidePaidZone: true,
      detectionMethod: 'street_list',
      reason: `Lokacija nije na spisku ulica pod naplatom preduzeća ${city.operator || city.name} (Besplatan parking)`,
      streetName: addressDetails?.streetName || raw || 'Van zone naplate',
      houseNumber: addressDetails?.houseNumber,
      address: addressDetails?.fullAddress,
    };
  }

  // For other cities without a matching polygon and no exact street-list match:
  // Do NOT guarantee free parking from a partial street list; surface uncertainty so user can pick SMS zone manually.
  return {
    city,
    zone: null,
    isOutsidePaidZone: false,
    detectionMethod: 'street_list',
    reason: raw
      ? `Ulica „${raw}“ nije na delimičnom spisku ulica za ${city.name}. Proverite znak i ručno izaberite SMS zonu.`
      : `Za ${city.name} nema automatske potvrde zone na ovoj lokaciji. Proverite znak i ručno izaberite SMS zonu.`,
    streetName: addressDetails?.streetName || raw || undefined,
    houseNumber: addressDetails?.houseNumber,
    suburbName: addressDetails?.suburbName,
    address: addressDetails?.fullAddress,
    isBorderZone: true,
    borderExplanation: raw
      ? `Spisak ulica za ${city.name} je delimičan i ulica „${raw}“ nije automatski potvrđena (nema poligona za ovu lokaciju). Proverite saobraćajni znak i izaberite SMS zonu ručno.`
      : `Lokacija u gradu ${city.name} nije pokrivena potvrđenim poligonom niti spiskom ulica. Proverite saobraćajni znak i izaberite SMS zonu ručno.`,
  };
}

/**
 * Searches zone by explicit street list configured in city / JSON schema
 */
/**
 * Parses optional inline house-number or parity range hints inside parenthetical street notes,
 * e.g. "(brojevi do 25)", "(od 74 do 130)", "(1-44)", "(parni)", "(neparni)".
 */
function evaluateStreetPatternHouseRange(
  streetPattern: string,
  houseNumber?: number
): { hasHouseRange: boolean; rangeMatched: boolean | null } {
  const parenMatch = streetPattern.match(/\(([^)]+)\)/);
  if (!parenMatch) {
    return { hasHouseRange: false, rangeMatched: null };
  }
  const note = cyrillicToLatin(parenMatch[1]).toLowerCase();

  let min: number | undefined;
  let max: number | undefined;
  let parity: 'odd' | 'even' | undefined;
  let hasHouseRange = false;

  const betweenMatch =
    note.match(/(?:brojevi\s*)?(?:od\s*)?(\d+)\s*(?:do|-|–)\s*(\d+)/) ||
    note.match(/\b(\d+)\s*[-–]\s*(\d+)\b/);
  if (betweenMatch) {
    min = parseInt(betweenMatch[1], 10);
    max = parseInt(betweenMatch[2], 10);
    hasHouseRange = !Number.isNaN(min) && !Number.isNaN(max);
  } else {
    const maxOnly = note.match(/(?:brojevi\s*)?(?:do|<=)\s*(\d+)\b/);
    if (maxOnly) {
      max = parseInt(maxOnly[1], 10);
      hasHouseRange = !Number.isNaN(max);
    }
    const minOnly = note.match(/(?:(?:brojevi\s*)?od\s*(\d+)\s*(?:nadalje|dalje|\+)|\b(\d+)\+)/);
    if (minOnly) {
      min = parseInt(minOnly[1] || minOnly[2], 10);
      hasHouseRange = !Number.isNaN(min);
    }
  }

  if (/\bneparn[iae]\b/.test(note)) {
    parity = 'odd';
    hasHouseRange = true;
  } else if (/\bparn[iae]\b/.test(note)) {
    parity = 'even';
    hasHouseRange = true;
  }

  if (!hasHouseRange) {
    return { hasHouseRange: false, rangeMatched: null };
  }
  if (houseNumber === undefined) {
    return { hasHouseRange: true, rangeMatched: null };
  }

  const minOk = min === undefined || houseNumber >= min;
  const maxOk = max === undefined || houseNumber <= max;
  const parityOk =
    parity === undefined || (parity === 'odd' ? houseNumber % 2 !== 0 : houseNumber % 2 === 0);
  return { hasHouseRange: true, rangeMatched: minOk && maxOk && parityOk };
}

/**
 * Searches zone by explicit street list configured in city / JSON schema
 */
export function findZoneByStreetName(
  streetOrAddress: string | undefined,
  city: CityData,
  houseNumberHint?: string | number
): {
  zone: ParkingZone;
  streetMatched: string;
  confidence?: 'high' | 'medium';
  isBorderZone?: boolean;
  alternativeZone?: ParkingZone | null;
  borderExplanation?: string;
  isAmbiguous?: boolean;
  matchingZones?: ParkingZone[];
} | null {
  if (!streetOrAddress) return null;

  // 1. Dedicated boundary & house-number rules (solves borders like Svetogorska, Takovska, Bulevar, etc.)
  const borderMatch = resolveAddressWithBorderRules(streetOrAddress, city, houseNumberHint);
  if (borderMatch) {
    return borderMatch;
  }

  // 2. Specific Valjevo smart disambiguation using detectStreetListZone with pure textual + house-number matching
  if (city.id === 'valjevo') {
    const res = detectStreetListZone(streetOrAddress, 0, 0, city, {
      streetName: streetOrAddress,
      houseNumber: houseNumberHint !== undefined ? String(houseNumberHint) : undefined,
    });
    if (res.zone && !res.isOutsidePaidZone) {
      return {
        zone: res.zone,
        streetMatched: res.streetMatched || res.streetName || streetOrAddress,
        confidence: 'high',
        isBorderZone: res.isBorderZone,
        alternativeZone: res.alternativeZone,
        borderExplanation: res.borderExplanation,
      };
    }
    return null;
  }

  const { cleanStreet, rawStreet, houseNumber } = extractStreetAndHouseNumber(streetOrAddress, houseNumberHint);
  if (!cleanStreet || cleanStreet.length < 3) return null;

  const rawNorm = normalizeStreetSearch(rawStreet);
  const inputTokens = cleanStreet.split(/\s+/).filter((t) => t.length >= 3);

  interface StreetCandidate {
    zone: ParkingZone;
    streetMatched: string;
    confidence: 'high' | 'medium';
    hasHouseRange: boolean;
    rangeMatched: boolean | null;
  }

  const resolveCandidates = (candidates: StreetCandidate[]) => {
    if (candidates.length === 0) return null;

    // Deduplicate by zone id while preserving explicit range matches first
    const byZone = new Map<string, StreetCandidate>();
    for (const c of candidates) {
      const existing = byZone.get(c.zone.id);
      if (!existing || (c.rangeMatched === true && existing.rangeMatched !== true)) {
        byZone.set(c.zone.id, c);
      }
    }
    const unique = Array.from(byZone.values());

    // Filter out entries whose explicit house-number range explicitly disagrees with the detected house number
    const rangeCompatible = unique.filter((c) => c.rangeMatched !== false);
    const pool = rangeCompatible.length > 0 ? rangeCompatible : unique;

    // If a house number matched exactly ONE entry's explicit numeric range, prefer that zone (with border notice)
    const explicitMatches = pool.filter((c) => c.rangeMatched === true);
    if (explicitMatches.length === 1 && unique.length > 1) {
      const chosen = explicitMatches[0];
      const other = unique.find((u) => u.zone.id !== chosen.zone.id)?.zone || null;
      return {
        zone: chosen.zone,
        streetMatched: chosen.streetMatched,
        confidence: 'high' as const,
        isBorderZone: true,
        alternativeZone: other,
        borderExplanation: `Kućni broj ${houseNumber} odgovara segmentu „${chosen.streetMatched}“ (${chosen.zone.name}). Proverite tablu na granici sa ${other?.name || 'susednom zonom'}.`,
      };
    }

    // Multiple zones match this street name without an unambiguous number rule -> surface ambiguity
    if (pool.length > 1) {
      const matchingZones = pool.map((p) => p.zone);
      const zoneNames = matchingZones.map((z) => z.name).join(' / ');
      const streetLabel = pool[0].streetMatched.split('(')[0].trim();
      return {
        zone: pool[0].zone,
        streetMatched: streetLabel,
        confidence: 'medium' as const,
        isBorderZone: true,
        alternativeZone: matchingZones[1] || null,
        isAmbiguous: true,
        matchingZones,
        borderExplanation: `Ulica „${streetLabel}“ pripada više zona (${zoneNames}). Bez tačnog kućnog broja ili provere table nije moguće automatski odrediti zonu — izaberite zonu ručno.`,
      };
    }

    const single = pool[0];
    // Single zone matched, but the entry has an explicit house-number range and houseNumber wasn't provided (or disagreed)
    if (single.hasHouseRange && (houseNumber === undefined || single.rangeMatched === false)) {
      return {
        zone: single.zone,
        streetMatched: single.streetMatched,
        confidence: 'medium' as const,
        isBorderZone: true,
        isAmbiguous: true,
        matchingZones: [single.zone],
        borderExplanation:
          houseNumber === undefined
            ? `Unos „${single.streetMatched}“ zavisi od kućnog broja, koji nije naveden. Proverite tablu na ulici pre slanja SMS poruke.`
            : `Kućni broj ${houseNumber} ne spada u navedeni opseg za „${single.streetMatched}“ (${single.zone.name}). Proverite tablu na ulici i izaberite zonu ručno.`,
      };
    }

    return {
      zone: single.zone,
      streetMatched: single.streetMatched,
      confidence: single.confidence,
    };
  };

  // 3. Exact street name equality pass across all zones
  const exactCandidates: StreetCandidate[] = [];
  for (const zone of city.zones) {
    const streetsFromConfig = zone.streets || [];
    const streetsFromMaster = CITY_ZONE_STREETS[city.id]?.[zone.id] || [];
    const allStreets = Array.from(new Set([...streetsFromConfig, ...streetsFromMaster]));

    for (const streetPattern of allStreets) {
      const patternNorm = normalizeStreetSearch(streetPattern);
      const mainStreet = patternNorm.split('(')[0].trim();
      const cleanPattern = mainStreet
        .replace(/\b(ulica|ulice|ulici|ul|bulevar|bulevara|bulevaru|trg|trga|trgu|kej|keja|keju|venac|venca|avenija|cesta|put|prolaz)\b\.?/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (cleanStreet === cleanPattern && cleanPattern.length >= 3) {
        const rangeEval = evaluateStreetPatternHouseRange(streetPattern, houseNumber);
        exactCandidates.push({
          zone,
          streetMatched: streetPattern,
          confidence: 'high',
          hasHouseRange: rangeEval.hasHouseRange,
          rangeMatched: rangeEval.rangeMatched,
        });
      }
    }
  }
  const exactResolved = resolveCandidates(exactCandidates);
  if (exactResolved) return exactResolved;

  // 4. Direct containment pass (cleanPattern inside cleanStreet or vice versa)
  const containmentCandidates: StreetCandidate[] = [];
  for (const zone of city.zones) {
    const streetsFromConfig = zone.streets || [];
    const streetsFromMaster = CITY_ZONE_STREETS[city.id]?.[zone.id] || [];
    const allStreets = Array.from(new Set([...streetsFromConfig, ...streetsFromMaster]));

    for (const streetPattern of allStreets) {
      const patternNorm = normalizeStreetSearch(streetPattern);
      const mainStreet = patternNorm.split('(')[0].trim();
      const cleanPattern = mainStreet
        .replace(/\b(ulica|ulice|ulici|ul|bulevar|bulevara|bulevaru|trg|trga|trgu|kej|keja|keju|venac|venca|avenija|cesta|put|prolaz)\b\.?/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const matched =
        (cleanPattern.length >= 4 && (cleanStreet.includes(cleanPattern) || cleanPattern.includes(cleanStreet))) ||
        (mainStreet.length >= 4 && (rawNorm.includes(mainStreet) || mainStreet.includes(rawNorm)));

      if (matched) {
        const rangeEval = evaluateStreetPatternHouseRange(streetPattern, houseNumber);
        containmentCandidates.push({
          zone,
          streetMatched: streetPattern,
          confidence: 'high',
          hasHouseRange: rangeEval.hasHouseRange,
          rangeMatched: rangeEval.rangeMatched,
        });
      }
    }
  }
  const containmentResolved = resolveCandidates(containmentCandidates);
  if (containmentResolved) return containmentResolved;

  // 5. Significant word token matching fallback
  if (inputTokens.length > 0) {
    const tokenCandidates: StreetCandidate[] = [];
    for (const zone of city.zones) {
      const streetsFromConfig = zone.streets || [];
      const streetsFromMaster = CITY_ZONE_STREETS[city.id]?.[zone.id] || [];
      const allStreets = Array.from(new Set([...streetsFromConfig, ...streetsFromMaster]));

      for (const streetPattern of allStreets) {
        const patternNorm = normalizeStreetSearch(streetPattern);
        const matchCount = inputTokens.filter((token) => patternNorm.includes(token)).length;
        if (
          matchCount >= 2 ||
          (inputTokens.length === 1 && matchCount === 1 && inputTokens[0].length >= 5 && patternNorm.includes(inputTokens[0]))
        ) {
          const rangeEval = evaluateStreetPatternHouseRange(streetPattern, houseNumber);
          tokenCandidates.push({
            zone,
            streetMatched: streetPattern,
            confidence: 'medium',
            hasHouseRange: rangeEval.hasHouseRange,
            rangeMatched: rangeEval.rangeMatched,
          });
        }
      }
    }
    const tokenResolved = resolveCandidates(tokenCandidates);
    if (tokenResolved) return tokenResolved;
  }

  return null;
}

/**
 * Calculates distance between two coordinates in meters using Haversine formula
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371e3; // Earth radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Formats distance in meters or kilometers
 */
export function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${meters} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Calculates bearing from point 1 to point 2 in degrees (0-360)
 */
export function calculateBearing(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const θ = Math.atan2(y, x);

  return (Math.round((θ * 180) / Math.PI) + 360) % 360;
}

/**
 * Point-in-polygon ray-casting algorithm
 * polygon is array of [lat, lng]
 */
export function isPointInPolygon(lat: number, lng: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];

    const intersect =
      yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Calculates minimum distance from point (lat, lng) to a line segment in meters
 */
export function distanceToSegmentMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const l2 = (bLat - aLat) * (bLat - aLat) + (bLng - aLng) * (bLng - aLng);
  if (l2 === 0) return calculateDistanceMeters(pLat, pLng, aLat, aLng);

  let t = ((pLat - aLat) * (bLat - aLat) + (pLng - aLng) * (bLng - aLng)) / l2;
  t = Math.max(0, Math.min(1, t));

  const projLat = aLat + t * (bLat - aLat);
  const projLng = aLng + t * (bLng - aLng);
  return calculateDistanceMeters(pLat, pLng, projLat, projLng);
}

/**
 * Calculates shortest distance from a point to polygon perimeter in meters.
 * Returns 0 if point is inside the polygon.
 */
export function distanceToPolygonMeters(
  lat: number,
  lng: number,
  polygon: [number, number][]
): number {
  if (isPointInPolygon(lat, lng, polygon)) {
    return 0;
  }
  let minDistance = Infinity;
  for (let i = 0; i < polygon.length - 1; i++) {
    const d = distanceToSegmentMeters(
      lat,
      lng,
      polygon[i][0],
      polygon[i][1],
      polygon[i + 1][0],
      polygon[i + 1][1]
    );
    if (d < minDistance) {
      minDistance = d;
    }
  }
  return minDistance;
}

/**
 * Known genuinely non-zoned / free parking outer suburbs and rural settlements.
 * NOTE: All central municipalities (Novi Beograd, Zemun, Stari Grad, Vračar, Palilula-centar, Zvezdara-centar, Banovo Brdo)
 * have active paid parking zones and are NOT included here.
 */
export const KNOWN_FREE_PARKING_KEYWORDS = [
  // Beograd - Prigradska naselja van zonskog sistema
  'mirijevo',
  'karaburma',
  'medaković',
  'medakovic',
  'konjarnik',
  'kumodraž',
  'kumodraz',
  'braće jerković',
  'brace jerkovic',
  'banjica',
  'kanarevo brdo',
  'miljakovac',
  'rakovica',
  'vidikovac',
  'cerak',
  'labudovo brdo',
  'petlovo brdo',
  'skojevsko',
  'žarkovo',
  'zarkovo',
  'julino brdo',
  'čukarička padina',
  'cukaricka padina',
  'železnik',
  'zeleznik',
  'sremčica',
  'sremcica',
  'ostružnica',
  'umka',
  'surčin',
  'surcin',
  'ledine',
  'altina',
  'zemun polje',
  'batajnica',
  'borča',
  'borca',
  'ovča',
  'ovca',
  'kotež',
  'kotez',
  'krnjača',
  'krnjaca',
  'padinska skela',
  'višnjica',
  'visnjica',
  'višnjička banja',
  'visnjicka banja',
  'kaluđerica',
  'kaluderica',
  'leštane',
  'lestane',
  'vinča',
  'vinca',
  'grocka',
  'barajevo',
  'sopot',
  'mladenovac',
  'lazarevac',
  'obrenovac',
  'vrčin',
  'vrcin',
  'babe',
  'ripanj',
  'beli potok',
  'pinosava',
  'resnik',
  'mali mokri lug',
  'veliki mokri lug',
  // Valjevo non-zoned suburbs
  'novo naselje',
  'brđani',
  'brdjani',
  'peti puk',
  'gorić',
  'goric',
  'popare',
  'sedlari',
  'popučke',
  'popucke',
  'beloševac',
  'belosevac',
  'gradac',
  // Regional unzoned outer areas
  'telep',
  'adice',
  'veternik',
  'futog',
  'klisa',
  'slana bara',
  'aerodrom kragujevac',
  'stanovo',
  'male pčelice',
  // Free retail parking lots
  'lidl',
  'ikea',
  'stop shop',
];

/**
 * Finds the closest city from current coordinates
 */
export function findNearestCity(
  lat: number,
  lng: number,
  customCities: CityData[] = [],
  hintCityName?: string
): { city: CityData; distanceKm: number } {
  const allCities = [...customCities, ...REGIONAL_CITIES];

  // 1. If reverse geocoding provided a city or municipality name, match directly by name or alias
  if (hintCityName) {
    const matched = findCityByAliasOrName(hintCityName, allCities);
    if (matched) {
      const d = lat && lng && lat > 0 && lng > 0
        ? calculateDistanceMeters(lat, lng, matched.lat, matched.lng)
        : 0;
      return {
        city: matched,
        distanceKm: Math.round(d / 1000),
      };
    }
  }

  // 2. Spatial nearest city fallback
  let nearestCity = allCities[0] || REGIONAL_CITIES[0];
  let minDistanceMeters = Infinity;

  for (const city of allCities) {
    const d = calculateDistanceMeters(lat, lng, city.lat, city.lng);
    if (d < minDistanceMeters) {
      minDistanceMeters = d;
      nearestCity = city;
    }
  }

  return {
    city: nearestCity,
    distanceKm: Math.round(minDistanceMeters / 1000),
  };
}

/**
 * Checks if user has a custom saved override for the current location (within 200m)
 */
export function findMatchingLocationOverride(lat: number, lng: number): CustomLocationOverride | null {
  try {
    const overrides = getStoredLocationOverrides();
    for (const ov of overrides) {
      const dist = calculateDistanceMeters(lat, lng, ov.lat, ov.lng);
      if (dist <= (ov.radiusMeters || 200)) {
        return ov;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Reverse geocode with address details
 */
export async function reverseGeocodeDetails(lat: number, lng: number): Promise<{
  fullAddress: string;
  streetName?: string;
  houseNumber?: string;
  suburbName?: string;
  cityName?: string;
}> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=sr-Latn,sr,en`,
      {
        signal: controller.signal,
        headers: {
          'Accept-Language': 'sr-Latn,sr,en',
        },
      }
    );
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      const addr = data.address;
      if (addr) {
        const rawRoad = addr.road || addr.pedestrian || addr.street || '';
        const road = cyrillicToLatin(rawRoad);
        const rawHouseNumber = addr.house_number ? cyrillicToLatin(String(addr.house_number)).trim() : '';
        const houseNumber = rawHouseNumber ? ` ${rawHouseNumber}` : '';
        const rawSuburb = addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || '';
        const suburb = cyrillicToLatin(rawSuburb);
        const rawCity = addr.city || addr.town || addr.municipality || '';
        const city = cyrillicToLatin(rawCity);

        const fullAddress = road
          ? `${road}${houseNumber}${suburb ? ` (${suburb})` : ''}${city ? `, ${city}` : ''}`
          : cyrillicToLatin(data.display_name?.split(',').slice(0, 3).join(',') || '');

        return {
          fullAddress,
          streetName: road || undefined,
          houseNumber: rawHouseNumber || undefined,
          suburbName: suburb || undefined,
          cityName: city || undefined,
        };
      }
    }
  } catch {
    // Ignore network failures, try backup geocoder
  }

  // Backup: Photon geocoder (fast OSM-based reverse geocode)
  try {
    const photonRes = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}`);
    if (photonRes.ok) {
      const pData = await photonRes.json();
      const feat = pData?.features?.[0]?.properties;
      if (feat) {
        const rawRoad = feat.street || feat.name || '';
        const road = cyrillicToLatin(rawRoad);
        const rawHouseNumber = feat.housenumber ? cyrillicToLatin(String(feat.housenumber)).trim() : '';
        const houseNumber = rawHouseNumber ? ` ${rawHouseNumber}` : '';
        const suburb = cyrillicToLatin(feat.district || '');
        const city = cyrillicToLatin(feat.city || '');
        if (road) {
          return {
            fullAddress: `${road}${houseNumber}${city ? `, ${city}` : ''}`,
            streetName: road,
            houseNumber: rawHouseNumber || undefined,
            suburbName: suburb || undefined,
            cityName: city || undefined,
          };
        }
      }
    }
  } catch {
    // Backup failed
  }

  const { city } = findNearestCity(lat, lng);
  return {
    fullAddress: `Lokacija blizu: ${city.name} (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    cityName: city.name,
  };
}

/**
 * Reverse geocode latitude and longitude to human-readable string
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  const details = await reverseGeocodeDetails(lat, lng);
  return details.fullAddress;
}

/**
 * Checks if text/suburb name matches known free parking areas
 */
export function isKnownFreeParkingArea(text?: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return KNOWN_FREE_PARKING_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Polygon and GIS based zone detection with boundary awareness
 */
export function detectZoneByPolygons(
  lat: number,
  lng: number,
  polygons: CityZonePolygon[],
  city: CityData
): {
  zone: ParkingZone;
  reason: string;
  polygonName: string;
  isBorderZone?: boolean;
  alternativeZone?: ParkingZone | null;
  borderExplanation?: string;
} | null {
  const matchingPolys = polygons.filter((p) => isPointInPolygon(lat, lng, p.coordinates));
  if (matchingPolys.length === 0) {
    return null;
  }

  // If point is in multiple overlapping polygons (boundary between two zones)
  if (matchingPolys.length > 1) {
    const firstPoly = matchingPolys[0];
    const secondPoly = matchingPolys[1];
    const primaryZone =
      city.zones.find(
        (z) => z.id === firstPoly.zoneId || z.code === firstPoly.code || z.smsNumber === firstPoly.smsNumber
      ) || city.zones[0];
    const altZone =
      city.zones.find(
        (z) => z.id === secondPoly.zoneId || z.code === secondPoly.code || z.smsNumber === secondPoly.smsNumber
      ) || null;

    return {
      zone: primaryZone,
      reason: `Granica zona: ${firstPoly.name} i ${secondPoly.name}`,
      polygonName: firstPoly.name,
      isBorderZone: true,
      alternativeZone: altZone,
      borderExplanation: `Nalazite se na samoj granici zona (${primaryZone.name} i ${altZone?.name || 'susedna zona'}). Proverite dopunsku tablu na stubu.`,
    };
  }

  // Single polygon match
  const poly = matchingPolys[0];
  const matchingZone = city.zones.find(
    (z) => z.id === poly.zoneId || z.code === poly.code || z.smsNumber === poly.smsNumber
  );

  if (matchingZone) {
    return {
      zone: matchingZone,
      reason: `Unutar granica: ${poly.name}`,
      polygonName: poly.name,
    };
  }

  return null;
}

/**
 * Intelligently determines the exact parking zone based on GPS coordinates, polygons, or street lists.
 * Distinguishes between:
 * 1. Street-list cities (e.g. Valjevo - JKP Vidrak): zones are determined strictly by statutory street list.
 * 2. Polygon-based cities (e.g. Beograd, Novi Sad, Niš, Kragujevac): zones are determined by GIS polygons.
 * 3. Smaller towns without polygons: distance threshold heuristic.
 */
export function findBestZoneForLocation(
  lat: number,
  lng: number,
  city: CityData,
  addressDetails?: { streetName?: string; houseNumber?: string; suburbName?: string; fullAddress?: string }
): ZoneDetectionResult {
  // 1. Check user custom location override first!
  const customOverride = findMatchingLocationOverride(lat, lng);
  if (customOverride) {
    if (customOverride.isOutsidePaidZone) {
      return {
        city,
        zone: null,
        isOutsidePaidZone: true,
        reason: `Sačuvano pravilo: ${customOverride.name} (Besplatan parking)`,
        customOverride,
        streetName: addressDetails?.streetName,
        houseNumber: addressDetails?.houseNumber,
        suburbName: addressDetails?.suburbName,
        address: addressDetails?.fullAddress,
      };
    } else if (customOverride.zoneId) {
      const matchedZone = city.zones.find((z) => z.id === customOverride.zoneId);
      if (matchedZone) {
        return {
          city,
          zone: matchedZone,
          isOutsidePaidZone: false,
          reason: `Sačuvano pravilo: ${customOverride.name} (${matchedZone.name})`,
          customOverride,
          streetName: addressDetails?.streetName,
          houseNumber: addressDetails?.houseNumber,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }
  }

  // 2. CHECK IF THIS CITY USES STREET-LIST DETECTION (Type 2: e.g. Valjevo - JKP "Vidrak")
  // In Valjevo and similar cities, parking is charged strictly on specific streets from the official list.
  // There are NO continuous neighborhood polygons. If a street is not on the list, it is 100% free parking!
  if (city.id === 'valjevo' || city.detectionMethod === 'street_list') {
    const streetDetected = addressDetails?.streetName || addressDetails?.fullAddress;
    return detectStreetListZone(streetDetected, lat, lng, city, addressDetails);
  }

  // 3. CHECK IF REVERSE GEOCODE INDICATES A KNOWN FREE PARKING SUBURB OR FACILITY
  if (
    isKnownFreeParkingArea(addressDetails?.suburbName) ||
    isKnownFreeParkingArea(addressDetails?.streetName) ||
    isKnownFreeParkingArea(addressDetails?.fullAddress)
  ) {
    const areaName = addressDetails?.suburbName || addressDetails?.streetName || 'Ovo naselje';
    return {
      city,
      zone: null,
      isOutsidePaidZone: true,
      detectionMethod: 'polygon',
      reason: `Besplatan parking: ${areaName} nije u sistemu naplate parkinga`,
      streetName: addressDetails?.streetName,
      houseNumber: addressDetails?.houseNumber,
      suburbName: addressDetails?.suburbName,
      address: addressDetails?.fullAddress,
    };
  }

  // 3b. CHECK OFFICIAL STREET LISTS
  // If the detected street matches any street in the official city parking lists, resolve immediately with high confidence
  const detectedStreetOrAddress = addressDetails?.streetName || addressDetails?.fullAddress;
  if (detectedStreetOrAddress) {
    const streetZoneMatch = findZoneByStreetName(detectedStreetOrAddress, city, addressDetails?.houseNumber);
    if (streetZoneMatch) {
      return {
        city,
        zone: streetZoneMatch.zone,
        isOutsidePaidZone: false,
        detectionMethod: 'street_list',
        reason: `Ulica u sistemu naplate: ${streetZoneMatch.streetMatched} (${streetZoneMatch.zone.name})`,
        streetName: addressDetails?.streetName || detectedStreetOrAddress,
        houseNumber: addressDetails?.houseNumber,
        suburbName: addressDetails?.suburbName,
        address: addressDetails?.fullAddress,
        isBorderZone: streetZoneMatch.isBorderZone,
        alternativeZone: streetZoneMatch.alternativeZone,
        borderExplanation: streetZoneMatch.borderExplanation,
      };
    }
  }

  // 4. CHECK TYPE 1 CITIES: EXACT POLYGON & GIS BOUNDARY DETECTION
  // (Beograd, Novi Sad, Kragujevac, Niš, Subotica, Čačak, Užice, Pančevo, Zrenjanin, Kruševac, Kraljevo, Šabac, etc.)
  const cityPolygons =
    ALL_CITY_ZONE_POLYGONS[city.id] ||
    (city.id.includes('beograd') ? BELGRADE_ZONE_POLYGONS : []);

  if (cityPolygons.length > 0) {
    // 4a. Exact Point-in-Polygon check
    const polyMatch = detectZoneByPolygons(lat, lng, cityPolygons, city);
    if (polyMatch) {
      return {
        city,
        zone: polyMatch.zone,
        isOutsidePaidZone: false,
        detectionMethod: 'polygon',
        reason: polyMatch.reason,
        streetName: addressDetails?.streetName,
        houseNumber: addressDetails?.houseNumber,
        suburbName: addressDetails?.suburbName,
        address: addressDetails?.fullAddress,
        isBorderZone: polyMatch.isBorderZone,
        alternativeZone: polyMatch.alternativeZone,
        borderExplanation: polyMatch.borderExplanation,
      };
    }

    // 4b. Boundary / Edge Snapping (Strict tolerance <= 45m to prevent false zone jumps)
    let closestPoly: (typeof cityPolygons)[0] | null = null;
    let minPolyDist = Infinity;
    for (const poly of cityPolygons) {
      const d = distanceToPolygonMeters(lat, lng, poly.coordinates);
      if (d < minPolyDist) {
        minPolyDist = d;
        closestPoly = poly;
      }
    }

    if (closestPoly && minPolyDist <= 45) {
      const matchedZone = city.zones.find(
        (z) => z.id === closestPoly!.zoneId || z.code === closestPoly!.code || z.smsNumber === closestPoly!.smsNumber
      );
      if (matchedZone) {
        return {
          city,
          zone: matchedZone,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Detektovano u neposrednoj zoni: ${closestPoly.name}`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
          isBorderZone: true,
          borderExplanation: `Nalazite se na granici zone ${matchedZone.name}. Proverite tablu na stubu.`,
        };
      }
    }
  }

  // 4c. ASSISTED DISTRICT & STREET RESOLVER
  // When addressDetails provides street or suburb, intelligently resolve to official parking zones
  const fullText = `${addressDetails?.suburbName || ''} ${addressDetails?.streetName || ''} ${addressDetails?.fullAddress || ''}`.toLowerCase();
  if (city.id === 'beograd' || city.name.toLowerCase().includes('beograd')) {
    // Novi Beograd, Zemun, Banovo Brdo -> Plava zona (9119 / 9118)
    const isNbgOrZemunOrBanovo =
      fullText.includes('novi beograd') ||
      fullText.includes('zemun') ||
      fullText.includes('banovo brdo') ||
      fullText.includes('čukarica') ||
      fullText.includes('cukarica') ||
      fullText.includes('bežanij') ||
      fullText.includes('bezanij') ||
      fullText.includes('fontana') ||
      fullText.includes('paviljoni') ||
      fullText.includes('tošin bunar') ||
      fullText.includes('tosin bunar') ||
      fullText.includes('uće') ||
      fullText.includes('usce') ||
      fullText.includes('arena') ||
      fullText.includes('sava centar') ||
      fullText.includes('blok ') ||
      fullText.includes('požeška') ||
      fullText.includes('pozeska') ||
      fullText.includes('lješka') ||
      fullText.includes('ljeska');

    if (isNbgOrZemunOrBanovo) {
      const plavaZone = city.zones.find((z) => z.id === 'bg-zone-opsta' || z.code === '4' || z.smsNumber === '9119');
      if (plavaZone) {
        return {
          city,
          zone: plavaZone,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Novi Beograd / Zemun / Banovo Brdo (${plavaZone.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Stari Grad / Dorćol -> Zona 1 (9111) / Zona A / Zona 2
    if (
      fullText.includes('stari grad') ||
      fullText.includes('dorćol') ||
      fullText.includes('dorcol') ||
      fullText.includes('terazije') ||
      fullText.includes('knez mihail')
    ) {
      const z1 = city.zones.find((z) => z.id === 'bg-zone-1' || z.code === '1');
      if (z1) {
        return {
          city,
          zone: z1,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Stari Grad (${z1.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Vračar -> Zona 2 (9112) / Zona 3 (9113)
    if (
      fullText.includes('vračar') ||
      fullText.includes('vracar') ||
      fullText.includes('slavija') ||
      fullText.includes('kalenić') ||
      fullText.includes('kalenic') ||
      fullText.includes('hram')
    ) {
      const z2 = city.zones.find((z) => z.id === 'bg-zone-2' || z.code === '2');
      if (z2) {
        return {
          city,
          zone: z2,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Vračar (${z2.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Zvezdara -> Zona 3 (9113)
    if (
      fullText.includes('zvezdara') ||
      fullText.includes('đeram') ||
      fullText.includes('djeram') ||
      fullText.includes('lion') ||
      fullText.includes('lipov lad') ||
      fullText.includes('cvetkova')
    ) {
      const z3 = city.zones.find((z) => z.id === 'bg-zone-3' || z.code === '3');
      if (z3) {
        return {
          city,
          zone: z3,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Zvezdara (${z3.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Palilula / Savski Venac / Voždovac (uži)
    if (
      fullText.includes('savski venac') ||
      fullText.includes('savamala') ||
      fullText.includes('klinički centar') ||
      fullText.includes('prokop') ||
      fullText.includes('palilula') ||
      fullText.includes('autokomanda')
    ) {
      const z3 = city.zones.find((z) => z.id === 'bg-zone-3' || z.code === '3');
      if (z3) {
        return {
          city,
          zone: z3,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Centar / Savski Venac / Palilula (${z3.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }
  } else if (city.id === 'novi-sad') {
    if (
      fullText.includes('liman') ||
      fullText.includes('grbavica') ||
      fullText.includes('rotkvarija') ||
      fullText.includes('podbara') ||
      fullText.includes('sajam') ||
      fullText.includes('bulevar oslobođenja') ||
      fullText.includes('bulevar oslobodjenja')
    ) {
      const plava = city.zones.find((z) => z.id === 'ns-plava' || z.code === '2');
      if (plava) {
        return {
          city,
          zone: plava,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Novi Sad (${plava.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }
  } else if (city.id === 'nis') {
    if (
      fullText.includes('čair') ||
      fullText.includes('cair') ||
      fullText.includes('palilula') ||
      fullText.includes('nemanjića') ||
      fullText.includes('nemanjica') ||
      fullText.includes('medijana')
    ) {
      const zelena = city.zones.find((z) => z.id === 'ni-zelena' || z.code === '2');
      if (zelena) {
        return {
          city,
          zone: zelena,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Niš (${zelena.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }
  }

  // 5. DISTANCE-BASED URBAN ENVELOPE FALLBACK
  const distToCityCenter = calculateDistanceMeters(lat, lng, city.lat, city.lng);
  if (city.id === 'beograd' || city.name.toLowerCase().includes('beograd')) {
    const distToNbgCenter = calculateDistanceMeters(lat, lng, 44.8210, 20.4200);
    const distToZemunCenter = calculateDistanceMeters(lat, lng, 44.8450, 20.4100);

    // If within 4.5km of Novi Beograd center or 3km of Zemun -> Plava Zona (9119)
    if (distToNbgCenter <= 4500 || distToZemunCenter <= 3000) {
      const nbgZone = city.zones.find((z) => z.id === 'bg-zone-opsta' || z.code === '4' || z.smsNumber === '9119');
      if (nbgZone) {
        return {
          city,
          zone: nbgZone,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: 'Novi Beograd / Zemun (Opšta plava zona)',
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // If within 5.0km of central Belgrade (Terazije/Knez) -> Zona 3 (Zelena 9113)
    if (distToCityCenter <= 5000) {
      const z3 = city.zones.find((z) => z.id === 'bg-zone-3' || z.code === '3' || z.smsNumber === '9113');
      if (z3) {
        return {
          city,
          zone: z3,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Beograd gradska zona (${z3.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Within extended urban Belgrade up to 13km (Novi Beograd, Zemun, Banovo Brdo, Čukarica, Voždovac, Zvezdara) -> Opšta plava zona (9119)
    if (distToCityCenter <= 13000) {
      const zBlue =
        city.zones.find((z) => z.id === 'bg-zone-opsta' || z.code === '4' || z.smsNumber === '9119') ||
        city.zones.find((z) => z.id === 'bg-zone-3');
      if (zBlue) {
        return {
          city,
          zone: zBlue,
          isOutsidePaidZone: false,
          detectionMethod: 'polygon',
          reason: `Beograd šira gradska zona (${zBlue.name})`,
          streetName: addressDetails?.streetName,
          suburbName: addressDetails?.suburbName,
          address: addressDetails?.fullAddress,
        };
      }
    }

    // Truly outside the Belgrade urban perimeter (>13km)
    return {
      city,
      zone: null,
      isOutsidePaidZone: true,
      detectionMethod: 'polygon',
      reason: 'Nalazite se izvan zona naplate u Beogradu (Besplatan parking)',
      streetName: addressDetails?.streetName,
      houseNumber: addressDetails?.houseNumber,
      suburbName: addressDetails?.suburbName,
      address: addressDetails?.fullAddress,
    };
  }

  // For all cities, parking is strictly determined by the official street lists of the municipal enterprise or official GIS polygons.
  // We NEVER invent or assume parking zones based on radial distance from the city center.
  // If not on an official paid street or polygon, the location is outside the paid parking zone (free parking).
  return {
    city,
    zone: null,
    isOutsidePaidZone: true,
    detectionMethod: 'street_list',
    reason: `Lokacija nije na spisku ulica pod naplatom preduzeća ${city.operator || city.name} (Besplatan parking)`,
    streetName: addressDetails?.streetName,
    houseNumber: addressDetails?.houseNumber,
    suburbName: addressDetails?.suburbName,
    address: addressDetails?.fullAddress,
  };
}

/**
 * Finds nearest city and automatically detects parking zone or unzoned area.
 */
export function findNearestCityAndZone(
  lat: number,
  lng: number,
  customCities: CityData[] = [],
  addressDetails?: { streetName?: string; houseNumber?: string; suburbName?: string; fullAddress?: string; cityName?: string }
): ZoneDetectionResult {
  const { city } = findNearestCity(lat, lng, customCities, addressDetails?.cityName);
  return findBestZoneForLocation(lat, lng, city, addressDetails);
}
