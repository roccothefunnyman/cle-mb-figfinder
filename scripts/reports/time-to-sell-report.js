/**
 * TIME TO SELL REPORT
 * ===================
 * Shows how long items took to sell (days from listing to sale).
 * Only includes items that have actually sold.
 *
 * Usage: node time-to-sell-report.js [month year | all]
 * Examples:
 *   node time-to-sell-report.js           (prior month)
 *   node time-to-sell-report.js 1 2026    (January 2026)
 *   node time-to-sell-report.js all       (all time)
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
const MY_STORE_NAME = cleanEnv(process.env.STORE_NAME);
if (!MY_STORE_NAME) {
    console.error('Error: STORE_NAME not set in .env file. This is your BrickLink seller username.');
    process.exit(1);
}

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

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function getDateRange() {
    const args = process.argv.slice(2);

    if (args[0] === 'all') {
        const from = new Date(2020, 0, 1);
        const to = new Date();
        return {
            from, to,
            monthName: `All Time (Jan 2020 - ${to.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`,
            fileKey: 'all_time'
        };
    }

    if (args.length >= 2) {
        const month = parseInt(args[0]) - 1;
        const year = parseInt(args[1]);
        const firstOfMonth = new Date(year, month, 1);
        const lastOfMonth = new Date(year, month + 1, 0);
        return {
            from: firstOfMonth,
            to: new Date(year, month, lastOfMonth.getDate(), 23, 59, 59, 999),
            monthName: firstOfMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
            fileKey: `${year}_${String(month + 1).padStart(2, '0')}`
        };
    }

    // Default: prior month
    const now = new Date();
    const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastOfPriorMonth = new Date(firstOfThisMonth - 1);
    const month = lastOfPriorMonth.getMonth();
    const year = lastOfPriorMonth.getFullYear();
    const firstOfMonth = new Date(year, month, 1);
    const lastOfMonth = new Date(year, month + 1, 0);

    return {
        from: firstOfMonth,
        to: new Date(year, month, lastOfMonth.getDate(), 23, 59, 59, 999),
        monthName: firstOfMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        fileKey: `${year}_${String(month + 1).padStart(2, '0')}`
    };
}

function isInDateRange(dateStr, from, to) {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    return d >= from && d <= to;
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatCurrency(amount) {
    const num = parseFloat(amount);
    return isNaN(num) ? '$0.00' : '$' + num.toFixed(2);
}

// Color hex lookup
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

function getColorHex(colorId) { return COLOR_HEX[colorId] || '#cccccc'; }

function getSpeedClass(days) {
    if (days <= 7) return 'speed-fast';
    if (days <= 30) return 'speed-good';
    if (days <= 90) return 'speed-medium';
    if (days <= 180) return 'speed-slow';
    return 'speed-very-slow';
}

function generateHTML(soldItems, monthName) {
    const today = new Date();

    // Sort by days to sell ascending (fastest first), unknown (-1) at end
    const sortedItems = [...soldItems].sort((a, b) => {
        if (a.daysToSell === -1 && b.daysToSell === -1) return 0;
        if (a.daysToSell === -1) return 1;
        if (b.daysToSell === -1) return -1;
        return a.daysToSell - b.daysToSell;
    });

    // Calculate stats (only for items with known days)
    const knownItems = sortedItems.filter(i => i.daysToSell >= 0);
    const unknownItems = sortedItems.filter(i => i.daysToSell === -1);

    const totalSold = sortedItems.length;
    const totalRevenue = sortedItems.reduce((sum, i) => sum + i.salePrice * i.qtySold, 0);
    const avgDays = knownItems.length > 0 ? Math.round(knownItems.reduce((sum, i) => sum + i.daysToSell, 0) / knownItems.length) : 0;
    const medianDays = knownItems.length > 0 ? knownItems[Math.floor(knownItems.length / 2)].daysToSell : 0;

    const fastSellers = knownItems.filter(i => i.daysToSell <= 7).length;
    const under30Days = knownItems.filter(i => i.daysToSell <= 30).length;
    const over90Days = knownItems.filter(i => i.daysToSell > 90).length;
    const over180Days = knownItems.filter(i => i.daysToSell > 180).length;

    const fastest = knownItems[0];
    const slowest = knownItems[knownItems.length - 1];

    // Prepare data for JavaScript
    const jsData = sortedItems.map(item => ({
        no: item.itemNo,
        nm: item.name,
        t: item.type,
        cid: item.colorId,
        cn: item.colorName,
        ch: item.colorHex,
        q: item.qtySold,
        sp: item.salePrice,
        sd: item.saleDate,
        ld: item.listDate,
        d: item.daysToSell,
        oid: item.orderId
    }));

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Time to Sell Report - ${monthName}</title>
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
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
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
        .stat-card.success { background: linear-gradient(135deg, var(--lego-green) 0%, #2e9d54 100%); color: white; }
        .stat-card.warning { background: linear-gradient(135deg, var(--lego-orange) 0%, #ff9933 100%); color: white; }
        .stat-card.danger { background: linear-gradient(135deg, var(--lego-red) 0%, #e02010 100%); color: white; }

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

        .btn { padding: 10px 18px; border: none; border-radius: 8px; font-size: 0.9rem; font-weight: 600; cursor: pointer; }
        .btn-primary { background: var(--lego-red); color: white; }
        .btn-primary:hover { background: #a81508; }

        .pagination {
            display: flex; gap: 8px; align-items: center; justify-content: center;
            margin-bottom: 16px; flex-wrap: wrap;
        }
        .pagination button {
            padding: 8px 16px; border: 2px solid var(--border-light);
            border-radius: 6px; background: white; cursor: pointer; font-weight: 600;
        }
        .pagination button:hover { border-color: var(--lego-blue); }
        .pagination button:disabled { opacity: 0.5; cursor: not-allowed; }
        .pagination button.active { background: var(--lego-blue); color: white; border-color: var(--lego-blue); }
        .page-info { font-size: 0.9rem; color: var(--text-secondary); }

        .legend {
            display: flex; gap: 16px; flex-wrap: wrap; padding: 12px 20px;
            background: #f8f9fa; border-radius: 8px; margin-bottom: 16px; font-size: 0.8rem;
        }
        .legend-item { display: flex; align-items: center; gap: 6px; }
        .legend-dot { width: 10px; height: 10px; border-radius: 50%; }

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
        .item-name { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

        .type-badge { padding: 3px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: 600; text-transform: uppercase; }
        .type-part { background: var(--lego-yellow); color: #333; }
        .type-minifig { background: var(--lego-blue); color: white; }
        .type-set { background: var(--lego-red); color: white; }

        .color-cell { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; }
        .color-swatch { width: 16px; height: 16px; border-radius: 3px; border: 1px solid rgba(0,0,0,0.15); flex-shrink: 0; }

        .num-cell { text-align: center; font-weight: 600; }
        .price-cell { text-align: right; font-family: 'SF Mono', Monaco, monospace; font-size: 0.85rem; }
        .date-cell { font-size: 0.8rem; color: var(--text-secondary); white-space: nowrap; }

        .speed-fast { color: var(--lego-green); font-weight: 700; }
        .speed-good { color: #17a2b8; }
        .speed-medium { color: var(--lego-orange); }
        .speed-slow { color: #dc3545; }
        .speed-very-slow { color: #721c24; font-weight: 700; background: #f8d7da; padding: 2px 6px; border-radius: 4px; }
        .speed-unknown { color: #999; }

        .footer { text-align: center; padding: 24px; color: var(--text-secondary); font-size: 0.85rem; }
        .no-results { text-align: center; padding: 60px; color: var(--text-secondary); display: none; }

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
        <h1>Time to Sell Report</h1>
        <div class="header-subtitle">How long items took to sell &mdash; ${monthName} &mdash; Generated ${today.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
    </div>

    <div class="stats-bar">
        <div class="stat-card highlight">
            <div class="stat-label">Avg Days to Sell</div>
            <div class="stat-value">${avgDays}</div>
            <div class="stat-sub">median: ${medianDays} days</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Items Sold</div>
            <div class="stat-value">${totalSold.toLocaleString()}</div>
            <div class="stat-sub">${formatCurrency(totalRevenue)} revenue</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">With Time Data</div>
            <div class="stat-value">${knownItems.length}</div>
            <div class="stat-sub">${totalSold > 0 ? Math.round(knownItems.length/totalSold*100) : 0}% have dates</div>
        </div>
        <div class="stat-card success">
            <div class="stat-label">Fast (&lt;7 days)</div>
            <div class="stat-value">${fastSellers}</div>
            <div class="stat-sub">${knownItems.length > 0 ? Math.round(fastSellers/knownItems.length*100) : 0}% of known</div>
        </div>
        <div class="stat-card warning">
            <div class="stat-label">&gt; 90 Days</div>
            <div class="stat-value">${over90Days}</div>
            <div class="stat-sub">slower movers</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Unknown</div>
            <div class="stat-value">${unknownItems.length}</div>
            <div class="stat-sub">no listing date</div>
        </div>
    </div>

    <div class="legend">
        <div class="legend-item"><span class="legend-dot" style="background: var(--lego-green)"></span> Fast (&lt;7 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #17a2b8"></span> Good (7-30 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: var(--lego-orange)"></span> Medium (31-90 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #dc3545"></span> Slow (91-180 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #721c24"></span> Very Slow (&gt;180 days)</div>
        <div class="legend-item"><span class="legend-dot" style="background: #999"></span> Unknown (no data)</div>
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
            <label>Speed:</label>
            <select id="speedFilter" onchange="applyFilters()">
                <option value="">All</option>
                <option value="fast">Fast (&lt;7 days)</option>
                <option value="good">Good (7-30 days)</option>
                <option value="medium">Medium (31-90 days)</option>
                <option value="slow">Slow (91-180 days)</option>
                <option value="veryslow">Very Slow (&gt;180 days)</option>
                <option value="known">All Known (has date)</option>
                <option value="unknown">Unknown (no data)</option>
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
                    <th data-sort="sp">Sale Price</th>
                    <th data-sort="ld">Listed</th>
                    <th data-sort="sd">Sold</th>
                    <th data-sort="d" class="sorted-asc">Days to Sell</th>
                    <th data-sort="oid">Order</th>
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
        Time to Sell Report &mdash; ${monthName} &mdash; Generated with BrickLink API
    </div>

    <script>
        const allData = ${JSON.stringify(jsData)};
        const PAGE_SIZE = 100;
        let filteredData = [...allData];
        let currentPage = 1;
        let currentSort = { col: 'd', dir: 'asc' };

        function getSpeedClass(days) {
            if (days < 0) return 'speed-unknown';
            if (days <= 7) return 'speed-fast';
            if (days <= 30) return 'speed-good';
            if (days <= 90) return 'speed-medium';
            if (days <= 180) return 'speed-slow';
            return 'speed-very-slow';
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
        function fmtDate(d) { return d ? new Date(d).toLocaleDateString() : '-'; }
        function escHtml(s) { return s ? s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') : ''; }

        function renderRow(item, rank) {
            const img = getImgUrl(item);
            const lt = getLinkType(item.t);
            const sc = getSpeedClass(item.d);
            const daysDisplay = item.d < 0 ? '?' : item.d;
            return '<tr>' +
                '<td class="rank">' + rank + '</td>' +
                '<td class="img-cell">' + (img ? '<img src="'+img+'" class="item-thumb" onerror="this.style.display=\\'none\\'">' : '') + '</td>' +
                '<td class="item-no"><a href="https://www.bricklink.com/v2/catalog/catalogitem.page?'+lt+'='+item.no+'" target="_blank">'+escHtml(item.no)+'</a></td>' +
                '<td class="item-name">'+escHtml(item.nm)+'</td>' +
                '<td class="type-cell"><span class="type-badge type-'+(item.t||'').toLowerCase()+'">'+escHtml(item.t)+'</span></td>' +
                '<td class="color-cell"><span class="color-swatch" style="background:'+(item.ch||'#ccc')+'"></span>'+escHtml(item.cn||'N/A')+'</td>' +
                '<td class="num-cell">'+item.q+'</td>' +
                '<td class="price-cell">'+fmt$(item.sp)+'</td>' +
                '<td class="date-cell">'+fmtDate(item.ld)+'</td>' +
                '<td class="date-cell">'+fmtDate(item.sd)+'</td>' +
                '<td class="num-cell '+sc+'">'+daysDisplay+'</td>' +
                '<td class="num-cell"><a href="https://www.bricklink.com/orderDetail.asp?ID='+item.oid+'" target="_blank">#'+item.oid+'</a></td>' +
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
            const speedF = document.getElementById('speedFilter').value;

            filteredData = allData.filter(item => {
                if (search && !item.no.toLowerCase().includes(search) && !item.nm.toLowerCase().includes(search)) return false;
                if (typeF && item.t !== typeF) return false;
                if (speedF) {
                    const d = item.d;
                    if (speedF === 'unknown' && d >= 0) return false;
                    if (speedF === 'known' && d < 0) return false;
                    if (speedF === 'fast' && (d < 0 || d > 7)) return false;
                    if (speedF === 'good' && (d < 0 || d <= 7 || d > 30)) return false;
                    if (speedF === 'medium' && (d < 0 || d <= 30 || d > 90)) return false;
                    if (speedF === 'slow' && (d < 0 || d <= 90 || d > 180)) return false;
                    if (speedF === 'veryslow' && (d < 0 || d <= 180)) return false;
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
                const dir = (currentSort.col === col && currentSort.dir === 'asc') ? 'desc' : 'asc';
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
            let csv = 'Rank,Item No,Name,Type,Color,Qty,Sale Price,Listed Date,Sale Date,Days to Sell,Order ID\\n';
            filteredData.forEach((item, i) => {
                csv += [
                    i+1,
                    item.no,
                    '"' + (item.nm||'').replace(/"/g,'""') + '"',
                    item.t,
                    '"' + (item.cn||'').replace(/"/g,'""') + '"',
                    item.q,
                    item.sp.toFixed(2),
                    item.ld ? new Date(item.ld).toLocaleDateString() : '',
                    item.sd ? new Date(item.sd).toLocaleDateString() : '',
                    item.d,
                    item.oid
                ].join(',') + '\\n';
            });

            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'time_to_sell_report.csv';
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
    console.log('=== Time to Sell Report Generator ===\n');

    const { from, to, monthName, fileKey } = getDateRange();
    console.log(`Report period: ${monthName}`);
    console.log(`Date range: ${from.toDateString()} to ${to.toDateString()}\n`);

    // Load historical inventory data (from our snapshots)
    const historyFile = require('path').join(__dirname, '..', '..', 'inventory-history.json');
    let historyData = { items: {} };
    let historyCount = 0;
    try {
        if (fs.existsSync(historyFile)) {
            historyData = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
            historyCount = Object.keys(historyData.items).length;
            console.log(`Loaded historical inventory: ${historyCount} items tracked`);
        } else {
            console.log('No historical inventory file found. Run capture-inventory-snapshot.js to improve data coverage.');
        }
    } catch (e) {
        console.log('Could not load historical inventory:', e.message);
    }

    // Fetch current inventory from API
    console.log('Fetching current inventory from API...');
    const invResponse = await makeRequest('/inventories');
    if (!invResponse.data) {
        console.error('Failed to fetch inventory');
        return;
    }

    // Build inventory lookup by item+color - store ALL lots (multiple dates possible)
    const inventoryLookup = {};

    // First, add items from our historical data
    for (const [key, item] of Object.entries(historyData.items)) {
        if (item.dateCreated) {
            inventoryLookup[key] = {
                lots: [new Date(item.dateCreated)],
                colorName: item.colorName,
                colorHex: getColorHex(item.colorId),
                fromHistory: true
            };
        }
    }
    const fromHistory = Object.keys(inventoryLookup).length;

    // Then add/update from current API data
    for (const item of invResponse.data) {
        const key = `${item.item?.type}:${item.item?.no}:${item.color_id}`;
        if (!inventoryLookup[key]) {
            inventoryLookup[key] = {
                lots: [],
                colorName: item.color_name,
                colorHex: getColorHex(item.color_id)
            };
        }
        // Store each lot's date
        if (item.date_created) {
            const lotDate = new Date(item.date_created);
            // Add if not already in lots (avoid duplicates from history)
            if (!inventoryLookup[key].lots.some(d => d.getTime() === lotDate.getTime())) {
                inventoryLookup[key].lots.push(lotDate);
            }
        }
    }

    // Sort each item's lots by date (oldest first)
    for (const key of Object.keys(inventoryLookup)) {
        inventoryLookup[key].lots.sort((a, b) => a - b);
    }

    const fromApi = Object.keys(inventoryLookup).length - fromHistory;
    console.log(`  Found ${Object.keys(inventoryLookup).length} unique item/color combos`);
    console.log(`    From history: ${fromHistory}, From API: ${fromApi}\n`);

    // Fetch orders
    console.log('Fetching orders...');
    const ordersResponse = await makeRequest('/orders');
    if (!ordersResponse.data) {
        console.error('Failed to fetch orders');
        return;
    }

    // Filter to sales in date range
    const sales = ordersResponse.data.filter(o =>
        isInDateRange(o.date_ordered, from, to) && o.seller_name === MY_STORE_NAME
    );
    console.log(`  Found ${sales.length} sales in ${monthName}\n`);

    // Fetch items for each order and match with inventory
    console.log('Fetching order items and matching with inventory...');
    const soldItems = [];
    let matched = 0, unmatched = 0;
    const needsLookup = []; // Items we need to look up by inventory_id

    for (let i = 0; i < sales.length; i++) {
        const order = sales[i];
        if (i % 20 === 0) console.log(`  Processing order ${i + 1}/${sales.length}...`);

        try {
            const itemsResponse = await makeRequest(`/orders/${order.order_id}/items`);
            if (itemsResponse.data) {
                for (const batch of itemsResponse.data) {
                    const items = Array.isArray(batch) ? batch : [batch];
                    for (const item of items) {
                        const key = `${item.item?.type}:${item.item?.no}:${item.color_id}`;
                        const invData = inventoryLookup[key];
                        const saleDate = new Date(order.date_ordered);

                        // Try to find a valid listing date
                        let bestListDate = null;
                        let daysToSell = -1; // -1 means unknown

                        if (invData && invData.lots.length > 0) {
                            // Find the MOST RECENT listing date that's still BEFORE the sale date
                            for (const lotDate of invData.lots) {
                                if (lotDate <= saleDate) {
                                    bestListDate = lotDate;
                                }
                            }
                            if (bestListDate) {
                                daysToSell = Math.floor((saleDate - bestListDate) / (1000 * 60 * 60 * 24));
                                matched++;
                            }
                        }

                        // Build sold item record
                        const soldItem = {
                            itemNo: item.item?.no || '',
                            name: item.item?.name || '',
                            type: item.item?.type || '',
                            colorId: item.color_id || 0,
                            colorName: invData?.colorName || item.color_name || '',
                            colorHex: invData?.colorHex || getColorHex(item.color_id),
                            qtySold: parseInt(item.quantity || 0),
                            salePrice: parseFloat(item.unit_price || 0),
                            saleDate: order.date_ordered,
                            listDate: bestListDate ? bestListDate.toISOString() : null,
                            daysToSell,
                            orderId: order.order_id,
                            inventoryId: item.inventory_id // Keep for lookup
                        };

                        soldItems.push(soldItem);

                        // Track items that need ID lookup
                        if (daysToSell < 0 && item.inventory_id) {
                            needsLookup.push(soldItems.length - 1); // Store index
                        }
                    }
                }
            }
        } catch (e) {
            console.error(`  Error fetching items for order ${order.order_id}: ${e.message}`);
        }

        if (i < sales.length - 1) await sleep(150);
    }

    console.log(`\nFirst pass - matched by item key: ${matched} / ${soldItems.length}`);

    // Second pass: look up items by inventory_id
    if (needsLookup.length > 0) {
        console.log(`\nLooking up ${needsLookup.length} items by inventory ID...`);
        let foundByIdCount = 0;
        let newHistoryItems = 0;

        for (let i = 0; i < needsLookup.length; i++) {
            const idx = needsLookup[i];
            const soldItem = soldItems[idx];

            if (i % 50 === 0 && i > 0) {
                console.log(`  Checked ${i}/${needsLookup.length}...`);
            }

            try {
                const invResponse = await makeRequest(`/inventories/${soldItem.inventoryId}`);
                if (invResponse.data && invResponse.data.date_created) {
                    const listDate = new Date(invResponse.data.date_created);
                    const saleDate = new Date(soldItem.saleDate);

                    if (listDate <= saleDate) {
                        soldItem.listDate = listDate.toISOString();
                        soldItem.daysToSell = Math.floor((saleDate - listDate) / (1000 * 60 * 60 * 24));
                        foundByIdCount++;
                        matched++;

                        // Add to history for future use
                        const key = `${soldItem.type}:${soldItem.itemNo}:${soldItem.colorId}`;
                        if (!historyData.items[key]) {
                            historyData.items[key] = {
                                type: soldItem.type,
                                itemNo: soldItem.itemNo,
                                name: soldItem.name,
                                colorId: soldItem.colorId,
                                colorName: soldItem.colorName,
                                dateCreated: invResponse.data.date_created,
                                firstSeen: new Date().toISOString(),
                                lastSeen: new Date().toISOString()
                            };
                            newHistoryItems++;
                        }
                    }
                }
            } catch (e) {
                // Silently continue - item was deleted
            }

            await sleep(100); // Rate limit
        }

        console.log(`  Found ${foundByIdCount} more items by inventory ID`);

        // Save updated history
        if (newHistoryItems > 0) {
            try {
                fs.writeFileSync(historyFile, JSON.stringify(historyData, null, 2));
                console.log(`  Added ${newHistoryItems} items to history file`);
            } catch (e) {
                console.log(`  Could not save history: ${e.message}`);
            }
        }
    }

    unmatched = soldItems.filter(i => i.daysToSell < 0).length;
    console.log(`\nTotal sold items: ${soldItems.length}`);
    console.log(`  With listing date: ${matched}`);
    console.log(`  Unknown listing date: ${unmatched}`);

    if (soldItems.length === 0) {
        console.log('No sold items found.');
        return;
    }

    // Stats (only for items with known days)
    const knownItems = soldItems.filter(i => i.daysToSell >= 0);
    if (knownItems.length > 0) {
        const avgDays = Math.round(knownItems.reduce((sum, i) => sum + i.daysToSell, 0) / knownItems.length);
        const sorted = [...knownItems].sort((a, b) => a.daysToSell - b.daysToSell);
        console.log(`Stats (items with listing dates):`);
        console.log(`  Average days to sell: ${avgDays}`);
        console.log(`  Fastest: ${sorted[0]?.itemNo} (${sorted[0]?.daysToSell} days)`);
        console.log(`  Slowest: ${sorted[sorted.length-1]?.itemNo} (${sorted[sorted.length-1]?.daysToSell} days)\n`);
    } else {
        console.log(`No items with known listing dates.\n`);
    }

    // Generate HTML
    console.log('Generating HTML report...');
    const html = generateHTML(soldItems, monthName);

    const filename = `time_to_sell_${fileKey}.html`;
    const filepath = require('path').resolve(filename);
    fs.writeFileSync(filepath, html);
    console.log(`\nReport saved: ${filepath}`);

    openInBrowser(filepath);
    console.log('Opening in browser...');
}

main().catch(err => {
    console.error('Error:', err.message);
});
