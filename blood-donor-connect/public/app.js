const state = {
  activeSection: 'overview',
  areas: [],
  allNetworkDonors: [],
  allNetworkReceivers: [],
  donors: [],
  receivers: [],
  selectedAreaId: 'indiranagar',
  detectedCoords: null, // { lat, lng, label, accuracy, nearestArea }
  radiusKm: 25,
  bloodGroup: 'ALL',
  urgency: 'ALL',
  includeFulfilled: false,
  availableOnly: true,
  search: '',
  matchedReceiver: null,
  aiStatus: null,
};

const els = {
  navTabs: document.querySelectorAll('.nav-tab'),
  sectionPanels: document.querySelectorAll('[data-section-panel]'),
  navBadgeAreas: document.getElementById('nav-badge-areas'),
  navBadgeDonors: document.getElementById('nav-badge-donors'),
  navBadgeReceivers: document.getElementById('nav-badge-receivers'),
  navBadgeAi: document.getElementById('nav-badge-ai'),
  headerLocationText: document.getElementById('header-location-text'),
  selectArea: document.getElementById('select-area'),
  selectRadius: document.getElementById('select-radius'),
  selectBloodGroup: document.getElementById('select-blood-group'),
  selectUrgency: document.getElementById('select-urgency'),
  chkIncludeFulfilled: document.getElementById('chk-include-fulfilled'),
  inputSearch: document.getElementById('input-search'),
  chkAvailableOnly: document.getElementById('chk-available-only'),
  locationStatus: document.getElementById('location-status'),
  btnDetectLocation: document.getElementById('btn-detect-location'),
  btnDetectLocationPage: document.getElementById('btn-detect-location-page'),
  btnUseAllAreas: document.getElementById('btn-use-all-areas'),
  gpsDetailReadout: document.getElementById('gps-detail-readout'),
  gpsDistanceBanner: document.getElementById('gps-distance-banner'),
  formLocationSearch: document.getElementById('form-location-search'),
  inputLocationSearch: document.getElementById('input-location-search'),
  locationSearchResults: document.getElementById('location-search-results'),
  areaCoverageGrid: document.getElementById('area-coverage-grid'),
  kpiAvailableDonors: document.getElementById('kpi-available-donors'),
  kpiTotalDonorsSub: document.getElementById('kpi-total-donors-sub'),
  kpiUrgentReceivers: document.getElementById('kpi-urgent-receivers'),
  kpiCriticalSub: document.getElementById('kpi-critical-sub'),
  kpiUnitsNeeded: document.getElementById('kpi-units-needed'),
  kpiAreaName: document.getElementById('kpi-area-name'),
  kpiRadiusSub: document.getElementById('kpi-radius-sub'),
  overviewReceiversPreview: document.getElementById('overview-receivers-preview'),
  overviewDonorsPreview: document.getElementById('overview-donors-preview'),
  matchBanner: document.getElementById('match-banner'),
  matchBannerTitle: document.getElementById('match-banner-title'),
  matchBannerSubtitle: document.getElementById('match-banner-subtitle'),
  btnClearMatch: document.getElementById('btn-clear-match'),
  radarSvg: document.getElementById('area-radar'),
  radarTooltip: document.getElementById('radar-tooltip'),
  receiversList: document.getElementById('receivers-list'),
  donorsList: document.getElementById('donors-list'),
  donorsCountPill: document.getElementById('donors-count-pill'),
  bloodPillBar: document.getElementById('blood-pill-bar'),
  modalDetail: document.getElementById('modal-detail'),
  formDonor: document.getElementById('form-donor'),
  formReceiver: document.getElementById('form-receiver'),
  donorAreaSelect: document.getElementById('donor-area'),
  rxAreaSelect: document.getElementById('rx-area'),
  detailTitle: document.getElementById('detail-title'),
  detailBody: document.getElementById('detail-body'),
  detailFooter: document.getElementById('detail-footer'),
  aiProviderBadge: document.getElementById('ai-provider-badge'),
  formAiConfig: document.getElementById('form-ai-config'),
  aiProviderSelect: document.getElementById('ai-provider-select'),
  aiBaseurlInput: document.getElementById('ai-baseurl-input'),
  aiApikeyInput: document.getElementById('ai-apikey-input'),
  aiKeyStatus: document.getElementById('ai-key-status'),
  aiModelPreset: document.getElementById('ai-model-preset'),
  aiModelInput: document.getElementById('ai-model-input'),
  selectAiReceiver: document.getElementById('select-ai-receiver'),
  inputAiQuestion: document.getElementById('input-ai-question'),
  btnRunTriage: document.getElementById('btn-run-triage'),
  aiNotice: document.getElementById('ai-notice'),
  aiRankingChips: document.getElementById('ai-ranking-chips'),
  aiOutput: document.getElementById('ai-output'),
  ragIndexSummary: document.getElementById('rag-index-summary'),
  ragIndexBreakdown: document.getElementById('rag-index-breakdown'),
  btnRagReindex: document.getElementById('btn-rag-reindex'),
  ragSourcesWrap: document.getElementById('rag-sources-wrap'),
  ragSourcesCount: document.getElementById('rag-sources-count'),
  ragSourcesList: document.getElementById('rag-sources-list'),
  selectKbFilter: document.getElementById('select-kb-filter'),
  formRagDoc: document.getElementById('form-rag-doc'),
  ragKbList: document.getElementById('rag-kb-list'),
  formAnalyze: document.getElementById('form-analyze'),
  analyzerDropzone: document.getElementById('analyzer-dropzone'),
  analyzerFileInput: document.getElementById('analyzer-file-input'),
  analyzerFilePreview: document.getElementById('analyzer-file-preview'),
  analyzerUserNote: document.getElementById('analyzer-user-note'),
  analyzerSaveKb: document.getElementById('analyzer-save-kb'),
  btnAnalyzeUpload: document.getElementById('btn-analyze-upload'),
  analyzerEmpty: document.getElementById('analyzer-empty'),
  analyzerPopulated: document.getElementById('analyzer-populated'),
  analyzerNotice: document.getElementById('analyzer-notice'),
  analyzerModeSub: document.getElementById('analyzer-mode-sub'),
  analyzerReqGrid: document.getElementById('analyzer-req-grid'),
  analyzerConstraints: document.getElementById('analyzer-constraints'),
  analyzerViableCount: document.getElementById('analyzer-viable-count'),
  analyzerViableDonors: document.getElementById('analyzer-viable-donors'),
  analyzerRagMode: document.getElementById('analyzer-rag-mode'),
  analyzerRecommendation: document.getElementById('analyzer-recommendation'),
  analyzerExtractedWrap: document.getElementById('analyzer-extracted-wrap'),
  analyzerSourcesList: document.getElementById('analyzer-sources-list'),
  btnAnalyzerFilterDonors: document.getElementById('btn-analyzer-filter-donors'),
  btnAnalyzerPrefillRx: document.getElementById('btn-analyzer-prefill-rx'),
  toast: document.getElementById('toast'),
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

async function apiJson(url, options = {}) {
  const staticFallback = window.PulseLinkStaticFallback;
  if (staticFallback && staticFallback.isStaticHost()) {
    return staticFallback.handleRequest(url, options);
  }

  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const raw = await res.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    if (res.status === 404 && staticFallback) {
      return staticFallback.handleRequest(url, options);
    }
    if (res.status === 404) {
      throw new Error(
        `Endpoint ${url} returned 404 (${raw || 'Not Found'}). Restart "node server.js" so the latest backend routes are loaded.`
      );
    }
    throw new Error(raw || `Request failed with status ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function switchSection(sectionId) {
  const valid = ['overview', 'detect', 'donors', 'receivers', 'triage', 'analyzer', 'contribute'];
  const target = valid.includes(sectionId) ? sectionId : 'overview';
  state.activeSection = target;

  els.navTabs.forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.section === target);
  });
  els.sectionPanels.forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.sectionPanel !== target);
  });

  if (window.location.hash !== `#${target}`) {
    history.replaceState(null, '', `#${target}`);
  }
}

function formatDateTime(iso) {
  if (!iso) return 'Not specified';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateOnly(iso) {
  if (!iso) return 'Never / First-time';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function getActiveAreaObject() {
  if (state.detectedCoords) {
    return {
      id: 'gps',
      name: state.detectedCoords.label || 'My GPS Location',
      city: '',
      lat: state.detectedCoords.lat,
      lng: state.detectedCoords.lng,
    };
  }
  if (state.selectedAreaId === 'all') return null;
  return state.areas.find((a) => a.id === state.selectedAreaId) || null;
}

function buildLocationQueryParams(overrideCenter = null) {
  const params = new URLSearchParams();
  if (overrideCenter) {
    params.set('lat', String(overrideCenter.lat));
    params.set('lng', String(overrideCenter.lng));
  } else if (state.detectedCoords) {
    params.set('lat', String(state.detectedCoords.lat));
    params.set('lng', String(state.detectedCoords.lng));
  } else if (state.selectedAreaId && state.selectedAreaId !== 'all') {
    params.set('areaId', state.selectedAreaId);
  }
  if (state.radiusKm > 0) {
    params.set('radiusKm', String(state.radiusKm));
  }
  if (state.search.trim()) {
    params.set('q', state.search.trim());
  }
  return params;
}

function syncAreaSelectOptions() {
  const detectedOpt = state.detectedCoords
    ? `<option value="__detected__">Detected: ${escapeHtml(state.detectedCoords.label)}</option>`
    : '';

  const filterOptions = [
    detectedOpt,
    '<option value="all">All Areas (Network-wide)</option>',
    ...state.areas.map(
      (a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}, ${escapeHtml(a.city)} (${escapeHtml(a.pincode)})</option>`
    ),
  ];
  els.selectArea.innerHTML = filterOptions.join('');
  els.selectArea.value = state.detectedCoords ? '__detected__' : state.selectedAreaId;

  const modalOptions = [
    state.detectedCoords
      ? `<option value="__detected__">My Detected Area: ${escapeHtml(state.detectedCoords.label)}</option>`
      : '',
    ...state.areas.map(
      (a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}, ${escapeHtml(a.city)}</option>`
    ),
  ];
  els.donorAreaSelect.innerHTML = modalOptions.join('');
  els.rxAreaSelect.innerHTML = modalOptions.join('');

  if (state.detectedCoords) {
    els.donorAreaSelect.value = '__detected__';
    els.rxAreaSelect.value = '__detected__';
  } else {
    const defaultArea = state.selectedAreaId !== 'all' ? state.selectedAreaId : state.areas[0]?.id || '';
    els.donorAreaSelect.value = defaultArea;
    els.rxAreaSelect.value = defaultArea;
  }
}

async function loadAreas() {
  const data = await apiJson('/api/areas');
  state.areas = data.areas;
  els.navBadgeAreas.textContent = String(state.areas.length);
  syncAreaSelectOptions();
}

async function refreshBoard() {
  const donorCenter = state.matchedReceiver
    ? { lat: state.matchedReceiver.lat, lng: state.matchedReceiver.lng }
    : null;
  const donorParams = buildLocationQueryParams(donorCenter);

  if (state.matchedReceiver) {
    donorParams.set('compatibleWith', state.matchedReceiver.bloodGroup);
    donorParams.set('availableOnly', 'true');
  } else {
    if (state.bloodGroup !== 'ALL') donorParams.set('bloodGroup', state.bloodGroup);
    if (state.availableOnly) donorParams.set('availableOnly', 'true');
  }

  const rxParams = buildLocationQueryParams();
  if (state.bloodGroup !== 'ALL') rxParams.set('bloodGroup', state.bloodGroup);
  if (state.urgency !== 'ALL') rxParams.set('urgency', state.urgency);
  if (state.includeFulfilled) rxParams.set('includeFulfilled', 'true');

  const [donorRes, rxRes, netDonorsRes, netRxRes] = await Promise.all([
    apiJson(`/api/donors?${donorParams.toString()}`),
    apiJson(`/api/receivers?${rxParams.toString()}`),
    apiJson('/api/donors'),
    apiJson('/api/receivers'),
  ]);

  state.donors = donorRes.donors;
  state.receivers = rxRes.receivers;
  state.allNetworkDonors = netDonorsRes.donors;
  state.allNetworkReceivers = netRxRes.receivers;

  renderHeaderAndKPIs();
  renderMatchBanner();
  renderRadar();
  renderOverviewPreviews();
  renderAreaCoverageGrid();
  renderReceivers();
  renderDonors();
  syncAITargetReceivers();
  syncBloodPills();
}

function renderHeaderAndKPIs() {
  const availableCount = state.donors.filter((d) => d.available).length;
  const openReceivers = state.receivers.filter((r) => r.status !== 'FULFILLED');
  const criticalCount = openReceivers.filter((r) => r.urgency === 'CRITICAL').length;
  const unitsNeeded = openReceivers.reduce(
    (sum, r) => sum + Math.max(0, r.unitsNeeded - (r.unitsFulfilled || 0)),
    0
  );

  els.kpiAvailableDonors.textContent = String(availableCount);
  els.kpiTotalDonorsSub.textContent = `${state.donors.length} matching donors in range`;
  els.kpiUrgentReceivers.textContent = String(openReceivers.length);
  els.kpiCriticalSub.textContent = `${criticalCount} critical priority`;
  els.kpiUnitsNeeded.textContent = String(unitsNeeded);

  els.navBadgeDonors.textContent = String(availableCount);
  els.navBadgeReceivers.textContent = String(openReceivers.length);

  const activeArea = getActiveAreaObject();
  const label = state.detectedCoords
    ? `GPS: ${state.detectedCoords.label}`
    : activeArea
    ? `${activeArea.name}, ${activeArea.city}`
    : 'All Areas (Network-wide)';

  els.headerLocationText.textContent = label;
  els.locationStatus.textContent = label;
  els.kpiAreaName.textContent = activeArea ? activeArea.name : 'All Areas';
  els.kpiRadiusSub.textContent =
    state.radiusKm > 0 && activeArea ? `${state.radiusKm} km detection radius` : 'Network-wide view';

  if (state.detectedCoords) {
    els.gpsDetailReadout.textContent = `Live GPS Active: ${state.detectedCoords.lat.toFixed(4)}, ${state.detectedCoords.lng.toFixed(4)} (${state.detectedCoords.label})`;
  } else if (activeArea) {
    els.gpsDetailReadout.textContent = `Manual Area Hub: ${activeArea.name}, ${activeArea.city} (${activeArea.lat.toFixed(4)}, ${activeArea.lng.toFixed(4)})`;
  } else {
    els.gpsDetailReadout.textContent = 'Scanning all registered areas across the network.';
  }
}

function renderMatchBanner() {
  if (!state.matchedReceiver) {
    els.matchBanner.classList.add('hidden');
    return;
  }
  const rx = state.matchedReceiver;
  els.matchBanner.classList.remove('hidden');
  els.matchBannerTitle.textContent = `Compatible Donors for ${rx.patientName} (Needs ${rx.bloodGroup})`;
  els.matchBannerSubtitle.textContent = `Showing available red-cell compatible donors (${rx.compatibleGroups.join(', ')}) sorted by distance from ${rx.hospital}.`;
}

function renderRadar() {
  const svg = els.radarSvg;
  const W = 420;
  const H = 260;
  const cx = W / 2;
  const cy = H / 2;
  const maxR = 108;

  const activeArea = getActiveAreaObject();
  const centerLat = state.matchedReceiver
    ? state.matchedReceiver.lat
    : activeArea
    ? activeArea.lat
    : 12.9716;
  const centerLng = state.matchedReceiver
    ? state.matchedReceiver.lng
    : activeArea
    ? activeArea.lng
    : 77.5946;

  const maxDonorDist = Math.max(
    0,
    ...state.donors.map((d) => (Number.isFinite(d.distanceKm) ? d.distanceKm : 0)),
    ...state.receivers.map((r) => (Number.isFinite(r.distanceKm) ? r.distanceKm : 0))
  );
  const displayRadiusKm =
    state.radiusKm > 0 ? state.radiusKm : Math.max(35, Math.ceil(maxDonorDist / 25) * 25 || 35);

  const project = (lat, lng) => {
    const dyKm = (lat - centerLat) * 111;
    const dxKm = (lng - centerLng) * 111 * Math.cos((centerLat * Math.PI) / 180);
    const scale = maxR / displayRadiusKm;
    let x = cx + dxKm * scale;
    let y = cy - dyKm * scale;

    const distPx = Math.hypot(x - cx, y - cy);
    if (distPx > maxR + 10) {
      const ratio = (maxR + 10) / distPx;
      x = cx + (x - cx) * ratio;
      y = cy + (y - cy) * ratio;
    }
    return { x, y };
  };

  let markup = `
    <circle cx="${cx}" cy="${cy}" r="${maxR}" fill="rgba(220,38,38,0.03)" stroke="#cbd5e1" stroke-dasharray="4 4" />
    <circle cx="${cx}" cy="${cy}" r="${Math.round(maxR * 0.66)}" fill="none" stroke="#e2e8f0" />
    <circle cx="${cx}" cy="${cy}" r="${Math.round(maxR * 0.33)}" fill="none" stroke="#e2e8f0" />
    <line x1="${cx - maxR}" y1="${cy}" x2="${cx + maxR}" y2="${cy}" stroke="#f1f5f9" />
    <line x1="${cx}" y1="${cy - maxR}" x2="${cx}" y2="${cy + maxR}" stroke="#f1f5f9" />
    <circle cx="${cx}" cy="${cy}" r="5" fill="#0f172a" />
    <text x="${cx}" y="${cy - 10}" text-anchor="middle" font-size="10" font-weight="700" fill="#334155">${escapeHtml(
      state.matchedReceiver ? state.matchedReceiver.areaName : activeArea ? activeArea.name : 'Center'
    )}</text>
    <text x="${cx + maxR - 4}" y="${cy - 4}" text-anchor="end" font-size="9" fill="#64748b">${displayRadiusKm} km</text>
  `;

  state.donors.forEach((d) => {
    const { x, y } = project(d.lat, d.lng);
    const fill = d.available ? '#059669' : '#94a3b8';
    markup += `
      <g class="radar-pin" data-kind="donor" data-id="${escapeHtml(d.id)}" data-label="${escapeHtml(
      `${d.name} (${d.bloodGroup}) • ${d.areaName}${d.distanceKm !== null ? ` • ${d.distanceKm} km` : ''}`
    )}" style="cursor:pointer">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7.5" fill="${fill}" stroke="#fff" stroke-width="2" />
        <text x="${x.toFixed(1)}" y="${(y + 16).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#0f172a">${escapeHtml(
      d.bloodGroup
    )}</text>
      </g>
    `;
  });

  state.receivers
    .filter((r) => r.status !== 'FULFILLED')
    .forEach((r) => {
      const { x, y } = project(r.lat, r.lng);
      const pts = `${x.toFixed(1)},${(y - 9).toFixed(1)} ${(x + 8).toFixed(1)},${(y + 6).toFixed(1)} ${(x - 8).toFixed(1)},${(y + 6).toFixed(1)}`;
      markup += `
        <g class="radar-pin" data-kind="receiver" data-id="${escapeHtml(r.id)}" data-label="${escapeHtml(
        `URGENT: ${r.patientName} needs ${r.bloodGroup} • ${r.hospital}`
      )}" style="cursor:pointer">
          <polygon points="${pts}" fill="#dc2626" stroke="#fff" stroke-width="1.8" />
          <text x="${x.toFixed(1)}" y="${(y - 12).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="800" fill="#b91c1c">${escapeHtml(
        r.bloodGroup
      )}</text>
        </g>
      `;
    });

  svg.innerHTML = markup;
}

function buildReceiverCardMarkup(r) {
  const remaining = Math.max(0, r.unitsNeeded - (r.unitsFulfilled || 0));
  const pct = Math.min(100, Math.round(((r.unitsFulfilled || 0) / Math.max(1, r.unitsNeeded || 1)) * 100));
  const urgClass =
    r.urgency === 'CRITICAL'
      ? 'urgent-critical'
      : r.urgency === 'HIGH'
      ? 'urgent-high'
      : 'urgent-moderate';
  const pillClass =
    r.urgency === 'CRITICAL'
      ? 'pill-critical'
      : r.urgency === 'HIGH'
      ? 'pill-high'
      : 'pill-moderate';

  return `
    <article class="entity-card ${urgClass}">
      <div class="entity-top">
        <div>
          <div class="entity-title-row">
            <h3 class="entity-name">${escapeHtml(r.patientName)}</h3>
            <span class="pill ${pillClass}">${escapeHtml(r.urgency)}</span>
            ${r.status === 'FULFILLED' ? '<span class="pill pill-available">FULFILLED</span>' : ''}
          </div>
          <div class="muted-small">${escapeHtml(r.hospital)}</div>
        </div>
        <span class="blood-badge">${escapeHtml(r.bloodGroup)}</span>
      </div>

      <div class="meta-grid">
        <div class="meta-item">Area: <strong>${escapeHtml(r.areaName)}, ${escapeHtml(r.city)}</strong></div>
        <div class="meta-item">Distance: <strong>${r.distanceKm !== null ? `${r.distanceKm} km away` : 'Any'}</strong></div>
        <div class="meta-item">Needed By: <strong>${escapeHtml(formatDateTime(r.neededBy))}</strong></div>
        <div class="meta-item">Contact: <strong>${escapeHtml(r.contactPhone)}</strong></div>
      </div>

      <div class="units-bar-wrap">
        <div class="units-bar-label">
          <span>${remaining} unit${remaining === 1 ? '' : 's'} still needed (${r.unitsFulfilled || 0}/${r.unitsNeeded} arranged)</span>
          <span>${pct}%</span>
        </div>
        <div class="units-track"><div class="units-fill" style="width:${pct}%"></div></div>
      </div>

      ${r.medicalNote ? `<div class="note-box">${escapeHtml(r.medicalNote)}</div>` : ''}

      <div class="card-actions">
        <span class="compat-chip">${r.compatibleAvailableCount} compatible donor${r.compatibleAvailableCount === 1 ? '' : 's'} nearby</span>
        <div class="card-actions-group">
          <button class="btn btn-sm btn-primary" type="button" data-action="match-receiver" data-id="${escapeHtml(r.id)}">Match Donors</button>
          <button class="btn btn-sm btn-outline" type="button" data-action="ai-explain-receiver" data-id="${escapeHtml(r.id)}">AI Explain</button>
          <button class="btn btn-sm btn-outline" type="button" data-action="view-receiver" data-id="${escapeHtml(r.id)}">Details</button>
        </div>
      </div>
    </article>
  `;
}

function buildDonorCardMarkup(d) {
  return `
    <article class="entity-card ${d.available ? 'donor-available' : 'donor-unavailable'}">
      <div class="entity-top">
        <div>
          <div class="entity-title-row">
            <h3 class="entity-name">${escapeHtml(d.name)}</h3>
            <span class="pill ${d.available ? 'pill-available' : 'pill-busy'}">${
    d.available ? 'Available Now' : 'Unavailable'
  }</span>
            ${d.verified ? '<span class="pill pill-verified">Verified</span>' : ''}
          </div>
          <div class="muted-small">${escapeHtml(d.areaName)}, ${escapeHtml(d.city)} • Pincode ${escapeHtml(d.pincode)}</div>
        </div>
        <span class="blood-badge">${escapeHtml(d.bloodGroup)}</span>
      </div>

      <div class="meta-grid">
        <div class="meta-item">Distance: <strong>${d.distanceKm !== null ? `${d.distanceKm} km away` : 'Area matched'}</strong></div>
        <div class="meta-item">Phone: <strong>${escapeHtml(d.phone)}</strong></div>
        <div class="meta-item">Last Donated: <strong>${escapeHtml(formatDateOnly(d.lastDonated))}</strong></div>
        <div class="meta-item">Donations: <strong>${d.totalDonations} completed (${d.cooldownEligible ? 'Eligible' : 'Cooldown'})</strong></div>
      </div>

      <div class="note-box">
        <strong>Hours:</strong> ${escapeHtml(d.preferredHours)}${d.notes ? ` — ${escapeHtml(d.notes)}` : ''}
      </div>

      <div class="card-actions">
        <div class="card-actions-group">
          <button class="btn btn-sm btn-outline" type="button" data-action="copy-phone" data-phone="${escapeHtml(d.phone)}">Copy Phone</button>
          <button class="btn btn-sm btn-outline" type="button" data-action="toggle-donor" data-id="${escapeHtml(d.id)}" data-next="${!d.available}">
            ${d.available ? 'Mark Busy' : 'Mark Available'}
          </button>
        </div>
        <button class="btn btn-sm btn-secondary" type="button" data-action="view-donor" data-id="${escapeHtml(d.id)}">Full Details</button>
      </div>
    </article>
  `;
}

function renderOverviewPreviews() {
  const topRx = state.receivers.filter((r) => r.status !== 'FULFILLED').slice(0, 2);
  const topDonors = state.donors.slice(0, 2);

  els.overviewReceiversPreview.innerHTML =
    topRx.length > 0
      ? topRx.map(buildReceiverCardMarkup).join('')
      : '<div class="empty-state">No open urgent receivers in this range.</div>';

  els.overviewDonorsPreview.innerHTML =
    topDonors.length > 0
      ? topDonors.map(buildDonorCardMarkup).join('')
      : '<div class="empty-state">No donors found in current filter.</div>';
}

function renderAreaCoverageGrid() {
  els.areaCoverageGrid.innerHTML = state.areas
    .map((area) => {
      const areaDonors = state.allNetworkDonors.filter((d) => d.areaId === area.id && d.available);
      const areaRx = state.allNetworkReceivers.filter(
        (r) => r.areaId === area.id && r.status !== 'FULFILLED'
      );
      const groups = [...new Set(areaDonors.map((d) => d.bloodGroup))];
      const isActive = !state.detectedCoords && state.selectedAreaId === area.id;

      return `
        <article class="area-card ${isActive ? 'active-hub' : ''}" data-select-hub="${escapeHtml(area.id)}">
          <div class="area-card-title">
            <h4>${escapeHtml(area.name)}</h4>
            <span class="count-pill">${escapeHtml(area.pincode)}</span>
          </div>
          <div class="muted-small">${escapeHtml(area.city)}</div>
          <div class="meta-grid">
            <div class="meta-item"><strong class="text-emerald">${areaDonors.length}</strong> donors ready</div>
            <div class="meta-item"><strong class="text-crimson">${areaRx.length}</strong> urgent cases</div>
          </div>
          <div class="area-groups">
            ${
              groups.length > 0
                ? groups.map((g) => `<span class="mini-blood">${escapeHtml(g)}</span>`).join('')
                : '<span class="muted-small">No active donors</span>'
            }
          </div>
        </article>
      `;
    })
    .join('');
}

function renderReceivers() {
  if (state.receivers.length === 0) {
    els.receiversList.innerHTML = `
      <div class="empty-state">
        <strong>No urgent requests match this filter.</strong>
        <p>Try expanding the detection radius or switching to "All Areas".</p>
      </div>`;
    return;
  }

  els.receiversList.innerHTML = state.receivers.map(buildReceiverCardMarkup).join('');
}

function renderDonors() {
  els.donorsCountPill.textContent = `${state.donors.length} donor${state.donors.length === 1 ? '' : 's'}`;

  if (state.donors.length === 0) {
    els.donorsList.innerHTML = `
      <div class="empty-state">
        <strong>No matching blood donors found in this radius.</strong>
        <p>Increase the detection radius, uncheck "Available donors only", or register a new donor.</p>
      </div>`;
    return;
  }

  els.donorsList.innerHTML = state.donors.map(buildDonorCardMarkup).join('');
}

function syncBloodPills() {
  els.bloodPillBar.querySelectorAll('[data-blood-pill]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.bloodPill === state.bloodGroup);
  });
}

function syncAITargetReceivers() {
  const prev = els.selectAiReceiver.value;
  const open = state.allNetworkReceivers.filter((r) => r.status !== 'FULFILLED');
  els.selectAiReceiver.innerHTML = [
    '<option value="">All Open Urgent Receivers in Active Area</option>',
    ...open.map(
      (r) =>
        `<option value="${escapeHtml(r.id)}">${escapeHtml(r.patientName)} — ${escapeHtml(r.bloodGroup)} (${escapeHtml(r.urgency)}, ${escapeHtml(r.areaName)})</option>`
    ),
  ].join('');
  if ([...els.selectAiReceiver.options].some((o) => o.value === prev)) {
    els.selectAiReceiver.value = prev;
  }
}

function openDonorDetail(donorId) {
  const d =
    state.donors.find((item) => item.id === donorId) ||
    state.allNetworkDonors.find((item) => item.id === donorId);
  if (!d) return;

  els.detailTitle.textContent = `Donor Profile — ${d.name}`;
  els.detailBody.innerHTML = `
    <div class="detail-row"><span>Blood Group</span><strong>${escapeHtml(d.bloodGroup)}</strong></div>
    <div class="detail-row"><span>Availability</span><strong>${d.available ? 'Available for Donation' : 'Currently Unavailable'}</strong></div>
    <div class="detail-row"><span>Area &amp; City</span><strong>${escapeHtml(d.areaName)}, ${escapeHtml(d.city)} (${escapeHtml(d.pincode)})</strong></div>
    <div class="detail-row"><span>Distance</span><strong>${d.distanceKm !== null && d.distanceKm !== undefined ? `${d.distanceKm} km from active center` : 'Network match'}</strong></div>
    <div class="detail-row"><span>Phone</span><strong>${escapeHtml(d.phone)}</strong></div>
    <div class="detail-row"><span>Age</span><strong>${escapeHtml(d.age)} yrs</strong></div>
    <div class="detail-row"><span>Last Donated</span><strong>${escapeHtml(formatDateOnly(d.lastDonated))} (${d.cooldownEligible ? '56-day cooldown complete' : 'In cooldown window'})</strong></div>
    <div class="detail-row"><span>Total Donations</span><strong>${escapeHtml(d.totalDonations)}</strong></div>
    <div class="detail-row"><span>Preferred Contact Hours</span><strong>${escapeHtml(d.preferredHours)}</strong></div>
    ${d.notes ? `<div class="note-box">${escapeHtml(d.notes)}</div>` : ''}
  `;
  els.detailFooter.innerHTML = `
    <button type="button" class="btn btn-outline" data-close-modal="modal-detail">Close</button>
    <a class="btn btn-primary" href="tel:${escapeHtml(d.phone)}">Call Donor</a>
  `;
  els.modalDetail.showModal();
}

function openReceiverDetail(receiverId) {
  const r =
    state.receivers.find((item) => item.id === receiverId) ||
    state.allNetworkReceivers.find((item) => item.id === receiverId);
  if (!r) return;

  els.detailTitle.textContent = `Urgent Request — ${r.patientName}`;
  els.detailBody.innerHTML = `
    <div class="detail-row"><span>Required Blood Group</span><strong>${escapeHtml(r.bloodGroup)}</strong></div>
    <div class="detail-row"><span>Compatible Donor Groups</span><strong>${escapeHtml((r.compatibleGroups || []).join(', '))}</strong></div>
    <div class="detail-row"><span>Urgency</span><strong>${escapeHtml(r.urgency)}</strong></div>
    <div class="detail-row"><span>Hospital</span><strong>${escapeHtml(r.hospital)}</strong></div>
    <div class="detail-row"><span>Area</span><strong>${escapeHtml(r.areaName)}, ${escapeHtml(r.city)} (${escapeHtml(r.pincode)})</strong></div>
    <div class="detail-row"><span>Units Progress</span><strong>${r.unitsFulfilled || 0} / ${r.unitsNeeded} fulfilled</strong></div>
    <div class="detail-row"><span>Needed By</span><strong>${escapeHtml(formatDateTime(r.neededBy))}</strong></div>
    <div class="detail-row"><span>Attendant Contact</span><strong>${escapeHtml(r.contactName)} • ${escapeHtml(r.contactPhone)}</strong></div>
    ${r.medicalNote ? `<div class="note-box">${escapeHtml(r.medicalNote)}</div>` : ''}
  `;
  els.detailFooter.innerHTML = `
    <button type="button" class="btn btn-outline" data-close-modal="modal-detail">Close</button>
    <button type="button" class="btn btn-secondary" id="detail-add-unit">Log +1 Unit Fulfilled</button>
    <button type="button" class="btn btn-primary" id="detail-mark-fulfilled">Mark Fulfilled</button>
  `;

  document.getElementById('detail-add-unit').onclick = async () => {
    try {
      await apiJson(`/api/receivers/${encodeURIComponent(r.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ unitsFulfilled: (r.unitsFulfilled || 0) + 1 }),
      });
      els.modalDetail.close();
      showToast('Updated fulfilled units count');
      await Promise.all([refreshBoard(), loadRagStatus(), loadRagDocuments()]);
    } catch (err) {
      showToast(err.message);
    }
  };

  document.getElementById('detail-mark-fulfilled').onclick = async () => {
    try {
      await apiJson(`/api/receivers/${encodeURIComponent(r.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'FULFILLED' }),
      });
      if (state.matchedReceiver?.id === r.id) state.matchedReceiver = null;
      els.modalDetail.close();
      showToast('Request marked as fulfilled');
      await Promise.all([refreshBoard(), loadRagStatus(), loadRagDocuments()]);
    } catch (err) {
      showToast(err.message);
    }
  };

  els.modalDetail.showModal();
}

function getBrowserPosition(options) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

async function applyResolvedLocation({ lat, lng, name, city, pincode, isExactHub, nearestHub, source }) {
  const displayLabel = city && name && !name.toLowerCase().includes(city.toLowerCase())
    ? `${name}, ${city}`
    : name || city || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;

  state.detectedCoords = {
    lat,
    lng,
    name: name || displayLabel,
    city: city || '',
    pincode: pincode || '',
    label: displayLabel,
    nearestArea: nearestHub || null,
    source: source || 'gps',
  };

  if (isExactHub && nearestHub) {
    state.selectedAreaId = nearestHub.id;
    state.radiusKm = 25;
    els.selectRadius.value = '25';
    els.gpsDistanceBanner.classList.add('hidden');
  } else {
    state.selectedAreaId = '__detected__';
    if (nearestHub && nearestHub.distanceKm > 50) {
      state.radiusKm = 0;
      els.selectRadius.value = '0';
      els.gpsDistanceBanner.textContent = `Detected location: ${displayLabel}. Nearest existing donor hub (${nearestHub.name}, ${nearestHub.city}) is ${nearestHub.distanceKm} km away — radius expanded to "All Areas" so you still see available donors, and you can register local donors in ${displayLabel} via "Register & Request".`;
      els.gpsDistanceBanner.classList.remove('hidden');
    } else {
      els.gpsDistanceBanner.classList.add('hidden');
    }
  }

  syncAreaSelectOptions();
  await refreshBoard();
}

async function detectUserLocation({ auto = false } = {}) {
  els.btnDetectLocation.disabled = true;
  els.btnDetectLocation.textContent = 'Detecting...';
  if (!auto) els.headerLocationText.textContent = 'Detecting location...';

  try {
    let lat = null;
    let lng = null;
    let source = 'gps';

    if (navigator.geolocation) {
      try {
        const pos = await getBrowserPosition({
          enableHighAccuracy: true,
          timeout: 7000,
          maximumAge: 60000,
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } catch {
        try {
          const posLow = await getBrowserPosition({
            enableHighAccuracy: false,
            timeout: 5000,
            maximumAge: 180000,
          });
          lat = posLow.coords.latitude;
          lng = posLow.coords.longitude;
        } catch {
          // Will try IP fallback below
        }
      }
    }

    if (lat !== null && lng !== null) {
      const res = await apiJson(`/api/areas?lat=${lat}&lng=${lng}`);
      const loc = res.resolvedLocation || {};
      await applyResolvedLocation({
        lat,
        lng,
        name: loc.name || res.detectedArea?.name || `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
        city: loc.city || res.detectedArea?.city || '',
        pincode: loc.pincode || res.detectedArea?.pincode || '',
        isExactHub: Boolean(loc.isExactHub),
        nearestHub: loc.nearestHub || res.detectedArea || null,
        source,
      });
      if (!auto) showToast(`Location detected: ${state.detectedCoords.label}`);
      return;
    }

    // Fallback: IP-based approximate location lookup
    const ipRes = await apiJson('/api/location/ip');
    if (ipRes.ok && ipRes.location) {
      await applyResolvedLocation({
        ...ipRes.location,
        source: 'ip',
      });
      if (!auto) showToast(`Approximate IP location: ${state.detectedCoords.label}`);
      return;
    }

    if (!auto) {
      showToast('Could not detect GPS/IP automatically. Search your city or pick an area hub.');
    }
    renderHeaderAndKPIs();
  } catch (err) {
    if (!auto) showToast(err.message);
  } finally {
    els.btnDetectLocation.disabled = false;
    els.btnDetectLocation.textContent = 'Re-Detect GPS';
  }
}

async function loadAIStatus() {
  try {
    const status = await apiJson('/api/ai/status');
    state.aiStatus = status;
    els.aiProviderBadge.textContent = `LangChain • ${status.provider} (${status.model})${
      status.configured ? ' • Ready' : ' • Key Needed'
    }`;
    els.navBadgeAi.textContent = status.configured ? 'Ready' : 'Setup';
    els.aiProviderSelect.value = status.provider;
    els.aiBaseurlInput.value = status.baseURL || '';
    els.aiModelInput.value = status.model || '';
    els.aiKeyStatus.textContent = status.hasKey
      ? `Saved key: ${status.maskedKey}`
      : 'No API key saved yet — paste your OpenRouter key above.';

    const presetOptions = [...els.aiModelPreset.options].map((o) => o.value);
    els.aiModelPreset.value = presetOptions.includes(status.model) ? status.model : 'custom';
    toggleProviderFields();
  } catch {
    els.aiProviderBadge.textContent = 'LangChain • Offline';
  }
}

function toggleProviderFields() {
  const p = els.aiProviderSelect.value;
  const needsKey = p !== 'ollama';
  document.getElementById('field-ai-apikey').classList.toggle('hidden', !needsKey);

  if (p === 'openrouter' && !els.aiBaseurlInput.value) {
    els.aiBaseurlInput.value = 'https://openrouter.ai/api/v1';
  } else if (p === 'ollama' && !els.aiBaseurlInput.value.includes('11434')) {
    els.aiBaseurlInput.value = 'http://127.0.0.1:11434';
  } else if (p === 'huggingface' && !els.aiBaseurlInput.value.includes('huggingface')) {
    els.aiBaseurlInput.value = 'https://router.huggingface.co/v1';
  }
}

async function loadRagStatus() {
  try {
    const rag = await apiJson('/api/rag/status');
    els.ragIndexSummary.textContent = `${rag.totalChunks} chunks indexed (${rag.dimensions}-dim vectors)`;
    const c = rag.counts || {};
    els.ragIndexBreakdown.innerHTML = [
      `<span class="count-pill">Donors: ${c.donor || 0}</span>`,
      `<span class="count-pill">Receivers: ${c.receiver || 0}</span>`,
      `<span class="count-pill">Guidelines: ${c.guideline || 0}</span>`,
      `<span class="count-pill">Areas: ${c.area || 0}</span>`,
      `<span class="count-pill">Custom: ${c.custom || 0}</span>`,
    ].join('');
  } catch {
    els.ragIndexSummary.textContent = 'Vector store unavailable';
  }
}

async function loadRagDocuments(typeFilter = els.selectKbFilter.value) {
  try {
    const res = await apiJson(`/api/rag/documents?type=${encodeURIComponent(typeFilter || 'all')}`);
    const docs = res.documents || [];
    if (docs.length === 0) {
      els.ragKbList.innerHTML = '<div class="empty-state">No chunks match this knowledge filter.</div>';
      return;
    }
    els.ragKbList.innerHTML = docs
      .map(
        (d) => `
        <article class="rag-source-card">
          <div class="rag-source-head">
            <span>${escapeHtml(d.title || d.docId)}</span>
            <span class="pill pill-verified">${escapeHtml(d.type)}</span>
          </div>
          <div class="rag-source-snippet">${escapeHtml(d.content)}</div>
        </article>
      `
      )
      .join('');
  } catch (err) {
    els.ragKbList.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
  }
}

async function runAITriage(focusReceiverId = null, question = '') {
  els.btnRunTriage.disabled = true;
  els.btnRunTriage.textContent = 'Retrieving...';

  try {
    const payload = {
      areaId: state.detectedCoords ? null : state.selectedAreaId,
      lat: state.detectedCoords ? state.detectedCoords.lat : undefined,
      lng: state.detectedCoords ? state.detectedCoords.lng : undefined,
      radiusKm: state.radiusKm,
      focusReceiverId: focusReceiverId || els.selectAiReceiver.value || null,
      question,
      topK: 8,
    };
    const res = await apiJson('/api/rag/query', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (res.notice) {
      els.aiNotice.textContent = res.notice;
      els.aiNotice.classList.remove('hidden');
    } else {
      els.aiNotice.classList.add('hidden');
    }

    const cases = res.triageContext?.rankedCases || [];
    if (cases.length > 0) {
      els.aiRankingChips.innerHTML = cases
        .map(
          (c, i) => `
          <div class="ai-rank-chip">
            <strong>#${i + 1} ${escapeHtml(c.patientName)}</strong>
            <span class="pill ${
              c.urgency === 'CRITICAL' ? 'pill-critical' : c.urgency === 'HIGH' ? 'pill-high' : 'pill-moderate'
            }">${escapeHtml(c.urgency)}</span>
            <span>Needs ${escapeHtml(c.bloodGroupNeeded)} • ${c.totalCompatibleAvailable} compatible donor(s)</span>
          </div>`
        )
        .join('');
      els.aiRankingChips.classList.remove('hidden');
    } else {
      els.aiRankingChips.classList.add('hidden');
    }

    els.aiOutput.textContent = res.answer || res.analysis;
    els.aiOutput.classList.remove('hidden');

    const sources = res.sources || [];
    if (sources.length > 0) {
      els.ragSourcesCount.textContent = `${sources.length} chunks retrieved`;
      els.ragSourcesList.innerHTML = sources
        .map(
          (s) => `
          <article class="rag-source-card">
            <div class="rag-source-head">
              <span>${escapeHtml(s.citation)} • ${escapeHtml(s.title)}</span>
              <span class="pill pill-available">sim ${s.similarity}${
            s.distanceKm !== null ? ` • ${s.distanceKm} km` : ''
          }</span>
            </div>
            <div class="rag-source-snippet">${escapeHtml(s.snippet)}</div>
          </article>
        `
        )
        .join('');
      els.ragSourcesWrap.classList.remove('hidden');
    } else {
      els.ragSourcesWrap.classList.add('hidden');
    }
  } catch (err) {
    showToast(`RAG Query error: ${err.message}`);
  } finally {
    els.btnRunTriage.disabled = false;
    els.btnRunTriage.textContent = 'Ask RAG';
  }
}

function wireEvents() {
  els.navTabs.forEach((tab) => {
    tab.addEventListener('click', () => switchSection(tab.dataset.section));
  });

  document.getElementById('btn-quick-register').addEventListener('click', () => {
    switchSection('contribute');
    document.getElementById('donor-name').focus();
  });

  document.getElementById('btn-quick-request').addEventListener('click', () => {
    switchSection('contribute');
    document.getElementById('rx-patient').focus();
  });

  els.selectArea.addEventListener('change', (e) => {
    if (e.target.value === '__detected__') return;
    state.selectedAreaId = e.target.value;
    state.detectedCoords = null;
    state.matchedReceiver = null;
    els.gpsDistanceBanner.classList.add('hidden');
    syncAreaSelectOptions();
    refreshBoard();
  });

  els.selectRadius.addEventListener('change', (e) => {
    state.radiusKm = Number(e.target.value);
    refreshBoard();
  });

  els.selectBloodGroup.addEventListener('change', (e) => {
    state.bloodGroup = e.target.value;
    state.matchedReceiver = null;
    refreshBoard();
  });

  els.selectUrgency.addEventListener('change', (e) => {
    state.urgency = e.target.value;
    refreshBoard();
  });

  els.chkIncludeFulfilled.addEventListener('change', (e) => {
    state.includeFulfilled = e.target.checked;
    refreshBoard();
  });

  els.chkAvailableOnly.addEventListener('change', (e) => {
    state.availableOnly = e.target.checked;
    refreshBoard();
  });

  let searchTimer;
  els.inputSearch.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      refreshBoard();
    }, 180);
  });

  els.btnDetectLocation.addEventListener('click', () => detectUserLocation({ auto: false }));
  els.btnDetectLocationPage.addEventListener('click', () => detectUserLocation({ auto: false }));

  els.btnUseAllAreas.addEventListener('click', () => {
    state.selectedAreaId = 'all';
    state.detectedCoords = null;
    state.matchedReceiver = null;
    state.radiusKm = 0;
    els.selectRadius.value = '0';
    els.gpsDistanceBanner.classList.add('hidden');
    syncAreaSelectOptions();
    refreshBoard();
  });

  els.formLocationSearch.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = els.inputLocationSearch.value.trim();
    if (!q) return;
    els.locationSearchResults.innerHTML = '<span class="muted-small">Searching locations...</span>';
    els.locationSearchResults.classList.remove('hidden');
    try {
      const res = await apiJson(`/api/location/search?q=${encodeURIComponent(q)}`);
      if (!res.results || res.results.length === 0) {
        els.locationSearchResults.innerHTML = '<span class="muted-small">No matching cities or pincodes found.</span>';
        return;
      }
      els.locationSearchResults.innerHTML = res.results
        .map(
          (item, idx) =>
            `<button type="button" class="location-result-btn" data-pick-loc="${idx}">${escapeHtml(
              item.displayName || `${item.name}, ${item.city}`
            )}</button>`
        )
        .join('');
      els.locationSearchResults._items = res.results;
    } catch (err) {
      els.locationSearchResults.innerHTML = `<span class="muted-small">${escapeHtml(err.message)}</span>`;
    }
  });

  els.locationSearchResults.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-pick-loc]');
    if (!btn) return;
    const item = els.locationSearchResults._items?.[Number(btn.dataset.pickLoc)];
    if (!item) return;

    try {
      if (item.isHub && item.id) {
        state.selectedAreaId = item.id;
        state.detectedCoords = null;
        state.matchedReceiver = null;
        state.radiusKm = 25;
        els.selectRadius.value = '25';
        els.gpsDistanceBanner.classList.add('hidden');
        syncAreaSelectOptions();
        await refreshBoard();
        showToast(`Location set to ${item.name}, ${item.city}`);
      } else {
        const areaRes = await apiJson(`/api/areas?lat=${item.lat}&lng=${item.lng}`);
        state.matchedReceiver = null;
        await applyResolvedLocation({
          lat: item.lat,
          lng: item.lng,
          name: item.name,
          city: item.city,
          pincode: item.pincode,
          isExactHub: Boolean(areaRes.resolvedLocation?.isExactHub),
          nearestHub: areaRes.detectedArea || null,
          source: 'search',
        });
        showToast(`Location set to ${state.detectedCoords.label}`);
      }
      els.locationSearchResults.classList.add('hidden');
    } catch (err) {
      showToast(err.message);
    }
  });

  els.btnClearMatch.addEventListener('click', () => {
    state.matchedReceiver = null;
    refreshBoard();
  });

  els.bloodPillBar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-blood-pill]');
    if (!btn) return;
    state.bloodGroup = btn.dataset.bloodPill;
    els.selectBloodGroup.value = state.bloodGroup;
    state.matchedReceiver = null;
    refreshBoard();
  });

  document.getElementById('btn-donor-use-gps').addEventListener('click', () => {
    if (state.detectedCoords) {
      syncAreaSelectOptions();
      els.donorAreaSelect.value = '__detected__';
      showToast(`Donor area set to ${state.detectedCoords.label}`);
    } else {
      detectUserLocation({ auto: false });
    }
  });

  document.getElementById('btn-rx-use-gps').addEventListener('click', () => {
    if (state.detectedCoords) {
      syncAreaSelectOptions();
      els.rxAreaSelect.value = '__detected__';
      showToast(`Request area set to ${state.detectedCoords.label}`);
    } else {
      detectUserLocation({ auto: false });
    }
  });

  document.addEventListener('click', async (e) => {
    const gotoSection = e.target.closest('[data-goto-section]')?.dataset.gotoSection;
    if (gotoSection) {
      switchSection(gotoSection);
      return;
    }

    const hubCard = e.target.closest('[data-select-hub]');
    if (hubCard) {
      state.selectedAreaId = hubCard.dataset.selectHub;
      state.detectedCoords = null;
      state.matchedReceiver = null;
      state.radiusKm = 25;
      els.selectRadius.value = '25';
      els.gpsDistanceBanner.classList.add('hidden');
      syncAreaSelectOptions();
      await refreshBoard();
      switchSection('donors');
      showToast('Switched active hub');
      return;
    }

    const closeId = e.target.closest('[data-close-modal]')?.dataset.closeModal;
    if (closeId) {
      document.getElementById(closeId)?.close();
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const { action, id, phone, next } = actionEl.dataset;
      if (action === 'match-receiver') {
        state.matchedReceiver =
          state.receivers.find((r) => r.id === id) ||
          state.allNetworkReceivers.find((r) => r.id === id) ||
          null;
        await refreshBoard();
        switchSection('donors');
      } else if (action === 'ai-explain-receiver') {
        const rx =
          state.receivers.find((r) => r.id === id) ||
          state.allNetworkReceivers.find((r) => r.id === id);
        if (rx) {
          els.selectAiReceiver.value = rx.id;
          switchSection('triage');
          await runAITriage(
            id,
            `Explain ABO/Rh donor compatibility and outreach order for ${rx.patientName} (needs ${rx.bloodGroup} at ${rx.hospital}).`
          );
        }
      } else if (action === 'view-receiver') {
        openReceiverDetail(id);
      } else if (action === 'view-donor') {
        openDonorDetail(id);
      } else if (action === 'copy-phone') {
        try {
          await navigator.clipboard.writeText(phone);
          showToast(`Copied ${phone}`);
        } catch {
          showToast(`Phone: ${phone}`);
        }
      } else if (action === 'toggle-donor') {
        try {
          await apiJson(`/api/donors/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ available: next === 'true' }),
          });
          showToast('Donor availability updated');
          await Promise.all([refreshBoard(), loadRagStatus(), loadRagDocuments()]);
        } catch (err) {
          showToast(err.message);
        }
      }
    }

    const pin = e.target.closest('.radar-pin');
    if (pin) {
      const { kind, id } = pin.dataset;
      if (kind === 'donor') openDonorDetail(id);
      if (kind === 'receiver') openReceiverDetail(id);
    }
  });

  els.radarSvg.addEventListener('mouseover', (e) => {
    const pin = e.target.closest('.radar-pin');
    if (!pin) {
      els.radarTooltip.classList.add('hidden');
      return;
    }
    els.radarTooltip.textContent = pin.dataset.label;
    els.radarTooltip.classList.remove('hidden');
  });

  els.radarSvg.addEventListener('mouseleave', () => {
    els.radarTooltip.classList.add('hidden');
  });

  els.aiProviderSelect.addEventListener('change', () => {
    const p = els.aiProviderSelect.value;
    if (p === 'openrouter') {
      els.aiBaseurlInput.value = 'https://openrouter.ai/api/v1';
      els.aiModelInput.value = 'meta-llama/llama-3.3-70b-instruct:free';
    } else if (p === 'ollama') {
      els.aiBaseurlInput.value = 'http://127.0.0.1:11434';
      els.aiModelInput.value = 'llama3.2';
    } else if (p === 'huggingface') {
      els.aiBaseurlInput.value = 'https://router.huggingface.co/v1';
      els.aiModelInput.value = 'meta-llama/Llama-3.1-8B-Instruct';
    } else {
      els.aiBaseurlInput.value = 'https://api.groq.com/openai/v1';
      els.aiModelInput.value = 'llama-3.3-70b-versatile';
    }
    toggleProviderFields();
  });

  els.aiModelPreset.addEventListener('change', () => {
    if (els.aiModelPreset.value !== 'custom') {
      els.aiModelInput.value = els.aiModelPreset.value;
    }
  });

  els.formAiConfig.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      provider: els.aiProviderSelect.value,
      baseURL: els.aiBaseurlInput.value.trim(),
      apiKey: els.aiApikeyInput.value.trim(),
      model: els.aiModelInput.value.trim(),
    };
    try {
      await apiJson('/api/ai/config', { method: 'POST', body: JSON.stringify(payload) });
      els.aiApikeyInput.value = '';
      await loadAIStatus();
      showToast('AI provider & OpenRouter settings saved to .env');
    } catch (err) {
      showToast(`Failed to save AI config: ${err.message}`);
    }
  });

  els.btnRunTriage.addEventListener('click', () => {
    runAITriage(null, els.inputAiQuestion.value);
  });

  els.inputAiQuestion.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runAITriage(null, els.inputAiQuestion.value);
    }
  });

  document.querySelectorAll('[data-ai-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.inputAiQuestion.value = btn.dataset.aiPrompt;
      runAITriage(null, btn.dataset.aiPrompt);
    });
  });

  els.btnRagReindex.addEventListener('click', async () => {
    els.btnRagReindex.disabled = true;
    try {
      await apiJson('/api/rag/reindex', { method: 'POST' });
      await Promise.all([loadRagStatus(), loadRagDocuments()]);
      showToast('RAG vector store re-indexed');
    } catch (err) {
      showToast(err.message);
    } finally {
      els.btnRagReindex.disabled = false;
    }
  });

  els.selectKbFilter.addEventListener('change', () => {
    loadRagDocuments(els.selectKbFilter.value);
  });

  els.formRagDoc.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.formRagDoc);
    try {
      await apiJson('/api/rag/documents', {
        method: 'POST',
        body: JSON.stringify({
          title: fd.get('title'),
          category: fd.get('category'),
          content: fd.get('content'),
        }),
      });
      els.formRagDoc.reset();
      await Promise.all([loadRagStatus(), loadRagDocuments()]);
      showToast('Document chunked and embedded into RAG vector store');
    } catch (err) {
      showToast(err.message);
    }
  });

  // Doc & Image Requirement Analyzer handlers
  let selectedUploadFile = null;
  let lastAnalysisResult = null;

  const setSelectedFile = (file) => {
    selectedUploadFile = file || null;
    if (!file) {
      els.analyzerFilePreview.classList.add('hidden');
      els.analyzerFilePreview.innerHTML = '';
      return;
    }
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
    if (isImg) {
      const reader = new FileReader();
      reader.onload = () => {
        els.analyzerFilePreview.innerHTML = `
          <img src="${escapeHtml(reader.result)}" alt="Uploaded preview" />
          <div>
            <strong>${escapeHtml(file.name)}</strong>
            <div class="muted-small">${escapeHtml(file.type || 'image')} • ${sizeKb} KB</div>
          </div>`;
        els.analyzerFilePreview.classList.remove('hidden');
      };
      reader.readAsDataURL(file);
    } else {
      els.analyzerFilePreview.innerHTML = `
        <div>
          <strong>${escapeHtml(file.name)}</strong>
          <div class="muted-small">${escapeHtml(file.type || 'document')} • ${sizeKb} KB</div>
        </div>`;
      els.analyzerFilePreview.classList.remove('hidden');
    }
  };

  els.analyzerFileInput.addEventListener('change', (e) => {
    setSelectedFile(e.target.files?.[0]);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.analyzerDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.analyzerDropzone.classList.add('dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    els.analyzerDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.analyzerDropzone.classList.remove('dragover');
    });
  });

  els.analyzerDropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) setSelectedFile(file);
  });

  const readFileAsBase64 = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected file'));
      reader.readAsDataURL(file);
    });

  els.formAnalyze.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedUploadFile) {
      showToast('Please select a document or image first.');
      return;
    }
    if (selectedUploadFile.size > 8 * 1024 * 1024) {
      showToast('Please upload a file smaller than 8 MB.');
      return;
    }

    els.btnAnalyzeUpload.disabled = true;
    els.btnAnalyzeUpload.textContent = 'Analyzing & Matching...';

    try {
      const fileBase64 = await readFileAsBase64(selectedUploadFile);
      const res = await apiJson('/api/analyze', {
        method: 'POST',
        body: JSON.stringify({
          fileName: selectedUploadFile.name,
          mimeType: selectedUploadFile.type,
          fileBase64,
          userNote: els.analyzerUserNote.value.trim(),
          saveToKnowledgeBase: els.analyzerSaveKb.checked,
          areaId: state.detectedCoords ? null : state.selectedAreaId,
          lat: state.detectedCoords ? state.detectedCoords.lat : undefined,
          lng: state.detectedCoords ? state.detectedCoords.lng : undefined,
          radiusKm: state.radiusKm,
        }),
      });

      lastAnalysisResult = res;
      els.analyzerEmpty.classList.add('hidden');
      els.analyzerPopulated.classList.remove('hidden');

      if (res.notice) {
        els.analyzerNotice.textContent = res.notice;
        els.analyzerNotice.classList.remove('hidden');
      } else {
        els.analyzerNotice.classList.add('hidden');
      }

      const reqs = res.requirements || {};
      els.analyzerModeSub.textContent = `File: ${res.file.fileName} (${res.file.kind.toUpperCase()}) • Extraction: ${res.extractionMode}${
        res.modelUsed ? ` (${res.modelUsed})` : ''
      }`;

      els.analyzerReqGrid.innerHTML = `
        <div class="meta-item">Intent: <strong>${escapeHtml(reqs.documentIntent || 'N/A')}</strong></div>
        <div class="meta-item">Blood Group Required: <strong class="text-crimson">${escapeHtml(reqs.bloodGroupRequired || 'Not specified')}</strong></div>
        <div class="meta-item">Urgency: <strong>${escapeHtml(reqs.urgency || 'HIGH')}</strong></div>
        <div class="meta-item">Units Needed: <strong>${escapeHtml(reqs.unitsNeeded || 'Not specified')}</strong></div>
        <div class="meta-item">Patient: <strong>${escapeHtml(reqs.patientName || 'Not specified')}</strong></div>
        <div class="meta-item">Hospital: <strong>${escapeHtml(reqs.hospital || 'Not specified')}</strong></div>
        <div class="meta-item">Area / City: <strong>${escapeHtml(reqs.areaOrCity || 'Active area')}</strong></div>
        <div class="meta-item">Contact Phone: <strong>${escapeHtml(reqs.contactPhone || 'Not specified')}</strong></div>
      `;

      const constraints = [
        ...(reqs.keyConstraints || []),
        ...(res.compatibleDonorGroups?.length
          ? [`Compatible Donors: ${res.compatibleDonorGroups.join(', ')}`]
          : []),
      ];
      els.analyzerConstraints.innerHTML = constraints
        .map((c) => `<span class="count-pill">${escapeHtml(c)}</span>`)
        .join('');

      els.analyzerViableCount.textContent = `${res.totalViableDonors} viable donor${
        res.totalViableDonors === 1 ? '' : 's'
      }`;

      els.analyzerViableDonors.innerHTML =
        res.viableDonors && res.viableDonors.length > 0
          ? res.viableDonors
              .map(
                (d) => `
                <article class="entity-card donor-available">
                  <div class="entity-top">
                    <div>
                      <div class="entity-title-row">
                        <h4 class="entity-name">${escapeHtml(d.name)}</h4>
                        <span class="pill pill-available">Score ${d.viabilityScore}</span>
                      </div>
                      <div class="muted-small">${escapeHtml(d.areaName)}, ${escapeHtml(d.city)}</div>
                    </div>
                    <span class="blood-badge">${escapeHtml(d.bloodGroup)}</span>
                  </div>
                  <div class="note-box">${escapeHtml(d.viabilityReason)}</div>
                  <div class="meta-grid">
                    <div class="meta-item">Phone: <strong>${escapeHtml(d.phone)}</strong></div>
                    <div class="meta-item">Hours: <strong>${escapeHtml(d.preferredHours)}</strong></div>
                  </div>
                  <div class="card-actions">
                    <button class="btn btn-sm btn-outline" type="button" data-action="copy-phone" data-phone="${escapeHtml(d.phone)}">Copy Phone</button>
                    <button class="btn btn-sm btn-secondary" type="button" data-action="view-donor" data-id="${escapeHtml(d.id)}">Full Details</button>
                  </div>
                </article>
              `
              )
              .join('')
          : '<div class="empty-state">No compatible available donors found in current criteria.</div>';

      els.analyzerRagMode.textContent = `RAG Mode: ${res.ragMode}`;
      els.analyzerRecommendation.textContent = res.recommendation || '';

      if (res.file.extractedTextPreview) {
        els.analyzerExtractedWrap.textContent = `Extracted Text Preview:\n${res.file.extractedTextPreview}`;
        els.analyzerExtractedWrap.classList.remove('hidden');
      } else {
        els.analyzerExtractedWrap.classList.add('hidden');
      }

      els.analyzerSourcesList.innerHTML = (res.sources || [])
        .map(
          (s) => `
          <article class="rag-source-card">
            <div class="rag-source-head">
              <span>${escapeHtml(s.citation)} • ${escapeHtml(s.title)}</span>
              <span class="pill pill-available">sim ${s.similarity}</span>
            </div>
            <div class="rag-source-snippet">${escapeHtml(s.snippet)}</div>
          </article>`
        )
        .join('');

      if (res.savedToKnowledgeBase) {
        await Promise.all([loadRagStatus(), loadRagDocuments()]);
        showToast('Document analyzed and embedded into RAG Knowledge Base');
      } else {
        showToast('Analysis complete — most viable matches ranked');
      }
    } catch (err) {
      showToast(`Analysis error: ${err.message}`);
    } finally {
      els.btnAnalyzeUpload.disabled = false;
      els.btnAnalyzeUpload.textContent = 'Analyze & Find Viable Matches';
    }
  });

  els.btnAnalyzerFilterDonors.addEventListener('click', async () => {
    const bg = lastAnalysisResult?.requirements?.bloodGroupRequired;
    if (bg) {
      const activeArea = getActiveAreaObject();
      state.bloodGroup = 'ALL';
      els.selectBloodGroup.value = 'ALL';
      state.matchedReceiver = {
        patientName: lastAnalysisResult.requirements.patientName || 'Uploaded Document',
        bloodGroup: bg,
        compatibleGroups: lastAnalysisResult.compatibleDonorGroups || [bg],
        hospital: lastAnalysisResult.requirements.hospital || 'Specified Hospital',
        lat: activeArea?.lat ?? 12.9784,
        lng: activeArea?.lng ?? 77.6408,
        areaName: lastAnalysisResult.requirements.areaOrCity || activeArea?.name || 'Active Area',
      };
      await refreshBoard();
    }
    switchSection('donors');
  });

  els.btnAnalyzerPrefillRx.addEventListener('click', () => {
    const r = lastAnalysisResult?.requirements || {};
    if (r.patientName) document.getElementById('rx-patient').value = r.patientName;
    if (r.bloodGroupRequired) document.getElementById('rx-blood').value = r.bloodGroupRequired;
    if (r.urgency) document.getElementById('rx-urgency').value = r.urgency;
    if (r.unitsNeeded) document.getElementById('rx-units').value = String(r.unitsNeeded);
    if (r.hospital) document.getElementById('rx-hospital').value = r.hospital;
    if (r.contactPhone) document.getElementById('rx-contact-phone').value = r.contactPhone;
    if (r.clinicalSummary) document.getElementById('rx-note').value = r.clinicalSummary;
    switchSection('contribute');
    showToast('Urgent Request form pre-filled from analyzed document');
  });

  els.formDonor.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.formDonor);
    const chosenArea = fd.get('areaId');
    const payload = {
      name: fd.get('name'),
      bloodGroup: fd.get('bloodGroup'),
      phone: fd.get('phone'),
      age: Number(fd.get('age')),
      lastDonated: fd.get('lastDonated'),
      preferredHours: fd.get('preferredHours'),
      notes: fd.get('notes'),
      available: fd.get('available') === 'on',
    };

    if (chosenArea === '__detected__' && state.detectedCoords) {
      payload.areaName = state.detectedCoords.name;
      payload.city = state.detectedCoords.city || state.detectedCoords.name;
      payload.pincode = state.detectedCoords.pincode || '000000';
      payload.lat = state.detectedCoords.lat;
      payload.lng = state.detectedCoords.lng;
    } else {
      payload.areaId = chosenArea;
    }

    try {
      const res = await apiJson('/api/donors', { method: 'POST', body: JSON.stringify(payload) });
      els.formDonor.reset();
      state.selectedAreaId = res.donor.areaId;
      state.detectedCoords = null;
      await loadAreas();
      showToast('Donor registered and added to area directory');
      await Promise.all([refreshBoard(), loadRagStatus(), loadRagDocuments()]);
      switchSection('donors');
    } catch (err) {
      showToast(err.message);
    }
  });

  els.formReceiver.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(els.formReceiver);
    const chosenArea = fd.get('areaId');
    const neededByVal = fd.get('neededBy');
    const payload = {
      patientName: fd.get('patientName'),
      bloodGroup: fd.get('bloodGroup'),
      urgency: fd.get('urgency'),
      unitsNeeded: Number(fd.get('unitsNeeded')),
      hospital: fd.get('hospital'),
      neededBy: neededByVal ? new Date(neededByVal).toISOString() : undefined,
      contactName: fd.get('contactName'),
      contactPhone: fd.get('contactPhone'),
      medicalNote: fd.get('medicalNote'),
    };

    if (chosenArea === '__detected__' && state.detectedCoords) {
      payload.areaName = state.detectedCoords.name;
      payload.city = state.detectedCoords.city || state.detectedCoords.name;
      payload.pincode = state.detectedCoords.pincode || '000000';
      payload.lat = state.detectedCoords.lat;
      payload.lng = state.detectedCoords.lng;
    } else {
      payload.areaId = chosenArea;
    }

    try {
      const res = await apiJson('/api/receivers', { method: 'POST', body: JSON.stringify(payload) });
      els.formReceiver.reset();
      state.selectedAreaId = res.receiver.areaId;
      state.detectedCoords = null;
      state.matchedReceiver = res.receiver;
      await loadAreas();
      showToast('Urgent request posted — showing compatible donors');
      await Promise.all([refreshBoard(), loadRagStatus(), loadRagDocuments()]);
      switchSection('donors');
    } catch (err) {
      showToast(err.message);
    }
  });
}

(async function init() {
  try {
    const initialHash = window.location.hash.replace('#', '');
    if (initialHash) switchSection(initialHash);

    await Promise.all([loadAreas(), loadAIStatus(), loadRagStatus()]);
    wireEvents();
    await Promise.all([refreshBoard(), loadRagDocuments('all')]);
    detectUserLocation({ auto: true });
  } catch (err) {
    showToast(`Failed to initialize: ${err.message}`);
  }
})();
