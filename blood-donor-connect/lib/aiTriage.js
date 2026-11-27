const { ChatPromptTemplate } = require('@langchain/core/prompts');
const { StringOutputParser } = require('@langchain/core/output_parsers');
const { ChatOpenAI } = require('@langchain/openai');
const { ChatOllama } = require('@langchain/ollama');
const { z } = require('zod');
const {
  COMPATIBLE_DONORS_FOR_RECEIVER,
  URGENCY_RANK,
  isCompatibleDonor,
  haversineDistanceKm,
  isMedicallyEligibleByDate,
} = require('./bloodLogic');

const ProviderSchema = z.enum(['openrouter', 'ollama', 'huggingface', 'openai-compatible']);

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

function getAIConfig(env = process.env) {
  const rawProvider = (env.AI_PROVIDER || 'openrouter').toLowerCase().trim();
  const provider = ProviderSchema.safeParse(rawProvider).success ? rawProvider : 'openrouter';
  const temperature = Number.isFinite(Number(env.AI_TEMPERATURE))
    ? Number(env.AI_TEMPERATURE)
    : 0.2;

  if (provider === 'openrouter') {
    const apiKey = (env.OPENROUTER_API_KEY || '').trim();
    const baseURL = (env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim();
    const model = (env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free').trim();
    const visionModel = (
      env.OPENROUTER_VISION_MODEL || 'qwen/qwen2.5-vl-72b-instruct:free'
    ).trim();
    return {
      provider,
      model,
      visionModel,
      baseURL,
      apiKey,
      maskedKey: maskKey(apiKey),
      hasKey: Boolean(apiKey),
      temperature,
      configured: Boolean(apiKey && model),
      missingReason: apiKey
        ? null
        : 'Add your OpenRouter API key in the AI & OpenRouter Settings panel (or OPENROUTER_API_KEY in .env).',
    };
  }

  if (provider === 'ollama') {
    const baseURL = (env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim();
    const model = (env.OLLAMA_MODEL || 'llama3.2').trim();
    return {
      provider,
      model,
      baseURL,
      maskedKey: '',
      hasKey: true,
      temperature,
      configured: Boolean(baseURL && model),
      missingReason: null,
    };
  }

  if (provider === 'huggingface') {
    const apiKey = (env.HF_API_KEY || '').trim();
    const baseURL = (env.HF_BASE_URL || 'https://router.huggingface.co/v1').trim();
    const model = (env.HF_MODEL || 'meta-llama/Llama-3.1-8B-Instruct').trim();
    return {
      provider,
      model,
      baseURL,
      apiKey,
      maskedKey: maskKey(apiKey),
      hasKey: Boolean(apiKey),
      temperature,
      configured: Boolean(apiKey),
      missingReason: apiKey ? null : 'Set HF_API_KEY in AI Settings or .env to call Hugging Face.',
    };
  }

  const baseURL = (env.OPENAI_COMPAT_BASE_URL || '').trim();
  const apiKey = (env.OPENAI_COMPAT_API_KEY || '').trim();
  const model = (env.OPENAI_COMPAT_MODEL || 'llama-3.3-70b-versatile').trim();
  const isLocalEndpoint = /localhost|127\.0\.0\.1/i.test(baseURL);
  const configured = Boolean(baseURL && model && (apiKey || isLocalEndpoint));

  let missingReason = null;
  if (!baseURL) missingReason = 'Set OPENAI_COMPAT_BASE_URL in AI Settings or .env.';
  else if (!apiKey && !isLocalEndpoint) {
    missingReason = 'Set OPENAI_COMPAT_API_KEY in AI Settings or .env.';
  }

  return {
    provider,
    model,
    baseURL,
    apiKey: apiKey || 'local-no-key',
    maskedKey: maskKey(apiKey),
    hasKey: Boolean(apiKey),
    temperature,
    configured,
    missingReason,
  };
}

function getPublicAIStatus(env = process.env) {
  const cfg = getAIConfig(env);
  return {
    provider: cfg.provider,
    model: cfg.model,
    baseURL: cfg.baseURL,
    configured: cfg.configured,
    hasKey: cfg.hasKey,
    maskedKey: cfg.maskedKey,
    missingReason: cfg.missingReason,
  };
}

function createChatModel(config) {
  if (config.provider === 'ollama') {
    return new ChatOllama({
      baseUrl: config.baseURL,
      model: config.model,
      temperature: config.temperature,
      maxRetries: 0,
    });
  }

  const configuration = { baseURL: config.baseURL };
  if (config.provider === 'openrouter') {
    configuration.defaultHeaders = {
      'HTTP-Referer': 'http://127.0.0.1:3456',
      'X-Title': 'PulseLink Blood Donor Finder',
    };
  }

  return new ChatOpenAI({
    apiKey: config.apiKey,
    model: config.model,
    temperature: config.temperature,
    maxRetries: 0,
    timeout: 22000,
    configuration,
  });
}

function buildTriageContext({ donors, receivers, areaName, radiusKm, focusReceiverId }) {
  const openReceivers = receivers
    .filter((r) => r.status !== 'FULFILLED')
    .filter((r) => !focusReceiverId || r.id === focusReceiverId);

  const rankedCases = openReceivers
    .map((rx) => {
      const compatibleGroups = COMPATIBLE_DONORS_FOR_RECEIVER[rx.bloodGroup] || [rx.bloodGroup];
      const remainingUnits = Math.max(0, rx.unitsNeeded - (rx.unitsFulfilled || 0));

      const matchedDonors = donors
        .filter((d) => d.available && isCompatibleDonor(d.bloodGroup, rx.bloodGroup))
        .map((d) => ({
          id: d.id,
          name: d.name,
          bloodGroup: d.bloodGroup,
          exactMatch: d.bloodGroup === rx.bloodGroup,
          areaName: d.areaName,
          distanceFromHospitalKm: haversineDistanceKm(rx.lat, rx.lng, d.lat, d.lng),
          cooldownEligible: isMedicallyEligibleByDate(d.lastDonated),
          phone: d.phone,
          preferredHours: d.preferredHours,
        }))
        .sort((a, b) => {
          if (a.cooldownEligible !== b.cooldownEligible) return a.cooldownEligible ? -1 : 1;
          if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
          return a.distanceFromHospitalKm - b.distanceFromHospitalKm;
        });

      const priorityScore =
        (URGENCY_RANK[rx.urgency] || 1) * 100 +
        remainingUnits * 15 +
        (matchedDonors.length === 0 ? 50 : matchedDonors.length <= 2 ? 20 : 0);

      return {
        receiverId: rx.id,
        patientName: rx.patientName,
        bloodGroupNeeded: rx.bloodGroup,
        compatibleDonorGroups: compatibleGroups,
        urgency: rx.urgency,
        remainingUnits,
        hospital: rx.hospital,
        areaName: rx.areaName,
        neededBy: rx.neededBy,
        medicalNote: rx.medicalNote,
        priorityScore,
        topCompatibleDonors: matchedDonors.slice(0, 4),
        totalCompatibleAvailable: matchedDonors.length,
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  return {
    areaName: areaName || 'All Areas',
    radiusKm: radiusKm || null,
    totalCasesAnalyzed: rankedCases.length,
    rankedCases,
  };
}

function formatDeterministicSummary(triageContext, question) {
  if (triageContext.rankedCases.length === 0) {
    return 'No open urgent receiver requests found in the active area filter. Expand your radius or switch to "All Areas" to analyze the broader network.';
  }

  const lines = [];
  if (question) {
    lines.push(`Question: ${question}`);
  }
  lines.push(
    `Clinical Triage Ranking for ${triageContext.areaName}${
      triageContext.radiusKm ? ` (${triageContext.radiusKm} km radius)` : ''
    }:`
  );

  triageContext.rankedCases.forEach((c, idx) => {
    const donorSummary =
      c.topCompatibleDonors.length > 0
        ? c.topCompatibleDonors
            .map(
              (d) =>
                `${d.name} (${d.bloodGroup}, ${d.exactMatch ? 'exact match' : 'compatible'}, ${
                  d.distanceFromHospitalKm
                } km from hospital, ${d.cooldownEligible ? 'cooldown clear' : 'in cooldown'})`
            )
            .join('; ')
        : 'No compatible available donors in current radius — expand search radius immediately.';

    lines.push(
      `${idx + 1}. [${c.urgency}] ${c.patientName} — Needs ${c.remainingUnits} unit(s) of ${
        c.bloodGroupNeeded
      } at ${c.hospital}. Compatible donor groups: ${c.compatibleDonorGroups.join(', ')}. Top matches: ${donorSummary}`
    );
  });

  return lines.join('\n\n');
}

async function runLangChainTriage({
  donors,
  receivers,
  areaName,
  radiusKm,
  focusReceiverId,
  question,
  env = process.env,
  modelOverride = null,
}) {
  const config = getAIConfig(env);
  const context = buildTriageContext({
    donors,
    receivers,
    areaName,
    radiusKm,
    focusReceiverId,
  });

  const deterministicAnalysis = formatDeterministicSummary(context, question);

  if (!config.configured && !modelOverride) {
    return {
      mode: 'deterministic-fallback',
      provider: config.provider,
      model: config.model,
      aiConfigured: false,
      notice: config.missingReason,
      analysis: deterministicAnalysis,
      triageContext: context,
    };
  }

  const prompt = ChatPromptTemplate.fromMessages([
    [
      'system',
      [
        'You are PulseLink Triage Assistant, a concise clinical blood-bank coordination AI.',
        'Your job is to:',
        '1. Rank urgent receivers by medical urgency, deadline, units needed, and donor scarcity.',
        '2. Explain ABO/Rh red-blood-cell compatibility clearly (including why exact matches vs universal O-/O+ matches work).',
        '3. Recommend which specific donors to contact first based on distance from the hospital and 56-day cooldown eligibility.',
        'Only cite patients, hospitals, donors, blood groups, and distances present in the provided JSON context. Never invent contacts or medical facts.',
      ].join('\n'),
    ],
    [
      'human',
      [
        'Active Area Context (JSON):',
        '{contextJson}',
        '',
        'Coordinator Question / Task:',
        '{question}',
        '',
        'Provide a crisp, structured triage brief with: (A) Priority Order, (B) ABO/Rh Compatibility Explanation, and (C) Immediate Donor Outreach Order.',
      ].join('\n'),
    ],
  ]);

  try {
    const model = modelOverride || createChatModel(config);
    const chain = prompt.pipe(model).pipe(new StringOutputParser());
    const aiText = await chain.invoke({
      contextJson: JSON.stringify(context, null, 2),
      question:
        (question && question.trim()) ||
        'Rank all urgent receivers in this area and explain the best compatible donor matches.',
    });

    return {
      mode: 'langchain-ai',
      provider: config.provider,
      model: config.model,
      aiConfigured: true,
      notice: null,
      analysis: aiText.trim(),
      triageContext: context,
    };
  } catch (err) {
    return {
      mode: 'deterministic-fallback',
      provider: config.provider,
      model: config.model,
      aiConfigured: config.configured,
      notice: `LangChain provider (${config.provider} / ${config.model}) could not be reached: ${err.message}. Showing deterministic triage instead.`,
      analysis: deterministicAnalysis,
      triageContext: context,
    };
  }
}

module.exports = {
  getAIConfig,
  getPublicAIStatus,
  createChatModel,
  buildTriageContext,
  runLangChainTriage,
};
