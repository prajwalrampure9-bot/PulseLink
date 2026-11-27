const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { RunnableLambda } = require('@langchain/core/runnables');
const { AIMessage } = require('@langchain/core/messages');
const {
  isCompatibleDonor,
  haversineDistanceKm,
  detectNearestArea,
  isMedicallyEligibleByDate,
} = require('../lib/bloodLogic');
const { getAIConfig, runLangChainTriage } = require('../lib/aiTriage');
const { extractRequirementsDeterministic, normalizeBloodGroup, extractDocumentContent } = require('../lib/intakeAnalyzer');
const { createRequestHandler } = require('../server');

function invokeRoute(handler, method, url, body = null) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost' };

    const chunks = [];
    const res = {
      statusCode: 200,
      headers: {},
      writeHead(status, headers = {}) {
        this.statusCode = status;
        this.headers = headers;
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      },
      end(chunk) {
        if (chunk) this.write(chunk);
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch {
          json = raw;
        }
        resolve({ status: this.statusCode, headers: this.headers, body: json });
      },
      destroy() {},
    };

    handler(req, res).catch(reject);

    process.nextTick(() => {
      if (body !== null) {
        req.emit('data', Buffer.from(JSON.stringify(body)));
      }
      req.emit('end');
    });
  });
}

test('blood compatibility follows ABO/Rh rules', () => {
  assert.equal(isCompatibleDonor('O-', 'O-'), true);
  assert.equal(isCompatibleDonor('O+', 'O-'), false);
  assert.equal(isCompatibleDonor('O-', 'AB+'), true);
  assert.equal(isCompatibleDonor('A+', 'A+'), true);
  assert.equal(isCompatibleDonor('B+', 'A+'), false);
  assert.equal(isCompatibleDonor('AB-', 'AB+'), true);
});

test('haversineDistanceKm and detectNearestArea work accurately', () => {
  const d = haversineDistanceKm(12.9784, 77.6408, 12.9352, 77.6245);
  assert.ok(d > 4 && d < 7, `expected ~5.1 km, got ${d}`);

  const areas = [
    { id: 'indiranagar', name: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
    { id: 'andheri-west', name: 'Andheri West', lat: 19.1363, lng: 72.8277 },
  ];
  const nearest = detectNearestArea(12.975, 77.641, areas);
  assert.equal(nearest.id, 'indiranagar');
  assert.ok(nearest.distanceKm < 1);
});

test('isMedicallyEligibleByDate enforces 56-day cooldown', () => {
  const ref = new Date('2026-11-26T00:00:00Z');
  assert.equal(isMedicallyEligibleByDate('2026-10-18', ref), false);
  assert.equal(isMedicallyEligibleByDate('2026-06-15', ref), true);
  assert.equal(isMedicallyEligibleByDate('', ref), true);
});

test('API detects area donors, creates donor/receiver, and updates statuses', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-donor-test-'));
  const tmpStore = path.join(tmpDir, 'store.json');
  const seedFile = path.join(__dirname, '..', 'data', 'seed.json');

  const handler = createRequestHandler({ storeFile: tmpStore, seedFile });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Area detection near Indiranagar
  const areasRes = await invokeRoute(handler, 'GET', '/api/areas?lat=12.978&lng=77.641');
  assert.equal(areasRes.status, 200);
  assert.equal(areasRes.body.detectedArea.id, 'indiranagar');

  // 2. Compatible available donors for O- receiver within 10 km of Koramangala
  const matchRes = await invokeRoute(
    handler,
    'GET',
    '/api/donors?areaId=koramangala&radiusKm=10&compatibleWith=O-&availableOnly=true'
  );
  assert.equal(matchRes.status, 200);
  assert.ok(matchRes.body.donors.length >= 1);
  assert.ok(
    matchRes.body.donors.every((d) => d.bloodGroup === 'O-' && d.available === true && d.distanceKm <= 10)
  );

  // 3. Register a new donor in Indiranagar
  const createDonorRes = await invokeRoute(handler, 'POST', '/api/donors', {
    name: 'Test Donor',
    bloodGroup: 'B+',
    phone: '+91 99999 11111',
    areaId: 'indiranagar',
    available: true,
  });
  assert.equal(createDonorRes.status, 201);
  const { donor } = createDonorRes.body;
  assert.equal(donor.areaName, 'Indiranagar');

  // 4. Toggle donor availability
  const patchDonorRes = await invokeRoute(handler, 'PATCH', `/api/donors/${donor.id}`, {
    available: false,
  });
  assert.equal(patchDonorRes.status, 200);
  assert.equal(patchDonorRes.body.donor.available, false);

  // 5. Post urgent receiver and mark fulfilled
  const createRxRes = await invokeRoute(handler, 'POST', '/api/receivers', {
    patientName: 'Urgent Test Patient',
    bloodGroup: 'A+',
    urgency: 'CRITICAL',
    unitsNeeded: 2,
    hospital: 'City Emergency Hospital',
    areaId: 'indiranagar',
    contactPhone: '+91 98888 22222',
  });
  assert.equal(createRxRes.status, 201);
  const { receiver } = createRxRes.body;
  assert.equal(receiver.urgency, 'CRITICAL');
  assert.ok(receiver.compatibleAvailableCount >= 1);

  const fulfillRes = await invokeRoute(handler, 'PATCH', `/api/receivers/${receiver.id}`, {
    status: 'FULFILLED',
  });
  assert.equal(fulfillRes.status, 200);
  assert.equal(fulfillRes.body.receiver.status, 'FULFILLED');
});

test('getAIConfig supports openrouter, ollama, huggingface, and openai-compatible providers', () => {
  const orMissing = getAIConfig({ AI_PROVIDER: 'openrouter', OPENROUTER_API_KEY: '' });
  assert.equal(orMissing.provider, 'openrouter');
  assert.equal(orMissing.configured, false);
  assert.ok(orMissing.missingReason.includes('OpenRouter'));

  const orReady = getAIConfig({
    AI_PROVIDER: 'openrouter',
    OPENROUTER_API_KEY: 'sk-or-v1-1234567890abcd',
    OPENROUTER_MODEL: 'meta-llama/llama-3.3-70b-instruct:free',
  });
  assert.equal(orReady.configured, true);
  assert.equal(orReady.maskedKey, 'sk-or-••••abcd');

  const ollamaCfg = getAIConfig({ AI_PROVIDER: 'ollama', OLLAMA_MODEL: 'llama3.2' });
  assert.equal(ollamaCfg.provider, 'ollama');
  assert.equal(ollamaCfg.configured, true);

  const hfMissing = getAIConfig({ AI_PROVIDER: 'huggingface', HF_API_KEY: '' });
  assert.equal(hfMissing.configured, false);
  assert.ok(hfMissing.missingReason.includes('HF_API_KEY'));

  const groqCfg = getAIConfig({
    AI_PROVIDER: 'openai-compatible',
    OPENAI_COMPAT_BASE_URL: 'https://api.groq.com/openai/v1',
    OPENAI_COMPAT_API_KEY: 'gsk_test_key',
    OPENAI_COMPAT_MODEL: 'llama-3.3-70b-versatile',
  });
  assert.equal(groqCfg.provider, 'openai-compatible');
  assert.equal(groqCfg.configured, true);
});

test('LangChain triage pipeline runs with mock Runnable and falls back when unconfigured', async () => {
  const seed = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'data', 'seed.json'), 'utf8')
  );

  // Fallback when API key is missing
  const fallbackRes = await runLangChainTriage({
    donors: seed.donors,
    receivers: seed.receivers,
    areaName: 'Indiranagar, Bengaluru',
    radiusKm: 25,
    env: { AI_PROVIDER: 'huggingface', HF_API_KEY: '' },
  });
  assert.equal(fallbackRes.mode, 'deterministic-fallback');
  assert.ok(fallbackRes.triageContext.rankedCases.length >= 2);
  assert.ok(fallbackRes.analysis.includes('Clinical Triage Ranking'));

  // Full LangChain ChatPromptTemplate -> Model -> StringOutputParser chain test
  const fakeModel = RunnableLambda.from(() =>
    new AIMessage('Priority #1: Baby Zoya Khan (O-). Contact Aarav Sharma (O-) first.')
  );
  const aiRes = await runLangChainTriage({
    donors: seed.donors,
    receivers: seed.receivers,
    areaName: 'Indiranagar, Bengaluru',
    radiusKm: 25,
    modelOverride: fakeModel,
  });
  assert.equal(aiRes.mode, 'langchain-ai');
  assert.ok(aiRes.analysis.includes('Baby Zoya Khan'));

  // Verify /api/ai/status, /api/ai/config, and /api/ai/triage routes
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-ai-test-'));
  const tmpEnv = path.join(tmpDir, '.env');
  const prevProvider = process.env.AI_PROVIDER;
  const prevOrKey = process.env.OPENROUTER_API_KEY;
  const prevOrModel = process.env.OPENROUTER_MODEL;

  const handler = createRequestHandler({
    storeFile: path.join(tmpDir, 'store.json'),
    seedFile: path.join(__dirname, '..', 'data', 'seed.json'),
    envPath: tmpEnv,
    aiModelOverride: fakeModel,
  });

  const statusRes = await invokeRoute(handler, 'GET', '/api/ai/status');
  assert.equal(statusRes.status, 200);
  assert.ok(['openrouter', 'ollama', 'huggingface', 'openai-compatible'].includes(statusRes.body.provider));

  const cfgRes = await invokeRoute(handler, 'POST', '/api/ai/config', {
    provider: 'openrouter',
    apiKey: 'sk-or-v1-testkey9999',
    model: 'mistralai/mistral-7b-instruct:free',
  });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.body.provider, 'openrouter');
  assert.equal(cfgRes.body.configured, true);
  assert.equal(cfgRes.body.maskedKey, 'sk-or-••••9999');
  assert.ok(fs.readFileSync(tmpEnv, 'utf8').includes('OPENROUTER_API_KEY=sk-or-v1-testkey9999'));

  const triageRes = await invokeRoute(handler, 'POST', '/api/ai/triage', {
    areaId: 'indiranagar',
    radiusKm: 25,
    question: 'Who should we contact first?',
  });
  assert.equal(triageRes.status, 200);
  assert.equal(triageRes.body.mode, 'langchain-rag');
  assert.ok(Array.isArray(triageRes.body.sources) && triageRes.body.sources.length >= 1);
  assert.ok(triageRes.body.triageContext.rankedCases.length >= 1);

  process.env.AI_PROVIDER = prevProvider;
  process.env.OPENROUTER_API_KEY = prevOrKey;
  process.env.OPENROUTER_MODEL = prevOrModel;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Location resolution handles nearby hubs, distant reverse geocode, search, and IP fallback', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-loc-test-'));
  const handler = createRequestHandler({
    storeFile: path.join(tmpDir, 'store.json'),
    seedFile: path.join(__dirname, '..', 'data', 'seed.json'),
    reverseGeocode: async (lat, lng) => ({
      name: 'Ballari',
      city: 'Karnataka',
      pincode: '583101',
      lat,
      lng,
    }),
    forwardGeocode: async (q) => [
      {
        name: q,
        city: 'Karnataka',
        pincode: '583101',
        displayName: `${q}, Karnataka, India`,
        lat: 15.1394,
        lng: 76.9214,
      },
    ],
    ipLookup: async () => ({
      lat: 15.1394,
      lng: 76.9214,
      name: 'Ballari',
      city: 'Ballari',
      pincode: '583101',
      source: 'ip',
    }),
  });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Distant GPS resolves via reverseGeocode instead of saying "Near Malleshwaram"
  const distantRes = await invokeRoute(handler, 'GET', '/api/areas?lat=15.1681&lng=76.8503');
  assert.equal(distantRes.status, 200);
  assert.equal(distantRes.body.resolvedLocation.isExactHub, false);
  assert.equal(distantRes.body.resolvedLocation.name, 'Ballari');
  assert.equal(distantRes.body.resolvedLocation.city, 'Karnataka');

  // Nearby GPS snaps directly to known hub
  const nearRes = await invokeRoute(handler, 'GET', '/api/areas?lat=12.978&lng=77.641');
  assert.equal(nearRes.status, 200);
  assert.equal(nearRes.body.resolvedLocation.isExactHub, true);
  assert.equal(nearRes.body.resolvedLocation.id, 'indiranagar');

  // Search and IP fallback endpoints
  const searchRes = await invokeRoute(handler, 'GET', '/api/location/search?q=Ballari');
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.results[0].name, 'Ballari');

  const ipRes = await invokeRoute(handler, 'GET', '/api/location/ip');
  assert.equal(ipRes.status, 200);
  assert.equal(ipRes.body.ok, true);
  assert.equal(ipRes.body.location.name, 'Ballari');
});

test('RAG pipeline embeds store, ingests custom documents, persists vectorstore, and retrieves citations', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-rag-test-'));
  const fakeModel = RunnableLambda.from((input) => {
    const text = typeof input === 'string' ? input : JSON.stringify(input);
    return new AIMessage(`Grounded answer citing [Source 1]. Context length=${text.length}`);
  });

  const handler = createRequestHandler({
    storeFile: path.join(tmpDir, 'store.json'),
    seedFile: path.join(__dirname, '..', 'data', 'seed.json'),
    vectorPath: path.join(tmpDir, 'vectorstore.json'),
    aiModelOverride: fakeModel,
  });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Check initial RAG vector status
  const statusRes = await invokeRoute(handler, 'GET', '/api/rag/status');
  assert.equal(statusRes.status, 200);
  assert.ok(statusRes.body.totalChunks >= 20);
  assert.ok(statusRes.body.counts.guideline >= 4);
  assert.ok(fs.existsSync(path.join(tmpDir, 'vectorstore.json')));

  // 2. Ingest a custom hospital blood-bank document
  const addDocRes = await invokeRoute(handler, 'POST', '/api/rag/documents', {
    title: 'Manipal Blood Bank Night Gate',
    category: 'Hospital SOP',
    content: 'Use Emergency Gate 4 after 9 PM for O- and A+ platelet/RBC donor check-in.',
  });
  assert.equal(addDocRes.status, 201);
  assert.ok(addDocRes.body.stats.counts.custom >= 1);

  // 3. Query RAG and verify retrieval of custom doc + donors + guideline
  const ragRes = await invokeRoute(handler, 'POST', '/api/rag/query', {
    areaId: 'indiranagar',
    radiusKm: 25,
    question: 'Where do O- donors check in at Manipal Blood Bank after 9 PM?',
    topK: 8,
  });
  assert.equal(ragRes.status, 200);
  assert.equal(ragRes.body.mode, 'langchain-rag');
  assert.ok(ragRes.body.answer.includes('[Source 1]'));
  assert.ok(
    ragRes.body.sources.some((s) => s.snippet.includes('Emergency Gate 4')),
    'Expected ingested custom SOP document to be retrieved in top RAG sources'
  );

  // 4. Filter knowledge base documents by type=custom
  const docsRes = await invokeRoute(handler, 'GET', '/api/rag/documents?type=custom');
  assert.equal(docsRes.status, 200);
  assert.equal(docsRes.body.documents.length, 1);
  assert.equal(docsRes.body.documents[0].title, 'Manipal Blood Bank Night Gate');
});

test('Document & image analyzer extracts requirements and finds most viable donors', async (t) => {
  const det = extractRequirementsDeterministic(
    'EMERGENCY NICU Requisition\nPatient: Baby Arjun\nBlood Group: O negative\n2 units needed\nHospital: St. John Hospital, Koramangala 560034\nPhone: +91 98450 55555',
    [{ id: 'koramangala', name: 'Koramangala', city: 'Bengaluru', pincode: '560034' }]
  );
  assert.equal(det.bloodGroupRequired, 'O-');
  assert.equal(det.unitsNeeded, 2);
  assert.equal(det.urgency, 'CRITICAL');
  assert.equal(det.pincode, '560034');
  assert.equal(det.areaOrCity, 'Koramangala, Bengaluru');

  const detSymbol = extractRequirementsDeterministic(
    'EMERGENCY: Patient Ritu Verma needs 2 units of A- blood at Apollo Hospital Jayanagar 560041.'
  );
  assert.equal(detSymbol.bloodGroupRequired, 'A-');
  assert.equal(detSymbol.unitsNeeded, 2);
  assert.equal(detSymbol.urgency, 'CRITICAL');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-analyze-test-'));
  let callCount = 0;
  const multimodalFakeModel = RunnableLambda.from((input) => {
    callCount += 1;
    const serialized = JSON.stringify(input);
    if (serialized.includes('Return ONLY valid JSON')) {
      return new AIMessage(
        JSON.stringify({
          documentIntent: 'urgent_receiver_request',
          patientName: 'Maya Deshpande',
          bloodGroupRequired: 'AB-',
          unitsNeeded: 2,
          urgency: 'CRITICAL',
          hospital: 'Manipal Hospital Whitefield',
          areaOrCity: 'Whitefield, Bengaluru',
          pincode: '560066',
          contactPhone: '+91 98450 77777',
          clinicalSummary: 'Critical AB- transfusion required for surgery.',
          keyConstraints: ['Packed RBC', 'Rh-negative only'],
          extractedVisibleText: 'PATIENT: MAYA DESHPANDE | BLOOD GROUP: AB- | 2 UNITS STAT',
        })
      );
    }
    return new AIMessage(
      'Recommended action: Contact Sneha Deshmukh (AB-) and Aarav Sharma (O-) citing [Source 1].'
    );
  });

  const handler = createRequestHandler({
    storeFile: path.join(tmpDir, 'store.json'),
    seedFile: path.join(__dirname, '..', 'data', 'seed.json'),
    vectorPath: path.join(tmpDir, 'vectorstore.json'),
    aiModelOverride: multimodalFakeModel,
  });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Analyze uploaded TXT blood slip & save to RAG knowledge base
  const txtSlip = Buffer.from(
    'Patient: Kiran Rao\nBlood Group: O-\nUrgency: CRITICAL\nUnits: 1 unit\nHospital: Indiranagar Clinic\nPhone: +91 98450 99999',
    'utf8'
  ).toString('base64');

  const txtRes = await invokeRoute(handler, 'POST', '/api/analyze', {
    fileName: 'requisition.txt',
    mimeType: 'text/plain',
    fileBase64: txtSlip,
    areaId: 'indiranagar',
    radiusKm: 25,
    saveToKnowledgeBase: true,
  });
  assert.equal(txtRes.status, 200);
  assert.equal(txtRes.body.savedToKnowledgeBase, true);
  assert.ok(txtRes.body.viableDonors.length >= 1);
  assert.ok(txtRes.body.sources.length >= 1);

  // 2. Analyze uploaded PNG image via multimodal LangChain model
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const imgRes = await invokeRoute(handler, 'POST', '/api/analyze', {
    fileName: 'hospital-slip.png',
    mimeType: 'image/png',
    fileBase64: `data:image/png;base64,${tinyPng.toString('base64')}`,
    userNote: 'Find closest compatible donors',
  });
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.body.extractionMode, 'langchain-vision');
  assert.equal(imgRes.body.requirements.bloodGroupRequired, 'AB-');
  assert.equal(imgRes.body.requirements.patientName, 'Maya Deshpande');
  assert.ok(
    imgRes.body.viableDonors.every((d) => isCompatibleDonor(d.bloodGroup, 'AB-')),
    'All viable donors must be AB- compatible (O-, A-, B-, AB-)'
  );
  assert.ok(callCount >= 2);
});

test('Regression checks: PDF parsing, blood group variants, empty lat/lng, and corrupt vectorstore recovery', async (t) => {
  // 1. Blood group normalization & hyphenated variants
  assert.equal(normalizeBloodGroup('Group O Rh Negative'), 'O-');
  assert.equal(normalizeBloodGroup('A+ (Positive)'), 'A+');
  const detHyphen = extractRequirementsDeterministic('Patient needs 1 unit of O-negative blood urgently.');
  assert.equal(detHyphen.bloodGroupRequired, 'O-');

  // 2. PDF extraction works even without native @napi-rs/canvas binding
  const pdfStr =
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n4 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf 72 720 Td (Patient needs O- blood) Tj ET\nendstream\nendobj\n5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\nxref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000241 00000 n \n0000000335 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n405\n%%EOF';
  const pdfExtracted = await extractDocumentContent({
    buffer: Buffer.from(pdfStr, 'utf8'),
    fileName: 'sample.pdf',
    mimeType: 'application/pdf',
  });
  assert.equal(pdfExtracted.kind, 'pdf');
  assert.ok(pdfExtracted.extractedText.includes('Patient needs O- blood'));

  // 3. Empty lat/lng query params do not resolve to (0, 0), and corrupt vectorstore recovers
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-reg-test-'));
  const vectorPath = path.join(tmpDir, 'vectorstore.json');
  fs.writeFileSync(vectorPath, '{corrupted json', 'utf8');

  const handler = createRequestHandler({
    storeFile: path.join(tmpDir, 'store.json'),
    seedFile: path.join(__dirname, '..', 'data', 'seed.json'),
    vectorPath,
  });

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const emptyCoordsRes = await invokeRoute(handler, 'GET', '/api/areas?lat=&lng=');
  assert.equal(emptyCoordsRes.status, 200);
  assert.equal(emptyCoordsRes.body.detectedArea, null);
  assert.equal(emptyCoordsRes.body.resolvedLocation, null);

  const ragStatusRes = await invokeRoute(handler, 'GET', '/api/rag/status');
  assert.equal(ragStatusRes.status, 200);
  assert.ok(ragStatusRes.body.totalChunks >= 20);
});
