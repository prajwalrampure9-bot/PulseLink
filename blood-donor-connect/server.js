const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const crypto = require('node:crypto');
const { loadEnvFile, saveEnvUpdates } = require('./lib/envLoader');
const { getPublicAIStatus, buildTriageContext } = require('./lib/aiTriage');
const { PulseRagManager } = require('./lib/ragEngine');
const { analyzeUploadedArtifact } = require('./lib/intakeAnalyzer');
const {
  BLOOD_GROUPS,
  COMPATIBLE_DONORS_FOR_RECEIVER,
  URGENCY_RANK,
  isValidBloodGroup,
  isCompatibleDonor,
  haversineDistanceKm,
  detectNearestArea,
  isMedicallyEligibleByDate,
} = require('./lib/bloodLogic');

loadEnvFile();

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const SEED_PATH = path.join(DATA_DIR, 'seed.json');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function ensureStore(storeFile = STORE_PATH, seedFile = SEED_PATH) {
  if (!fs.existsSync(storeFile)) {
    const seed = fs.readFileSync(seedFile, 'utf8');
    fs.writeFileSync(storeFile, seed, 'utf8');
  }
}

function readStore(storeFile = STORE_PATH) {
  ensureStore(storeFile);
  return JSON.parse(fs.readFileSync(storeFile, 'utf8'));
}

function writeStore(data, storeFile = STORE_PATH) {
  fs.writeFileSync(storeFile, JSON.stringify(data, null, 2), 'utf8');
}

async function reverseGeocodeCoords(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&addressdetails=1`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PulseLinkBloodDonorFinder/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data.address || {};
    const name =
      addr.suburb ||
      addr.neighbourhood ||
      addr.village ||
      addr.town ||
      addr.city_district ||
      addr.city ||
      addr.county ||
      addr.state_district ||
      'Detected Area';
    const city =
      addr.city ||
      addr.town ||
      addr.state_district ||
      addr.state ||
      addr.country ||
      '';
    const pincode = addr.postcode || '';
    return { name, city, pincode, lat, lng, source: 'nominatim' };
  } catch {
    return null;
  }
}

async function forwardGeocodePlace(query) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'PulseLinkBloodDonorFinder/1.0' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const addr = item.address || {};
      const name =
        addr.suburb ||
        addr.neighbourhood ||
        addr.town ||
        addr.city ||
        addr.village ||
        String(item.display_name || '').split(',')[0].trim();
      const city = addr.city || addr.town || addr.state_district || addr.state || '';
      return {
        name,
        city,
        pincode: addr.postcode || '',
        displayName: item.display_name,
        lat: Number(item.lat),
        lng: Number(item.lon),
      };
    });
  } catch {
    return [];
  }
}

async function lookupLocationByIp() {
  try {
    const res = await fetch('https://ipwho.is/', {
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success !== false && Number.isFinite(Number(data.latitude)) && Number.isFinite(Number(data.longitude))) {
      return {
        lat: Number(data.latitude),
        lng: Number(data.longitude),
        name: data.city || data.region || 'Detected Area',
        city: data.city || data.region || '',
        pincode: data.postal || '',
        source: 'ip',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function hasFiniteNumber(val) {
  return val !== undefined && val !== null && val !== '' && Number.isFinite(Number(val));
}

function readRequestBody(req, maxBytes = 1e6) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function resolveOriginCoords(query, store) {
  const latStr = query.get('lat');
  const lngStr = query.get('lng');
  const areaId = query.get('areaId');

  if (hasFiniteNumber(latStr) && hasFiniteNumber(lngStr)) {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    const nearest = detectNearestArea(lat, lng, store.areas);
    return { lat, lng, area: nearest };
  }

  if (areaId && areaId !== 'all') {
    const found = store.areas.find((a) => a.id === areaId);
    if (found) {
      return { lat: found.lat, lng: found.lng, area: found };
    }
  }

  return null;
}

function enrichDonor(donor, origin) {
  const distanceKm = origin ? haversineDistanceKm(origin.lat, origin.lng, donor.lat, donor.lng) : null;
  const cooldownEligible = isMedicallyEligibleByDate(donor.lastDonated);
  return {
    ...donor,
    distanceKm,
    cooldownEligible,
  };
}

function enrichReceiver(receiver, donors, origin, radiusKm) {
  const distanceKm = origin ? haversineDistanceKm(origin.lat, origin.lng, receiver.lat, receiver.lng) : null;
  const compatibleAvailableDonors = donors.filter((d) => {
    if (!d.available) return false;
    if (!isCompatibleDonor(d.bloodGroup, receiver.bloodGroup)) return false;
    if (Number.isFinite(radiusKm) && radiusKm > 0) {
      const distFromHospital = haversineDistanceKm(receiver.lat, receiver.lng, d.lat, d.lng);
      return distFromHospital <= radiusKm;
    }
    return true;
  });

  return {
    ...receiver,
    distanceKm,
    compatibleAvailableCount: compatibleAvailableDonors.length,
    compatibleGroups: COMPATIBLE_DONORS_FOR_RECEIVER[receiver.bloodGroup] || [],
  };
}

function resolveAreaInput(body, store) {
  const matchedArea = store.areas.find((a) => a.id === body.areaId);
  if (matchedArea) {
    // Small deterministic offset if exact coordinates are omitted so pins don't overlap identically
    const lat = hasFiniteNumber(body.lat) ? Number(body.lat) : matchedArea.lat;
    const lng = hasFiniteNumber(body.lng) ? Number(body.lng) : matchedArea.lng;
    return {
      areaId: matchedArea.id,
      areaName: matchedArea.name,
      city: matchedArea.city,
      pincode: body.pincode || matchedArea.pincode,
      lat,
      lng,
    };
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!body.areaName || !body.city || !hasFiniteNumber(body.lat) || !hasFiniteNumber(body.lng)) {
    return null;
  }

  const slug = String(body.areaName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || `area-${Date.now()}`;

  const existing = store.areas.find((a) => a.id === slug);
  if (!existing) {
    store.areas.push({
      id: slug,
      name: String(body.areaName).trim(),
      city: String(body.city).trim(),
      pincode: String(body.pincode || '000000').trim(),
      lat,
      lng,
    });
  }

  return {
    areaId: slug,
    areaName: String(body.areaName).trim(),
    city: String(body.city).trim(),
    pincode: String(body.pincode || '000000').trim(),
    lat,
    lng,
  };
}

function createRequestHandler(options = {}) {
  const storeFile = options.storeFile || STORE_PATH;
  ensureStore(storeFile, options.seedFile || SEED_PATH);
  const ragManager = new PulseRagManager({
    vectorPath: options.vectorPath || path.join(path.dirname(storeFile), 'vectorstore.json'),
    knowledgePath: options.knowledgePath,
  });

  return async (req, res) => {
    try {
      const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, bloodGroups: BLOOD_GROUPS });
      }

      if (pathname === '/api/ai/status' && req.method === 'GET') {
        return sendJson(res, 200, getPublicAIStatus());
      }

      if (pathname === '/api/ai/config' && req.method === 'POST') {
        const body = await readRequestBody(req);
        const allowedProviders = ['openrouter', 'ollama', 'huggingface', 'openai-compatible'];
        const provider = allowedProviders.includes(String(body.provider || '').toLowerCase())
          ? String(body.provider).toLowerCase()
          : 'openrouter';

        const updates = { AI_PROVIDER: provider };
        if (provider === 'openrouter') {
          if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
            updates.OPENROUTER_API_KEY = body.apiKey.trim();
          }
          if (typeof body.model === 'string' && body.model.trim()) {
            updates.OPENROUTER_MODEL = body.model.trim();
          }
          if (typeof body.baseURL === 'string' && body.baseURL.trim()) {
            updates.OPENROUTER_BASE_URL = body.baseURL.trim();
          }
        } else if (provider === 'ollama') {
          if (typeof body.baseURL === 'string' && body.baseURL.trim()) {
            updates.OLLAMA_BASE_URL = body.baseURL.trim();
          }
          if (typeof body.model === 'string' && body.model.trim()) {
            updates.OLLAMA_MODEL = body.model.trim();
          }
        } else if (provider === 'huggingface') {
          if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
            updates.HF_API_KEY = body.apiKey.trim();
          }
          if (typeof body.model === 'string' && body.model.trim()) {
            updates.HF_MODEL = body.model.trim();
          }
        } else {
          if (typeof body.baseURL === 'string' && body.baseURL.trim()) {
            updates.OPENAI_COMPAT_BASE_URL = body.baseURL.trim();
          }
          if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
            updates.OPENAI_COMPAT_API_KEY = body.apiKey.trim();
          }
          if (typeof body.model === 'string' && body.model.trim()) {
            updates.OPENAI_COMPAT_MODEL = body.model.trim();
          }
        }

        if (!options.skipEnvSave) {
          saveEnvUpdates(updates, options.envPath);
        } else {
          Object.assign(process.env, updates);
        }

        return sendJson(res, 200, getPublicAIStatus());
      }

      if (pathname === '/api/analyze' && req.method === 'POST') {
        const body = await readRequestBody(req, 12 * 1024 * 1024);
        if (!body.fileName || !body.fileBase64) {
          return sendJson(res, 400, { error: 'fileName and fileBase64 are required.' });
        }

        const cleanBase64 = String(body.fileBase64).replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanBase64, 'base64');
        if (!buffer.length) {
          return sendJson(res, 400, { error: 'Uploaded file was empty.' });
        }

        const store = readStore(storeFile);
        const syntheticParams = new URLSearchParams();
        if (body.areaId) syntheticParams.set('areaId', String(body.areaId));
        if (hasFiniteNumber(body.lat) && hasFiniteNumber(body.lng)) {
          syntheticParams.set('lat', String(body.lat));
          syntheticParams.set('lng', String(body.lng));
        }

        const origin = resolveOriginCoords(syntheticParams, store);
        const radiusParam = Number(body.radiusKm);
        const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;

        const analysis = await analyzeUploadedArtifact({
          buffer,
          fileName: String(body.fileName),
          mimeType: String(body.mimeType || ''),
          userNote: typeof body.userNote === 'string' ? body.userNote : '',
          saveToKnowledgeBase: Boolean(body.saveToKnowledgeBase),
          store,
          ragManager,
          origin,
          radiusKm,
          modelOverride: options.aiModelOverride || null,
          onPersistStore: (updated) => writeStore(updated, storeFile),
        });

        return sendJson(res, 200, analysis);
      }

      if (pathname === '/api/rag/status' && req.method === 'GET') {
        const store = readStore(storeFile);
        await ragManager.ensureIndex(store);
        return sendJson(res, 200, {
          ...ragManager.getStats(),
          ai: getPublicAIStatus(),
        });
      }

      if (pathname === '/api/rag/reindex' && req.method === 'POST') {
        const store = readStore(storeFile);
        const stats = await ragManager.rebuildIndex(store);
        return sendJson(res, 200, { ok: true, ...stats });
      }

      if (pathname === '/api/rag/documents' && req.method === 'GET') {
        const store = readStore(storeFile);
        await ragManager.ensureIndex(store);
        const type = reqUrl.searchParams.get('type') || 'all';
        const documents = ragManager.listDocuments(type);
        return sendJson(res, 200, { documents, total: documents.length });
      }

      if (pathname === '/api/rag/documents' && req.method === 'POST') {
        const body = await readRequestBody(req);
        if (!body.title || !body.content) {
          return sendJson(res, 400, { error: 'Both title and content are required.' });
        }
        const store = readStore(storeFile);
        if (!Array.isArray(store.customDocs)) store.customDocs = [];
        const docEntry = {
          id: `doc-${crypto.randomUUID().slice(0, 6)}`,
          title: String(body.title).trim(),
          category: String(body.category || 'Hospital / Blood Bank Note').trim(),
          content: String(body.content).trim(),
          createdAt: new Date().toISOString(),
        };
        store.customDocs.unshift(docEntry);
        writeStore(store, storeFile);
        const stats = await ragManager.rebuildIndex(store);
        return sendJson(res, 201, { document: docEntry, stats });
      }

      if ((pathname === '/api/rag/query' || pathname === '/api/ai/triage') && req.method === 'POST') {
        const body = await readRequestBody(req);
        const store = readStore(storeFile);
        const syntheticParams = new URLSearchParams();
        if (body.areaId) syntheticParams.set('areaId', String(body.areaId));
        if (hasFiniteNumber(body.lat) && hasFiniteNumber(body.lng)) {
          syntheticParams.set('lat', String(body.lat));
          syntheticParams.set('lng', String(body.lng));
        }

        const origin = resolveOriginCoords(syntheticParams, store);
        const radiusParam = Number(body.radiusKm);
        const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;
        const areaLabel = origin?.area ? `${origin.area.name}, ${origin.area.city}` : 'All Areas';

        let filteredDonors = store.donors;
        let filteredReceivers = store.receivers;
        if (origin && radiusKm !== null) {
          filteredDonors = store.donors.filter(
            (d) => haversineDistanceKm(origin.lat, origin.lng, d.lat, d.lng) <= radiusKm
          );
          filteredReceivers = store.receivers.filter(
            (r) => haversineDistanceKm(origin.lat, origin.lng, r.lat, r.lng) <= radiusKm
          );
        }

        const triageContext = buildTriageContext({
          donors: filteredDonors,
          receivers: filteredReceivers,
          areaName: areaLabel,
          radiusKm,
          focusReceiverId: body.focusReceiverId || null,
        });

        const ragRes = await ragManager.queryRag({
          store,
          question: typeof body.question === 'string' ? body.question : '',
          origin,
          areaLabel,
          radiusKm,
          topK: Math.max(3, Math.min(15, Number(body.topK) || 8)),
          types: Array.isArray(body.types) && body.types.length > 0 ? body.types : null,
          focusReceiverId: body.focusReceiverId || null,
          modelOverride: options.aiModelOverride || null,
        });

        return sendJson(res, 200, {
          ...ragRes,
          analysis: ragRes.answer,
          triageContext,
        });
      }

      if (pathname === '/api/areas' && req.method === 'GET') {
        const store = readStore(storeFile);
        const latStr = reqUrl.searchParams.get('lat');
        const lngStr = reqUrl.searchParams.get('lng');
        const lat = Number(latStr);
        const lng = Number(lngStr);
        let detectedArea = null;
        let resolvedLocation = null;

        if (hasFiniteNumber(latStr) && hasFiniteNumber(lngStr)) {
          detectedArea = detectNearestArea(lat, lng, store.areas);
          if (detectedArea && detectedArea.distanceKm <= 25) {
            resolvedLocation = {
              id: detectedArea.id,
              name: detectedArea.name,
              city: detectedArea.city,
              pincode: detectedArea.pincode,
              lat,
              lng,
              isExactHub: true,
              nearestHub: detectedArea,
            };
          } else {
            const reverseFn = options.reverseGeocode || reverseGeocodeCoords;
            const geo = options.skipExternalGeocode ? null : await reverseFn(lat, lng);
            resolvedLocation = {
              id: 'gps-custom',
              name: geo?.name || `Location (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
              city: geo?.city || '',
              pincode: geo?.pincode || '',
              lat,
              lng,
              isExactHub: false,
              nearestHub: detectedArea,
            };
          }
        }
        return sendJson(res, 200, { areas: store.areas, detectedArea, resolvedLocation });
      }

      if (pathname === '/api/location/search' && req.method === 'GET') {
        const q = (reqUrl.searchParams.get('q') || '').trim();
        if (!q) return sendJson(res, 400, { error: 'Query parameter q is required.' });
        const store = readStore(storeFile);
        const lower = q.toLowerCase();
        const localMatches = store.areas
          .filter(
            (a) =>
              a.name.toLowerCase().includes(lower) ||
              a.city.toLowerCase().includes(lower) ||
              a.pincode.toLowerCase().includes(lower)
          )
          .map((a) => ({
            id: a.id,
            name: a.name,
            city: a.city,
            pincode: a.pincode,
            displayName: `${a.name}, ${a.city} (${a.pincode})`,
            lat: a.lat,
            lng: a.lng,
            isHub: true,
          }));

        const forwardFn = options.forwardGeocode || forwardGeocodePlace;
        const remoteMatches = options.skipExternalGeocode ? [] : await forwardFn(q);
        return sendJson(res, 200, { results: [...localMatches, ...remoteMatches] });
      }

      if (pathname === '/api/location/ip' && req.method === 'GET') {
        const ipFn = options.ipLookup || lookupLocationByIp;
        const loc = options.skipExternalGeocode ? null : await ipFn();
        if (!loc) return sendJson(res, 200, { ok: false, location: null });
        const store = readStore(storeFile);
        const nearestHub = detectNearestArea(loc.lat, loc.lng, store.areas);
        return sendJson(res, 200, {
          ok: true,
          location: {
            ...loc,
            isExactHub: Boolean(nearestHub && nearestHub.distanceKm <= 25),
            nearestHub,
          },
        });
      }

      if (pathname === '/api/donors' && req.method === 'GET') {
        const store = readStore(storeFile);
        const origin = resolveOriginCoords(reqUrl.searchParams, store);
        const radiusParam = Number(reqUrl.searchParams.get('radiusKm'));
        const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;
        const bloodGroup = reqUrl.searchParams.get('bloodGroup');
        const compatibleWith = reqUrl.searchParams.get('compatibleWith');
        const availableOnly = reqUrl.searchParams.get('availableOnly') === 'true';
        const search = (reqUrl.searchParams.get('q') || '').trim().toLowerCase();

        let results = store.donors.map((d) => enrichDonor(d, origin));

        if (availableOnly) {
          results = results.filter((d) => d.available);
        }

        if (compatibleWith && isValidBloodGroup(compatibleWith)) {
          results = results.filter((d) => isCompatibleDonor(d.bloodGroup, compatibleWith));
        } else if (bloodGroup && bloodGroup !== 'ALL' && isValidBloodGroup(bloodGroup)) {
          results = results.filter((d) => d.bloodGroup === bloodGroup);
        }

        if (search) {
          results = results.filter(
            (d) =>
              d.name.toLowerCase().includes(search) ||
              d.areaName.toLowerCase().includes(search) ||
              d.city.toLowerCase().includes(search) ||
              d.pincode.toLowerCase().includes(search) ||
              d.bloodGroup.toLowerCase().includes(search)
          );
        }

        if (origin && radiusKm !== null) {
          results = results.filter((d) => d.distanceKm !== null && d.distanceKm <= radiusKm);
        }

        results.sort((a, b) => {
          if (a.available !== b.available) return a.available ? -1 : 1;
          if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
          return b.totalDonations - a.totalDonations;
        });

        return sendJson(res, 200, {
          donors: results,
          total: results.length,
          originArea: origin ? origin.area : null,
        });
      }

      if (pathname === '/api/donors' && req.method === 'POST') {
        const body = await readRequestBody(req);
        if (!body.name || !isValidBloodGroup(body.bloodGroup) || !body.phone) {
          return sendJson(res, 400, {
            error: 'Name, valid bloodGroup, and phone are required.',
          });
        }

        const store = readStore(storeFile);
        const areaInfo = resolveAreaInput(body, store);
        if (!areaInfo) {
          return sendJson(res, 400, {
            error: 'Select a valid area or provide areaName, city, lat, and lng.',
          });
        }

        const newDonor = {
          id: `dn-${crypto.randomUUID().slice(0, 6)}`,
          name: String(body.name).trim(),
          bloodGroup: body.bloodGroup,
          age: Math.max(18, Math.min(65, Number(body.age) || 25)),
          ...areaInfo,
          phone: String(body.phone).trim(),
          email: String(body.email || '').trim(),
          available: body.available !== false,
          verified: Boolean(body.verified),
          lastDonated: body.lastDonated || '',
          totalDonations: Math.max(0, Number(body.totalDonations) || 0),
          preferredHours: String(body.preferredHours || '09:00 AM – 09:00 PM').trim(),
          notes: String(body.notes || '').trim(),
        };

        store.donors.unshift(newDonor);
        writeStore(store, storeFile);
        await ragManager.rebuildIndex(store);
        return sendJson(res, 201, { donor: newDonor });
      }

      const donorMatch = pathname.match(/^\/api\/donors\/([^/]+)$/);
      if (donorMatch && req.method === 'PATCH') {
        const donorId = decodeURIComponent(donorMatch[1]);
        const body = await readRequestBody(req);
        const store = readStore(storeFile);
        const idx = store.donors.findIndex((d) => d.id === donorId);
        if (idx === -1) return sendJson(res, 404, { error: 'Donor not found' });

        if (typeof body.available === 'boolean') {
          store.donors[idx].available = body.available;
        }
        if (typeof body.notes === 'string') {
          store.donors[idx].notes = body.notes.trim();
        }
        if (typeof body.preferredHours === 'string' && body.preferredHours.trim()) {
          store.donors[idx].preferredHours = body.preferredHours.trim();
        }
        writeStore(store, storeFile);
        await ragManager.rebuildIndex(store);
        return sendJson(res, 200, { donor: store.donors[idx] });
      }

      if (pathname === '/api/receivers' && req.method === 'GET') {
        const store = readStore(storeFile);
        const origin = resolveOriginCoords(reqUrl.searchParams, store);
        const radiusParam = Number(reqUrl.searchParams.get('radiusKm'));
        const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;
        const bloodGroup = reqUrl.searchParams.get('bloodGroup');
        const urgency = reqUrl.searchParams.get('urgency');
        const includeFulfilled = reqUrl.searchParams.get('includeFulfilled') === 'true';
        const search = (reqUrl.searchParams.get('q') || '').trim().toLowerCase();

        let results = store.receivers.map((r) => enrichReceiver(r, store.donors, origin, radiusKm || 25));

        if (!includeFulfilled) {
          results = results.filter((r) => r.status !== 'FULFILLED');
        }

        if (bloodGroup && bloodGroup !== 'ALL' && isValidBloodGroup(bloodGroup)) {
          results = results.filter((r) => r.bloodGroup === bloodGroup);
        }

        if (urgency && urgency !== 'ALL') {
          results = results.filter((r) => r.urgency === urgency);
        }

        if (search) {
          results = results.filter(
            (r) =>
              r.patientName.toLowerCase().includes(search) ||
              r.hospital.toLowerCase().includes(search) ||
              r.areaName.toLowerCase().includes(search) ||
              r.city.toLowerCase().includes(search) ||
              r.bloodGroup.toLowerCase().includes(search)
          );
        }

        if (origin && radiusKm !== null) {
          results = results.filter((r) => r.distanceKm !== null && r.distanceKm <= radiusKm);
        }

        results.sort((a, b) => {
          if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
          const urgDiff = (URGENCY_RANK[b.urgency] || 0) - (URGENCY_RANK[a.urgency] || 0);
          if (urgDiff !== 0) return urgDiff;
          if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
          return new Date(a.neededBy).getTime() - new Date(b.neededBy).getTime();
        });

        return sendJson(res, 200, {
          receivers: results,
          total: results.length,
        });
      }

      if (pathname === '/api/receivers' && req.method === 'POST') {
        const body = await readRequestBody(req);
        if (
          !body.patientName ||
          !isValidBloodGroup(body.bloodGroup) ||
          !body.hospital ||
          !body.contactPhone
        ) {
          return sendJson(res, 400, {
            error: 'patientName, valid bloodGroup, hospital, and contactPhone are required.',
          });
        }

        const store = readStore(storeFile);
        const areaInfo = resolveAreaInput(body, store);
        if (!areaInfo) {
          return sendJson(res, 400, {
            error: 'Select a valid area or provide areaName, city, lat, and lng.',
          });
        }

        const urgency = ['CRITICAL', 'HIGH', 'MODERATE'].includes(body.urgency)
          ? body.urgency
          : 'HIGH';

        const newReceiver = {
          id: `rx-${crypto.randomUUID().slice(0, 6)}`,
          patientName: String(body.patientName).trim(),
          bloodGroup: body.bloodGroup,
          unitsNeeded: Math.max(1, Math.min(20, Number(body.unitsNeeded) || 1)),
          unitsFulfilled: 0,
          urgency,
          hospital: String(body.hospital).trim(),
          ...areaInfo,
          contactName: String(body.contactName || 'Hospital Desk').trim(),
          contactPhone: String(body.contactPhone).trim(),
          neededBy: body.neededBy || new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
          postedAt: new Date().toISOString(),
          status: 'OPEN',
          medicalNote: String(body.medicalNote || '').trim(),
        };

        store.receivers.unshift(newReceiver);
        writeStore(store, storeFile);
        await ragManager.rebuildIndex(store);
        const enriched = enrichReceiver(newReceiver, store.donors, null, 25);
        return sendJson(res, 201, { receiver: enriched });
      }

      const receiverMatch = pathname.match(/^\/api\/receivers\/([^/]+)$/);
      if (receiverMatch && req.method === 'PATCH') {
        const receiverId = decodeURIComponent(receiverMatch[1]);
        const body = await readRequestBody(req);
        const store = readStore(storeFile);
        const idx = store.receivers.findIndex((r) => r.id === receiverId);
        if (idx === -1) return sendJson(res, 404, { error: 'Receiver request not found' });

        if (typeof body.status === 'string' && ['OPEN', 'FULFILLED'].includes(body.status)) {
          store.receivers[idx].status = body.status;
          if (body.status === 'FULFILLED') {
            store.receivers[idx].unitsFulfilled = store.receivers[idx].unitsNeeded;
          }
        }
        if (hasFiniteNumber(body.unitsFulfilled)) {
          const val = Math.max(0, Math.min(store.receivers[idx].unitsNeeded, Number(body.unitsFulfilled)));
          store.receivers[idx].unitsFulfilled = val;
          if (val >= store.receivers[idx].unitsNeeded) {
            store.receivers[idx].status = 'FULFILLED';
          }
        }

        writeStore(store, storeFile);
        await ragManager.rebuildIndex(store);
        return sendJson(res, 200, { receiver: store.receivers[idx] });
      }

      // Serve static files from public/
      const safeRelPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullPath = path.resolve(PUBLIC_DIR, safeRelPath);
      if (fullPath !== PUBLIC_DIR && !fullPath.startsWith(PUBLIC_DIR + path.sep)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const ext = path.extname(fullPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return fs.createReadStream(fullPath).pipe(res);
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: `API route not found: ${req.method} ${pathname}` });
      }

      res.writeHead(404);
      res.end('Not Found');
    } catch (err) {
      sendJson(res, err.statusCode || 500, { error: err.message || 'Internal Server Error' });
    }
  };
}

function createAppServer(options = {}) {
  return http.createServer(createRequestHandler(options));
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3456;
  const HOST = process.env.HOST || '0.0.0.0';
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
    console.log(`PulseLink Blood Donor Finder running at http://${displayHost}:${PORT}`);
  });
}

module.exports = { createAppServer, createRequestHandler };
