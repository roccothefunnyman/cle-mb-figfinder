/**
 * ITEMS SOLD REPORT
 * =================
 * Generates a detailed report of all items sold in the last month
 * with sortable columns, inventory status, and LEGO-themed styling.
 *
 * Usage: node items-sold-report.js [month] [year]
 * Example: node items-sold-report.js 1 2026  (for January 2026)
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

    // Support: node items-sold-report.js 1 2026              (single month)
    //          node items-sold-report.js 1 2020 1 2026       (date range: from month/year to month/year)
    //          node items-sold-report.js all                 (all time)
    //          node items-sold-report.js                     (prior month - default)

    if (args[0] === 'all') {
        // All time - from Jan 2020 to now
        const from = new Date(2020, 0, 1);
        const to = new Date();
        return {
            from,
            to,
            monthName: `All Time (Jan 2020 - ${to.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`,
            fileKey: 'all_time'
        };
    }

    if (args.length >= 4) {
        // Date range: fromMonth fromYear toMonth toYear
        const fromMonth = parseInt(args[0]) - 1;
        const fromYear = parseInt(args[1]);
        const toMonth = parseInt(args[2]) - 1;
        const toYear = parseInt(args[3]);

        const from = new Date(fromYear, fromMonth, 1);
        const toLastDay = new Date(toYear, toMonth + 1, 0);
        const to = new Date(toYear, toMonth, toLastDay.getDate(), 23, 59, 59, 999);

        const fromStr = from.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        const toStr = to.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

        return {
            from,
            to,
            monthName: `${fromStr} - ${toStr}`,
            fileKey: `${fromYear}${String(fromMonth + 1).padStart(2, '0')}_to_${toYear}${String(toMonth + 1).padStart(2, '0')}`
        };
    }

    if (args.length >= 2) {
        // Single month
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

async function fetchOrderItems(orderId) {
    try {
        const response = await makeRequest(`/orders/${orderId}/items`);
        if (Array.isArray(response.data)) {
            const items = [];
            for (const batch of response.data) {
                if (Array.isArray(batch)) items.push(...batch);
                else items.push(batch);
            }
            return items;
        }
        return [];
    } catch (e) {
        console.error(`  Error fetching items for order ${orderId}: ${e.message}`);
        return [];
    }
}

async function fetchInventory() {
    console.log('Fetching current inventory...');
    const inventory = {};

    try {
        const response = await makeRequest('/inventories');
        if (response.data && Array.isArray(response.data)) {
            for (const item of response.data) {
                const itemNo = item.item?.no || '';
                const colorId = item.color_id || 0;
                const key = `${item.item?.type || ''}:${itemNo}:${colorId}`;

                if (!inventory[key]) {
                    inventory[key] = {
                        itemNo,
                        colorId,
                        type: item.item?.type || '',
                        name: item.item?.name || '',
                        colorName: item.color_name || '',
                        quantity: 0,
                        unitPrice: parseFloat(item.unit_price || 0)
                    };
                }
                inventory[key].quantity += parseInt(item.quantity || 0);
            }
            console.log(`  Found ${Object.keys(inventory).length} unique items in inventory`);
        }
    } catch (e) {
        console.error(`  Error fetching inventory: ${e.message}`);
    }

    return inventory;
}

function generateHTML(itemsData, monthName, inventory) {
    const today = new Date();

    // Sort by revenue descending by default
    const sortedItems = [...itemsData].sort((a, b) => b.totalRevenue - a.totalRevenue);

    // Calculate totals
    const totalQtySold = sortedItems.reduce((sum, i) => sum + i.qtySold, 0);
    const totalRevenue = sortedItems.reduce((sum, i) => sum + i.totalRevenue, 0);
    const totalUniqueItems = sortedItems.length;
    const totalOrders = new Set(sortedItems.flatMap(i => i.orderIds)).size;

    // Generate table rows
    const rowsHtml = sortedItems.map((item, idx) => {
        const invKey = `${item.type}:${item.itemNo}:${item.colorId}`;
        const inStock = inventory[invKey]?.quantity || 0;
        const stockClass = inStock === 0 ? 'out-of-stock' : inStock < 5 ? 'low-stock' : '';

        // Build image URL
        let imgUrl = '';
        const colorParam = item.colorId || 0;
        if (item.type === 'PART') {
            imgUrl = `https://img.bricklink.com/ItemImage/PN/${colorParam}/${item.itemNo}.png`;
        } else if (item.type === 'MINIFIG') {
            imgUrl = `https://img.bricklink.com/ItemImage/MN/0/${item.itemNo}.png`;
        } else if (item.type === 'SET') {
            imgUrl = `https://img.bricklink.com/ItemImage/SN/0/${item.itemNo}.png`;
        }

        return `
            <tr data-revenue="${item.totalRevenue}" data-qty="${item.qtySold}" data-name="${escapeHtml(item.name)}" data-stock="${inStock}">
                <td class="rank">${idx + 1}</td>
                <td class="img-cell">
                    ${imgUrl ? `<img src="${imgUrl}" alt="${item.itemNo}" class="item-thumb" onerror="this.style.display='none'">` : ''}
                </td>
                <td class="item-no"><a href="https://www.bricklink.com/v2/catalog/catalogitem.page?${item.type === 'PART' ? 'P' : item.type === 'MINIFIG' ? 'M' : 'S'}=${item.itemNo}" target="_blank">${escapeHtml(item.itemNo)}</a></td>
                <td class="item-name">${escapeHtml(item.name)}</td>
                <td class="type-cell"><span class="type-badge type-${(item.type || '').toLowerCase()}">${escapeHtml(item.type)}</span></td>
                <td class="color-cell">
                    <span class="color-swatch" style="background-color: ${item.colorHex || '#ccc'}"></span>
                    ${escapeHtml(item.colorName || 'N/A')}
                </td>
                <td class="cat-cell">${escapeHtml(item.categoryName || 'N/A')}</td>
                <td class="num-cell qty-sold">${item.qtySold}</td>
                <td class="num-cell ${stockClass}">${inStock}</td>
                <td class="num-cell">${item.orderCount}</td>
                <td class="price-cell">${formatCurrency(item.avgPrice)}</td>
                <td class="price-cell total">${formatCurrency(item.totalRevenue)}</td>
                <td class="num-cell">${item.weight ? item.weight.toFixed(2) + 'g' : '-'}</td>
            </tr>`;
    }).join('');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Items Sold Report - ${monthName}</title>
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
            display: flex;
            gap: 16px;
            flex-wrap: wrap;
            margin-bottom: 24px;
        }

        .stat-card {
            background: var(--bg-primary);
            border-radius: 10px;
            padding: 18px 24px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            flex: 1;
            min-width: 150px;
        }

        .stat-card.highlight {
            background: linear-gradient(135deg, var(--lego-green) 0%, #2e9d54 100%);
            color: white;
        }

        .stat-label {
            font-size: 0.8rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            opacity: 0.8;
            margin-bottom: 4px;
        }

        .stat-value { font-size: 1.6rem; font-weight: 700; }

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

        .search-box {
            flex: 1;
            min-width: 200px;
            position: relative;
        }

        .search-box input {
            width: 100%;
            padding: 10px 14px 10px 40px;
            border: 2px solid var(--border-light);
            border-radius: 8px;
            font-size: 0.95rem;
        }

        .search-box input:focus {
            outline: none;
            border-color: var(--lego-blue);
        }

        .search-box::before {
            content: "🔍";
            position: absolute;
            left: 12px;
            top: 50%;
            transform: translateY(-50%);
        }

        .filter-group {
            display: flex;
            gap: 8px;
            align-items: center;
        }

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

        .btn-primary {
            background: var(--lego-red);
            color: white;
        }

        .btn-primary:hover { background: #a81508; }

        .table-container {
            background: var(--bg-primary);
            border-radius: 12px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            overflow: hidden;
        }

        table {
            width: 100%;
            border-collapse: collapse;
        }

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
        thead th.sorted-asc::after { content: " ▲"; color: var(--lego-blue); }
        thead th.sorted-desc::after { content: " ▼"; color: var(--lego-blue); }

        tbody td {
            padding: 12px;
            border-bottom: 1px solid var(--border-light);
            font-size: 0.9rem;
        }

        tbody tr:hover { background: #f8faff; }
        tbody tr:nth-child(even) { background: #fafafa; }
        tbody tr:nth-child(even):hover { background: #f0f4ff; }

        .rank {
            font-weight: 700;
            color: var(--lego-blue);
            text-align: center;
            width: 40px;
        }

        .img-cell { width: 50px; padding: 6px; }

        .item-thumb {
            width: 44px;
            height: 44px;
            object-fit: contain;
            background: #f5f5f5;
            border-radius: 4px;
        }

        .item-no {
            font-family: 'SF Mono', Monaco, monospace;
            font-size: 0.85rem;
        }

        .item-no a {
            color: var(--lego-blue);
            text-decoration: none;
        }

        .item-no a:hover { text-decoration: underline; }

        .item-name {
            max-width: 250px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .type-badge {
            padding: 3px 8px;
            border-radius: 4px;
            font-size: 0.7rem;
            font-weight: 600;
            text-transform: uppercase;
        }

        .type-part { background: var(--lego-yellow); color: #333; }
        .type-minifig { background: var(--lego-blue); color: white; }
        .type-set { background: var(--lego-red); color: white; }
        .type-gear { background: #6c757d; color: white; }

        .color-cell {
            display: flex;
            align-items: center;
            gap: 6px;
            font-size: 0.85rem;
        }

        .color-swatch {
            width: 16px;
            height: 16px;
            border-radius: 3px;
            border: 1px solid rgba(0,0,0,0.15);
            flex-shrink: 0;
        }

        .cat-cell { font-size: 0.8rem; color: var(--text-secondary); }

        .num-cell { text-align: center; font-weight: 600; }

        .qty-sold { color: var(--lego-green); }

        .out-of-stock { color: var(--lego-red); font-weight: 700; }
        .low-stock { color: var(--lego-orange); }

        .price-cell {
            text-align: right;
            font-family: 'SF Mono', Monaco, monospace;
            font-size: 0.85rem;
        }

        .price-cell.total { color: var(--lego-red); font-weight: 700; }

        .footer {
            text-align: center;
            padding: 24px;
            color: var(--text-secondary);
            font-size: 0.85rem;
        }

        .no-results {
            text-align: center;
            padding: 60px;
            color: var(--text-secondary);
            display: none;
        }

        @media (max-width: 1200px) {
            .item-name { max-width: 150px; }
            .cat-cell { display: none; }
        }

        @media (max-width: 768px) {
            body { padding: 12px; }
            .stats-bar { gap: 8px; }
            .stat-card { min-width: 100px; padding: 12px 16px; }
            .controls { flex-direction: column; }
            .color-cell span:last-child { display: none; }
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>Items Sold Report</h1>
        <div class="header-subtitle">${monthName} &mdash; Generated ${today.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
    </div>

    <div class="stats-bar">
        <div class="stat-card highlight">
            <div class="stat-label">Total Revenue</div>
            <div class="stat-value">${formatCurrency(totalRevenue)}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Items Sold</div>
            <div class="stat-value">${totalQtySold.toLocaleString()}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Unique Items</div>
            <div class="stat-value">${totalUniqueItems.toLocaleString()}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Orders</div>
            <div class="stat-value">${totalOrders}</div>
        </div>
    </div>

    <div class="controls">
        <div class="search-box">
            <input type="text" id="searchInput" placeholder="Search items..." oninput="filterTable()">
        </div>
        <div class="filter-group">
            <label>Type:</label>
            <select id="typeFilter" onchange="filterTable()">
                <option value="">All Types</option>
                <option value="PART">Parts</option>
                <option value="MINIFIG">Minifigs</option>
                <option value="SET">Sets</option>
            </select>
        </div>
        <div class="filter-group">
            <label>Stock:</label>
            <select id="stockFilter" onchange="filterTable()">
                <option value="">All</option>
                <option value="out">Out of Stock</option>
                <option value="low">Low Stock (&lt;5)</option>
                <option value="in">In Stock</option>
            </select>
        </div>
        <button class="btn btn-primary" onclick="exportCSV()">Export CSV</button>
    </div>

    <div class="table-container">
        <table id="itemsTable">
            <thead>
                <tr>
                    <th data-sort="rank">#</th>
                    <th></th>
                    <th data-sort="itemNo">Item No</th>
                    <th data-sort="name">Name</th>
                    <th data-sort="type">Type</th>
                    <th data-sort="color">Color</th>
                    <th data-sort="category">Category</th>
                    <th data-sort="qtySold">Qty Sold</th>
                    <th data-sort="stock">In Stock</th>
                    <th data-sort="orders">Orders</th>
                    <th data-sort="avgPrice">Avg Price</th>
                    <th data-sort="revenue" class="sorted-desc">Revenue</th>
                    <th data-sort="weight">Weight</th>
                </tr>
            </thead>
            <tbody id="tableBody">
                ${rowsHtml}
            </tbody>
        </table>
        <div class="no-results" id="noResults">
            <h3>No items match your filters</h3>
            <p>Try adjusting your search or filters</p>
        </div>
    </div>

    <div class="footer">
        Items Sold Report &mdash; ${monthName} &mdash; Generated with BrickLink API
    </div>

    <script>
        // Store original data for sorting
        const tableData = ${JSON.stringify(sortedItems.map(item => ({
            itemNo: item.itemNo,
            name: item.name,
            type: item.type,
            colorName: item.colorName,
            categoryName: item.categoryName,
            qtySold: item.qtySold,
            stock: inventory[`${item.type}:${item.itemNo}:${item.colorId}`]?.quantity || 0,
            orderCount: item.orderCount,
            avgPrice: item.avgPrice,
            revenue: item.totalRevenue,
            weight: item.weight
        })))};

        let currentSort = { column: 'revenue', direction: 'desc' };

        function filterTable() {
            const search = document.getElementById('searchInput').value.toLowerCase();
            const typeFilter = document.getElementById('typeFilter').value;
            const stockFilter = document.getElementById('stockFilter').value;
            const rows = document.querySelectorAll('#tableBody tr');
            let visible = 0;

            rows.forEach(row => {
                const text = row.textContent.toLowerCase();
                const type = row.querySelector('.type-badge')?.textContent || '';
                const stock = parseInt(row.dataset.stock) || 0;

                let show = true;
                if (search && !text.includes(search)) show = false;
                if (typeFilter && type !== typeFilter) show = false;
                if (stockFilter === 'out' && stock !== 0) show = false;
                if (stockFilter === 'low' && (stock === 0 || stock >= 5)) show = false;
                if (stockFilter === 'in' && stock < 5) show = false;

                row.style.display = show ? '' : 'none';
                if (show) visible++;
            });

            document.getElementById('noResults').style.display = visible === 0 ? 'block' : 'none';
        }

        // Sortable columns
        document.querySelectorAll('th[data-sort]').forEach(th => {
            th.addEventListener('click', () => {
                const column = th.dataset.sort;
                const direction = currentSort.column === column && currentSort.direction === 'desc' ? 'asc' : 'desc';

                // Update header classes
                document.querySelectorAll('th').forEach(h => h.classList.remove('sorted-asc', 'sorted-desc'));
                th.classList.add(direction === 'asc' ? 'sorted-asc' : 'sorted-desc');

                currentSort = { column, direction };
                sortTable(column, direction);
            });
        });

        function sortTable(column, direction) {
            const tbody = document.getElementById('tableBody');
            const rows = Array.from(tbody.querySelectorAll('tr'));

            const getValue = (row, col) => {
                switch(col) {
                    case 'rank': return parseInt(row.querySelector('.rank')?.textContent) || 0;
                    case 'qtySold': return parseInt(row.dataset.qty) || 0;
                    case 'stock': return parseInt(row.dataset.stock) || 0;
                    case 'revenue': return parseFloat(row.dataset.revenue) || 0;
                    case 'name': return row.dataset.name || '';
                    case 'avgPrice': return parseFloat(row.querySelector('.price-cell')?.textContent.replace('$','')) || 0;
                    case 'orders': return parseInt(row.querySelectorAll('.num-cell')[2]?.textContent) || 0;
                    default: return row.textContent;
                }
            };

            rows.sort((a, b) => {
                let aVal = getValue(a, column);
                let bVal = getValue(b, column);

                if (typeof aVal === 'string') {
                    return direction === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
                }
                return direction === 'asc' ? aVal - bVal : bVal - aVal;
            });

            // Re-number ranks
            rows.forEach((row, idx) => {
                row.querySelector('.rank').textContent = idx + 1;
                tbody.appendChild(row);
            });
        }

        function exportCSV() {
            let csv = 'Rank,Item No,Name,Type,Color,Category,Qty Sold,In Stock,Orders,Avg Price,Revenue,Weight\\n';
            const rows = document.querySelectorAll('#tableBody tr');

            rows.forEach(row => {
                if (row.style.display !== 'none') {
                    const cells = row.querySelectorAll('td');
                    const data = [
                        cells[0].textContent,
                        cells[2].textContent,
                        '"' + cells[3].textContent.replace(/"/g, '""') + '"',
                        cells[4].textContent.trim(),
                        '"' + cells[5].textContent.trim() + '"',
                        '"' + cells[6].textContent.trim() + '"',
                        cells[7].textContent,
                        cells[8].textContent,
                        cells[9].textContent,
                        cells[10].textContent,
                        cells[11].textContent,
                        cells[12].textContent
                    ];
                    csv += data.join(',') + '\\n';
                }
            });

            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'items_sold_${monthName.replace(' ', '_')}.csv';
            a.click();
            URL.revokeObjectURL(url);
        }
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
    console.log('=== Items Sold Report Generator ===\n');

    const { from, to, monthName, fileKey } = getDateRange();
    console.log(`Report period: ${monthName}`);
    console.log(`Date range: ${from.toDateString()} to ${to.toDateString()}\n`);

    // Fetch orders
    console.log('Fetching orders...');
    const ordersResponse = await makeRequest('/orders');

    if (!ordersResponse.data) {
        console.error('Failed to fetch orders');
        return;
    }

    // Filter to our sales in the date range
    const sales = ordersResponse.data.filter(o =>
        isInDateRange(o.date_ordered, from, to) && o.seller_name === MY_STORE_NAME
    );
    console.log(`  Found ${sales.length} sales in ${monthName}\n`);

    // Fetch inventory
    const inventory = await fetchInventory();
    console.log('');

    // Fetch items for each order
    console.log('Fetching order items...');
    const itemsMap = {};

    for (let i = 0; i < sales.length; i++) {
        const order = sales[i];
        console.log(`  [${i + 1}/${sales.length}] Order #${order.order_id}`);

        const items = await fetchOrderItems(order.order_id);

        for (const item of items) {
            const itemNo = item.item?.no || '';
            const colorId = item.color_id || 0;
            const key = `${item.item?.type || ''}:${itemNo}:${colorId}`;

            if (!itemsMap[key]) {
                itemsMap[key] = {
                    itemNo,
                    colorId,
                    type: item.item?.type || '',
                    name: item.item?.name || '',
                    colorName: item.color_name || '',
                    colorHex: getColorHex(item.color_id),
                    categoryName: item.item?.category_name || '',
                    weight: parseFloat(item.weight || 0),
                    qtySold: 0,
                    totalRevenue: 0,
                    orderIds: [],
                    prices: []
                };
            }

            const qty = parseInt(item.quantity || 0);
            const price = parseFloat(item.unit_price || 0);

            itemsMap[key].qtySold += qty;
            itemsMap[key].totalRevenue += qty * price;
            itemsMap[key].prices.push(price);
            if (!itemsMap[key].orderIds.includes(order.order_id)) {
                itemsMap[key].orderIds.push(order.order_id);
            }
        }

        if (i < sales.length - 1) await sleep(200);
    }

    // Calculate averages and order counts
    const itemsData = Object.values(itemsMap).map(item => ({
        ...item,
        avgPrice: item.prices.length > 0 ? item.prices.reduce((a, b) => a + b, 0) / item.prices.length : 0,
        orderCount: item.orderIds.length
    }));

    console.log(`\nProcessed ${itemsData.length} unique items sold\n`);

    // Generate HTML
    console.log('Generating report...');
    const html = generateHTML(itemsData, monthName, inventory);
    const filename = `items_sold_${fileKey}.html`;
    fs.writeFileSync(filename, html);
    console.log(`Report saved to: ${filename}`);

    // Open in browser
    console.log('Opening in browser...');
    openInBrowser(filename);
}

// Common BrickLink color ID to hex mapping
function getColorHex(colorId) {
    const colors = {
        0: '#f5f5f5', 1: '#ffffff', 2: '#d9d9d9', 3: '#f3e055', 4: '#ffaf14',
        5: '#d9bb7a', 6: '#73c2a3', 7: '#b4d2dc', 8: '#897c75', 9: '#6896c1',
        10: '#b3d7d1', 11: '#487a89', 12: '#e25426', 13: '#f2716d', 14: '#eacd76',
        15: '#ffffff', 16: '#000000', 17: '#50803c', 18: '#d4a900', 19: '#a67744',
        22: '#692f8c', 25: '#e25426', 26: '#000000', 27: '#666660', 28: '#258e6b',
        29: '#e25426', 33: '#1b347c', 34: '#a5bfba', 35: '#afc73c', 36: '#e25426',
        40: '#ffffff', 41: '#ffffff', 42: '#71d0e3', 43: '#b0d7de', 46: '#ffffff',
        47: '#e08584', 57: '#e76d2c', 68: '#d97c07', 69: '#b37019', 70: '#876239',
        71: '#666660', 72: '#666660', 73: '#486a7a', 74: '#637b76', 76: '#858e8c',
        77: '#f4d4d2', 78: '#ffc995', 79: '#eadecd', 80: '#bdb6ab', 81: '#605a50',
        82: '#cbcab6', 84: '#c9ae8c', 85: '#5f758c', 86: '#73363c', 88: '#876239',
        89: '#4d4c52', 90: '#675e5b', 91: '#756c62', 92: '#ffc995', 93: '#e0b07a',
        94: '#dfc08a', 95: '#b3894c', 96: '#b58917', 97: '#e8ab1d', 99: '#4c5d2e',
        100: '#e08584', 101: '#e76d2c', 102: '#71d0e3', 103: '#afc73c', 104: '#692f8c',
        105: '#c470a0', 106: '#f27f3e', 107: '#00bab4', 108: '#5d9bb1', 109: '#0b0b0b',
        110: '#4b5682', 111: '#4e5b6c', 112: '#6c7a8a', 115: '#afc73c', 116: '#00bab4',
        117: '#afc73c', 118: '#b5d7d1', 119: '#afc73c', 120: '#d4df5d', 121: '#f27f3e',
        150: '#818186', 151: '#5c5d5d', 153: '#919191', 154: '#7c0f19', 155: '#486a7a',
        156: '#878681', 157: '#f27f3e', 158: '#00bab4', 182: '#f27f3e', 191: '#f4c700',
        212: '#9bb0c3', 216: '#8d0d1f', 226: '#ffe59f', 227: '#cbcab6', 232: '#82c3cc',
        236: '#f2ad56', 268: '#80298a', 269: '#d6a927', 272: '#0d3e7d', 288: '#228944',
        308: '#462c20', 320: '#722e31', 321: '#00bab4', 322: '#71d0e3', 323: '#afc73c',
        326: '#d6df56'
    };
    return colors[colorId] || '#cccccc';
}

main().catch(err => console.error('Error:', err.message));
