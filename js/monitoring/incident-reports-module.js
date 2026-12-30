import { db } from "../shared/firebase-config.js";
import {
  collection,
  query,
  limit,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getCachedData, setCachedData } from "../shared/cache.js";

/*
  Incident Reports, live from Firestore with sessionStorage cache hydration.
  Sources: `reports`, `incidents` (created in Incident Evaluation),
  `detections` that have not become an incident yet, and `cleanup_requests`.
*/

const DAY_MS = 24 * 60 * 60 * 1000;
const TREND_WEEKS = 4;
const DONUT_DAYS = 30;
const PLASTIC_WORDS = ["plastic", "poly", "bottle", "bag", "styrofoam"];
const CHART = { bottom: 180, plotHeight: 150, xStart: 42, xStep: 120, barWidth: 26 };
const STATUS_CLASS = { Detected: "evaluated", Dismissed: "resolved" };

const PAGE_SIZE = 10;
let currentPage = 1;

const FETCH_LIMITS = {
  reports: 200,
  incidents: 200,
  detections: 200,
  cleanupRequests: 150
};

const CACHE_KEYS = {
  reports: "incident_reports_reports",
  incidents: "incident_reports_incidents",
  detections: "incident_reports_detections",
  cleanupRequests: "incident_reports_cleanup_requests"
};
const CACHE_TTL_MINUTES = 5;

const state = { reports: [], incidents: [], detections: [], cleanupRequests: [] };
const pendingReportSources = new Set(["incidents"]);
const failedReportSources = new Set();

function finishReportLoading() {
  ["reportStats", "reportCharts", "reportArchive"].forEach((id) => {
    document.getElementById(id)?.setAttribute("aria-busy", "false");
  });
  ["trendChartLoading", "severityChartLoading"].forEach((id) => {
    const loading = document.getElementById(id);
    if (loading) loading.hidden = true;
  });
}

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function serializeRowForCache(row) {
  return {
    ...row,
    date: row.date instanceof Date && !Number.isNaN(row.date.getTime())
      ? row.date.toISOString()
      : null
  };
}

function hydrateRowFromCache(row) {
  return {
    ...row,
    date: row.date ? toDate(row.date) : null
  };
}

function hydrateCachedState() {
  const cachedIncidents = getCachedData(CACHE_KEYS.incidents);
  const cachedCleanup = getCachedData(CACHE_KEYS.cleanupRequests);

  if (Array.isArray(cachedIncidents)) {
    state.incidents = cachedIncidents.map(hydrateRowFromCache);
    pendingReportSources.delete("incidents");
    finishReportLoading();
    const rows = buildRows();
    renderSummary(rows);
    renderTrends(rows);
    renderDonut(rows);
    renderTable(rows);
  }

  if (Array.isArray(cachedCleanup)) {
    state.cleanupRequests = cachedCleanup;
    document.getElementById("averageResponseTime")?.setAttribute("aria-busy", "false");
    document.getElementById("cleanupSuccessRate")?.setAttribute("aria-busy", "false");
    renderCleanupMetrics();
  }
}

function normSeverity(value) {
  const s = String(value || "").toLowerCase();
  if (["critical", "severe", "high"].includes(s)) return "SEVERE";
  if (s === "medium") return "MEDIUM";
  return "NORMAL";
}

function normStatus(value) {
  if (!value) return "Resolved";
  const s = String(value).toLowerCase();
  if (["resolved", "closed", "completed", "cleaned"].includes(s)) return "Resolved";
  if (["escalated", "notified", "dispatched", "sent"].includes(s)) return "Dispatched";
  if (["flagged", "evaluated", "reviewed", "pending", "review"].includes(s)) return "Evaluated";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function toRow(docSnap, source) {
  const d = docSnap.data();
  const shortId = docSnap.id.slice(0, 8);
  let status;
  if (source === "detection") {
    status = d.protocolAction === "dismiss_false_positive" ? "Dismissed"
      : d.reviewed ? "Evaluated" : "Detected";
  } else {
    status = normStatus(d.status);
  }
  const fallbackLabel = source === "incident" ? `INC-${shortId}`
    : source === "detection" ? `DET-${shortId}` : shortId;

  return {
    docId: docSnap.id,
    detectionId: d.detectionId || null,
    source,
    label: d.reportId || fallbackLabel,
    date: toDate(d.createdAt || d.timestamp),
    location: d.location || d.locationNode || d.cameraId || "PH-MNL-QC",
    type: d.detectionType || d.materialType || (source === "detection" ? "Waste Detection" : "Camera Detection"),
    severity: normSeverity(d.severity),
    status,
    details: {
      cameraId: d.cameraId || d.camId || "N/A",
      confidence: d.confidenceScore != null
        ? `${d.confidenceScore}%`
        : d.confidence != null ? `${Math.round(d.confidence * 100)}%` : "N/A",
      wasteVolume: d.wasteVolumeKg != null ? `${d.wasteVolumeKg} kg` : "Not measured"
    }
  };
}

function buildRows() {
  return [...state.incidents]
    .sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0));
}

function renderSummary(rows) {
  const totalElem = document.getElementById("totalDetectionsCount");
  const activeElem = document.getElementById("activeIncidentsCount");

  if (totalElem) totalElem.textContent = rows.length;

  if (activeElem) {
    const active = rows.filter((r) => r.source !== "detection" && r.status !== "Resolved").length;
    activeElem.innerHTML = active === 0
      ? `0 <span class="stat-sub good">Clear</span>`
      : `${active} <span class="stat-sub warn">Active</span>`;
  }
}

function renderCleanupMetrics() {
  const responseTimeLabel = document.getElementById("averageResponseTime");
  const responseTimeNote = document.getElementById("responseTimeNote");
  const successRateLabel = document.getElementById("cleanupSuccessRate");
  const successRateNote = document.getElementById("cleanupSuccessNote");
  const successProgressBar = document.getElementById("cleanupProgressBar");
  const now = Date.now();
  const cutoff = now - 30 * DAY_MS;
  const recentRequests = state.cleanupRequests.filter((request) => {
    const requestedAt = toDate(request.requestedAt);
    return requestedAt && requestedAt.getTime() >= cutoff && requestedAt.getTime() <= now;
  });
  const responseMinutes = recentRequests
    .filter((request) => request.acknowledgedAt)
    .map((request) => {
      const requestedAt = toDate(request.requestedAt);
      const acknowledgedAt = toDate(request.acknowledgedAt);
      return requestedAt && acknowledgedAt
        ? (acknowledgedAt.getTime() - requestedAt.getTime()) / 60000
        : null;
    })
    .filter((minutes) => minutes !== null && minutes >= 0);

  if (responseTimeLabel) {
    const average = responseMinutes.length
      ? responseMinutes.reduce((sum, minutes) => sum + minutes, 0) / responseMinutes.length
      : null;
    responseTimeLabel.textContent = average === null ? "—" : `${average.toFixed(1)}m`;
  }
  if (responseTimeNote) {
    responseTimeNote.textContent = responseMinutes.length
      ? `Request created to in-app acknowledgment · ${responseMinutes.length} acknowledged in last 30 days`
      : "No in-app acknowledgments in the last 30 days";
  }

  const verifiedRequests = recentRequests.filter((request) =>
    request.status === "verified" &&
    (request.cleanupOutcome === "successful" || request.cleanupOutcome === "unsuccessful")
  );
  const successfulCount = verifiedRequests.filter((request) => request.cleanupOutcome === "successful").length;
  const successRate = verifiedRequests.length
    ? Math.round((successfulCount / verifiedRequests.length) * 100)
    : null;

  if (successRateLabel) successRateLabel.textContent = successRate === null ? "—" : `${successRate}%`;
  if (successRateNote) {
    successRateNote.textContent = verifiedRequests.length
      ? `${successfulCount} successful of ${verifiedRequests.length} verified · last 30 days`
      : "No verified cleanup outcomes in the last 30 days";
  }
  if (successProgressBar) successProgressBar.style.width = `${successRate ?? 0}%`;
}

function listenCleanupRequests() {
  const q = query(collection(db, "cleanup_requests"), limit(FETCH_LIMITS.cleanupRequests));
  onSnapshot(q, (snapshot) => {
    const requests = snapshot.docs.map((requestDoc) => {
      const data = requestDoc.data();
      return {
        status: data.status,
        cleanupOutcome: data.cleanupOutcome,
        requestedAt: toDate(data.requestedAt)?.toISOString() || null,
        acknowledgedAt: toDate(data.acknowledgedAt)?.toISOString() || null
      };
    });
    state.cleanupRequests = requests;
    setCachedData(CACHE_KEYS.cleanupRequests, requests, CACHE_TTL_MINUTES);
    document.getElementById("averageResponseTime")?.setAttribute("aria-busy", "false");
    document.getElementById("cleanupSuccessRate")?.setAttribute("aria-busy", "false");
    renderCleanupMetrics();
  }, (error) => {
    console.error("Could not load cleanup request metrics:", error);
    document.getElementById("averageResponseTime")?.setAttribute("aria-busy", "false");
    document.getElementById("cleanupSuccessRate")?.setAttribute("aria-busy", "false");
    if (state.cleanupRequests.length) return;
    const responseTimeLabel = document.getElementById("averageResponseTime");
    const responseTimeNote = document.getElementById("responseTimeNote");
    const successRateLabel = document.getElementById("cleanupSuccessRate");
    const successRateNote = document.getElementById("cleanupSuccessNote");
    const successProgressBar = document.getElementById("cleanupProgressBar");
    if (responseTimeLabel) responseTimeLabel.textContent = "Unavailable";
    if (responseTimeNote) responseTimeNote.textContent = "Could not load in-app cleanup requests.";
    if (successRateLabel) successRateLabel.textContent = "Unavailable";
    if (successRateNote) successRateNote.textContent = "Could not load verified cleanup outcomes.";
    if (successProgressBar) successProgressBar.style.width = "0%";
  });
}

function renderTrends(rows) {
  const svg = document.querySelector(".trend-chart");
  const linesGroup = document.getElementById("chartGroupLines");
  const barsGroup = document.getElementById("chartGroupBars");
  if (!svg || !linesGroup || !barsGroup) return;

  const plastic = new Array(TREND_WEEKS).fill(0);
  const organic = new Array(TREND_WEEKS).fill(0);
  const now = Date.now();

  rows.forEach((r) => {
    if (!r.date) return;
    const daysAgo = Math.max(0, Math.floor((now - r.date.getTime()) / DAY_MS));
    if (daysAgo >= TREND_WEEKS * 7) return;
    const index = TREND_WEEKS - 1 - Math.floor(daysAgo / 7);
    const type = r.type.toLowerCase();
    (PLASTIC_WORDS.some((w) => type.includes(w)) ? plastic : organic)[index]++;
  });

  const yMax = Math.max(5, ...plastic, ...organic);
  const x = (i) => CHART.xStart + i * CHART.xStep;
  const y = (v) => CHART.bottom - (v / yMax) * CHART.plotHeight;
  const toPath = (values) => values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");

  const paths = linesGroup.querySelectorAll("path");
  if (paths[0]) paths[0].setAttribute("d", toPath(plastic));
  if (paths[1]) paths[1].setAttribute("d", toPath(organic));

  barsGroup.replaceChildren();
  const ns = "http://www.w3.org/2000/svg";
  const addBar = (xPos, value, fill) => {
    const height = (value / yMax) * CHART.plotHeight;
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", xPos);
    rect.setAttribute("y", CHART.bottom - height);
    rect.setAttribute("width", CHART.barWidth);
    rect.setAttribute("height", height);
    rect.setAttribute("fill", fill);
    barsGroup.appendChild(rect);
  };
  plastic.forEach((v, i) => addBar(x(i) - CHART.barWidth - 1, v, "#2f6fd6"));
  organic.forEach((v, i) => addBar(x(i) + 1, v, "#1a9e57"));

  const maxLabel = svg.querySelector("text[data-max-label]")
    || [...svg.querySelectorAll("text")].find((t) => t.textContent.trim() === "Max");
  if (maxLabel) {
    maxLabel.dataset.maxLabel = "1";
    maxLabel.textContent = String(yMax);
  }
}

function renderDonut(rows) {
  const circles = document.querySelectorAll(".donut circle");
  const center = document.getElementById("donutPercentage");
  if (circles.length < 3) return;

  const cutoff = Date.now() - DONUT_DAYS * DAY_MS;
  const recent = rows.filter((r) => r.date && r.date.getTime() >= cutoff);
  const counts = { NORMAL: 0, MEDIUM: 0, SEVERE: 0 };
  recent.forEach((r) => { counts[r.severity]++; });

  const total = recent.length;
  const shares = total
    ? [counts.NORMAL, counts.MEDIUM, counts.SEVERE].map((n) => (n / total) * 100)
    : [100, 0, 0];

  let used = 0;
  circles.forEach((circle, i) => {
    circle.setAttribute("pathLength", "100");
    circle.setAttribute("stroke-dasharray", `${shares[i]} ${100 - shares[i]}`);
    circle.setAttribute("stroke-dashoffset", String(25 - used));
    used += shares[i];
  });

  if (center) center.textContent = total ? `${Math.round((counts.SEVERE / total) * 100)}%` : "0%";
}

function renderTable(rows) {
  const tableBody = document.getElementById("incidentTableBody");
  const countEl = document.getElementById("reportResultsCount");
  const pageInfoEl = document.getElementById("reportPageInfo");
  const prevBtn = document.getElementById("prevReportPageBtn");
  const nextBtn = document.getElementById("nextReportPageBtn");
  if (!tableBody) return;

  const severity = document.getElementById("severitySelect")?.value || "ALL";
  const status = document.getElementById("statusSelect")?.value || "ALL";

  const filtered = rows.filter((r) =>
    (severity === "ALL" || r.severity === severity.toUpperCase()) &&
    (status === "ALL" || r.status.toLowerCase() === status.toLowerCase())
  );

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const startIdx = (currentPage - 1) * PAGE_SIZE;
  const endIdx = Math.min(startIdx + PAGE_SIZE, totalItems);
  const visible = filtered.slice(startIdx, endIdx);

  if (countEl) {
    countEl.textContent = totalItems
      ? `Showing ${startIdx + 1}–${endIdx} of ${totalItems} records`
      : "Showing 0 of 0 records";
  }
  if (pageInfoEl) {
    pageInfoEl.textContent = `Page ${currentPage} of ${totalPages}`;
  }
  if (prevBtn) prevBtn.disabled = currentPage <= 1;
  if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

  if (!visible.length) {
    tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 1.5rem; color: #6b7280;">No reports found matching criteria.</td></tr>`;
    return;
  }

  tableBody.innerHTML = visible.map((r) => {
    const dateText = r.date
      ? r.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
      : "N/A";
    const statusClass = (STATUS_CLASS[r.status] || r.status.toLowerCase()).replace(/\s+/g, "-");
    return `
      <tr>
        <td><strong>${esc(r.label)}</strong><br><small style="color: #6b7280;">${esc(dateText)}</small></td>
        <td>${esc(r.location)}</td>
        <td>${esc(r.type)}</td>
        <td><span class="badge severity-${r.severity.toLowerCase()}">${esc(r.severity)}</span></td>
        <td><span class="badge status-${esc(statusClass)}">${esc(r.status)}</span></td>
        <td class="action-cell"><button class="view-btn" type="button" data-view-id="${esc(r.docId)}" data-view-source="${esc(r.source)}">View</button></td>
      </tr>`;
  }).join("");

  tableBody.querySelectorAll(".view-btn").forEach((button) => {
    button.addEventListener("click", () => {
      const row = buildRows().find((item) =>
        item.docId === button.dataset.viewId && item.source === button.dataset.viewSource
      );
      if (row) openReportModal(row);
    });
  });
}

function openReportModal(row) {
  const modal = document.getElementById("report-modal");
  if (!modal) return;

  const detail = (key, value) => {
    const elem = modal.querySelector(`[data-detail="${key}"]`);
    if (elem) elem.textContent = String(value ?? "N/A");
  };

  detail("id", row.label);
  detail("source", row.source === "incident" ? "Incident" : row.source === "detection" ? "Detection" : "Report");
  detail("type", row.type);
  detail("location", row.location);
  detail("camera", row.details?.cameraId || "N/A");
  detail("confidence", row.details?.confidence || "N/A");
  detail("volume", row.details?.wasteVolume || "Not measured");
  detail("timestamp", row.date
    ? row.date.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : "N/A");

  const severityElem = modal.querySelector('[data-detail="severity"]');
  if (severityElem) {
    severityElem.className = `severity-pill ${row.severity.toLowerCase()}`;
    severityElem.textContent = row.severity;
  }

  const statusElem = modal.querySelector('[data-detail="status"]');
  if (statusElem) {
    const statusClass = (STATUS_CLASS[row.status] || row.status.toLowerCase()).replace(/\s+/g, "-");
    statusElem.className = `status-text ${statusClass === "resolved" ? "green" : statusClass === "evaluated" ? "gray" : "blue"}`;
    statusElem.textContent = row.status;
  }

  modal.style.display = "flex";
}

function closeReportModal() {
  const modal = document.getElementById("report-modal");
  if (modal) modal.style.display = "none";
}

document.addEventListener("click", (event) => {
  if (event.target.closest('[data-action="close-modal"]') || event.target.id === "report-modal") {
    closeReportModal();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeReportModal();
});

let queryDetailOpened = false;

function openReportFromQuery() {
  if (queryDetailOpened) return;
  const requestedId = new URLSearchParams(window.location.search).get("id");
  if (!requestedId) return;
  const match = buildRows().find((row) => row.docId === requestedId || row.label === requestedId);
  if (match) {
    queryDetailOpened = true;
    openReportModal(match);
  }
}

function renderAll() {
  if (pendingReportSources.size) return;
  const rows = buildRows();
  renderSummary(rows);
  renderTrends(rows);
  renderDonut(rows);
  renderTable(rows);
  openReportFromQuery();
}

function initControls() {
  const statusSelect = document.getElementById("statusSelect");
  if (statusSelect) {
    ["Detected", "Dismissed"].forEach((label) => {
      if (![...statusSelect.options].some((o) => o.value === label)) {
        statusSelect.add(new Option(`Status: ${label}`, label));
      }
    });
  }

  document.getElementById("severitySelect")?.addEventListener("change", () => {
    currentPage = 1;
    renderAll();
  });
  statusSelect?.addEventListener("change", () => {
    currentPage = 1;
    renderAll();
  });

  document.getElementById("prevReportPageBtn")?.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage -= 1;
      renderAll();
    }
  });

  document.getElementById("nextReportPageBtn")?.addEventListener("click", () => {
    currentPage += 1;
    renderAll();
  });

  const btnLines = document.getElementById("btnShowLines");
  const btnBars = document.getElementById("btnShowBars");
  const linesGroup = document.getElementById("chartGroupLines");
  const barsGroup = document.getElementById("chartGroupBars");

  btnLines?.addEventListener("click", () => {
    btnLines.classList.add("active");
    btnBars?.classList.remove("active");
    if (linesGroup) linesGroup.style.display = "";
    if (barsGroup) barsGroup.style.display = "none";
  });

  btnBars?.addEventListener("click", () => {
    btnBars.classList.add("active");
    btnLines?.classList.remove("active");
    if (linesGroup) linesGroup.style.display = "none";
    if (barsGroup) barsGroup.style.display = "";
  });
}

function listen(collectionName, key, cacheKey, source) {
  const q = query(collection(db, collectionName), limit(FETCH_LIMITS[key] || 200));
  onSnapshot(q, (snapshot) => {
    const rows = snapshot.docs.map((docSnap) => toRow(docSnap, source));
    state[key] = rows;
    setCachedData(cacheKey, rows.map(serializeRowForCache), CACHE_TTL_MINUTES);

    const isInitialSnapshot = pendingReportSources.has(collectionName);
    pendingReportSources.delete(collectionName);
    if (pendingReportSources.size === 0) {
      finishReportLoading();
      renderAll();
    } else if (!isInitialSnapshot) {
      renderAll();
    }
  }, (error) => {
    console.error(`Error streaming ${collectionName}:`, error);
    failedReportSources.add(collectionName);
    pendingReportSources.delete(collectionName);
    if (pendingReportSources.size === 0) {
      finishReportLoading();
      renderAll();
      const tableBody = document.getElementById("incidentTableBody");
      if (tableBody && !buildRows().length && failedReportSources.size) {
        tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #ef4444; padding: 1.5rem;">Failed to stream records.</td></tr>`;
      }
    }
  });
}

function init() {
  initControls();
  hydrateCachedState();
  listen("incidents", "incidents", CACHE_KEYS.incidents, "incident");
  listenCleanupRequests();
}

function getFilteredReportRows() {
  const severity = document.getElementById("severitySelect")?.value || "ALL";
  const status = document.getElementById("statusSelect")?.value || "ALL";

  return buildRows().filter((r) =>
    (severity === "ALL" || r.severity === severity.toUpperCase()) &&
    (status === "ALL" || r.status.toLowerCase() === status.toLowerCase())
  );
}

function formatReportDate(date) {
  if (!date) return "N/A";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function exportIncidentReportsCSV() {
  const rows = getFilteredReportRows();
  if (!rows.length) {
    alert("No incident reports available to export.");
    return;
  }

  const headers = ["Report ID", "Source", "Location Node", "Detection Type", "Severity", "Status", "Timestamp"];
  const lines = rows.map((r) => [
    r.label,
    r.source,
    r.location,
    r.type,
    r.severity,
    r.status,
    formatReportDate(r.date)
  ]);

  const csv = [headers, ...lines]
    .map((cols) => cols.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","))
    .join("\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `incident_reports_${Date.now()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getIncidentSummaryRows() {
  const text = (id) => document.getElementById(id)?.textContent?.trim() || "0";
  return [
    ["Total Detections", text("totalDetectionsCount")],
    ["Active Incidents", text("activeIncidentsCount")],
    ["Avg Response Time", text("averageResponseTime")],
    ["Verified Cleanup Success", text("cleanupSuccessRate")]
  ];
}

function exportIncidentReportsPDF() {
  const rows = getFilteredReportRows();
  const jsPDFCtor = window.jspdf?.jsPDF;
  if (!jsPDFCtor) {
    alert("PDF library failed to load.");
    return;
  }

  const pdf = new jsPDFCtor("landscape");
  let cursorY = 16;

  pdf.setFontSize(16);
  pdf.text("RiverSight Incident & Detection Reports", 14, cursorY);
  cursorY += 8;

  pdf.setFontSize(11);
  pdf.text("Summary Metrics", 14, cursorY);
  pdf.autoTable({
    head: [["Metric", "Value"]],
    body: getIncidentSummaryRows(),
    startY: cursorY + 3,
    theme: "grid",
    headStyles: { fillColor: [17, 17, 17] }
  });

  cursorY = pdf.lastAutoTable.finalY + 10;
  pdf.text("Incident & Detection Archive", 14, cursorY);

  pdf.autoTable({
    head: [["ID", "Location Node", "Detection Type", "Severity", "Status", "Timestamp"]],
    body: rows.map((r) => [
      r.label,
      r.location,
      r.type,
      r.severity,
      r.status,
      formatReportDate(r.date)
    ]),
    startY: cursorY + 3,
    theme: "striped",
    headStyles: { fillColor: [17, 17, 17] }
  });

  pdf.save(`incident_reports_${Date.now()}.pdf`);
}

document.getElementById("pdf-export-btn")?.addEventListener("click", exportIncidentReportsPDF);
document.getElementById("csv-export-btn")?.addEventListener("click", exportIncidentReportsCSV);

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}