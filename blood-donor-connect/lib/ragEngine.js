const fs = require('node:fs');
const path = require('node:path');
const { Document } = require('@langchain/core/documents');
const { Embeddings } = require('@langchain/core/embeddings');
const { SaveableVectorStore } = require('@langchain/core/vectorstores');
const { ChatPromptTemplate } = require('@langchain/core/prompts');
const { StringOutputParser } = require('@langchain/core/output_parsers');
const {
  COMPATIBLE_DONORS_FOR_RECEIVER,
  haversineDistanceKm,
  isCompatibleDonor,
  isMedicallyEligibleByDate,
} = require('./bloodLogic');
const { getAIConfig, createChatModel } = require('./aiTriage');

const KNOWLEDGE_PATH = path.join(__dirname, '..', 'data', 'medical_knowledge.json');
const DEFAULT_VECTOR_PATH = path.join(__dirname, '..', 'data', 'vectorstore.json');

const VECTOR_DIMS = 384;

const CLINICAL_SYNONYMS = {
  'o-': ['universal', 'o-negative', 'negative', 'rare', 'nicu'],
  'o+': ['o-positive'],
  'a-': ['a-negative', 'negative'],
  'a+': ['a-positive'],
  'b-': ['b-negative', 'negative'],
  'b+': ['b-positive'],
  'ab-': ['ab-negative', 'negative', 'rare'],
  'ab+': ['ab-positive', 'universal-recipient'],
  urgent: ['critical', 'emergency', 'immediate', 'high', 'hospital', 'surgery'],
  critical: ['urgent', 'emergency', 'immediate', 'icu', 'nicu'],
  donor: ['donors', 'blood', 'available', 'volunteer', 'eligible'],
  receiver: ['patient', 'recipient', 'hospital', 'need', 'request', 'units'],
  compatible: ['match', 'matching', 'abo', 'rh', 'transfusion'],
  cooldown: ['eligible', '56-day', 'interval', 'last', 'donated'],
};

function tokenizeText(text) {
  const lower = String(text || '').toLowerCase();
  const baseTokens = lower.match(/[a-z0-9][a-z0-9+-]*/g) || [];
  const expanded = [...baseTokens];

  for (const tok of baseTokens) {
    const syns = CLINICAL_SYNONYMS[tok];
    if (syns) expanded.push(...syns);
  }
  return expanded;
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizeVector(vec) {
  let norm = 0;
  for (let i = 0; i < vec.length; i += 1) {
    norm += vec[i] * vec[i];
  }
  const denom = Math.sqrt(norm) || 1;
  return vec.map((v) => v / denom);
}

function cosineSimilarity(a, b) {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}

/**
 * Local deterministic LangChain Embeddings implementation (384-dim feature-hashed
 * unigram, bigram, and character trigram embeddings with clinical blood-bank synonym expansion).
 */
class PulseLocalEmbeddings extends Embeddings {
  constructor(fields = {}) {
    super(fields);
    this.dimensions = fields.dimensions || VECTOR_DIMS;
  }

  _embedSingle(text) {
    const vec = new Array(this.dimensions).fill(0);
    const tokens = tokenizeText(text);

    // Unigrams (weighted higher for exact blood groups & place names)
    for (const tok of tokens) {
      const idx = hashString(`u:${tok}`) % this.dimensions;
      const weight = /^(o|a|b|ab)[+-]$/.test(tok) ? 2.4 : 1.3;
      vec[idx] += weight;

      // Character trigrams for fuzzy city/name matching
      if (tok.length >= 4) {
        for (let i = 0; i <= tok.length - 3; i += 1) {
          const tri = tok.slice(i, i + 3);
          const triIdx = hashString(`c:${tri}`) % this.dimensions;
          vec[triIdx] += 0.35;
        }
      }
    }

    // Word bigrams for phrase semantics ("o- donor", "manipal hospital", etc.)
    for (let i = 0; i < tokens.length - 1; i += 1) {
      const bi = `${tokens[i]}_${tokens[i + 1]}`;
      const idx = hashString(`b:${bi}`) % this.dimensions;
      vec[idx] += 1.1;
    }

    return normalizeVector(vec);
  }

  async embedDocuments(documents) {
    return documents.map((doc) => this._embedSingle(doc));
  }

  async embedQuery(document) {
    return this._embedSingle(document);
  }
}

/**
 * Persistent LangChain SaveableVectorStore backed by JSON on disk.
 */
class PulseVectorStore extends SaveableVectorStore {
  constructor(embeddings, dbConfig = {}) {
    super(embeddings, dbConfig);
    this.memoryVectors = [];
    this.indexedAt = null;
  }

  _vectorstoreType() {
    return 'pulse_local_vector_store';
  }

  async addDocuments(documents) {
    const texts = documents.map((d) => d.pageContent);
    const vectors = await this.embeddings.embedDocuments(texts);
    return this.addVectors(vectors, documents);
  }

  async addVectors(vectors, documents) {
    for (let i = 0; i < vectors.length; i += 1) {
      this.memoryVectors.push({
        vector: vectors[i],
        document: documents[i],
      });
    }
    this.indexedAt = new Date().toISOString();
  }

  async similaritySearchVectorWithScore(query, k, filter) {
    const scored = [];
    for (const item of this.memoryVectors) {
      if (typeof filter === 'function' && !filter(item.document)) {
        continue;
      }
      const sim = cosineSimilarity(query, item.vector);
      scored.push([item.document, sim]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return scored.slice(0, k);
  }

  async save(filePath = DEFAULT_VECTOR_PATH) {
    const payload = {
      indexedAt: this.indexedAt || new Date().toISOString(),
      dimensions: this.embeddings.dimensions || VECTOR_DIMS,
      vectors: this.memoryVectors.map((entry) => ({
        vector: entry.vector,
        pageContent: entry.document.pageContent,
        metadata: entry.document.metadata,
      })),
    };
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
  }

  static async load(filePath, embeddings) {
    const store = new PulseVectorStore(embeddings);
    if (!fs.existsSync(filePath)) return store;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      store.indexedAt = raw.indexedAt || null;
      store.memoryVectors = (raw.vectors || []).map((v) => ({
        vector: v.vector,
        document: new Document({
          pageContent: v.pageContent,
          metadata: v.metadata || {},
        }),
      }));
    } catch {
      store.memoryVectors = [];
      store.indexedAt = null;
    }
    return store;
  }
}

function chunkText(text, maxChars = 550, overlap = 80) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    const end = Math.min(clean.length, start + maxChars);
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

function loadMedicalKnowledge(knowledgePath = KNOWLEDGE_PATH) {
  if (!fs.existsSync(knowledgePath)) return [];
  try {
    return JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));
  } catch {
    return [];
  }
}

/**
 * Converts live store data (donors, urgent receivers, area hubs, custom notes)
 * and clinical blood-bank guidelines into LangChain Document chunks.
 */
function buildKnowledgeDocuments(store, knowledgePath = KNOWLEDGE_PATH) {
  const docs = [];

  for (const d of store.donors || []) {
    const eligible = isMedicallyEligibleByDate(d.lastDonated);
    const content = [
      `Blood Donor: ${d.name} (ID: ${d.id})`,
      `Blood Group: ${d.bloodGroup}`,
      `Status: ${d.available ? 'Available Now' : 'Currently Unavailable'}`,
      `Location: ${d.areaName}, ${d.city} (Pincode ${d.pincode})`,
      `Phone: ${d.phone}`,
      `Last Donated: ${d.lastDonated || 'Never'} (${eligible ? '56-day cooldown cleared, eligible' : 'in cooldown window'})`,
      `Total Donations: ${d.totalDonations}, Preferred Hours: ${d.preferredHours}`,
      d.notes ? `Notes: ${d.notes}` : '',
    ]
      .filter(Boolean)
      .join('. ');

    docs.push(
      new Document({
        pageContent: content,
        metadata: {
          docId: `donor:${d.id}`,
          type: 'donor',
          entityId: d.id,
          title: `${d.name} (${d.bloodGroup})`,
          bloodGroup: d.bloodGroup,
          available: Boolean(d.available),
          cooldownEligible: eligible,
          areaId: d.areaId,
          areaName: d.areaName,
          city: d.city,
          lat: d.lat,
          lng: d.lng,
        },
      })
    );
  }

  for (const r of store.receivers || []) {
    const remaining = Math.max(0, r.unitsNeeded - (r.unitsFulfilled || 0));
    const compat = (COMPATIBLE_DONORS_FOR_RECEIVER[r.bloodGroup] || [r.bloodGroup]).join(', ');
    const content = [
      `Urgent Receiver Request: ${r.patientName} (ID: ${r.id})`,
      `Urgency: ${r.urgency}, Status: ${r.status}`,
      `Needs Blood Group: ${r.bloodGroup} (Compatible donor groups: ${compat})`,
      `Units Remaining: ${remaining} of ${r.unitsNeeded}`,
      `Hospital: ${r.hospital}, Area: ${r.areaName}, ${r.city} (Pincode ${r.pincode})`,
      `Needed By: ${r.neededBy}`,
      `Contact: ${r.contactName} (${r.contactPhone})`,
      r.medicalNote ? `Medical Note: ${r.medicalNote}` : '',
    ]
      .filter(Boolean)
      .join('. ');

    docs.push(
      new Document({
        pageContent: content,
        metadata: {
          docId: `receiver:${r.id}`,
          type: 'receiver',
          entityId: r.id,
          title: `${r.patientName} (Needs ${r.bloodGroup}, ${r.urgency})`,
          bloodGroup: r.bloodGroup,
          urgency: r.urgency,
          status: r.status,
          areaId: r.areaId,
          areaName: r.areaName,
          city: r.city,
          lat: r.lat,
          lng: r.lng,
        },
      })
    );
  }

  for (const area of store.areas || []) {
    const areaDonors = (store.donors || []).filter((d) => d.areaId === area.id && d.available);
    const areaRx = (store.receivers || []).filter(
      (r) => r.areaId === area.id && r.status !== 'FULFILLED'
    );
    const groups = [...new Set(areaDonors.map((d) => d.bloodGroup))];
    const content = [
      `Area Hub: ${area.name}, ${area.city} (Pincode ${area.pincode})`,
      `Available Donors: ${areaDonors.length} (${groups.length ? groups.join(', ') : 'none currently'})`,
      `Open Urgent Requests: ${areaRx.length}`,
    ].join('. ');

    docs.push(
      new Document({
        pageContent: content,
        metadata: {
          docId: `area:${area.id}`,
          type: 'area',
          entityId: area.id,
          title: `${area.name}, ${area.city}`,
          areaId: area.id,
          areaName: area.name,
          city: area.city,
          lat: area.lat,
          lng: area.lng,
        },
      })
    );
  }

  for (const guide of loadMedicalKnowledge(knowledgePath)) {
    const chunks = chunkText(guide.content, 500, 75);
    chunks.forEach((chunk, idx) => {
      docs.push(
        new Document({
          pageContent: `[Guideline: ${guide.title} - ${guide.category}] ${chunk}`,
          metadata: {
            docId: `guideline:${guide.id}:${idx}`,
            type: 'guideline',
            entityId: guide.id,
            title: guide.title,
            category: guide.category,
          },
        })
      );
    });
  }

  for (const note of store.customDocs || []) {
    const chunks = chunkText(note.content, 500, 75);
    chunks.forEach((chunk, idx) => {
      docs.push(
        new Document({
          pageContent: `[Knowledge Note: ${note.title}] ${chunk}`,
          metadata: {
            docId: `custom:${note.id}:${idx}`,
            type: 'custom',
            entityId: note.id,
            title: note.title,
            category: note.category || 'Custom Note',
            createdAt: note.createdAt,
          },
        })
      );
    });
  }

  return docs;
}

class PulseRagManager {
  constructor(options = {}) {
    this.vectorPath = options.vectorPath || DEFAULT_VECTOR_PATH;
    this.knowledgePath = options.knowledgePath || KNOWLEDGE_PATH;
    this.embeddings = options.embeddings || new PulseLocalEmbeddings();
    this.vectorStore = null;
  }

  async rebuildIndex(store) {
    const docs = buildKnowledgeDocuments(store, this.knowledgePath);
    const vs = new PulseVectorStore(this.embeddings);
    if (docs.length > 0) {
      await vs.addDocuments(docs);
    }
    this.vectorStore = vs;
    await vs.save(this.vectorPath);
    return this.getStats();
  }

  async ensureIndex(store) {
    if (this.vectorStore) return this.vectorStore;
    if (fs.existsSync(this.vectorPath)) {
      this.vectorStore = await PulseVectorStore.load(this.vectorPath, this.embeddings);
      if (this.vectorStore.memoryVectors.length > 0) {
        return this.vectorStore;
      }
    }
    await this.rebuildIndex(store);
    return this.vectorStore;
  }

  getStats() {
    const vectors = this.vectorStore?.memoryVectors || [];
    const counts = { donor: 0, receiver: 0, area: 0, guideline: 0, custom: 0 };
    for (const item of vectors) {
      const t = item.document.metadata?.type;
      if (t && Object.prototype.hasOwnProperty.call(counts, t)) {
        counts[t] += 1;
      }
    }
    return {
      totalChunks: vectors.length,
      counts,
      dimensions: this.embeddings.dimensions || VECTOR_DIMS,
      indexedAt: this.vectorStore?.indexedAt || null,
    };
  }

  listDocuments(typeFilter = 'all') {
    const vectors = this.vectorStore?.memoryVectors || [];
    return vectors
      .map((v) => ({
        docId: v.document.metadata?.docId,
        type: v.document.metadata?.type,
        title: v.document.metadata?.title,
        areaName: v.document.metadata?.areaName || null,
        city: v.document.metadata?.city || null,
        content: v.document.pageContent,
        metadata: v.document.metadata,
      }))
      .filter((d) => typeFilter === 'all' || d.type === typeFilter);
  }

  /**
   * Hybrid RAG retrieval: combines cosine similarity from the LangChain VectorStore
   * with optional geographic proximity and compatibility/urgency boosts.
   */
  async retrieve({
    store,
    question,
    origin = null,
    radiusKm = null,
    topK = 8,
    types = null,
    focusReceiverId = null,
  }) {
    await this.ensureIndex(store);

    const filterFn =
      Array.isArray(types) && types.length > 0
        ? (doc) => types.includes(doc.metadata?.type)
        : undefined;

    const rawTop = await this.vectorStore.similaritySearchWithScore(
      question || 'urgent blood receivers and available compatible donors',
      Math.max(20, topK * 3),
      filterFn
    );

    const focusRx = focusReceiverId
      ? (store.receivers || []).find((r) => r.id === focusReceiverId)
      : null;

    const reranked = rawTop.map(([doc, sim]) => {
      const m = doc.metadata || {};
      let distanceKm = null;
      if (origin && Number.isFinite(m.lat) && Number.isFinite(m.lng)) {
        distanceKm = haversineDistanceKm(origin.lat, origin.lng, m.lat, m.lng);
      }

      let hybridScore = sim;

      // Boost documents directly inside active radius
      if (distanceKm !== null) {
        if (radiusKm && radiusKm > 0 && distanceKm <= radiusKm) {
          hybridScore += 0.25 * (1 - distanceKm / Math.max(radiusKm, 1));
        } else if (distanceKm <= 25) {
          hybridScore += 0.15;
        }
      }

      // Boost focused urgent receiver and its compatible available donors
      if (focusRx) {
        if (m.type === 'receiver' && m.entityId === focusRx.id) {
          hybridScore += 1.0;
        }
        if (m.type === 'donor' && m.available && isCompatibleDonor(m.bloodGroup, focusRx.bloodGroup)) {
          hybridScore += 0.55;
        }
      }

      if (m.type === 'receiver' && m.urgency === 'CRITICAL' && m.status !== 'FULFILLED') {
        hybridScore += 0.2;
      }

      return {
        doc,
        similarity: Math.round(sim * 1000) / 1000,
        hybridScore: Math.round(hybridScore * 1000) / 1000,
        distanceKm,
      };
    });

    reranked.sort((a, b) => b.hybridScore - a.hybridScore);

    // Ensure at least 1 guideline chunk is included when asking medical/compatibility questions
    const selected = reranked.slice(0, topK);
    if (!selected.some((item) => item.doc.metadata?.type === 'guideline')) {
      const bestGuide = reranked.find((item) => item.doc.metadata?.type === 'guideline');
      if (bestGuide) {
        selected.pop();
        selected.push(bestGuide);
      }
    }

    return selected;
  }

  async queryRag({
    store,
    question,
    origin = null,
    areaLabel = 'All Areas',
    radiusKm = null,
    topK = 8,
    types = null,
    focusReceiverId = null,
    env = process.env,
    modelOverride = null,
  }) {
    const cleanQuestion =
      (question && question.trim()) ||
      'Rank open urgent receivers in this area and match the closest compatible available blood donors.';

    const retrieved = await this.retrieve({
      store,
      question: cleanQuestion,
      origin,
      radiusKm,
      topK,
      types,
      focusReceiverId,
    });

    const contextBlock = retrieved
      .map((item, idx) => {
        const m = item.doc.metadata || {};
        const distInfo = item.distanceKm !== null ? ` | Distance: ${item.distanceKm} km` : '';
        return `[Source ${idx + 1} | ${m.docId || m.type} | score=${item.hybridScore}${distInfo}]\n${item.doc.pageContent}`;
      })
      .join('\n\n');

    const sources = retrieved.map((item, idx) => ({
      citation: `Source ${idx + 1}`,
      docId: item.doc.metadata?.docId,
      type: item.doc.metadata?.type,
      title: item.doc.metadata?.title || 'Document',
      similarity: item.similarity,
      hybridScore: item.hybridScore,
      distanceKm: item.distanceKm,
      snippet: item.doc.pageContent,
    }));

    const config = getAIConfig(env);

    const buildFallbackAnswer = () => {
      if (sources.length === 0) {
        return 'No matching documents were found in the RAG vector store.';
      }
      return [
        `RAG Grounded Answer (Area: ${areaLabel}${radiusKm ? `, ${radiusKm} km radius` : ''}):`,
        `Query: "${cleanQuestion}"`,
        '',
        'Top Retrieved Evidence from Vector Store:',
        ...sources.map(
          (s) =>
            `• [${s.citation} • ${(s.type || 'doc').toUpperCase()} • sim=${s.similarity}${
              s.distanceKm !== null ? ` • ${s.distanceKm} km` : ''
            }] ${s.snippet}`
        ),
      ].join('\n');
    };

    if (!config.configured && !modelOverride) {
      return {
        mode: 'rag-retrieval-only',
        provider: config.provider,
        model: config.model,
        aiConfigured: false,
        notice: config.missingReason,
        answer: buildFallbackAnswer(),
        sources,
        stats: this.getStats(),
      };
    }

    const ragPrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        [
          'You are PulseLink RAG Clinical Coordinator.',
          'Answer the user ONLY using the retrieved vector store context below.',
          'Cite your sources inline like [Source 1], [Source 2] when referencing donors, urgent receivers, hospitals, phone numbers, or medical guidelines.',
          'If the retrieved context does not contain enough information, state what is missing rather than guessing.',
        ].join('\n'),
      ],
      [
        'human',
        [
          'Active Location Context: {areaLabel} (Radius: {radiusLabel})',
          '',
          'Retrieved Knowledge Chunks:',
          '{context}',
          '',
          'Question: {question}',
          '',
          'Provide a clear, actionable answer with inline [Source N] citations.',
        ].join('\n'),
      ],
    ]);

    try {
      const model = modelOverride || createChatModel(config);
      const chain = ragPrompt.pipe(model).pipe(new StringOutputParser());
      const generated = await chain.invoke({
        areaLabel,
        radiusLabel: radiusKm ? `${radiusKm} km` : 'Network-wide',
        context: contextBlock || 'No retrieved chunks.',
        question: cleanQuestion,
      });

      return {
        mode: 'langchain-rag',
        provider: config.provider,
        model: config.model,
        aiConfigured: true,
        notice: null,
        answer: generated.trim(),
        sources,
        stats: this.getStats(),
      };
    } catch (err) {
      return {
        mode: 'rag-retrieval-only',
        provider: config.provider,
        model: config.model,
        aiConfigured: config.configured,
        notice: `RAG LLM call (${config.provider} / ${config.model}) failed: ${err.message}. Showing retrieved vector chunks directly.`,
        answer: buildFallbackAnswer(),
        sources,
        stats: this.getStats(),
      };
    }
  }
}

module.exports = {
  PulseLocalEmbeddings,
  PulseVectorStore,
  PulseRagManager,
  buildKnowledgeDocuments,
  chunkText,
};
