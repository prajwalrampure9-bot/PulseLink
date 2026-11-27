const path = require('node:path');

// Ensure DOMMatrix / ImageData / Path2D exist before loading pdf-parse in case
// @napi-rs/canvas native bindings are unavailable in this environment.
if (typeof globalThis.DOMMatrix === 'undefined') {
  try {
    const { DOMMatrix } = require('@napi-rs/canvas/geometry');
    globalThis.DOMMatrix = DOMMatrix;
  } catch {
    globalThis.DOMMatrix = class DOMMatrix {
      constructor(init) {
        const vals = Array.isArray(init) && init.length >= 6 ? init : [1, 0, 0, 1, 0, 0];
        [this.a, this.b, this.c, this.d, this.e, this.f] = vals;
        this.is2D = true;
      }
    };
  }
}
if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {};
}
if (typeof globalThis.Path2D === 'undefined') {
  globalThis.Path2D = class Path2D {};
}

const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const { HumanMessage, SystemMessage } = require('@langchain/core/messages');
const { StringOutputParser } = require('@langchain/core/output_parsers');
const { z } = require('zod');
const {
  BLOOD_GROUPS,
  COMPATIBLE_DONORS_FOR_RECEIVER,
  isValidBloodGroup,
  isCompatibleDonor,
  haversineDistanceKm,
  isMedicallyEligibleByDate,
} = require('./bloodLogic');
const { getAIConfig, createChatModel } = require('./aiTriage');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.log']);

const RequirementsSchema = z.object({
  documentIntent: z
    .enum(['urgent_receiver_request', 'donor_eligibility_report', 'hospital_protocol', 'general_inquiry'])
    .default('urgent_receiver_request'),
  patientName: z.string().nullable().optional(),
  bloodGroupRequired: z.string().nullable().optional(),
  unitsNeeded: z.preprocess(
    (val) => {
      if (val === null || val === undefined || val === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.round(n))) : null;
    },
    z.number().int().min(1).max(20).nullable().optional()
  ),
  urgency: z.enum(['CRITICAL', 'HIGH', 'MODERATE']).default('HIGH'),
  hospital: z.string().nullable().optional(),
  areaOrCity: z.string().nullable().optional(),
  pincode: z.string().nullable().optional(),
  contactPhone: z.string().nullable().optional(),
  clinicalSummary: z.string().default(''),
  keyConstraints: z.array(z.string()).default([]),
  extractedVisibleText: z.string().nullable().optional(),
});

function normalizeBloodGroup(raw) {
  if (!raw) return null;
  const normalized = String(raw)
    .toUpperCase()
    .replace(/\b(RH|FACTOR|TYPE|GROUP|BLOOD)\b/g, ' ')
    .replace(/\bPOSITIVE\b|\bPOS\b/g, '+')
    .replace(/\bNEGATIVE\b|\bNEG\b/g, '-');

  const match = normalized.match(/\b(AB|A|B|O)\s*([+-])/);
  if (match && isValidBloodGroup(`${match[1]}${match[2]}`)) {
    return `${match[1]}${match[2]}`;
  }
  return null;
}

function detectFileKind(fileName = '', mimeType = '') {
  const ext = path.extname(String(fileName)).toLowerCase();
  const mime = String(mimeType).toLowerCase();

  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return { kind: 'image', ext, mime: mime || `image/${ext.slice(1) || 'png'}` };
  }
  if (ext === '.pdf' || mime === 'application/pdf') {
    return { kind: 'pdf', ext: '.pdf', mime: 'application/pdf' };
  }
  if (
    ext === '.docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return { kind: 'docx', ext: '.docx', mime };
  }
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/') || mime === 'application/json') {
    return { kind: 'text', ext: ext || '.txt', mime: mime || 'text/plain' };
  }
  throw new Error(
    `Unsupported file type (${fileName || mimeType}). Upload PDF, DOCX, TXT/MD/CSV/JSON, or PNG/JPG/WEBP images.`
  );
}

async function extractDocumentContent({ buffer, fileName, mimeType }) {
  const info = detectFileKind(fileName, mimeType);

  if (info.kind === 'image') {
    const base64 = buffer.toString('base64');
    return {
      ...info,
      extractedText: '',
      dataUri: `data:${info.mime};base64,${base64}`,
    };
  }

  if (info.kind === 'pdf') {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      return {
        ...info,
        extractedText: String(result?.text || '').trim(),
        pageCount: result?.total || null,
        dataUri: null,
      };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  if (info.kind === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    return {
      ...info,
      extractedText: String(result?.value || '').trim(),
      dataUri: null,
    };
  }

  return {
    ...info,
    extractedText: buffer.toString('utf8').trim(),
    dataUri: null,
  };
}

/**
 * Deterministic fallback extractor for blood group, units, urgency, phone, pincode, and area.
 */
function extractRequirementsDeterministic(text, knownAreas = []) {
  const src = String(text || '');
  const lower = src.toLowerCase();

  let bloodGroupRequired = null;
  const bgWordMatch = src.match(/\b(AB|A|B|O)[\s-]+(positive|negative|pos|neg)\b/i);
  if (bgWordMatch) {
    bloodGroupRequired = normalizeBloodGroup(`${bgWordMatch[1]} ${bgWordMatch[2]}`);
  } else {
    const bgSymbolMatch = src.match(/(?:^|[^A-Za-z0-9])(AB|A|B|O)\s*([+-])(?=$|[^A-Za-z0-9]|ve\b)/i);
    if (bgSymbolMatch) {
      bloodGroupRequired = normalizeBloodGroup(`${bgSymbolMatch[1]}${bgSymbolMatch[2]}`);
    }
  }

  let unitsNeeded = null;
  const unitsMatch = src.match(/\b(\d{1,2})\s*(?:units?|bags?|packs?|pints?)\b/i);
  if (unitsMatch) {
    unitsNeeded = Math.max(1, Math.min(20, Number(unitsMatch[1])));
  }

  let urgency = 'HIGH';
  if (/\b(critical|emergency|stat|icu|nicu|immediate|hemorrhage|life[- ]threatening)\b/i.test(src)) {
    urgency = 'CRITICAL';
  } else if (/\b(moderate|planned|elective|routine|reserve)\b/i.test(src)) {
    urgency = 'MODERATE';
  }

  const phoneMatch = src.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}|\+\d{1,3}[\s-]?\d{6,12}/);
  const pincodeMatch = src.match(/\b[1-9]\d{5}\b/);

  const patientMatch = src.match(/(?:patient(?:\s*name)?|recipient)\s*[:\-]\s*([^\n,;]+)/i);
  const hospitalMatch = src.match(/(?:hospital|medical\s*center|clinic)\s*[:\-]\s*([^\n;]+)/i);

  let areaOrCity = null;
  for (const a of knownAreas) {
    if (lower.includes(a.name.toLowerCase()) || (a.pincode && src.includes(a.pincode))) {
      areaOrCity = `${a.name}, ${a.city}`;
      break;
    }
  }
  if (!areaOrCity) {
    const areaMatch = src.match(/(?:area|location|city|address)\s*[:\-]\s*([^\n;]+)/i);
    if (areaMatch) areaOrCity = areaMatch[1].trim();
  }

  let documentIntent = 'urgent_receiver_request';
  if (/\b(donor\s*eligibility|hemoglobin|hb\s*[:=]|fit\s*to\s*donate|donor\s*card)\b/i.test(src)) {
    documentIntent = 'donor_eligibility_report';
  } else if (/\b(sop|protocol|guideline|policy|blood\s*bank\s*timings?|instructions?)\b/i.test(src)) {
    documentIntent = 'hospital_protocol';
  } else if (!bloodGroupRequired && !patientMatch && !hospitalMatch) {
    documentIntent = 'general_inquiry';
  }

  const keyConstraints = [];
  if (bloodGroupRequired) {
    const compat = COMPATIBLE_DONORS_FOR_RECEIVER[bloodGroupRequired] || [bloodGroupRequired];
    keyConstraints.push(`Compatible RBC donor groups: ${compat.join(', ')}`);
  }
  if (/\b(nicu|neonatal|strictly|exact\s*match)\b/i.test(src)) {
    keyConstraints.push('Strict/pediatric compatibility flagged');
  }
  if (/\b(platelets?|apheresis)\b/i.test(src)) {
    keyConstraints.push('Platelet / apheresis component mentioned');
  }

  return {
    documentIntent,
    patientName: patientMatch ? patientMatch[1].trim() : null,
    bloodGroupRequired,
    unitsNeeded,
    urgency,
    hospital: hospitalMatch ? hospitalMatch[1].trim() : null,
    areaOrCity,
    pincode: pincodeMatch ? pincodeMatch[0] : null,
    contactPhone: phoneMatch ? phoneMatch[0].trim() : null,
    clinicalSummary: src.slice(0, 280).trim(),
    keyConstraints,
    extractedVisibleText: null,
  };
}

function parseJsonFromLlm(rawText) {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonCandidate = fenced ? fenced[1].trim() : trimmed;
  const start = jsonCandidate.indexOf('{');
  const end = jsonCandidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response did not contain JSON');
  }
  return JSON.parse(jsonCandidate.slice(start, end + 1));
}

async function extractRequirementsWithLangChain({
  kind,
  extractedText,
  dataUri,
  userNote,
  fileName,
  knownAreas,
  env = process.env,
  modelOverride = null,
}) {
  const combinedFallbackText = [extractedText, userNote].filter(Boolean).join('\n');
  const deterministic = extractRequirementsDeterministic(combinedFallbackText, knownAreas);
  const config = getAIConfig(env);

  if (!config.configured && !modelOverride) {
    return {
      requirements: deterministic,
      extractionMode: 'deterministic-regex',
      notice: config.missingReason,
      modelUsed: null,
    };
  }

  const systemText = [
    'You are PulseLink Medical Document & Image Requirement Analyzer.',
    'Analyze the uploaded blood-bank document or image (e.g., hospital blood requisition slip, lab report, prescription, or donor note) and optional user instructions.',
    'Return ONLY valid JSON with these exact keys:',
    '{',
    '  "documentIntent": "urgent_receiver_request" | "donor_eligibility_report" | "hospital_protocol" | "general_inquiry",',
    '  "patientName": string or null,',
    '  "bloodGroupRequired": one of ["O-","O+","A-","A+","B-","B+","AB-","AB+"] or null,',
    '  "unitsNeeded": integer 1-20 or null,',
    '  "urgency": "CRITICAL" | "HIGH" | "MODERATE",',
    '  "hospital": string or null,',
    '  "areaOrCity": string or null,',
    '  "pincode": string or null,',
    '  "contactPhone": string or null,',
    '  "clinicalSummary": concise 1-2 sentence summary,',
    '  "keyConstraints": array of short strings (e.g. "Packed RBC", "NICU", "Hemoglobin 13.5 g/dL"),',
    '  "extractedVisibleText": for images, transcribe the key readable text; otherwise null',
    '}',
  ].join('\n');

  const humanPromptText = [
    `File Name: ${fileName}`,
    userNote ? `User Instructions / Context: ${userNote}` : '',
    extractedText ? `Extracted Document Text:\n${extractedText.slice(0, 6000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const tryInvoke = async (modelInstance) => {
    const content =
      kind === 'image' && dataUri
        ? [
            { type: 'text', text: humanPromptText || 'Analyze this uploaded medical/blood-request image and extract requirements as JSON.' },
            { type: 'image_url', image_url: { url: dataUri } },
          ]
        : humanPromptText;

    const output = await modelInstance
      .pipe(new StringOutputParser())
      .invoke([new SystemMessage(systemText), new HumanMessage({ content })]);

    const parsed = parseJsonFromLlm(output);
    const validated = RequirementsSchema.parse(parsed);
    const normGroup = normalizeBloodGroup(validated.bloodGroupRequired);
    return {
      ...deterministic,
      ...validated,
      bloodGroupRequired: normGroup || deterministic.bloodGroupRequired,
      patientName: validated.patientName || deterministic.patientName,
      hospital: validated.hospital || deterministic.hospital,
      areaOrCity: validated.areaOrCity || deterministic.areaOrCity,
      pincode: validated.pincode || deterministic.pincode,
      contactPhone: validated.contactPhone || deterministic.contactPhone,
      unitsNeeded: validated.unitsNeeded || deterministic.unitsNeeded,
      clinicalSummary: validated.clinicalSummary || deterministic.clinicalSummary,
      keyConstraints:
        validated.keyConstraints.length > 0 ? validated.keyConstraints : deterministic.keyConstraints,
    };
  };

  try {
    const primaryModel = modelOverride || createChatModel(config);
    const reqs = await tryInvoke(primaryModel);
    return {
      requirements: reqs,
      extractionMode: kind === 'image' ? 'langchain-vision' : 'langchain-document',
      notice: null,
      modelUsed: config.model,
    };
  } catch (err) {
    // If image failed on a text-only OpenRouter model, automatically retry with OPENROUTER_VISION_MODEL
    if (
      kind === 'image' &&
      !modelOverride &&
      config.provider === 'openrouter' &&
      config.visionModel &&
      config.visionModel !== config.model
    ) {
      try {
        const visionCfg = { ...config, model: config.visionModel };
        const visionModel = createChatModel(visionCfg);
        const reqs = await tryInvoke(visionModel);
        return {
          requirements: reqs,
          extractionMode: 'langchain-vision-fallback',
          notice: `Switched to OpenRouter vision model (${config.visionModel}) for image analysis.`,
          modelUsed: config.visionModel,
        };
      } catch (visionErr) {
        return {
          requirements: deterministic,
          extractionMode: 'deterministic-regex',
          notice: `Image analysis via OpenRouter (${config.model} / ${config.visionModel}) failed: ${visionErr.message}. Using user notes/filename fallback.`,
          modelUsed: null,
        };
      }
    }

    return {
      requirements: deterministic,
      extractionMode: 'deterministic-regex',
      notice: `LLM extraction (${config.provider} / ${config.model}) failed: ${err.message}. Used deterministic document parser instead.`,
      modelUsed: null,
    };
  }
}

function findViableMatches({ store, requirements, origin = null }) {
  const neededGroup = requirements.bloodGroupRequired;
  const areas = store.areas || [];

  // Resolve origin from document's mentioned area/city/pincode if user didn't pass one
  let matchOrigin = origin;
  if (!matchOrigin && (requirements.areaOrCity || requirements.pincode)) {
    const needle = `${requirements.areaOrCity || ''} ${requirements.pincode || ''}`.toLowerCase();
    const matchedHub = areas.find(
      (a) =>
        needle.includes(a.name.toLowerCase()) ||
        needle.includes(a.city.toLowerCase()) ||
        (a.pincode && needle.includes(a.pincode))
    );
    if (matchedHub) {
      matchOrigin = { lat: matchedHub.lat, lng: matchedHub.lng, area: matchedHub };
    }
  }

  const viableDonors = (store.donors || [])
    .filter((d) => d.available)
    .filter((d) => !neededGroup || isCompatibleDonor(d.bloodGroup, neededGroup))
    .map((d) => {
      const distanceKm = matchOrigin
        ? haversineDistanceKm(matchOrigin.lat, matchOrigin.lng, d.lat, d.lng)
        : null;
      const cooldownEligible = isMedicallyEligibleByDate(d.lastDonated);
      const exactMatch = neededGroup ? d.bloodGroup === neededGroup : false;

      let viabilityScore = 0;
      if (cooldownEligible) viabilityScore += 50;
      if (exactMatch) viabilityScore += 30;
      if (distanceKm !== null) {
        viabilityScore += Math.max(0, 25 - Math.min(25, distanceKm));
      }
      viabilityScore += Math.min(10, d.totalDonations || 0);

      const reasons = [];
      if (neededGroup) {
        reasons.push(exactMatch ? `Exact ${d.bloodGroup} match` : `Compatible ${d.bloodGroup} for ${neededGroup}`);
      }
      reasons.push(cooldownEligible ? '56-day cooldown clear' : 'In cooldown window');
      if (distanceKm !== null) reasons.push(`${distanceKm} km away`);

      return {
        ...d,
        distanceKm,
        cooldownEligible,
        exactMatch,
        viabilityScore: Math.round(viabilityScore * 10) / 10,
        viabilityReason: reasons.join(' • '),
      };
    })
    .sort((a, b) => b.viabilityScore - a.viabilityScore);

  const viableReceivers = (store.receivers || [])
    .filter((r) => r.status !== 'FULFILLED')
    .filter((r) => !neededGroup || isCompatibleDonor(neededGroup, r.bloodGroup))
    .map((r) => ({
      ...r,
      distanceKm: matchOrigin
        ? haversineDistanceKm(matchOrigin.lat, matchOrigin.lng, r.lat, r.lng)
        : null,
    }));

  return {
    resolvedAreaLabel: matchOrigin?.area
      ? `${matchOrigin.area.name}, ${matchOrigin.area.city}`
      : 'All Areas',
    matchOrigin,
    viableDonors,
    viableReceivers,
  };
}

async function analyzeUploadedArtifact({
  buffer,
  fileName,
  mimeType,
  userNote = '',
  saveToKnowledgeBase = false,
  store,
  ragManager,
  origin = null,
  radiusKm = null,
  env = process.env,
  modelOverride = null,
  onPersistStore = null,
}) {
  const extracted = await extractDocumentContent({ buffer, fileName, mimeType });
  const { requirements, extractionMode, notice, modelUsed } = await extractRequirementsWithLangChain({
    kind: extracted.kind,
    extractedText: extracted.extractedText,
    dataUri: extracted.dataUri,
    userNote,
    fileName,
    knownAreas: store.areas || [],
    env,
    modelOverride,
  });

  const combinedText = [
    extracted.extractedText,
    requirements.extractedVisibleText,
    requirements.clinicalSummary,
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim();

  let savedDoc = null;
  if (saveToKnowledgeBase && combinedText) {
    if (!Array.isArray(store.customDocs)) store.customDocs = [];
    savedDoc = {
      id: `upload-${Date.now().toString(36)}`,
      title: `Uploaded ${extracted.kind.toUpperCase()}: ${fileName}`,
      category: requirements.documentIntent || 'Uploaded Document',
      content: `${combinedText}\nDetermined Blood Group: ${
        requirements.bloodGroupRequired || 'N/A'
      }, Urgency: ${requirements.urgency}, Hospital: ${requirements.hospital || 'N/A'}`,
      createdAt: new Date().toISOString(),
    };
    store.customDocs.unshift(savedDoc);
    if (typeof onPersistStore === 'function') {
      onPersistStore(store);
    }
    await ragManager.rebuildIndex(store);
  }

  const matching = findViableMatches({ store, requirements, origin });

  const ragQuestion = [
    `Based on uploaded file "${fileName}" (${requirements.documentIntent}):`,
    requirements.clinicalSummary ? `Summary: ${requirements.clinicalSummary}.` : '',
    requirements.bloodGroupRequired
      ? `Required blood group: ${requirements.bloodGroupRequired} (${
          requirements.unitsNeeded || 1
        } unit(s), urgency ${requirements.urgency}).`
      : '',
    userNote ? `User goal: ${userNote}.` : '',
    'Determine the most viable blood donor matches, ABO/Rh compatibility options, and recommended immediate action plan with citations.',
  ]
    .filter(Boolean)
    .join(' ');

  const ragResult = await ragManager.queryRag({
    store,
    question: ragQuestion,
    origin: matching.matchOrigin || origin,
    areaLabel: matching.resolvedAreaLabel,
    radiusKm,
    topK: 8,
    env,
    modelOverride,
  });

  return {
    file: {
      fileName,
      kind: extracted.kind,
      mimeType: extracted.mime,
      pageCount: extracted.pageCount || null,
      extractedTextPreview: (extracted.extractedText || requirements.extractedVisibleText || '').slice(
        0,
        1200
      ),
    },
    extractionMode,
    modelUsed,
    notice: notice || ragResult.notice,
    requirements,
    compatibleDonorGroups: requirements.bloodGroupRequired
      ? COMPATIBLE_DONORS_FOR_RECEIVER[requirements.bloodGroupRequired] || []
      : BLOOD_GROUPS,
    viableDonors: matching.viableDonors.slice(0, 8),
    totalViableDonors: matching.viableDonors.length,
    viableReceivers: matching.viableReceivers.slice(0, 6),
    recommendation: ragResult.answer,
    ragMode: ragResult.mode,
    sources: ragResult.sources,
    savedToKnowledgeBase: Boolean(savedDoc),
    stats: ragManager.getStats(),
  };
}

module.exports = {
  detectFileKind,
  extractDocumentContent,
  extractRequirementsDeterministic,
  findViableMatches,
  analyzeUploadedArtifact,
  normalizeBloodGroup,
};
