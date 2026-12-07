import { collection, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { auth, db} from "../shared/firebase-config.js";
import { getCachedData, setCachedData, invalidateCache } from "../shared/cache.js";

const profileMenu = document.querySelector('[data-profile-menu]');
const profileToggle = document.querySelector('[data-profile-toggle]');

const startDateInput = document.getElementById('auditStartDate');
const endDateInput = document.getElementById('auditEndDate');
const actionFilterSelect = document.getElementById('auditActionFilter');
const resetFiltersButton = document.getElementById('resetAuditFilters');
const applyFiltersButton = document.getElementById('applyAuditFilters');
const tableBody = document.getElementById('auditLogBody');
const exportCsvButton = document.getElementById('exportAuditCsv');

const totalEventsStat = document.querySelector('[data-stat-total-events]');
const loginEventsStat = document.querySelector('[data-stat-login-events]');
const profileEditsStat = document.querySelector('[data-stat-profile-edits]');
const failedActionsStat = document.querySelector('[data-stat-failed-actions]');

const reloadButton = document.getElementById('reloadAuditLogs');

const prevPageBtn = document.getElementById('prevPageBtn');
const nextPageBtn = document.getElementById('nextPageBtn');
const paginationInfo = document.getElementById('paginationInfo');

let auditLogs = [];
let visibleAuditLogs = [];

let currentPage = 1;
const itemsPerPage = 10;

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        return;
    }
    fetchAuditLogs();

});

const fetchAuditLogs = async (forceRefresh = false) => {
    try {
        if (!forceRefresh) {
            const cachedLogs = getCachedData('audit_logs');
            if (cachedLogs) {
                auditLogs = cachedLogs;
                updateFilterDropdowns(auditLogs);
                applyFilters(true);
                return;
            }
        }

        const auditCollectionRef = collection(db, "audit");
        const q = query(auditCollectionRef, orderBy("timestamp", "desc"), limit(100));
        const auditSnapshot = await getDocs(q);
        
        auditLogs = auditSnapshot.docs.map((doc) => {
            const data = doc.data();
            return {
                id: doc.id,
                user: data.username || data.userName || data.user || 'Unknown User',
                userId: data.userId || data.userID || data.uid || 'N/A',
                role: data.role || 'Unknown Role',
                action: (data.action || 'unknown').toLowerCase(),
                target: data.target || data.targetType || 'System',
                details: data.details || 'No details provided',
                status: (data.status || 'recorded').toLowerCase(),
                timestamp: data.timestamp
            };
        });

        setCachedData('audit_logs', auditLogs, 5);
        updateFilterDropdowns(auditLogs);
        applyFilters(true);
    } catch (error) {
        console.error("Error fetching audit logs:", error);
    }
};

reloadButton?.addEventListener('click', () => {
    invalidateCache('audit_logs');
    fetchAuditLogs(true);
});

function closeProfileMenu() {
    if (!profileMenu || !profileToggle) return;
    profileMenu.classList.remove('open');
    profileToggle.setAttribute('aria-expanded', 'false');
}

function bindProfileMenu() {
    if (!profileMenu || !profileToggle) return;

    profileToggle.addEventListener('click', (event) => {
        event.stopPropagation();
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
}

function parseTimestamp(timestamp) {
    if (!timestamp) return new Date(0);
    if (typeof timestamp.toDate === 'function') {
        return timestamp.toDate();
    }
    if (timestamp.seconds) {
        return new Date(timestamp.seconds * 1000);
    }
    return new Date(timestamp);
}

function formatTimestamp(timestamp) {
    if (!timestamp) return '';
    const date = parseTimestamp(timestamp);
    if (isNaN(date.getTime())) return '';

    return date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
}

function renderTable(rows) {
    if (!tableBody) return;

    if (rows.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align:center; padding:24px; color: var(--muted, #666);">
                    No audit entries match the selected filters.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = rows.map((entry) => `
        <tr>
            <td>${formatTimestamp(entry.timestamp)}</td>
            <td>
                <div class="audit-user-cell">
                    <div class="u-name">${entry.user}</div>
                    <div class="u-email" title="${entry.role}">${entry.role}</div>
                </div>
            </td>
            <td><span class="audit-action-badge ${entry.action}">${entry.action.toUpperCase()}</span></td>
            <td>
                <div class="audit-target">
                    <strong>${entry.target}</strong>
                    <span>${entry.details}</span>
                </div>
            </td>
            <td><span class="audit-status-badge ${entry.status}">${entry.status.toUpperCase()}</span></td>
        </tr>
    `).join('');
}

function renderPaginatedTable() {
    const totalItems = visibleAuditLogs.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));

    if (currentPage > totalPages) {
        currentPage = totalPages;
    }

    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, totalItems);
    const paginatedSlice = visibleAuditLogs.slice(startIndex, endIndex);

    renderTable(paginatedSlice);

    if (paginationInfo) {
        paginationInfo.textContent = totalItems === 0 
            ? 'Showing 0 of 0 events' 
            : `Showing ${startIndex + 1}–${endIndex} of ${totalItems} events`;
    }

    if (prevPageBtn) {
        prevPageBtn.disabled = currentPage <= 1;
        prevPageBtn.style.opacity = currentPage <= 1 ? '0.4' : '1';
        prevPageBtn.style.cursor = currentPage <= 1 ? 'not-allowed' : 'pointer';
    }

    if (nextPageBtn) {
        nextPageBtn.disabled = currentPage >= totalPages;
        nextPageBtn.style.opacity = currentPage >= totalPages ? '0.4' : '1';
        nextPageBtn.style.cursor = currentPage >= totalPages ? 'not-allowed' : 'pointer';
    }
}

prevPageBtn?.addEventListener('click', () => {
    if (currentPage > 1) {
        currentPage--;
        renderPaginatedTable();
    }
});

nextPageBtn?.addEventListener('click', () => {
    const totalPages = Math.ceil(visibleAuditLogs.length / itemsPerPage);
    if (currentPage < totalPages) {
        currentPage++;
        renderPaginatedTable();
    }
});

function updateStats(rows) {
    const loginEvents = rows.filter((entry) => 
        entry.action.toLowerCase().includes('login')
    ).length;

    const profileEdits = rows.filter((entry) => 
        (entry.target || '').toLowerCase().includes('profile')
    ).length;

    const failedActions = rows.filter((entry) => 
        entry.status.toLowerCase() === 'failed'
    ).length;

    if (totalEventsStat) totalEventsStat.textContent = String(rows.length);
    if (loginEventsStat) loginEventsStat.textContent = String(loginEvents);
    if (profileEditsStat) profileEditsStat.textContent = String(profileEdits);
    if (failedActionsStat) failedActionsStat.textContent = String(failedActions);
}

function applyFilters(resetPage = true) {
    if (startDateInput?.value && endDateInput?.value && startDateInput.value > endDateInput.value) {
        endDateInput.setCustomValidity("End date must be on or after the start date.");
        endDateInput.reportValidity();
        return;
    }
    startDateInput?.setCustomValidity("");
    endDateInput?.setCustomValidity("");
    const startDate = startDateInput?.value ? new Date(`${startDateInput.value}T00:00:00`) : null;
    const endDate = endDateInput?.value ? new Date(`${endDateInput.value}T23:59:59`) : null;
    const selectedAction = (actionFilterSelect?.value || 'all').toLowerCase();
    const searchQuery = (globalSearchInput?.value || '').toLowerCase().trim();

    const filteredRows = auditLogs.filter((entry) => {
        const timestamp = parseTimestamp(entry.timestamp);
        const actionMatch = selectedAction === 'all' || entry.action === selectedAction || entry.action.includes(selectedAction);
        const startMatch = !startDate || timestamp >= startDate;
        const endMatch = !endDate || timestamp <= endDate;

        const searchMatch = !searchQuery ||
            (entry.user || '').toLowerCase().includes(searchQuery) ||
            (entry.role || '').toLowerCase().includes(searchQuery) ||
            (entry.action || '').toLowerCase().includes(searchQuery) ||
            (entry.target || '').toLowerCase().includes(searchQuery) ||
            (entry.details || '').toLowerCase().includes(searchQuery) ||
            (entry.status || '').toLowerCase().includes(searchQuery);

        return actionMatch && startMatch && endMatch && searchMatch;
    }).sort((left, right) => parseTimestamp(right.timestamp) - parseTimestamp(left.timestamp));

    visibleAuditLogs = filteredRows;

    if (resetPage) {
        currentPage = 1;
    }

    renderPaginatedTable();
    updateStats(filteredRows);
}

function exportAuditCsv() {
    if (!visibleAuditLogs.length) return;

    const headers = ["Timestamp", "User", "User ID", "Role", "Action", "Target", "Details", "Status"];
    const rows = visibleAuditLogs.map((entry) => [
        formatTimestamp(entry.timestamp),
        entry.user,
        entry.userId,
        entry.role,
        entry.action,
        entry.target,
        entry.details,
        entry.status
    ]);
    const csv = [headers, ...rows]
        .map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))
        .join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `riversight-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function bindFilters() {
    [startDateInput, endDateInput, actionFilterSelect].forEach((control) => {
        control?.addEventListener('change', () => applyFilters(true));
    });

    globalSearchInput?.addEventListener('input', () => applyFilters(true));

    if (resetFiltersButton) {
        resetFiltersButton.addEventListener('click', () => {
            if (startDateInput) startDateInput.value = '';
            if (endDateInput) endDateInput.value = '';
            if (actionFilterSelect) actionFilterSelect.value = 'ALL';
            if (globalSearchInput) globalSearchInput.value = '';
            applyFilters(true);
        });
    }

    if (applyFiltersButton) {
        applyFiltersButton.addEventListener('click', () => applyFilters(true));
    }
}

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

function updateFilterDropdowns(auditLogs) {
    const actions = [...new Set(auditLogs.map(log => {
        if (!log.action) return null;
        return log.action.charAt(0).toUpperCase() + log.action.slice(1);
    }).filter(Boolean))];


    populateSelectOptions(actionFilterSelect, actions, 'All Actions');
}

reloadButton?.addEventListener('click', () => {
    location.reload();

});

exportCsvButton?.addEventListener("click", exportAuditCsv);

bindProfileMenu();
bindFilters();
applyFilters();
