/**
 * INVENTORY AGE REPORT
 * ====================
 * Shows how long items have been sitting in inventory.
 * Helps identify slow movers that might need price adjustments.
 *
 * Usage: node inventory-age-report.js
 */

const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const { exec } = require('child_process');

require('dotenv').config();

function cleanEnv(val) {
    if (!val) return '';
    return val.replace(/^['";]+|['";]+$/g, '').trim();
}

const CONSUMER_KEY = cleanEnv(process.env.CONSUMER_KEY);
const CONSUMER_SECRET = cleanEnv(process.env.CONSUMER_SECRET);
const ACCESS_TOKEN = cleanEnv(process.env.ACCESS_TOKEN);
const TOKEN_SECRET = cleanEnv(process.env.TOKEN_SECRET);

// OAuth helpers
function generateNonce() { return crypto.randomBytes(16).toString('hex'); }
function generateTimestamp() { return Math.floor(Date.now() / 1000).toString(); }
function percentEncode(str) {
    return encodeURIComponent(str).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function generateSignature(method, url, params, cs, ts) {
    const sorted = Object.keys(params).sort();
    const paramStr = sorted.map(k => `${percentEncode(k)}=${percentEncode(params[k])}`).join('&');
    const base = `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(paramStr)}`;
    const key = `${percentEncode(cs)}&${percentEncode(ts)}`;
    return crypto.createHmac('sha1', key).update(base).digest('base64');
}

function makeRequest(endpoint) {
    return new Promise((resolve, reject) => {
        const baseUrl = 'https://api.bricklink.com/api/store/v1';
        const fullUrl = baseUrl + endpoint;
        const urlParts = new URL(fullUrl);

        const oauthParams = {
            oauth_consumer_key: CONSUMER_KEY,
            oauth_token: ACCESS_TOKEN,
            oauth_signature_method: 'HMAC-SHA1',
            oauth_timestamp: generateTimestamp(),
            oauth_nonce: generateNonce(),
            oauth_version: '1.0'
        };

        oauthParams.oauth_signature = generateSignature(
            'GET',
            `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`,
            oauthParams,
            CONSUMER_SECRET,
            TOKEN_SECRET
        );

        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort()
            .map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}"`)
            .join(', ');

        const req = https.request({
            hostname: urlParts.hostname,
            path: urlParts.pathname + urlParts.search,
            method: 'GET',
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, res => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch (e) { reject(new Error(`Parse error: ${data.substring(0, 200)}`)); }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatCurrency(amount) {
    const num = parseFloat(amount);
    return isNaN(num) ? '$0.00' : '$' + num.toFixed(2);
}

// Color hex lookup (common BrickLink colors)
const COLOR_HEX = {
    0: '#f5f5f5', 1: '#ffffff', 2: '#d9bb7a', 3: '#f3d74a', 4: '#ff7e14', 5: '#c91a09',
    6: '#2e9d54', 7: '#0055bf', 8: '#9b5b31', 9: '#1e90ff', 10: '#76b041', 11: '#0057a6',
    15: '#ffffff', 19: '#e4cd9e', 22: '#81007b', 23: '#004b9b', 25: '#f45c40', 26: '#923978',
    27: '#ffd700', 28: '#958a73', 29: '#d67572', 33: '#5a93db', 34: '#76cd26', 36: '#df6695',
    40: '#eeeeee', 41: '#b5c5d5', 42: '#a0bcac', 43: '#78c1d4', 47: '#e49fa5', 54: '#f6d77b',
    62: '#f0802a', 63: '#769e88', 68: '#f3cf9b', 69: '#d67240', 70: '#6a1c23', 71: '#7c8285',
    72: '#6b6e6a', 73: '#719ebb', 74: '#a0a5a9', 76: '#898b8c', 77: '#fcd372', 78: '#e7a83e',
    79: '#fcfcfc', 80: '#d0d0d0', 82: '#dbac34', 84: '#cc702a', 85: '#5f2683', 86: '#734430',
    88: '#8e5b3f', 89: '#0c1650', 90: '#25b252', 91: '#a5ca18', 93: '#3992bd', 97: '#7a5841',
    99: '#c9ae73', 100: '#f9b7a5', 105: '#f0502a', 110: '#4354a3', 111: '#3f3691', 112: '#475980',
    115: '#a8c72a', 116: '#007f99', 118: '#9cd6cc', 120: '#a0d468', 150: '#9b9a5a', 151: '#99cfd1',
    153: '#ac9898', 154: '#7b2e2f', 155: '#6074a1', 156: '#76868e', 157: '#f7ad63', 158: '#e5e5b0',
    165: '#bd7d85', 178: '#f6c289', 179: '#6a7c8c', 182: '#f08f1c', 191: '#ffb72a', 212: '#93aeba',
    226: '#ffec6c', 227: '#a0a0a0', 232: '#629cb0', 236: '#c9c788', 272: '#1f3c79', 288: '#2c5234',
    297: '#aa7d55', 308: '#352100', 320: '#720012', 321: '#078bc9', 322: '#1498d4', 323: '#80d8f8',
    326: '#dfeea5', 330: '#fed557', 335: '#a0545f', 351: '#f785b1', 373: '#845e84', 378: '#7dbfae',
    379: '#6b1c3a', 450: '#a06040'
};

function getColorHex(colorId) {
    return COLOR_HEX[colorId] || '#cccccc';
}

function getDaysAge(dateStr) {
    if (!dateStr) return 0;
    const created = new Date(dateStr);
    const now = new Date();
    const diffMs = now - created;
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

function generateHTML(itemsData) {
    const today = new Date();

    // Sort by days listed descending (oldest first)
    const sortedItems = [...itemsData].sort((a, b) => b.daysListed - a.daysListed);

    // Calculate stats
    const totalItems = sortedItems.reduce((sum, i) => sum + i.quantity, 0);
    const totalValue = sortedItems.reduce((sum, i) => sum + i.totalValue, 0);
    const uniqueItems = sortedItems.length;
    const avgAge = sortedItems.length > 0 ? Math.round(sortedItems.reduce((sum, i) => sum + i.daysListed, 0) / sortedItems.length) : 0;

    // Age brackets
    const over90Days = sortedItems.filter(i => i.daysListed >= 90);
    const over180Days = sortedItems.filter(i => i.daysListed >= 180);
    const over365Days = sortedItems.filter(i => i.daysListed >= 365);

    const valueOver90Days = over90Days.reduce((sum, i) => sum + i.totalValue, 0);
    const valueOver180Days = over180Days.reduce((sum, i) => sum + i.totalValue, 0);

    const fastestMovers = sortedItems.filter(i => i.daysListed < 7).length;

    // Prepare data for JavaScript (minimal data to reduce HTML size)
    const jsData = sortedItems.map(item => ({
        id: item.inventoryId,
        no: item.itemNo,
        nm: item.name,
        t: item.type,
        cid: item.colorId,
        cn: item.colorName,
        ch: item.colorHex,
        q: item.quantity,
        up: item.unitPrice,
        tv: item.totalValue,
        c: item.condition,
        dc: item.dateCreated,
        d: item.daysListed,
        ds: item.description
    }));

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Inventory Age Report</title>
    <style>
        :root {
            --lego-red: #c91a09;
            --lego-yellow: #f5cd2f;
            --lego-blue: #0055bf;
            --lego-green: #237841;
            --lego-orange: #fe8a18;
            --text-primary: #2d2d2d;
            --text-secondary: #666;
            --bg-primary: #ffffff;
            --bg-secondary: #f8f9fa;
            --border-light: #e9ecef;
        }

        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: var(--bg-secondary);
            color: var(--text-primary);
            line-height: 1.5;
            padding: 24px;
        }

        .header {
            background: var(--bg-primary);
            border-radius: 12px;
            padding: 28px 32px;
            margin-bottom: 24px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
        }

        .header h1 {
            font-size: 1.8rem;
            color: var(--lego-red);
            margin-bottom: 6px;
            display: flex;
            align-items: center;
            gap: 12px;
        }

        .header h1::before {
            content: "";
            display: inline-block;
            width: 6px;
            height: 28px;
            background: linear-gradient(180deg, var(--lego-red) 33%, var(--lego-yellow) 33%, var(--lego-yellow) 66%, var(--lego-blue) 66%);
            border-radius: 3px;
        }

        .header-subtitle { color: var(--text-secondary); font-size: 0.95rem; }

        .stats-bar {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
            gap: 16px;
            margin-bottom: 24px;
        }

        .stat-card {
            background: var(--bg-primary);
            border-radius: 10px;
            padding: 16px 20px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
        }

        .stat-card.highlight { background: linear-gradient(135deg, var(--lego-blue) 0%, #0066dd 100%); color: white; }
        .stat-card.warning { background: linear-gradient(135deg, var(--lego-orange) 0%, #ff9933 100%); color: white; }
        .stat-card.danger { background: linear-gradient(135deg, var(--lego-red) 0%, #e02010 100%); color: white; }
        .stat-card.success { background: linear-gradient(135deg, var(--lego-green) 0%, #2e9d54 100%); color: white; }

        .stat-label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.85; margin-bottom: 4px; }
        .stat-value { font-size: 1.4rem; font-weight: 700; }
        .stat-sub { font-size: 0.75rem; opacity: 0.8; margin-top: 2px; }

        .controls {
            background: var(--bg-primary);
            border-radius: 10px;
            padding: 16px 20px;
            margin-bottom: 24px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            display: flex;
            gap: 16px;
            flex-wrap: wrap;
            align-items: center;
        }

        .search-box { flex: 1; min-width: 200px; position: relative; }
        .search-box input {
            width: 100%;
            padding: 10px 14px 10px 40px;
            border: 2px solid var(--border-light);
            border-radius: 8px;
            font-size: 0.95rem;
        }
        .search-box input:focus { outline: none; border-color: var(--lego-blue); }
        .search-box::before { content: "\\1F50D"; position: absolute; left: 12px; top: 50%; transform: translateY(-50%); }

        .filter-group { display: flex; gap: 8px; align-items: center; }
        .filter-group label { font-size: 0.85rem; color: var(--text-secondary); }
        .filter-group select {
            padding: 8px 12px;
            border: 2px solid var(--border-light);
            border-radius: 8px;
            font-size: 0.9rem;
            background: white;
        }

        .btn {
            padding: 10px 18px;
            border: none;
            border-radius: 8px;
            font-size: 0.9rem;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.2s;
        }
        .btn-primary { background: var(--lego-red); color: white; }
        .btn-primary:hover { background: #a81508; }

        .pagination {
            display: flex;
            gap: 8px;
            align-items: center;
            justify-content: center;
            margin-bottom: 16px;
            flex-wrap: wrap;
        }
        .pagination button {
            padding: 8px 16px;
            border: 2px solid var(--border-light);
            border-radius: 6px;
            background: white;
            cursor: pointer;
            font-weight: 600;
        }
        .pagination button:hover { border-color: var(--lego-blue); }
        .pagination button:disabled { opacity: 0.5; cursor: not-allowed; }
        .pagination button.active { background: var(--lego-blue); color: white; border-color: var(--lego-blue); }
        .page-info { font-size: 0.9rem; color: var(--text-secondary); }

        .table-container {
            background: var(--bg-primary);
            border-radius: 12px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            overflow: hidden;
        }

        table { width: 100%; border-collapse: collapse; }
        thead th {
            background: linear-gradient(135deg, #fafafa, #f0f0f0);
            padding: 14px 12px;
            font-size: 0.8rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--text-secondary);
            text-align: left;
            border-bottom: 2px solid var(--lego-yellow);
            position: sticky;
            top: 0;
            cursor: pointer;
            user-select: none;
            white-space: nowrap;
        }
        thead th:hover { background: #eee; }
        thead th.sorted-asc::after { content: " \\25B2"; color: var(--lego-blue); }
        thead th.sorted-desc::after { content: " \\25BC"; color: var(--lego-blue); }

        tbody td { padding: 12px; border-bottom: 1px solid var(--border-light); font-size: 0.9rem; }
        tbody tr:hover { background: #f8faff; }
        tbody tr:nth-child(even) { background: #fafafa; }
        tbody tr:nth-child(even):hover { background: #f0f4ff; }

        .rank { font-weight: 700; color: var(--lego-blue); text-align: center; width: 50px; }
        .img-cell { width: 50px; padding: 6px; }
        .item-thumb { width: 44px; height: 44px; object-fit: contain; background: #f5f5f5; border-radius: 4px; }
        .item-no { font-family: 'SF Mono', Monaco, monospace; font-size: 0.85rem; }
        .item-no a { color: var(--lego-blue); text-decoration: none; }
        .item-no a:hover { text-decoration: underline; }
        .item-name { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

        .type-badge { padding: 3px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: 600; text-transform: uppercase; }
        .type-part { background: var(--lego-yellow); color: #333; }
        .type-minifig { background: var(--lego-blue); color: white; }
        .type-set { background: var(--lego-red); color: white; }

        .color-cell { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; }
        .color-swatch { width: 16px; height: 16px; border-radius: 3px; border: 1px solid rgba(0,0,0,0.15); flex-shrink: 0; }

        .cond-badge { padding: 2px 6px; border-radius: 3px; font-size: 0.7rem; font-weight: 600; }
        .cond-n { background: var(--lego-green); color: white; }
        .cond-u { background: #6c757d; color: white; }

        .num-cell { text-align: center; font-weight: 600; }
        .price-cell { text-align: right; font-family: 'SF Mono', Monaco, monospace; font-size: 0.85rem; }
        .total-value { color: var(--lego-blue); font-weight: 600; }
        .date-cell { font-size: 0.8rem; color: var(--text-secondary); white-space: nowrap; }

        .age-new { color: var(--lego-green); }
        .age-recent { color: #17a2b8; }
        .age-medium { color: var(--lego-orange); }
        .age-old { color: #dc3545; }
        .age-very-old { color: #721c24; font-weight: 700; background: #f8d7da; padding: 2px 6px; border-radius: 4px; }

        .footer { text-align: center; padding: 24px; color: var(--text-secondary); font-size: 0.85rem; }
        .no-results { text-align: center; padding: 60px; color: var(--text-secondary); display: none; }

        .legend {
            display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 20px;
            background: #f8f9fa; border-radius: 8px; margin-bottom: 16px; font-size: 0.8rem;
        }
        .legend-item { display: flex; align-items: center; gap: 6px; }
        .legend-dot { width: 10px; height: 10px; border-radius: 50%; }

        @media (max-width: 1200px) { .item-name { max-width: 150px; } }
        @media (max-width: 768px) {
            body { padding: 12px; }
            .stats-bar { grid-template-columns: repeat(2, 1fr); gap: 8px; }
            .controls { flex-direction: column; }
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>Inventory Age Report</h1>
        <div class="header-subtitle">How long items have been listed &mdash; Generated ${today.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
    </div>

    <div class="stats-bar">
        <div class="stat-card highlight">
            <div class="stat-label">Average Age</div>
            <div class="stat-value">${avgAge} days</div>
            <div class="stat-sub">${uniqueItems.toLocaleString()} unique lots</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Total Inventory</div>
            <div class="stat-value">${totalItems.toLocaleString()}</div>
            <div class="stat-sub">${formatCurrency(totalValue)} value</div>
        </div>
        <div class="stat-card success">
            <div class="stat-label">Fresh (&lt;7 days)</div>
            <div class="stat-value">${fastestMovers}</div>
            <div class="stat-sub">newly listed</div>
        </div>
        <div class="stat-card warning">
            <div class="stat-label">&gt; 90 Days</div>
            <div class="stat-value">${over90Days.length}</div>
            <div class="stat-sub">${formatCurrency(valueOver90Days)} tied up</div>
        </div>
        <div class="stat-card danger">
            <div class="stat-label">&gt; 180 Days</div>
            <div class="stat-value">${over180Days.length}</div>
            <div class="stat-sub">${formatCurrency(valueOver180Days)} value</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">&gt; 1 Year</div>
            <div class="stat-value">${over365Days.length}</div>
            <div class="stat-sub">oldest items</div>
        </div>
    </div>

    <div class="legend">
        <div class="legend-item"><span class="legend-dot" style="background: var(--lego-green)"></span> New (&lt;30 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #17a2b8"></span> Recent (30-89 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: var(--lego-orange)"></span> Medium (90-179 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #dc3545"></span> Old (180-364 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #721c24"></span> Very Old (&gt;1 year)</div>
    </div>

    <div class="controls">
        <div class="search-box">
            <input type="text" id="searchInput" placeholder="Search items..." oninput="applyFilters()">
        </div>
        <div class="filter-group">
            <label>Type:</label>
            <select id="typeFilter" onchange="applyFilters()">
                <option value="">All Types</option>
                <option value="PART">Parts</option>
                <option value="MINIFIG">Minifigs</option>
                <option value="SET">Sets</option>
            </select>
        </div>
        <div class="filter-group">
            <label>Age:</label>
            <select id="ageFilter" onchange="applyFilters()">
                <option value="">All Ages</option>
                <option value="new">New (&lt;30 days)</option>
                <option value="recent">Recent (30-89 days)</option>
                <option value="medium">Medium (90-179 days)</option>
                <option value="old">Old (180-364 days)</option>
                <option value="veryold">Very Old (&gt;1 year)</option>
            </select>
        </div>
        <div class="filter-group">
            <label>Condition:</label>
            <select id="condFilter" onchange="applyFilters()">
                <option value="">All</option>
                <option value="N">New</option>
                <option value="U">Used</option>
            </select>
        </div>
        <button class="btn btn-primary" onclick="exportCSV()">Export CSV</button>
    </div>

    <div class="pagination" id="pagination"></div>

    <div class="table-container">
        <table id="itemsTable">
            <thead>
                <tr>
                    <th data-sort="rank">#</th>
                    <th></th>
                    <th data-sort="no">Item No</th>
                    <th data-sort="nm">Name</th>
                    <th data-sort="t">Type</th>
                    <th data-sort="cn">Color</th>
                    <th data-sort="q">Qty</th>
                    <th data-sort="up">Unit Price</th>
                    <th data-sort="tv">Total Value</th>
                    <th data-sort="c">Cond</th>
                    <th data-sort="dc">Date Listed</th>
                    <th data-sort="d" class="sorted-desc">Days</th>
                </tr>
            </thead>
            <tbody id="tableBody"></tbody>
        </table>
        <div class="no-results" id="noResults">
            <h3>No items match your filters</h3>
            <p>Try adjusting your search or filters</p>
        </div>
    </div>

    <div class="footer">
        Inventory Age Report &mdash; Generated with BrickLink API
    </div>

    <script>
        const allData = ${JSON.stringify(jsData)};
        const PAGE_SIZE = 100;
        let filteredData = [...allData];
        let currentPage = 1;
        let currentSort = { col: 'd', dir: 'desc' };

        function getAgeClass(days) {
            if (days >= 365) return 'age-very-old';
            if (days >= 180) return 'age-old';
            if (days >= 90) return 'age-medium';
            if (days >= 30) return 'age-recent';
            return 'age-new';
        }

        function getImgUrl(item) {
            const c = item.cid || 0;
            if (item.t === 'PART') return 'https://img.bricklink.com/ItemImage/PN/' + c + '/' + item.no + '.png';
            if (item.t === 'MINIFIG') return 'https://img.bricklink.com/ItemImage/MN/0/' + item.no + '.png';
            if (item.t === 'SET') return 'https://img.bricklink.com/ItemImage/SN/0/' + item.no + '.png';
            return '';
        }

        function getLinkType(t) {
            if (t === 'PART') return 'P';
            if (t === 'MINIFIG') return 'M';
            return 'S';
        }

        function fmt$(n) { return '$' + n.toFixed(2); }

        function escHtml(s) {
            if (!s) return '';
            return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        }

        function renderRow(item, rank) {
            const img = getImgUrl(item);
            const lt = getLinkType(item.t);
            const ac = getAgeClass(item.d);
            const dc = item.dc ? new Date(item.dc).toLocaleDateString() : '-';
            return '<tr>' +
                '<td class="rank">' + rank + '</td>' +
                '<td class="img-cell">' + (img ? '<img src="'+img+'" class="item-thumb" onerror="this.style.display=\\'none\\'">' : '') + '</td>' +
                '<td class="item-no"><a href="https://www.bricklink.com/v2/catalog/catalogitem.page?'+lt+'='+item.no+'" target="_blank">'+escHtml(item.no)+'</a></td>' +
                '<td class="item-name">'+escHtml(item.nm)+'</td>' +
                '<td class="type-cell"><span class="type-badge type-'+(item.t||'').toLowerCase()+'">'+escHtml(item.t)+'</span></td>' +
                '<td class="color-cell"><span class="color-swatch" style="background:'+(item.ch||'#ccc')+'"></span>'+escHtml(item.cn||'N/A')+'</td>' +
                '<td class="num-cell">'+item.q+'</td>' +
                '<td class="price-cell">'+fmt$(item.up)+'</td>' +
                '<td class="price-cell total-value">'+fmt$(item.tv)+'</td>' +
                '<td class="cond-cell"><span class="cond-badge cond-'+(item.c||'u').toLowerCase()+'">'+(item.c||'U')+'</span></td>' +
                '<td class="date-cell">'+dc+'</td>' +
                '<td class="num-cell '+ac+'">'+item.d+'</td>' +
                '</tr>';
        }

        function renderTable() {
            const start = (currentPage - 1) * PAGE_SIZE;
            const pageData = filteredData.slice(start, start + PAGE_SIZE);
            const tbody = document.getElementById('tableBody');

            if (pageData.length === 0) {
                tbody.innerHTML = '';
                document.getElementById('noResults').style.display = 'block';
                return;
            }

            document.getElementById('noResults').style.display = 'none';
            tbody.innerHTML = pageData.map((item, i) => renderRow(item, start + i + 1)).join('');
        }

        function renderPagination() {
            const totalPages = Math.ceil(filteredData.length / PAGE_SIZE);
            const pg = document.getElementById('pagination');

            if (totalPages <= 1) {
                pg.innerHTML = '<span class="page-info">Showing ' + filteredData.length + ' items</span>';
                return;
            }

            let html = '<button onclick="goPage(1)" ' + (currentPage===1?'disabled':'') + '>&laquo;</button>';
            html += '<button onclick="goPage('+(currentPage-1)+')" ' + (currentPage===1?'disabled':'') + '>&lsaquo;</button>';

            const maxButtons = 7;
            let startPage = Math.max(1, currentPage - 3);
            let endPage = Math.min(totalPages, startPage + maxButtons - 1);
            if (endPage - startPage < maxButtons - 1) startPage = Math.max(1, endPage - maxButtons + 1);

            for (let p = startPage; p <= endPage; p++) {
                html += '<button onclick="goPage('+p+')" class="'+(p===currentPage?'active':'')+'">' + p + '</button>';
            }

            html += '<button onclick="goPage('+(currentPage+1)+')" ' + (currentPage===totalPages?'disabled':'') + '>&rsaquo;</button>';
            html += '<button onclick="goPage('+totalPages+')" ' + (currentPage===totalPages?'disabled':'') + '>&raquo;</button>';
            html += '<span class="page-info">Page ' + currentPage + ' of ' + totalPages + ' (' + filteredData.length.toLocaleString() + ' items)</span>';

            pg.innerHTML = html;
        }

        function goPage(p) {
            const totalPages = Math.ceil(filteredData.length / PAGE_SIZE);
            currentPage = Math.max(1, Math.min(p, totalPages));
            renderTable();
            renderPagination();
            window.scrollTo(0, document.querySelector('.table-container').offsetTop - 20);
        }

        function applyFilters() {
            const search = document.getElementById('searchInput').value.toLowerCase();
            const typeF = document.getElementById('typeFilter').value;
            const ageF = document.getElementById('ageFilter').value;
            const condF = document.getElementById('condFilter').value;

            filteredData = allData.filter(item => {
                if (search && !item.no.toLowerCase().includes(search) && !item.nm.toLowerCase().includes(search)) return false;
                if (typeF && item.t !== typeF) return false;
                if (condF && item.c !== condF) return false;
                if (ageF) {
                    const d = item.d;
                    if (ageF === 'new' && d >= 30) return false;
                    if (ageF === 'recent' && (d < 30 || d >= 90)) return false;
                    if (ageF === 'medium' && (d < 90 || d >= 180)) return false;
                    if (ageF === 'old' && (d < 180 || d >= 365)) return false;
                    if (ageF === 'veryold' && d < 365) return false;
                }
                return true;
            });

            sortData();
            currentPage = 1;
            renderTable();
            renderPagination();
        }

        function sortData() {
            const col = currentSort.col;
            const dir = currentSort.dir;
            filteredData.sort((a, b) => {
                let av = a[col], bv = b[col];
                if (typeof av === 'string') {
                    return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
                }
                return dir === 'asc' ? av - bv : bv - av;
            });
        }

        document.querySelectorAll('th[data-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const col = th.dataset.sort;
                const dir = (currentSort.col === col && currentSort.dir === 'desc') ? 'asc' : 'desc';
                currentSort = { col, dir };

                document.querySelectorAll('th').forEach(h => h.classList.remove('sorted-asc', 'sorted-desc'));
                th.classList.add(dir === 'asc' ? 'sorted-asc' : 'sorted-desc');

                sortData();
                currentPage = 1;
                renderTable();
                renderPagination();
            });
        });

        function exportCSV() {
            let csv = 'Rank,Item No,Name,Type,Color,Quantity,Unit Price,Total Value,Condition,Date Listed,Days Listed\\n';
            filteredData.forEach((item, i) => {
                csv += [
                    i+1,
                    item.no,
                    '"' + (item.nm||'').replace(/"/g,'""') + '"',
                    item.t,
                    '"' + (item.cn||'').replace(/"/g,'""') + '"',
                    item.q,
                    item.up.toFixed(2),
                    item.tv.toFixed(2),
                    item.c,
                    item.dc ? new Date(item.dc).toLocaleDateString() : '',
                    item.d
                ].join(',') + '\\n';
            });

            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'inventory_age_report.csv';
            a.click();
            URL.revokeObjectURL(url);
        }

        // Initial render
        renderTable();
        renderPagination();
    </script>
</body>
</html>`;
}

function openInBrowser(filepath) {
    const cmd = process.platform === 'win32' ? `start "" "${filepath}"` :
                process.platform === 'darwin' ? `open "${filepath}"` : `xdg-open "${filepath}"`;
    exec(cmd);
}

async function main() {
    console.log('=== Inventory Age Report Generator ===\n');

    // Fetch inventory
    console.log('Fetching inventory from BrickLink...');
    const response = await makeRequest('/inventories');

    if (!response.data) {
        console.error('Failed to fetch inventory');
        return;
    }

    console.log(`  Found ${response.data.length} inventory lots\n`);

    // Process inventory items
    const itemsData = response.data.map(item => {
        const dateCreated = item.date_created;
        const daysListed = getDaysAge(dateCreated);
        const quantity = parseInt(item.quantity || 0);
        const unitPrice = parseFloat(item.unit_price || 0);

        return {
            inventoryId: item.inventory_id,
            itemNo: item.item?.no || '',
            name: item.item?.name || '',
            type: item.item?.type || '',
            colorId: item.color_id || 0,
            colorName: item.color_name || '',
            colorHex: getColorHex(item.color_id),
            quantity,
            unitPrice,
            totalValue: quantity * unitPrice,
            condition: item.new_or_used || 'U',
            description: item.description || '',
            dateCreated,
            daysListed
        };
    });

    console.log(`Processed ${itemsData.length} inventory items\n`);

    // Stats
    const avgAge = Math.round(itemsData.reduce((sum, i) => sum + i.daysListed, 0) / itemsData.length);
    const oldest = itemsData.reduce((max, i) => i.daysListed > max.daysListed ? i : max, itemsData[0]);
    console.log(`  Average age: ${avgAge} days`);
    console.log(`  Oldest item: ${oldest?.itemNo} (${oldest?.daysListed} days)`);
    console.log(`  Items > 90 days: ${itemsData.filter(i => i.daysListed >= 90).length}`);
    console.log(`  Items > 180 days: ${itemsData.filter(i => i.daysListed >= 180).length}`);
    console.log(`  Items > 1 year: ${itemsData.filter(i => i.daysListed >= 365).length}\n`);

    // Generate HTML
    console.log('Generating HTML report...');
    const html = generateHTML(itemsData);

    const filename = 'inventory_age_report.html';
    const filepath = require('path').resolve(filename);
    fs.writeFileSync(filepath, html);
    console.log(`\nReport saved: ${filepath}`);

    openInBrowser(filepath);
    console.log('Opening in browser...');
}

main().catch(err => {
    console.error('Error:', err.message);
});
