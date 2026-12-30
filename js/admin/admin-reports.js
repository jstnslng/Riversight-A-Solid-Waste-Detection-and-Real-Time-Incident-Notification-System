import { auth, db, firebaseConfig } from "../shared/firebase-config.js";
import { collection, getDoc, doc, serverTimestamp, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getCachedData, setCachedData } from "../shared/cache.js";
import { renderSeverityDistribution } from "./severity-distribution.js";
import {
    signOut as authSignOut,
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const totalReportsOutput = document.getElementById('total-reports');
const totalIncidentsOutput = document.getElementById('total-incidents');
const totalDetectionsOutput = document.getElementById('total-detections');
const activeCamerasOutput = document.getElementById('active-cameras');
const criticalAlertsOutput = document.getElementById('critical-alerts');
const resolvedIncidentsOutput = document.getElementById('resolved-incidents');

const tableBody = document.querySelector('.report-table tbody');

const detectionTrendSvg = document.getElementById('detection-trend-svg');
const monthlyBarContainer = document.getElementById('monthly-bar-chart');
const severityDonutSvg = document.getElementById('severity-donut-svg');
const cameraBarsContainer = document.getElementById('camera-activity-bars');

const stationFilter = document.getElementById('filter-station');
const cameraFilter = document.getElementById('filter-camera');
const applyFiltersBtn = document.getElementById('filter-btn');
const resetFiltersBtn = document.getElementById('reset-filters-btn');
const startDateFilter = document.getElementById('filter-start-date');
const endDateFilter = document.getElementById('filter-end-date');
const severityFilter = document.getElementById('filter-severity');
const statusFilter = document.getElementById('filter-status');

const profileMenu = document.querySelector('[data-profile-menu]');
const profileToggle = document.querySelector('[data-profile-toggle]');

const exportModal = document.getElementById('export-options-modal');
const exportForm = document.getElementById('export-options-form');
const exportFormatBadge = document.getElementById('export-format-badge');
const includeStatsInput = document.getElementById('include-summary-stats');
const includeChartsInput = document.getElementById('include-charts');
const includeTableInput = document.getElementById('include-table');
const confirmExportBtn = document.getElementById('confirm-export-btn');

const PAGE_SIZE = 10;
const paginationContainer = document.getElementById('reports-pagination');
let currentPage = 1;

let allReports = [];
let allCameras = [];
let currentlyDisplayedReports = [];
let pendingExportFormat = 'pdf';

function populateSelectOptions(selectElement, items, defaultLabel) {
    if (!selectElement) return;

    selectElement.innerHTML = `<option value="ALL">${defaultLabel}</option>`;

    items.sort().forEach(value => {
        if (value) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            selectElement.appendChild(option);
        }
    });
}

function updateFilterDropdowns(incidents) {
    const stations = [...new Set(incidents.map(r => r.locationNode).filter(Boolean))];
    const cameras = [...new Set(incidents.map(r => r.cameraId).filter(Boolean))];

    populateSelectOptions(stationFilter, stations, 'All Stations');
    populateSelectOptions(cameraFilter, cameras, 'All Cameras');
}

function applyFilters() {
    if (startDateFilter?.value && endDateFilter?.value && startDateFilter.value > endDateFilter.value) {
        endDateFilter.setCustomValidity("End date must be on or after the start date.");
        endDateFilter.reportValidity();
        return;
    }
    startDateFilter?.setCustomValidity("");
    endDateFilter?.setCustomValidity("");
    const selectedStation = stationFilter?.value || 'ALL';
    const selectedCamera = cameraFilter?.value || 'ALL';
    const selectedSeverity = severityFilter?.value || 'ALL';
    const selectedStatus = statusFilter?.value || 'ALL';

    const startDate = startDateFilter?.value ? new Date(`${startDateFilter.value}T00:00:00`) : null;
    const endDate = endDateFilter?.value ? new Date(`${endDateFilter.value}T23:59:59.999`) : null;

    const filteredReports = allReports.filter(report => {
        const station = report.locationNode || 'N/A';
        const camera = report.cameraId || report.camId || 'N/A';
        const matchStation = selectedStation === 'ALL' || station === selectedStation;
        const matchCamera = selectedCamera === 'ALL' || camera === selectedCamera;
        const matchSeverity = selectedSeverity === 'ALL' || (report.severity || '').toLowerCase() === selectedSeverity.toLowerCase();
        const matchStatus = selectedStatus === 'ALL' || (report.status || '').toLowerCase() === selectedStatus.toLowerCase();

        let matchDate = true;
        const reportDate = parseReportDate(report.createdAt || report.timestamp);
        if (reportDate) {
            if (startDate && reportDate < startDate) {
                matchDate = false;
            }
            if (endDate && reportDate > endDate) {
                matchDate = false;
            }
        } else if (startDate || endDate) {
            matchDate = false;
        }

        return matchStation && matchCamera && matchSeverity && matchStatus && matchDate;
    });

    displayReports(filteredReports);
}

function resetFilters() {
    if (stationFilter) stationFilter.value = 'ALL';
    if (cameraFilter) cameraFilter.value = 'ALL';
    if (severityFilter) severityFilter.value = 'ALL';
    if (statusFilter) statusFilter.value = 'ALL';
    if (startDateFilter) startDateFilter.value = '';
    if (endDateFilter) endDateFilter.value = '';
}

async function fetchIncidentStats(forceRefresh = false) {
    try {
        if (!forceRefresh) {
            const cachedIncidents = getCachedData('incidents_list');
            if (cachedIncidents) {
                allReports = cachedIncidents;
                updateStats();
                displayReports(allReports);
                updateFilterDropdowns(allReports);
                renderDetectionTrend(allReports);
                renderMonthlyReports(allReports);
                renderSeverityDistribution(severityDonutSvg, allReports);
                renderCameraActivity(allReports, allCameras);
                return;
            }
        }

        const q = query(collection(db, "incidents"), orderBy("createdAt", "desc"), limit(200));
        const querySnapshot = await getDocs(q);
        allReports = querySnapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data()
        }));

        setCachedData('incidents_list', allReports, 5);

        updateStats();
        displayReports(allReports);

        updateFilterDropdowns(allReports);

        renderDetectionTrend(allReports);
        renderMonthlyReports(allReports);
        renderSeverityDistribution(severityDonutSvg, allReports);
        renderCameraActivity(allReports, allCameras);
    } catch (error) {
        console.error("Error fetching incident stats:", error);
    }
}

async function fetchCameraStats(forceRefresh = false) {
    try {
        if (!forceRefresh) {
            const cachedCameras = getCachedData('cameras_list');
            if (cachedCameras) {
                allCameras = cachedCameras;
                updateStats();
                renderCameraActivity(allReports, allCameras);
                return;
            }
        }

        const q = query(collection(db, "camera_feeds"), limit(100));
        const querySnapshot = await getDocs(q);
        allCameras = [];
        querySnapshot.forEach((docSnap) => {
            allCameras.push(docSnap.data());
        });

        setCachedData('cameras_list', allCameras, 10);

        updateStats();
        renderCameraActivity(allReports, allCameras);
    } catch (error) {
        console.error("Error fetching camera stats:", error);
    }
}

function updateStats() {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const totalReports = allReports.length;

    const totalIncidents = allReports.filter(report => {
        if (!report.createdAt) return false;
        const createdAtDate = report.createdAt.toDate ? report.createdAt.toDate() : new Date(report.createdAt);
        return createdAtDate >= thirtyDaysAgo;
    }).length;

    const totalDetections = 0; // hardcoded for now, change once detections are implemented
    const resolvedIncidents = allReports.filter(
        report => (report.status || '').toLowerCase() === 'resolved'
        ).length;
    const activeCameras = allCameras.filter(camera => (camera.status || "offline").toLowerCase() === "online").length;
    const activeStatuses = new Set(['ongoing', 'escalated', 'dispatched', 'open', 'evaluated']);
    const criticalAlerts = allReports.filter(report => {
        const sev = (report.severity || '').toLowerCase();
        const status = (report.status || '').toLowerCase();
        return (sev === 'critical' || sev === 'severe') && activeStatuses.has(status);
    }).length;

    if (totalReportsOutput) totalReportsOutput.textContent = totalReports.toLocaleString();
    if (totalIncidentsOutput) totalIncidentsOutput.textContent = totalIncidents.toLocaleString();
    if (totalDetectionsOutput) totalDetectionsOutput.textContent = totalDetections.toLocaleString();
    if (activeCamerasOutput) activeCamerasOutput.textContent = activeCameras.toLocaleString();
    if (criticalAlertsOutput) criticalAlertsOutput.textContent = criticalAlerts.toLocaleString();
    if (resolvedIncidentsOutput) resolvedIncidentsOutput.textContent = resolvedIncidents.toLocaleString();
}

onAuthStateChanged(auth, async (user) => {
    if (!user) return;
    await fetchIncidentStats();
    fetchCameraStats();
    openReportFromQuery();
});

async function openReportFromQuery() {
    const reportId = new URLSearchParams(window.location.search).get("id");
    if (!reportId) return;

    const match = allReports.find((r) => r.id === reportId || r.reportId === reportId);
    if (match) {
        openReportModal(match);
        return;
    }

    // Unified notifications stream several collections, while this page lists `incidents`.
    // Look up the requested record directly so deep links always resolve.
    try {
        for (const collectionName of ["reports", "incidents", "detections"]) {
            const snap = await getDoc(doc(db, collectionName, reportId));
            if (snap.exists()) {
                openReportModal({ id: snap.id, ...snap.data() });
                return;
            }
        }
    } catch (error) {
        console.warn("Could not open linked report details:", error);
    }
}

function displayReports(reports) {
    currentlyDisplayedReports = reports;
    tableBody.innerHTML = '';

    if (reports.length === 0) {
        currentPage = 1;
        tableBody.innerHTML = `
            <tr>
                <td colspan="7">
                    No reports found matching your criteria.
                </td>
            </tr>
        `;
        renderPaginationControls(0);
        return;
    }

    const totalPages = Math.ceil(reports.length / PAGE_SIZE);
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIndex = (currentPage - 1) * PAGE_SIZE;
    const pageReports = reports.slice(startIndex, startIndex + PAGE_SIZE);

    pageReports.forEach(report => {
        const tr = document.createElement('tr');
        const formattedDate = formatTimestamp(report.createdAt);

        const severityClass = (report.severity || 'N/A').toLowerCase();
        const statusClass = (report.status || 'N/A').toLowerCase();

        tr.innerHTML = `
            <td>${report.id || 'N/A'}</td>
            <td>${report.cameraId || 'N/A'}</td>
            <td>${report.locationNode || 'N/A'}</td>
            <td><span class="severity-badge ${severityClass}">${report.severity || 'N/A'}</span></td>
            <td>${formattedDate}</td>
            <td><span class="status-badge ${statusClass}">${report.status || 'N/A'}</span></td>
            <td><button class="view-btn" type="button" data-id="${report.id}">View</button></td>
        `;
        tableBody.appendChild(tr);
    });

    tableBody.querySelectorAll('.view-btn').forEach(button => {
        button.addEventListener('click', (event) => {
            const reportId = event.target.getAttribute('data-id');
            openReportModal(reportId);
        });
    });

    renderPaginationControls(reports.length);
}

function renderPaginationControls(totalItems) {
    if (!paginationContainer) return;

    if (totalItems <= PAGE_SIZE) {
        paginationContainer.innerHTML = '';
        return;
    }

    const totalPages = Math.ceil(totalItems / PAGE_SIZE);
    const startItem = (currentPage - 1) * PAGE_SIZE + 1;
    const endItem = Math.min(currentPage * PAGE_SIZE, totalItems);

    paginationContainer.innerHTML = `
        <span class="pagination-info">Showing ${startItem}–${endItem} of ${totalItems}</span>
        <div class="pagination-buttons">
            <button type="button" class="export-btn light" id="prev-page-btn" ${currentPage === 1 ? 'disabled' : ''}>Previous</button>
            <span class="pagination-page">Page ${currentPage} of ${totalPages}</span>
            <button type="button" class="export-btn light" id="next-page-btn" ${currentPage === totalPages ? 'disabled' : ''}>Next</button>
        </div>
    `;

    document.getElementById('prev-page-btn')?.addEventListener('click', () => {
        if (currentPage > 1) {
            currentPage -= 1;
            displayReports(currentlyDisplayedReports);
        }
    });

    document.getElementById('next-page-btn')?.addEventListener('click', () => {
        if (currentPage < totalPages) {
            currentPage += 1;
            displayReports(currentlyDisplayedReports);
        }
    });
}

function escapeHtml(value) {
    return String(value ?? 'N/A').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[char]));
}

function openReportModal(reportOrId) {
    const report = reportOrId && typeof reportOrId === 'object'
        ? reportOrId
        : allReports.find((r) => r.id === reportOrId || r.reportId === reportOrId);
    if (!report) return;

    const modal = document.getElementById('report-modal');
    if (!modal) return;

    const formattedDate = formatTimestamp(report.createdAt || report.timestamp);
    const severityClass = escapeHtml((report.severity || 'N/A').toLowerCase());
    const statusClass = escapeHtml((report.status || 'N/A').toLowerCase());
    const location = report.locationNode || report.location || 'N/A';
    const detectionType = report.detectionType || report.materialType || 'N/A';

    modal.innerHTML = `
    <div class="modal-content">
      <div class="modal-header">
        <h3>Incident Details</h3>
        <button class="close-btn" data-action="close-modal" aria-label="Close modal">&times;</button>
      </div>
      <div class="modal-body">
        <p><strong>Incident ID:</strong> <span>${escapeHtml(report.reportId || report.id)}</span></p>
        <p><strong>Detection Type:</strong> <span>${escapeHtml(detectionType)}</span></p>
        <p><strong>Location:</strong> <span>${escapeHtml(location)}</span></p>
        <p><strong>Camera ID:</strong> <span>${escapeHtml(report.cameraId || report.camId)}</span></p>
        <p><strong>Severity:</strong> <span class="severity-badge ${severityClass}">${escapeHtml(report.severity)}</span></p>
        <p><strong>Status:</strong> <span class="status-badge ${statusClass}">${escapeHtml(report.status)}</span></p>
        <p><strong>Timestamp:</strong> <span>${escapeHtml(formattedDate)}</span></p>
      </div>
      <div class="modal-footer">
        <button class="export-btn light" data-action="close-modal">Close</button>
      </div>
    </div>
  `;

    modal.style.display = 'flex';
}

function closeReportModal() {
    const modal = document.getElementById('report-modal');
    if (modal) {
        modal.style.display = 'none';
        modal.innerHTML = '';
    }
}

document.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="close-modal"]')) {
        closeReportModal();
    }
});

document.addEventListener('click', (event) => {
    const modal = document.getElementById('report-modal');
    if (event.target === modal) {
        closeReportModal();
    }
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeReportModal();
    }
});

function formatTimestamp(timestamp) {
    if (!timestamp) return 'N/A';

    let date;
    if (typeof timestamp.toDate === 'function') {
        date = timestamp.toDate();
    } else if (timestamp.seconds) {
        date = new Date(timestamp.seconds * 1000);
    } else {
        date = new Date(timestamp);
    }

    if (isNaN(date.getTime())) return 'N/A';

    return date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function renderDetectionTrend(reports) {
    if (!detectionTrendSvg) return;

    const hoursBins = [0, 0, 0, 0, 0, 0];
    const now = new Date();

    reports.forEach(r => {
        const date = parseReportDate(r.createdAt);
        if (date && (now - date) <= 24 * 60 * 60 * 1000) {
            const binIndex = Math.min(5, Math.floor(date.getHours() / 4));
            hoursBins[binIndex]++;
        }
    });

    const maxVal = Math.max(...hoursBins, 10);
    const points = hoursBins.map((val, idx) => {
        const x = 36 + idx * 56;
        const y = 150 - (val / maxVal) * 120;
        return `${x},${y}`;
    });

    const pathD = `M36,150 L${points.join(' L')}`;
    const fillD = `${pathD} L334,150 Z`;

    detectionTrendSvg.innerHTML = `
        <line x1="36" y1="12" x2="36" y2="150" stroke="#e2e2e2" stroke-width="1"/>
        <line x1="36" y1="150" x2="340" y2="150" stroke="#e2e2e2" stroke-width="1"/>
        <path d="${fillD}" fill="#111111" fill-opacity="0.06"/>
        <path d="${pathD}" fill="none" stroke="#111111" stroke-width="2.4"/>
        <text x="6" y="16" class="axis-label">${maxVal}</text>
        <text x="10" y="84" class="axis-label">${Math.round(maxVal / 2)}</text>
        <text x="14" y="152" class="axis-label">0</text>
    `;
}

function renderMonthlyReports(reports) {
    if (!monthlyBarContainer) return;
    monthlyBarContainer.innerHTML = '';

    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthCounts = new Array(12).fill(0);

    reports.forEach(r => {
        const date = parseReportDate(r.createdAt);
        if (date) {
            monthCounts[date.getMonth()]++;
        }
    });

    const maxCount = Math.max(...monthCounts, 1);

    for (let i = 0; i < 12; i++) {
        if (monthCounts[i] === 0 && i > 7) continue;

        const pct = Math.round((monthCounts[i] / maxCount) * 100);
        const row = document.createElement('div');
        row.className = 'bar-row';
        row.innerHTML = `
            <span>${months[i]}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
            <strong>${monthCounts[i]}</strong>
        `;
        monthlyBarContainer.appendChild(row);
    }
}

function renderCameraActivity(reports, cameras) {
    if (!cameraBarsContainer) return;
    cameraBarsContainer.innerHTML = '';

    const cameraCounts = {};
    reports.forEach(r => {
        if (r.cameraId) {
            cameraCounts[r.cameraId] = (cameraCounts[r.cameraId] || 0) + 1;
        }
    });

    const totalReports = reports.length || 1;
    const activeList = cameras.map(c => c.camId || c.id).filter(Boolean);
    const listToRender = activeList.length ? activeList : Object.keys(cameraCounts);

    if (listToRender.length === 0) {
        cameraBarsContainer.innerHTML = '<div style="padding: 12px; color: #666;">No camera data found</div>';
        return;
    }

    listToRender.forEach(camId => {
        const count = cameraCounts[camId] || 0;
        const pct = Math.round((count / totalReports) * 100);

        const bar = document.createElement('div');
        bar.className = 'camera-bar';
        bar.innerHTML = `
            <span>${camId}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
            <strong>${pct}%</strong>
        `;
        cameraBarsContainer.appendChild(bar);
    });
}

function openExportModal(format) {
    if (!exportModal) return;
    pendingExportFormat = format;
    const labels = {
        pdf: 'PDF Document',
        excel: 'Excel (.xlsx)',
        csv: 'CSV (.csv)',
        print: 'Print View'
    };
    if (exportFormatBadge) exportFormatBadge.textContent = labels[format] || format.toUpperCase();
    if (confirmExportBtn) confirmExportBtn.textContent = format === 'print' ? 'Open Print Preview' : 'Download Export';

    const isCsv = format === 'csv';
    if (includeChartsInput) {
        includeChartsInput.disabled = isCsv;
        if (isCsv) includeChartsInput.checked = false;
    }
    if (includeStatsInput) {
        includeStatsInput.disabled = isCsv;
        if (isCsv) includeStatsInput.checked = false;
    }
    if (includeTableInput) {
        includeTableInput.checked = true;
    }

    exportModal.style.display = 'flex';
}

function closeExportModal() {
    if (exportModal) exportModal.style.display = 'none';
}

document.getElementById('close-export-modal')?.addEventListener('click', closeExportModal);
document.getElementById('cancel-export-modal')?.addEventListener('click', closeExportModal);
exportModal?.addEventListener('click', (event) => {
    if (event.target === exportModal) closeExportModal();
});

function getSummaryStatsRows() {
    return [
        ['Total Reports', totalReportsOutput?.textContent || '0'],
        ['Total Incidents (30d)', totalIncidentsOutput?.textContent || '0'],
        ['Total Detections', totalDetectionsOutput?.textContent || '0'],
        ['Active Cameras', activeCamerasOutput?.textContent || '0'],
        ['Critical Alerts', criticalAlertsOutput?.textContent || '0'],
        ['Resolved Incidents', resolvedIncidentsOutput?.textContent || '0']
    ];
}

function parseReportDate(ts) {
    if (!ts) return null;
    if (typeof ts.toDate === 'function') return ts.toDate();
    if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
}

function getChartsExportCanvas() {
    const reports = currentlyDisplayedReports || [];
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 680;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cardWidth = 560;
    const cardHeight = 300;
    const positions = [
        { x: 24, y: 24 },
        { x: 616, y: 24 },
        { x: 24, y: 356 },
        { x: 616, y: 356 }
    ];

    // Card frames
    positions.forEach(({ x, y }) => {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#e4e4e4';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x, y, cardWidth, cardHeight, 12);
        ctx.fill();
        ctx.stroke();
    });

    // --- 1. Detection Trend (Last 24h in 6 bins) ---
    {
        const { x: px, y: py } = positions[0];
        ctx.fillStyle = '#111111';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('Detection Trend', px + 20, py + 30);
        ctx.fillStyle = '#6b6b6b';
        ctx.font = '12px sans-serif';
        ctx.fillText('24-hour detection volume', px + 20, py + 48);

        const bins = [0, 0, 0, 0, 0, 0];
        const now = new Date();
        reports.forEach(r => {
            const d = parseReportDate(r.createdAt || r.timestamp);
            if (d && (now - d) <= 24 * 60 * 60 * 1000) {
                const idx = Math.min(5, Math.floor(d.getHours() / 4));
                bins[idx]++;
            }
        });

        const maxVal = Math.max(...bins, 10);
        const plotLeft = px + 56;
        const plotRight = px + cardWidth - 28;
        const plotTop = py + 76;
        const plotBottom = py + cardHeight - 40;
        const plotH = plotBottom - plotTop;
        const stepX = (plotRight - plotLeft) / (bins.length - 1);

        ctx.strokeStyle = '#e2e2e2';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plotLeft, plotTop);
        ctx.lineTo(plotLeft, plotBottom);
        ctx.lineTo(plotRight, plotBottom);
        ctx.stroke();

        ctx.fillStyle = '#6b6b6b';
        ctx.font = '11px sans-serif';
        ctx.fillText(String(maxVal), px + 20, plotTop + 4);
        ctx.fillText(String(Math.round(maxVal / 2)), px + 20, plotTop + plotH / 2 + 4);
        ctx.fillText('0', px + 20, plotBottom + 4);

        const coords = bins.map((val, i) => ({
            x: plotLeft + i * stepX,
            y: plotBottom - (val / maxVal) * plotH,
            val
        }));

        ctx.beginPath();
        ctx.moveTo(coords[0].x, plotBottom);
        coords.forEach(pt => ctx.lineTo(pt.x, pt.y));
        ctx.lineTo(coords[coords.length - 1].x, plotBottom);
        ctx.closePath();
        ctx.fillStyle = 'rgba(17, 17, 17, 0.08)';
        ctx.fill();

        ctx.beginPath();
        coords.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = 2.5;
        ctx.stroke();

        const labels = ['00-04h', '04-08h', '08-12h', '12-16h', '16-20h', '20-24h'];
        coords.forEach((pt, i) => {
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#111111';
            ctx.fill();
            ctx.fillStyle = '#6b6b6b';
            ctx.font = '10px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(labels[i], pt.x, plotBottom + 16);
        });
        ctx.textAlign = 'left';
    }

    // --- 2. Monthly Reports ---
    {
        const { x: px, y: py } = positions[1];
        ctx.fillStyle = '#111111';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('Monthly Reports', px + 20, py + 30);
        ctx.fillStyle = '#6b6b6b';
        ctx.font = '12px sans-serif';
        ctx.fillText('Trend across current year', px + 20, py + 48);

        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const counts = new Array(12).fill(0);
        reports.forEach(r => {
            const d = parseReportDate(r.createdAt || r.timestamp);
            if (d) counts[d.getMonth()]++;
        });
        const maxCount = Math.max(...counts, 1);

        let rowY = py + 72;
        const barW = cardWidth - 130;
        months.forEach((m, i) => {
            if (rowY > py + cardHeight - 24) return;
            ctx.fillStyle = '#111111';
            ctx.font = '11px sans-serif';
            ctx.fillText(m, px + 20, rowY + 8);

            ctx.fillStyle = '#efefef';
            ctx.beginPath();
            ctx.roundRect(px + 62, rowY, barW, 10, 5);
            ctx.fill();

            const fillW = Math.max(2, Math.round((counts[i] / maxCount) * barW));
            ctx.fillStyle = '#111111';
            ctx.beginPath();
            ctx.roundRect(px + 62, rowY, fillW, 10, 5);
            ctx.fill();

            ctx.fillStyle = '#6b6b6b';
            ctx.fillText(String(counts[i]), px + 70 + barW, rowY + 9);
            rowY += 18;
        });
    }

    // --- 3. Severity Distribution ---
    {
        const { x: px, y: py } = positions[2];
        ctx.fillStyle = '#111111';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('Severity Distribution', px + 20, py + 30);
        ctx.fillStyle = '#6b6b6b';
        ctx.font = '12px sans-serif';
        ctx.fillText('Incident severity snapshot', px + 20, py + 48);

        let severeCount = 0;
        let mediumCount = 0;
        let lowCount = 0;

        reports.forEach(r => {
            const sev = (r.severity || '').toLowerCase();
            if (sev === 'critical' || sev === 'severe' || sev === 'high') {
                severeCount++;
            } else if (sev === 'medium') {
                mediumCount++;
            } else {
                lowCount++;
            }
        });

        const total = severeCount + mediumCount + lowCount || 1;
        const segments = [
            { label: `Severe/Critical (${severeCount})`, value: severeCount, color: '#d33c3c' },
            { label: `Medium (${mediumCount})`, value: mediumCount, color: '#e0a020' },
            { label: `Normal/Low (${lowCount})`, value: lowCount, color: '#7a7a7a' }
        ];

        const cx = px + 150;
        const cy = py + 165;
        const radius = 64;
        let startAngle = -Math.PI / 2;

        segments.forEach(seg => {
            const slice = (seg.value / total) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.arc(cx, cy, radius, startAngle, startAngle + slice);
            ctx.closePath();
            ctx.fillStyle = seg.color;
            ctx.fill();
            startAngle += slice;
        });

        // Donut cutout
        ctx.beginPath();
        ctx.arc(cx, cy, 36, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        // Legend on right side of donut
        let legY = py + 125;
        segments.forEach(seg => {
            ctx.fillStyle = seg.color;
            ctx.beginPath();
            ctx.arc(px + 265, legY + 4, 6, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#111111';
            ctx.font = '12px sans-serif';
            ctx.fillText(seg.label, px + 280, legY + 8);
            legY += 28;
        });
    }

    // --- 4. Camera Activity ---
    {
        const { x: px, y: py } = positions[3];
        ctx.fillStyle = '#111111';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('Camera Activity', px + 20, py + 30);
        ctx.fillStyle = '#6b6b6b';
        ctx.font = '12px sans-serif';
        ctx.fillText('Reports generated by camera source', px + 20, py + 48);

        const camCounts = {};
        reports.forEach(r => {
            const camId = r.cameraId || r.camId;
            if (camId) camCounts[camId] = (camCounts[camId] || 0) + 1;
        });

        const totalReports = reports.length || 1;
        const activeCams = (allCameras || []).map(c => c.camId || c.id).filter(Boolean);
        const list = (activeCams.length ? activeCams : Object.keys(camCounts)).slice(0, 8);

        let camY = py + 76;
        const barW = cardWidth - 155;
        list.forEach(camId => {
            const pct = Math.round(((camCounts[camId] || 0) / totalReports) * 100);
            ctx.fillStyle = '#111111';
            ctx.font = '12px sans-serif';
            ctx.fillText(camId, px + 20, camY + 9);

            ctx.fillStyle = '#efefef';
            ctx.beginPath();
            ctx.roundRect(px + 100, camY, barW, 10, 5);
            ctx.fill();

            const fillW = Math.max(2, Math.round((pct / 100) * barW));
            ctx.fillStyle = '#111111';
            ctx.beginPath();
            ctx.roundRect(px + 100, camY, fillW, 10, 5);
            ctx.fill();

            ctx.fillStyle = '#6b6b6b';
            ctx.fillText(`${pct}%`, px + 108 + barW, camY + 9);
            camY += 26;
        });
    }

    return canvas;
}

function prepareExportData() {
    return currentlyDisplayedReports.map(r => ({
        "Incident ID": r.id,
        "Camera ID": r.cameraId || r.camId || 'N/A',
        "Location": r.locationNode || r.location || 'N/A',
        "Severity": r.severity || 'N/A',
        "Timestamp": formatTimestamp(r.createdAt),
        "Status": r.status || 'N/A'
    }));
}

function exportToCSV() {
    const data = prepareExportData();
    if (data.length === 0) return alert("No data available to export.");

    const headers = Object.keys(data[0]).join(",");
    const rows = data.map(row =>
        Object.values(row).map(val => `"${String(val).replace(/"/g, '""')}"`).join(",")
    );

    const csvContent = "data:text/csv;charset=utf-8," + [headers, ...rows].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `reports_export_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

async function exportToExcel(options) {
    const workbook = XLSX.utils.book_new();
    let addedSheet = false;

    if (options.includeStats) {
        const statsObjects = getSummaryStatsRows().map(([Metric, Value]) => ({
            Metric: String(Metric ?? ""),
            Value: String(Value ?? "")
        }));
        const statsSheet = XLSX.utils.json_to_sheet(statsObjects);
        XLSX.utils.book_append_sheet(workbook, statsSheet, "Summary");
        addedSheet = true;
    }

    if (options.includeTable) {
        const rawRows = prepareExportData();
        const cleanRows = (rawRows.length ? rawRows : [{ Info: "No reports match current filters" }]).map(r => ({
            "Incident ID": String(r["Incident ID"] ?? "N/A"),
            "Camera ID": String(r["Camera ID"] ?? "N/A"),
            "Location": String(r["Location"] ?? "N/A"),
            "Severity": String(r["Severity"] ?? "N/A"),
            "Timestamp": String(r["Timestamp"] ?? "N/A"),
            "Status": String(r["Status"] ?? "N/A")
        }));
        const reportSheet = XLSX.utils.json_to_sheet(cleanRows);
        XLSX.utils.book_append_sheet(workbook, reportSheet, "Reports");
        addedSheet = true;
    }

    if (options.includeCharts) {
        const sourceReports = currentlyDisplayedReports || [];

        // 1. Monthly Trend
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const monthCounts = new Array(12).fill(0);
        sourceReports.forEach(r => {
            const d = parseReportDate(r.createdAt || r.timestamp);
            if (d) monthCounts[d.getMonth()]++;
        });
        const monthlyRows = months.map((Month, i) => ({
            Month,
            Reports: Number(monthCounts[i] || 0)
        }));
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(monthlyRows), "Monthly Trend");

        // 2. 24-Hour Detection Trend
        const bins = [0, 0, 0, 0, 0, 0];
        const binLabels = ["00-04h", "04-08h", "08-12h", "12-16h", "16-20h", "20-24h"];
        const now = new Date();
        sourceReports.forEach(r => {
            const d = parseReportDate(r.createdAt || r.timestamp);
            if (d && (now - d) <= 24 * 60 * 60 * 1000) {
                const idx = Math.min(5, Math.floor(d.getHours() / 4));
                bins[idx]++;
            }
        });
        const trendRows = binLabels.map((Window, i) => ({
            Window,
            Detections: Number(bins[i] || 0)
        }));
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(trendRows), "Detection Trend");

        // 3. Severity Distribution
        let severeCount = 0;
        let mediumCount = 0;
        let lowCount = 0;
        sourceReports.forEach(r => {
            const sev = (r.severity || '').toLowerCase();
            if (sev === 'critical' || sev === 'severe' || sev === 'high') {
                severeCount++;
            } else if (sev === 'medium') {
                mediumCount++;
            } else {
                lowCount++;
            }
        });
        const severityRows = [
            { Severity: "Critical / Severe / High", Count: severeCount },
            { Severity: "Medium", Count: mediumCount },
            { Severity: "Normal / Low", Count: lowCount }
        ];
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(severityRows), "Severity Distribution");

        // 4. Camera Activity
        const camCounts = {};
        sourceReports.forEach(r => {
            const camId = r.cameraId || r.camId;
            if (camId) camCounts[camId] = (camCounts[camId] || 0) + 1;
        });
        const total = sourceReports.length || 1;
        const activeCams = (allCameras || []).map(c => c.camId || c.id).filter(Boolean);
        const camList = activeCams.length ? activeCams : Object.keys(camCounts);
        const cameraRows = camList.map(camId => {
            const count = camCounts[camId] || 0;
            return {
                "Camera ID": camId,
                Reports: count,
                "Share (%)": Math.round((count / total) * 100)
            };
        });
        if (cameraRows.length) {
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(cameraRows), "Camera Activity");
        }

        addedSheet = true;
    }

    if (!addedSheet) {
        return alert("Select at least one section to export.");
    }

    XLSX.writeFile(workbook, `reports_export_${Date.now()}.xlsx`);
}

async function exportToPDF(options) {
    const rowsData = prepareExportData();
    if (options.includeTable && rowsData.length === 0 && !options.includeCharts && !options.includeStats) {
        return alert("No data available to export.");
    }

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('landscape');
    let cursorY = 16;

    pdf.setFontSize(16);
    pdf.text("RiverSight Incident & Detection Reports", 14, cursorY);
    cursorY += 8;

    if (options.includeStats) {
        pdf.setFontSize(11);
        pdf.text("Summary Metrics", 14, cursorY);
        pdf.autoTable({
            head: [["Metric", "Value"]],
            body: getSummaryStatsRows(),
            startY: cursorY + 3,
            theme: 'grid',
            headStyles: { fillColor: [17, 17, 17] }
        });
        cursorY = pdf.lastAutoTable.finalY + 10;
    }

    if (options.includeCharts) {
        const chartCanvas = getChartsExportCanvas();
        const chartImgData = chartCanvas ? chartCanvas.toDataURL('image/png') : null;
        if (chartImgData) {
            if (cursorY > 110) {
                pdf.addPage();
                cursorY = 16;
            }
            pdf.setFontSize(11);
            pdf.text("Charts & Analytics", 14, cursorY);
            pdf.addImage(chartImgData, 'PNG', 14, cursorY + 3, 268, 150);
            cursorY += 158;
        }
    }

    if (options.includeTable) {
        if (cursorY > 150) {
            pdf.addPage();
            cursorY = 16;
        }
        pdf.setFontSize(11);
        pdf.text("Incident & Detection Records", 14, cursorY);

        const headers = [["Incident ID", "Camera ID", "Location", "Severity", "Timestamp", "Status"]];
        const bodyRows = rowsData.map(r => [
            r["Incident ID"],
            r["Camera ID"],
            r["Location"],
            r["Severity"],
            r["Timestamp"],
            r["Status"]
        ]);

        pdf.autoTable({
            head: headers,
            body: bodyRows,
            startY: cursorY + 3,
            theme: 'striped',
            headStyles: { fillColor: [17, 17, 17] }
        });
    }

    pdf.save(`reports_export_${Date.now()}.pdf`);
}

async function printReportWithOptions(options) {
    document.body.classList.toggle('print-hide-stats', !options.includeStats);
    document.body.classList.toggle('print-hide-charts', !options.includeCharts);
    document.body.classList.toggle('print-hide-table', !options.includeTable);

    let snapshotContainer = document.getElementById('print-charts-snapshot');
    if (options.includeCharts) {
        const chartCanvas = getChartsExportCanvas();
        const chartImgData = chartCanvas ? chartCanvas.toDataURL('image/png') : null;
        if (chartImgData) {
            if (!snapshotContainer) {
                snapshotContainer = document.createElement('div');
                snapshotContainer.id = 'print-charts-snapshot';
                snapshotContainer.className = 'print-charts-snapshot';
                document.querySelector('.main')?.prepend(snapshotContainer);
            }
            snapshotContainer.innerHTML = `<img src="${chartImgData}" alt="Report charts snapshot">`;
        }
    }

    const cleanup = () => {
        document.body.classList.remove('print-hide-stats', 'print-hide-charts', 'print-hide-table');
        snapshotContainer?.remove();
        window.removeEventListener('afterprint', cleanup);
    };

    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
}

const closeProfileMenu = () => {
    profileMenu.classList.remove('open');
    profileToggle.setAttribute('aria-expanded', 'false');
};

exportForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const options = {
        includeStats: Boolean(includeStatsInput?.checked),
        includeCharts: Boolean(includeChartsInput?.checked),
        includeTable: Boolean(includeTableInput?.checked)
    };

    if (!options.includeStats && !options.includeCharts && !options.includeTable) {
        return alert("Please select at least one section to include.");
    }

    closeExportModal();

    if (pendingExportFormat === 'pdf') {
        await exportToPDF(options);
    } else if (pendingExportFormat === 'excel') {
        await exportToExcel(options);
    } else if (pendingExportFormat === 'csv') {
        exportToCSV();
    } else if (pendingExportFormat === 'print') {
        await printReportWithOptions(options);
    }
});

profileToggle.addEventListener('click', () => {
    const isOpen = profileMenu.classList.toggle('open');
    profileToggle.setAttribute('aria-expanded', String(isOpen));
});

document.addEventListener('click', (event) => {
    if (!profileMenu.contains(event.target)) {
        closeProfileMenu();
    }
});

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeProfileMenu();
    }
});

applyFiltersBtn.addEventListener('click', applyFilters);
resetFiltersBtn.addEventListener('click', () => {
    resetFilters();
    displayReports(allReports);
});

document.getElementById('pdf-export-btn')?.addEventListener('click', () => openExportModal('pdf'));
document.getElementById('excel-export-btn')?.addEventListener('click', () => openExportModal('excel'));
document.getElementById('csv-export-btn')?.addEventListener('click', () => openExportModal('csv'));
document.getElementById('print-btn')?.addEventListener('click', () => openExportModal('print'));