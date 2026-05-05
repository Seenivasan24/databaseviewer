/**
 * Meta Data Analyzer — Frontend Logic
 * Handles file upload, service rendering, detail views, and SQL queries.
 */

// ── State ──
let appState = {
    services: [],
    currentService: null,
    filename: ''
};

// ── Init ──
document.addEventListener('DOMContentLoaded', () => {
    initUpload();
    lucide.createIcons();
});

// ══════════════════════════════════════
//  FILE UPLOAD
// ══════════════════════════════════════

function initUpload() {
    const zone = document.getElementById('uploadZone');
    const input = document.getElementById('fileInput');
    const browseBtn = document.getElementById('btnBrowse');

    browseBtn.addEventListener('click', (e) => { e.stopPropagation(); input.click(); });
    zone.addEventListener('click', () => input.click());
    input.addEventListener('change', (e) => { if (e.target.files.length) handleFile(e.target.files[0]); });

    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag-over');
        if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
    });
}

async function handleFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
        showToast('Invalid file type. Use .xlsx, .xls, or .csv', 'error');
        return;
    }

    document.getElementById('uploadZone').style.display = 'none';
    document.getElementById('uploadProgress').style.display = 'block';

    const formData = new FormData();
    formData.append('file', file);

    try {
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await res.json();

        if (!res.ok || data.error) throw new Error(data.error || 'Upload failed');

        appState.services = data.services;
        appState.filename = data.filename;

        showDashboard();
        showToast(`Loaded ${data.service_count} service(s) from ${data.filename}`, 'success');
    } catch (err) {
        showToast(err.message, 'error');
        document.getElementById('uploadZone').style.display = 'block';
        document.getElementById('uploadProgress').style.display = 'none';
    }
}

// ══════════════════════════════════════
//  URL SCRAPER
// ══════════════════════════════════════

async function scrapeUrl() {
    const input = document.getElementById('urlInput');
    const url = input.value.trim();
    if (!url) { showToast('Please enter a URL', 'error'); return; }

    const btn = document.getElementById('btnScrapeUrl');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span>';

    try {
        const res = await fetch('/api/scrape-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: url })
        });
        const data = await res.json();

        if (!res.ok || data.error) throw new Error(data.error || 'Scraping failed');

        appState.services = data.services;
        appState.filename = data.filename;

        showDashboard();
        showToast('URL scraped and data added to dashboard!', 'success');
        input.value = '';
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="search"></i> Scrape';
        lucide.createIcons();
    }
}

// ══════════════════════════════════════
//  DASHBOARD
// ══════════════════════════════════════

function showDashboard() {
    document.getElementById('uploadSection').style.display = 'none';
    document.getElementById('dashboardSection').style.display = 'block';
    document.getElementById('detailSection').style.display = 'none';
    document.getElementById('headerActions').style.display = 'flex';
    document.getElementById('fileName').textContent = appState.filename;

    renderSummary();
    renderServiceCards();
    lucide.createIcons();
}

function renderSummary() {
    const s = appState.services;
    document.getElementById('totalServices').textContent = s.length;
    document.getElementById('totalRows').textContent = formatNum(s.reduce((a, b) => a + b.total_rows, 0));
    document.getElementById('totalNulls').textContent = formatNum(s.reduce((a, b) => a + b.total_nulls, 0));
    document.getElementById('totalDuplicates').textContent = formatNum(s.reduce((a, b) => a + b.duplicate_rows, 0));
}

function getNullSeverity(nullPct) {
    if (nullPct === 0) return { cls: 'severity-good', label: 'Clean' };
    if (nullPct < 5) return { cls: 'severity-low', label: 'Low' };
    if (nullPct < 15) return { cls: 'severity-medium', label: 'Medium' };
    if (nullPct < 30) return { cls: 'severity-high', label: 'High' };
    return { cls: 'severity-critical', label: 'Critical' };
}

function renderServiceCards() {
    const grid = document.getElementById('servicesGrid');
    grid.innerHTML = '';

    appState.services.forEach((svc, i) => {
        const totalCells = svc.total_rows * svc.total_cols;
        const nullPct = totalCells > 0 ? ((svc.total_nulls / totalCells) * 100).toFixed(1) : 0;
        const dupePct = svc.total_rows > 0 ? ((svc.duplicate_rows / svc.total_rows) * 100).toFixed(1) : 0;
        const severity = getNullSeverity(parseFloat(nullPct));

        const card = document.createElement('div');
        card.className = 'service-card';
        card.style.animationDelay = `${i * 0.06}s`;
        card.innerHTML = `
            <div class="card-header">
                <div class="card-title"><i data-lucide="server"></i> ${escapeHtml(svc.name)}</div>
                <span class="severity-badge ${severity.cls}">${severity.label}</span>
            </div>
            
            <div class="card-meta">
                <span class="meta-chip"><i data-lucide="columns-3"></i> ${svc.total_cols} Columns</span>
                <span class="meta-chip"><i data-lucide="hash"></i> ${svc.table_name}</span>
            </div>

            <div class="card-stats-grid">
                <div class="card-stat-box">
                    <div class="stat-icon stat-icon-rows"><i data-lucide="rows-3"></i></div>
                    <div>
                        <span class="card-stat-value">${formatNum(svc.total_rows)}</span>
                        <span class="card-stat-label">Rows</span>
                    </div>
                </div>
                <div class="card-stat-box">
                    <div class="stat-icon stat-icon-nulls"><i data-lucide="alert-triangle"></i></div>
                    <div>
                        <span class="card-stat-value">${formatNum(svc.total_nulls)}</span>
                        <span class="card-stat-label">Nulls</span>
                    </div>
                </div>
                <div class="card-stat-box">
                    <div class="stat-icon stat-icon-dupes"><i data-lucide="copy"></i></div>
                    <div>
                        <span class="card-stat-value">${formatNum(svc.duplicate_rows)}</span>
                        <span class="card-stat-label">Dupes</span>
                    </div>
                </div>
            </div>

            <div class="card-bar-section">
                <div class="bar-row">
                    <span class="bar-label">Null %</span>
                    <div class="bar-track">
                        <div class="bar-fill ${severity.cls}" style="width: ${Math.min(nullPct, 100)}%"></div>
                    </div>
                    <span class="bar-value">${nullPct}%</span>
                </div>
                <div class="bar-row">
                    <span class="bar-label">Dupe %</span>
                    <div class="bar-track">
                        <div class="bar-fill severity-dupes" style="width: ${Math.min(dupePct, 100)}%"></div>
                    </div>
                    <span class="bar-value">${dupePct}%</span>
                </div>
            </div>

            <button class="btn btn-primary card-view-btn" onclick="viewService('${escapeAttr(svc.name)}')">
                <i data-lucide="search"></i> View & Query
            </button>
        `;
        grid.appendChild(card);
    });
}

// ══════════════════════════════════════
//  SERVICE DETAIL
// ══════════════════════════════════════

async function viewService(serviceName) {
    showLoading('Loading service details...');

    try {
        const res = await fetch(`/api/service/${encodeURIComponent(serviceName)}`);
        const data = await res.json();

        if (!res.ok || data.error) throw new Error(data.error || 'Failed to load service');

        appState.currentService = data;
        renderDetail(data);
        hideLoading();
    } catch (err) {
        hideLoading();
        showToast(err.message, 'error');
    }
}

function renderDetail(data) {
    document.getElementById('dashboardSection').style.display = 'none';
    document.getElementById('detailSection').style.display = 'block';

    document.getElementById('detailServiceName').textContent = data.service_name;
    document.getElementById('detailTableName').textContent = data.table_name;

    const statsEl = document.getElementById('detailStats');
    const p = data.profile;
    const totalCells = p.total_rows * p.total_cols;
    const nullPct = totalCells > 0 ? ((p.total_nulls / totalCells) * 100).toFixed(1) : 0;
    const dupePct = p.total_rows > 0 ? ((p.duplicate_rows / p.total_rows) * 100).toFixed(1) : 0;

    statsEl.innerHTML = `
        <div class="detail-stat-card">
            <span class="stat-val" style="color:var(--info)">${formatNum(p.total_rows)}</span>
            <span class="stat-lbl">Total Rows</span>
        </div>
        <div class="detail-stat-card">
            <span class="stat-val" style="color:var(--accent-1)">${p.total_cols}</span>
            <span class="stat-lbl">Columns</span>
        </div>
        <div class="detail-stat-card">
            <span class="stat-val" style="color:var(--warning)">${formatNum(p.total_nulls)}</span>
            <span class="stat-lbl">Total Nulls (${nullPct}%)</span>
        </div>
        <div class="detail-stat-card">
            <span class="stat-val" style="color:var(--danger)">${formatNum(p.duplicate_rows)}</span>
            <span class="stat-lbl">Duplicate Rows (${dupePct}%)</span>
        </div>
    `;

    renderColumnStats(p.columns);
    renderPreview(data.preview);

    document.getElementById('queryInput').value = `SELECT * FROM ${data.table_name} LIMIT 10`;
    fetchTableList();
    switchTab('columns');
    lucide.createIcons();
}

function renderColumnStats(columns) {
    const tbody = document.getElementById('columnStatsBody');
    tbody.innerHTML = '';

    columns.forEach((col, i) => {
        const nullClass = col.null_pct > 50 ? 'danger' : '';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="color:var(--text-muted)">${i + 1}</td>
            <td><strong>${escapeHtml(col.name)}</strong></td>
            <td><span class="type-badge">${col.type}</span></td>
            <td>${formatNum(col.total)}</td>
            <td class="null-badge ${nullClass}">${formatNum(col.nulls)}</td>
            <td class="null-badge ${nullClass}">${col.null_pct}%</td>
            <td>${formatNum(col.duplicates)}</td>
            <td>${formatNum(col.unique)}</td>
        `;
        tbody.appendChild(tr);
    });
}

function renderPreview(preview) {
    document.getElementById('previewInfo').textContent = `Showing ${preview.showing} of ${formatNum(preview.total_rows)} rows`;

    const thead = document.getElementById('previewHead');
    thead.innerHTML = '<tr>' + preview.columns.map(c => `<th>${escapeHtml(c)}</th>`).join('') + '</tr>';

    const tbody = document.getElementById('previewBody');
    tbody.innerHTML = '';
    preview.rows.forEach(row => {
        const tr = document.createElement('tr');
        tr.innerHTML = preview.columns.map(c => {
            const val = row[c];
            return val === null || val === undefined
                ? `<td class="cell-null">NULL</td>`
                : `<td>${escapeHtml(String(val))}</td>`;
        }).join('');
        tbody.appendChild(tr);
    });
}

async function fetchTableList() {
    try {
        const res = await fetch('/api/tables');
        const data = await res.json();
        if (data.success) {
            const helpEl = document.getElementById('queryHelp');
            const tables = data.tables.map(t => `<strong>${t.table_name}</strong>`).join(', ');
            helpEl.innerHTML = `<i data-lucide="info" style="width:14px;height:14px;flex-shrink:0"></i> Available tables: ${tables}`;
            lucide.createIcons();
        }
    } catch (e) { /* silent */ }
}

// ══════════════════════════════════════
//  SQL QUERY
// ══════════════════════════════════════

async function runQuery() {
    const queryInput = document.getElementById('queryInput');
    const sql = queryInput.value.trim();
    if (!sql) { showToast('Please enter a SQL query', 'error'); return; }

    const resultsDiv = document.getElementById('queryResults');
    const errorDiv = document.getElementById('queryError');
    resultsDiv.style.display = 'none';
    errorDiv.style.display = 'none';

    const btn = document.getElementById('btnRunQuery');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Running...';

    try {
        const res = await fetch('/api/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: sql })
        });
        const data = await res.json();

        if (!res.ok || data.error) throw new Error(data.error || 'Query failed');

        document.getElementById('resultCount').textContent = `${data.row_count} row${data.row_count !== 1 ? 's' : ''}`;

        const thead = document.getElementById('queryResultsHead');
        thead.innerHTML = '<tr>' + data.columns.map(c => `<th>${escapeHtml(c)}</th>`).join('') + '</tr>';

        const tbody = document.getElementById('queryResultsBody');
        tbody.innerHTML = '';
        data.rows.forEach(row => {
            const tr = document.createElement('tr');
            tr.innerHTML = data.columns.map(c => {
                const val = row[c];
                return val === null || val === undefined
                    ? `<td class="cell-null">NULL</td>`
                    : `<td>${escapeHtml(String(val))}</td>`;
            }).join('');
            tbody.appendChild(tr);
        });

        resultsDiv.style.display = 'block';
        lucide.createIcons();
    } catch (err) {
        document.getElementById('queryErrorText').textContent = err.message;
        errorDiv.style.display = 'flex';
        lucide.createIcons();
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="play"></i> Run Query';
        lucide.createIcons();
    }
}

// ══════════════════════════════════════
//  TABS
// ══════════════════════════════════════

function switchTab(tabName) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
    const tabMap = { columns: 'tabColumns', preview: 'tabPreview', query: 'tabQuery' };
    document.getElementById(tabMap[tabName]).classList.add('active');
}

// ══════════════════════════════════════
//  UTILITIES
// ══════════════════════════════════════

function resetApp() {
    appState = { services: [], currentService: null, filename: '' };
    document.getElementById('uploadSection').style.display = 'flex';
    document.getElementById('dashboardSection').style.display = 'none';
    document.getElementById('detailSection').style.display = 'none';
    document.getElementById('headerActions').style.display = 'none';
    document.getElementById('uploadZone').style.display = 'block';
    document.getElementById('uploadProgress').style.display = 'none';
    document.getElementById('fileInput').value = '';
}

function formatNum(n) {
    if (n === null || n === undefined) return '0';
    return Number(n).toLocaleString();
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

function escapeAttr(str) {
    return str.replace(/'/g, "\\'").replace(/"/g, '\\"');
}

function showLoading(text) {
    document.getElementById('loadingText').textContent = text || 'Processing...';
    document.getElementById('loadingOverlay').style.display = 'flex';
}

function hideLoading() {
    document.getElementById('loadingOverlay').style.display = 'none';
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : 'info';
    toast.innerHTML = `<i data-lucide="${icon}"></i> <span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    lucide.createIcons();
    setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, 4000);
}
