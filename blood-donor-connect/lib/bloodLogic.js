/**
 * Core blood compatibility, distance, and donor eligibility helpers.
 */

const BLOOD_GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];

/**
 * Red blood cell (RBC) compatibility map: receiver blood group -> list of compatible donor blood groups.
 */
const COMPATIBLE_DONORS_FOR_RECEIVER = {
  'O-': ['O-'],
  'O+': ['O-', 'O+'],
  'A-': ['O-', 'A-'],
  'A+': ['O-', 'O+', 'A-', 'A+'],
  'B-': ['O-', 'B-'],
  'B+': ['O-', 'O+', 'B-', 'B+'],
  'AB-': ['O-', 'A-', 'B-', 'AB-'],
  'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
};

const URGENCY_RANK = {
  CRITICAL: 3,
  HIGH: 2,
  MODERATE: 1,
};

function isValidBloodGroup(group) {
  return BLOOD_GROUPS.includes(group);
}

/**
 * Returns true if a donor with `donorGroup` can donate red blood cells to a receiver needing `receiverGroup`.
 */
function isCompatibleDonor(donorGroup, receiverGroup) {
  const allowed = COMPATIBLE_DONORS_FOR_RECEIVER[receiverGroup];
  if (!allowed) return false;
  return allowed.includes(donorGroup);
}

/**
 * Computes great-circle distance in kilometers using the Haversine formula.
 */
function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

/**
 * Finds the nearest known area for given coordinates.
 */
function detectNearestArea(lat, lng, areas) {
  if (!Array.isArray(areas) || areas.length === 0) return null;
  let nearest = null;
  let minDistance = Infinity;
  for (const area of areas) {
    const d = haversineDistanceKm(lat, lng, area.lat, area.lng);
    if (d < minDistance) {
      minDistance = d;
      nearest = { ...area, distanceKm: d };
    }
  }
  return nearest;
}

/**
 * Checks whether a donor has completed the standard 56-day whole-blood cooldown period.
 */
function isMedicallyEligibleByDate(lastDonatedIso, referenceDate = new Date()) {
  if (!lastDonatedIso) return true;
  const lastDate = new Date(lastDonatedIso);
  if (Number.isNaN(lastDate.getTime())) return true;
  const diffDays = (referenceDate.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays >= 56;
}

module.exports = {
  BLOOD_GROUPS,
  COMPATIBLE_DONORS_FOR_RECEIVER,
  URGENCY_RANK,
  isValidBloodGroup,
  isCompatibleDonor,
  haversineDistanceKm,
  detectNearestArea,
  isMedicallyEligibleByDate,
};
