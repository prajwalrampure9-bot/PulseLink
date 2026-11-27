(function () {
  const STORAGE_KEY = 'pulselink_static_store_v1';
  const BLOOD_GROUPS = ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'];
  const COMPATIBLE_DONORS = {
    'O-': ['O-'],
    'O+': ['O-', 'O+'],
    'A-': ['O-', 'A-'],
    'A+': ['O-', 'O+', 'A-', 'A+'],
    'B-': ['O-', 'B-'],
    'B+': ['O-', 'O+', 'B-', 'B+'],
    'AB-': ['O-', 'A-', 'B-', 'AB-'],
    'AB+': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'],
  };
  const URGENCY_RANK = { CRITICAL: 3, HIGH: 2, MODERATE: 1 };

  let memStorePromise = null;

  function isStaticHost() {
    const host = window.location.hostname || '';
    return host.endsWith('.github.io') || window.location.protocol === 'file:';
  }

  function haversineDistanceKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
  }

  function detectNearestArea(lat, lng, areas) {
    let best = null;
    for (const a of areas || []) {
      const distanceKm = haversineDistanceKm(lat, lng, a.lat, a.lng);
      if (!best || distanceKm < best.distanceKm) {
        best = { ...a, distanceKm };
      }
    }
    return best;
  }

  function isMedicallyEligibleByDate(lastDonated) {
    if (!lastDonated) return true;
    const dt = new Date(lastDonated);
    if (Number.isNaN(dt.getTime())) return true;
    return (Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24) >= 56;
  }

  function isCompatibleDonor(donorBg, receiverBg) {
    return (COMPATIBLE_DONORS[receiverBg] || []).includes(donorBg);
  }

  async function loadStore() {
    if (memStorePromise) return memStorePromise;
    memStorePromise = (async () => {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) return JSON.parse(saved);
      } catch {}
      const res = await fetch('./static-data.json');
      if (!res.ok) throw new Error('Unable to load static demo data.');
      const data = await res.json();
      saveStore(data);
      return data;
    })();
    return memStorePromise;
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {}
  }

  function resolveOrigin(params, store) {
    const latStr = params.get('lat');
    const lngStr = params.get('lng');
    const areaId = params.get('areaId');
    if (latStr !== null && lngStr !== null && latStr !== '' && lngStr !== '' && Number.isFinite(Number(latStr)) && Number.isFinite(Number(lngStr))) {
      const lat = Number(latStr);
      const lng = Number(lngStr);
      return { lat, lng, area: detectNearestArea(lat, lng, store.areas) };
    }
    if (areaId && areaId !== 'all') {
      const found = store.areas.find((a) => a.id === areaId);
      if (found) return { lat: found.lat, lng: found.lng, area: found };
    }
    return null;
  }

  function enrichDonor(donor, origin) {
    return {
      ...donor,
      distanceKm: origin ? haversineDistanceKm(origin.lat, origin.lng, donor.lat, donor.lng) : null,
      cooldownEligible: isMedicallyEligibleByDate(donor.lastDonated),
    };
  }

  function enrichReceiver(rx, donors, origin, radiusKm) {
    const compatibleAvailableDonors = donors.filter((d) => {
      if (!d.available) return false;
      if (!isCompatibleDonor(d.bloodGroup, rx.bloodGroup)) return false;
      if (Number.isFinite(radiusKm) && radiusKm > 0) {
        return haversineDistanceKm(rx.lat, rx.lng, d.lat, d.lng) <= radiusKm;
      }
      return true;
    });
    return {
      ...rx,
      distanceKm: origin ? haversineDistanceKm(origin.lat, origin.lng, rx.lat, rx.lng) : null,
      compatibleAvailableCount: compatibleAvailableDonors.length,
      compatibleGroups: COMPATIBLE_DONORS[rx.bloodGroup] || [],
    };
  }

  function buildDocuments(store) {
    const docs = [];
    for (const d of store.donors) {
      docs.push({
        docId: d.id,
        type: 'donor',
        title: `${d.name} (${d.bloodGroup}) — ${d.areaName}`,
        content: `Donor ${d.name}, blood group ${d.bloodGroup}, area ${d.areaName}, ${d.city}, available: ${d.available}, phone: ${d.phone}, preferredHours: ${d.preferredHours}. ${d.notes || ''}`,
        lat: d.lat,
        lng: d.lng,
      });
    }
    for (const r of store.receivers) {
      docs.push({
        docId: r.id,
        type: 'receiver',
        title: `${r.patientName} (${r.bloodGroup}, ${r.urgency}) — ${r.hospital}`,
        content: `Receiver ${r.patientName} needs ${r.unitsNeeded} unit(s) of ${r.bloodGroup} at ${r.hospital}, ${r.areaName}. Status: ${r.status}. ${r.medicalNote || ''}`,
        lat: r.lat,
        lng: r.lng,
      });
    }
    for (const g of store.guidelines || []) {
      docs.push({
        docId: g.id,
        type: 'guideline',
        title: g.title,
        content: g.content,
        lat: null,
        lng: null,
      });
    }
    for (const a of store.areas) {
      docs.push({
        docId: a.id,
        type: 'area',
        title: `${a.name}, ${a.city} (${a.pincode})`,
        content: `Area hub ${a.name} in ${a.city}, pincode ${a.pincode}.`,
        lat: a.lat,
        lng: a.lng,
      });
    }
    for (const c of store.customDocs || []) {
      docs.push({
        docId: c.id,
        type: 'custom',
        title: c.title,
        content: c.content,
        lat: null,
        lng: null,
      });
    }
    return docs;
  }

  function scoreChunks(docs, queryText, origin, topK = 8) {
    const tokens = String(queryText || '')
      .toLowerCase()
      .match(/[a-z0-9][a-z0-9+-]*/g) || [];
    return docs
      .map((doc) => {
        const hay = `${doc.title} ${doc.content}`.toLowerCase();
        let hits = 0;
        for (const t of tokens) {
          if (hay.includes(t)) hits += 1;
        }
        const sim = tokens.length ? Math.min(0.99, Math.round((0.2 + (hits / tokens.length) * 0.78) * 100) / 100) : 0.45;
        const distanceKm =
          origin && Number.isFinite(doc.lat) && Number.isFinite(doc.lng)
            ? haversineDistanceKm(origin.lat, origin.lng, doc.lat, doc.lng)
            : null;
        return { ...doc, similarity: sim, distanceKm };
      })
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK)
      .map((d, idx) => ({
        citation: `[S${idx + 1}]`,
        title: d.title,
        similarity: d.similarity,
        distanceKm: d.distanceKm,
        snippet: d.content.slice(0, 220),
      }));
  }

  function normalizeBlood(text) {
    const m = String(text || '').match(/\b(AB|A|B|O)\s*([+-]|pos(?:itive)?|neg(?:ative)?)\b/i);
    if (!m) return '';
    const sign = m[2].toLowerCase().startsWith('p') || m[2] === '+' ? '+' : '-';
    return `${m[1].toUpperCase()}${sign}`;
  }

  async function handleRequest(url, options = {}) {
    const parsed = new URL(url, window.location.origin);
    const pathname = parsed.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const store = await loadStore();

    if (pathname === '/api/health') {
      return { ok: true, staticMode: true, bloodGroups: BLOOD_GROUPS };
    }

    if (pathname === '/api/ai/status' || pathname === '/api/ai/config') {
      return {
        provider: 'openrouter',
        configured: false,
        hasKey: false,
        maskedKey: '',
        model: 'deterministic-static-demo',
        baseURL: 'https://openrouter.ai/api/v1',
        missingReason: 'Static GitHub Pages mode: using client-side clinical matching. Deploy Node backend (e.g. Render) for live LLM calls.',
      };
    }

    if (pathname === '/api/areas' && method === 'GET') {
      const latStr = parsed.searchParams.get('lat');
      const lngStr = parsed.searchParams.get('lng');
      let detectedArea = null;
      let resolvedLocation = null;
      if (latStr && lngStr && Number.isFinite(Number(latStr)) && Number.isFinite(Number(lngStr))) {
        const lat = Number(latStr);
        const lng = Number(lngStr);
        detectedArea = detectNearestArea(lat, lng, store.areas);
        resolvedLocation =
          detectedArea && detectedArea.distanceKm <= 25
            ? { ...detectedArea, lat, lng, isExactHub: true, nearestHub: detectedArea }
            : {
                id: 'gps-custom',
                name: `Location (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
                city: '',
                pincode: '',
                lat,
                lng,
                isExactHub: false,
                nearestHub: detectedArea,
              };
      }
      return { areas: store.areas, detectedArea, resolvedLocation };
    }

    if (pathname === '/api/location/search' && method === 'GET') {
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase();
      const localMatches = store.areas
        .filter((a) => a.name.toLowerCase().includes(q) || a.city.toLowerCase().includes(q) || a.pincode.toLowerCase().includes(q))
        .map((a) => ({ ...a, displayName: `${a.name}, ${a.city} (${a.pincode})`, isHub: true }));
      let remoteMatches = [];
      try {
        const resp = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=4&q=${encodeURIComponent(q)}`);
        if (resp.ok) {
          const items = await resp.json();
          remoteMatches = (items || []).map((item) => ({
            name: String(item.display_name || '').split(',')[0].trim(),
            city: item.address?.city || item.address?.town || item.address?.state || '',
            pincode: item.address?.postcode || '',
            displayName: item.display_name,
            lat: Number(item.lat),
            lng: Number(item.lon),
          }));
        }
      } catch {}
      return { results: [...localMatches, ...remoteMatches] };
    }

    if (pathname === '/api/location/ip' && method === 'GET') {
      try {
        const resp = await fetch('https://ipwho.is/');
        const data = await resp.json();
        if (data && data.success !== false && Number.isFinite(Number(data.latitude))) {
          const lat = Number(data.latitude);
          const lng = Number(data.longitude);
          const nearestHub = detectNearestArea(lat, lng, store.areas);
          return {
            ok: true,
            location: {
              lat,
              lng,
              name: data.city || data.region || 'Detected Area',
              city: data.city || '',
              pincode: data.postal || '',
              isExactHub: Boolean(nearestHub && nearestHub.distanceKm <= 25),
              nearestHub,
            },
          };
        }
      } catch {}
      return { ok: false, location: null };
    }

    if (pathname === '/api/donors' && method === 'GET') {
      const origin = resolveOrigin(parsed.searchParams, store);
      const radiusParam = Number(parsed.searchParams.get('radiusKm'));
      const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;
      const bg = parsed.searchParams.get('bloodGroup');
      const compat = parsed.searchParams.get('compatibleWith');
      const availOnly = parsed.searchParams.get('availableOnly') === 'true';
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase();

      let results = store.donors.map((d) => enrichDonor(d, origin));
      if (availOnly) results = results.filter((d) => d.available);
      if (compat && BLOOD_GROUPS.includes(compat)) results = results.filter((d) => isCompatibleDonor(d.bloodGroup, compat));
      else if (bg && bg !== 'ALL' && BLOOD_GROUPS.includes(bg)) results = results.filter((d) => d.bloodGroup === bg);
      if (q) {
        results = results.filter((d) =>
          [d.name, d.areaName, d.city, d.pincode, d.bloodGroup].some((v) => String(v || '').toLowerCase().includes(q))
        );
      }
      if (origin && radiusKm !== null) results = results.filter((d) => d.distanceKm !== null && d.distanceKm <= radiusKm);
      results.sort((a, b) => (a.available !== b.available ? (a.available ? -1 : 1) : (a.distanceKm ?? 999) - (b.distanceKm ?? 999)));
      return { donors: results, total: results.length, originArea: origin ? origin.area : null };
    }

    if (pathname === '/api/donors' && method === 'POST') {
      const area = store.areas.find((a) => a.id === body.areaId) || store.areas[0];
      const donor = {
        id: `dn-${Math.random().toString(36).slice(2, 8)}`,
        name: String(body.name || '').trim(),
        bloodGroup: body.bloodGroup,
        age: Math.max(18, Math.min(65, Number(body.age) || 25)),
        areaId: area.id,
        areaName: body.areaName || area.name,
        city: body.city || area.city,
        pincode: body.pincode || area.pincode,
        lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : area.lat,
        lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : area.lng,
        phone: String(body.phone || '').trim(),
        email: String(body.email || '').trim(),
        available: body.available !== false,
        verified: false,
        lastDonated: body.lastDonated || '',
        totalDonations: Number(body.totalDonations) || 0,
        preferredHours: String(body.preferredHours || '09:00 AM – 09:00 PM').trim(),
        notes: String(body.notes || '').trim(),
      };
      store.donors.unshift(donor);
      saveStore(store);
      return { donor };
    }

    const donorPatch = pathname.match(/^\/api\/donors\/([^/]+)$/);
    if (donorPatch && method === 'PATCH') {
      const id = decodeURIComponent(donorPatch[1]);
      const idx = store.donors.findIndex((d) => d.id === id);
      if (idx === -1) throw new Error('Donor not found');
      if (typeof body.available === 'boolean') store.donors[idx].available = body.available;
      saveStore(store);
      return { donor: store.donors[idx] };
    }

    if (pathname === '/api/receivers' && method === 'GET') {
      const origin = resolveOrigin(parsed.searchParams, store);
      const radiusParam = Number(parsed.searchParams.get('radiusKm'));
      const radiusKm = Number.isFinite(radiusParam) && radiusParam > 0 ? radiusParam : null;
      const bg = parsed.searchParams.get('bloodGroup');
      const urgency = parsed.searchParams.get('urgency');
      const includeFulfilled = parsed.searchParams.get('includeFulfilled') === 'true';
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase();

      let results = store.receivers.map((r) => enrichReceiver(r, store.donors, origin, radiusKm || 25));
      if (!includeFulfilled) results = results.filter((r) => r.status !== 'FULFILLED');
      if (bg && bg !== 'ALL' && BLOOD_GROUPS.includes(bg)) results = results.filter((r) => r.bloodGroup === bg);
      if (urgency && urgency !== 'ALL') results = results.filter((r) => r.urgency === urgency);
      if (q) {
        results = results.filter((r) =>
          [r.patientName, r.hospital, r.areaName, r.city, r.bloodGroup].some((v) => String(v || '').toLowerCase().includes(q))
        );
      }
      if (origin && radiusKm !== null) results = results.filter((r) => r.distanceKm !== null && r.distanceKm <= radiusKm);
      results.sort((a, b) => (URGENCY_RANK[b.urgency] || 0) - (URGENCY_RANK[a.urgency] || 0));
      return { receivers: results, total: results.length };
    }

    if (pathname === '/api/receivers' && method === 'POST') {
      const area = store.areas.find((a) => a.id === body.areaId) || store.areas[0];
      const receiver = {
        id: `rx-${Math.random().toString(36).slice(2, 8)}`,
        patientName: String(body.patientName || '').trim(),
        bloodGroup: body.bloodGroup,
        unitsNeeded: Number(body.unitsNeeded) || 1,
        unitsFulfilled: 0,
        urgency: body.urgency || 'HIGH',
        hospital: String(body.hospital || '').trim(),
        areaId: area.id,
        areaName: body.areaName || area.name,
        city: body.city || area.city,
        pincode: body.pincode || area.pincode,
        lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : area.lat,
        lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : area.lng,
        contactName: String(body.contactName || 'Hospital Desk').trim(),
        contactPhone: String(body.contactPhone || '').trim(),
        neededBy: body.neededBy || new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
        postedAt: new Date().toISOString(),
        status: 'OPEN',
        medicalNote: String(body.medicalNote || '').trim(),
      };
      store.receivers.unshift(receiver);
      saveStore(store);
      return { receiver: enrichReceiver(receiver, store.donors, null, 25) };
    }

    const rxPatch = pathname.match(/^\/api\/receivers\/([^/]+)$/);
    if (rxPatch && method === 'PATCH') {
      const id = decodeURIComponent(rxPatch[1]);
      const idx = store.receivers.findIndex((r) => r.id === id);
      if (idx === -1) throw new Error('Receiver request not found');
      if (body.status) {
        store.receivers[idx].status = body.status;
        if (body.status === 'FULFILLED') store.receivers[idx].unitsFulfilled = store.receivers[idx].unitsNeeded;
      }
      saveStore(store);
      return { receiver: store.receivers[idx] };
    }

    if (pathname === '/api/rag/status' || pathname === '/api/rag/reindex') {
      const docs = buildDocuments(store);
      const counts = docs.reduce((acc, d) => {
        acc[d.type] = (acc[d.type] || 0) + 1;
        return acc;
      }, {});
      return {
        ok: true,
        totalChunks: docs.length,
        dimensions: 384,
        counts,
      };
    }

    if (pathname === '/api/rag/documents' && method === 'GET') {
      const type = parsed.searchParams.get('type') || 'all';
      const docs = buildDocuments(store).filter((d) => type === 'all' || d.type === type);
      return { documents: docs, total: docs.length };
    }

    if (pathname === '/api/rag/documents' && method === 'POST') {
      if (!Array.isArray(store.customDocs)) store.customDocs = [];
      const docEntry = {
        id: `doc-${Math.random().toString(36).slice(2, 8)}`,
        title: String(body.title || '').trim(),
        category: String(body.category || 'Hospital Note').trim(),
        content: String(body.content || '').trim(),
        createdAt: new Date().toISOString(),
      };
      store.customDocs.unshift(docEntry);
      saveStore(store);
      return { document: docEntry };
    }

    if (pathname === '/api/rag/query' || pathname === '/api/ai/triage') {
      const origin = body.lat && body.lng ? { lat: Number(body.lat), lng: Number(body.lng) } : resolveOrigin(new URLSearchParams(body.areaId ? { areaId: body.areaId } : {}), store);
      const docs = buildDocuments(store);
      const openReceivers = store.receivers.filter((r) => r.status !== 'FULFILLED');
      const rankedCases = openReceivers
        .filter((r) => !body.focusReceiverId || r.id === body.focusReceiverId)
        .sort((a, b) => (URGENCY_RANK[b.urgency] || 0) - (URGENCY_RANK[a.urgency] || 0))
        .map((r) => {
          const matches = store.donors.filter((d) => d.available && isCompatibleDonor(d.bloodGroup, r.bloodGroup));
          return {
            patientName: r.patientName,
            urgency: r.urgency,
            bloodGroupNeeded: r.bloodGroup,
            totalCompatibleAvailable: matches.length,
            topDonors: matches.slice(0, 3),
          };
        });
      const sources = scoreChunks(docs, body.question || rankedCases.map((c) => `${c.patientName} ${c.bloodGroupNeeded}`).join(' '), origin, body.topK || 8);
      const lines = ['Clinical Triage Ranking (Static Demo Mode):'];
      rankedCases.forEach((c, idx) => {
        const donorNames = c.topDonors.map((d) => `${d.name} (${d.bloodGroup}, ${d.phone})`).join('; ') || 'No immediate local match';
        lines.push(`${idx + 1}. ${c.patientName} — ${c.urgency}, needs ${c.bloodGroupNeeded}. Compatible available donors (${c.totalCompatibleAvailable}): ${donorNames}`);
      });
      return {
        mode: 'deterministic-static',
        notice: 'Running in GitHub Pages static mode (browser-only deterministic matching). Deploy the Node.js backend for live OpenRouter/Ollama LLM responses.',
        answer: lines.join('\n'),
        analysis: lines.join('\n'),
        sources,
        triageContext: { rankedCases },
      };
    }

    if (pathname === '/api/analyze' && method === 'POST') {
      let text = String(body.userNote || '');
      const fileName = String(body.fileName || 'upload');
      const mimeType = String(body.mimeType || '');
      const isText = mimeType.startsWith('text/') || /\.(txt|md|json|csv)$/i.test(fileName);
      if (isText && body.fileBase64) {
        try {
          const b64 = String(body.fileBase64).replace(/^data:[^;]+;base64,/, '');
          text += '\n' + atob(b64);
        } catch {}
      }
      const bg = normalizeBlood(text) || 'O-';
      const compatible = COMPATIBLE_DONORS[bg] || [bg];
      const viable = store.donors
        .filter((d) => d.available && compatible.includes(d.bloodGroup))
        .map((d) => ({
          ...d,
          viabilityScore: d.bloodGroup === bg ? 96 : 84,
          viabilityReason: d.bloodGroup === bg ? 'Exact ABO/Rh blood group match & available now.' : 'Compatible Rh/ABO donor & available now.',
        }));
      return {
        file: { fileName, kind: isText ? 'text' : 'binary', extractedTextPreview: text.trim().slice(0, 400) },
        extractionMode: 'client-static-parser',
        notice: 'GitHub Pages static mode: text notes & plain-text files are parsed in-browser. PDF/DOCX/Vision OCR requires the Node.js backend.',
        requirements: {
          documentIntent: 'Blood Request Screening',
          bloodGroupRequired: bg,
          urgency: /critical|emergency|icu|nicu|urgent/i.test(text) ? 'CRITICAL' : 'HIGH',
          unitsNeeded: 2,
          patientName: '',
          hospital: '',
          areaOrCity: '',
          contactPhone: '',
          keyConstraints: ['Static browser screening'],
        },
        compatibleDonorGroups: compatible,
        totalViableDonors: viable.length,
        viableDonors: viable,
        ragMode: 'client-static',
        recommendation: `Found ${viable.length} compatible available donor(s) for ${bg} (${compatible.join(', ')}).`,
        sources: [],
        savedToKnowledgeBase: false,
      };
    }

    throw new Error(`Unsupported static route: ${pathname}`);
  }

  window.PulseLinkStaticFallback = { isStaticHost, handleRequest };
})();
