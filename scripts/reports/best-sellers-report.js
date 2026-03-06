/**
 * BEST SELLERS REPORT
 * ===================
 * Analyzes what types and categories of items sell the most/fastest.
 *
 * Usage: node best-sellers-report.js [month year | all]
 * Examples:
 *   node best-sellers-report.js           (prior month)
 *   node best-sellers-report.js 1 2026    (January 2026)
 *   node best-sellers-report.js all       (all time)
 */

require('dotenv').config();
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const { exec } = require('child_process');

function cleanEnv(val) { return val ? val.replace(/^['\";]+|['\";]+$/g, '').trim() : ''; }
const CONSUMER_KEY = cleanEnv(process.env.CONSUMER_KEY);
const CONSUMER_SECRET = cleanEnv(process.env.CONSUMER_SECRET);
const ACCESS_TOKEN = cleanEnv(process.env.ACCESS_TOKEN);
const TOKEN_SECRET = cleanEnv(process.env.TOKEN_SECRET);
const MY_STORE_NAME = cleanEnv(process.env.STORE_NAME);
if (!MY_STORE_NAME) {
    console.error('Error: STORE_NAME not set in .env file. This is your BrickLink seller username.');
    process.exit(1);
}

function generateNonce() { return crypto.randomBytes(16).toString('hex'); }
function generateTimestamp() { return Math.floor(Date.now() / 1000).toString(); }
function percentEncode(str) { return encodeURIComponent(str).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()); }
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
            oauth_consumer_key: CONSUMER_KEY, oauth_token: ACCESS_TOKEN,
            oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: generateTimestamp(),
            oauth_nonce: generateNonce(), oauth_version: '1.0'
        };
        oauthParams.oauth_signature = generateSignature('GET', `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`, oauthParams, CONSUMER_SECRET, TOKEN_SECRET);
        const authHeader = 'OAuth ' + Object.keys(oauthParams).sort().map(k => `${percentEncode(k)}="${percentEncode(oauthParams[k])}\"`).join(', ');
        const req = https.request({ hostname: urlParts.hostname, path: urlParts.pathname + urlParts.search, method: 'GET',
            headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
        }, res => { let data = ''; res.on('data', c => data += c); res.on('end', () => resolve(JSON.parse(data))); });
        req.on('error', reject); req.end();
    });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function getDateRange() {
    const args = process.argv.slice(2);
    if (args[0] === 'all') {
        const from = new Date(2020, 0, 1);
        const to = new Date();
        return { from, to, monthName: `All Time`, fileKey: 'all_time' };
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

// BrickLink category names (from API + manual additions)
const CATEGORY_NAMES = {
    1: 'Antenna', 2: 'Baseplate', 3: 'Boat', 4: 'Bracket', 5: 'Brick', 6: 'Arch',
    7: 'Brick, Modified', 8: 'Brick, Round', 9: 'Castle', 10: 'Container', 11: 'Cylinder',
    12: 'Door', 13: 'Fence', 14: 'Magnet', 16: 'Minifig Headgear', 18: 'Minifig Utensil',
    19: 'Minifig Weapon', 20: 'Minifig Body Part', 21: 'Cone', 22: 'Hinge', 25: 'Plant',
    26: 'Plate', 27: 'Plate, Modified', 28: 'Plate, Round', 30: 'Propeller', 31: 'Slope',
    32: 'Slope, Inverted', 33: 'Slope, Decorated', 36: 'Technic', 37: 'Tile', 38: 'Tile, Modified',
    39: 'Tile, Decorated', 40: 'Turntable', 42: 'Wedge', 43: 'Wheel', 45: 'Arm', 46: 'Bar',
    48: 'Belville', 53: 'Adventurers', 54: 'Aquazone', 59: 'Mindstorms', 60: 'Model Team',
    61: 'Pirates', 65: 'Star Wars', 67: 'Town', 72: 'Vehicle', 76: 'Flag', 77: 'Mudguard',
    81: 'Window Glass', 86: 'Animal Accessory', 87: 'Hose', 91: 'Panel', 93: 'Aircraft',
    95: 'Plant, Tree', 98: 'Road Sign', 99: 'Rock', 105: 'Support', 106: 'Tail',
    111: 'Wheel/Tire/Tread', 113: 'Window', 114: 'Wing', 115: 'Windscreen', 116: 'Dish',
    117: 'Tile, Round', 118: 'Brick, Decorated', 119: 'Electric', 124: 'Train',
    128: 'Train Track', 131: 'Vehicle Base', 133: 'Technic Connector', 134: 'Technic Axle',
    135: 'Technic Brick', 136: 'Technic Gear', 137: 'Technic Liftarm', 138: 'Technic Panel',
    140: 'Technic Pin', 147: 'Technic Pneumatic', 148: 'Technic Shock',
    150: 'Technic Steering', 156: 'Pneumatics', 160: 'Animal', 161: 'Animal, Air',
    162: 'Animal, Land', 163: 'Animal, Water', 227: 'City Minifigs', 237: 'Castle Minifigs',
    238: 'Legends of Chima', 598: 'Super Heroes Figs', 602: 'DC Minifigs',
    619: 'Hero Factory', 636: 'Slope, Curved', 738: 'CMF (Collectible)',
    746: 'Ninjago', 768: 'Super Heroes', 771: 'Friends', 775: 'Slope Curved Decor',
    787: 'Legends of Chima', 801: 'Minecraft', 812: 'Tile Round Decorated',
    842: 'Speed Champions', 843: 'Elves', 847: 'Minifig Hair', 850: 'Jurassic World',
    868: 'Nexo Knights', 878: 'Disney', 885: 'Plate, Decorated', 890: 'Plate Mod Decorated',
    903: 'BrickHeadz', 920: 'Ninjago Movie', 993: 'CMF (Collectible)',
    1076: 'Dots', 1095: 'Super Mario', 1097: 'Minifig Torso Decorated',
    1098: 'Minifig Legs Decorated', 1116: 'Minifig Legs Modified', 1118: 'Minifig Legs Mod Decor',
    1122: 'Botanicals', 1166: 'Games', 1203: 'Sonic', 1268: 'DREAMZzz', 1285: 'Animal Crossing'
};

function getCategoryName(catId) {
    return CATEGORY_NAMES[catId] || `Category ${catId}`;
}

function generateHTML(data, monthName) {
    const { byType, byCategory, topItems } = data;

    // Sort categories by quantity sold
    const sortedCategories = Object.entries(byCategory)
        .sort((a, b) => b[1].qty - a[1].qty);

    const sortedTypes = Object.entries(byType)
        .sort((a, b) => b[1].qty - a[1].qty);

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Best Sellers Report - ${monthName}</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; padding: 24px; }
        .container { max-width: 1400px; margin: 0 auto; }
        h1 { color: #1a1a1a; margin-bottom: 8px; font-size: 2rem; }
        .subtitle { color: #666; margin-bottom: 24px; }

        .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 32px; }
        .stat-card { background: white; border-radius: 12px; padding: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
        .stat-card.highlight { background: linear-gradient(135deg, #e01020 0%, #ff4444 100%); color: white; }
        .stat-label { font-size: 0.85rem; color: #666; margin-bottom: 4px; }
        .stat-card.highlight .stat-label { color: rgba(255,255,255,0.8); }
        .stat-value { font-size: 1.8rem; font-weight: 700; }
        .stat-sub { font-size: 0.8rem; color: #888; margin-top: 4px; }
        .stat-card.highlight .stat-sub { color: rgba(255,255,255,0.7); }

        .section { background: white; border-radius: 12px; padding: 24px; margin-bottom: 24px; box-shadow: 0 2px 8px rgba(0,0,0,0.08); }
        .section h2 { font-size: 1.3rem; margin-bottom: 16px; color: #333; }

        .chart-container { display: flex; flex-wrap: wrap; gap: 24px; }
        .chart { flex: 1; min-width: 400px; }

        .bar-chart { margin-top: 16px; }
        .bar-row { display: flex; align-items: center; margin-bottom: 8px; }
        .bar-label { width: 180px; font-size: 0.9rem; color: #333; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .bar-container { flex: 1; height: 28px; background: #f0f0f0; border-radius: 4px; overflow: hidden; position: relative; }
        .bar { height: 100%; border-radius: 4px; display: flex; align-items: center; padding-left: 8px; color: white; font-size: 0.8rem; font-weight: 600; transition: width 0.3s; }
        .bar-qty { background: linear-gradient(90deg, #e01020, #ff6666); }
        .bar-revenue { background: linear-gradient(90deg, #28a745, #66cc77); }
        .bar-value { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); font-size: 0.8rem; color: #333; }

        .type-badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: 600; }
        .type-part { background: #e3f2fd; color: #1565c0; }
        .type-minifig { background: #fff3e0; color: #e65100; }
        .type-set { background: #e8f5e9; color: #2e7d32; }
        .type-gear { background: #fce4ec; color: #c2185b; }

        table { width: 100%; border-collapse: collapse; }
        th, td { padding: 12px; text-align: left; border-bottom: 1px solid #eee; }
        th { background: #f8f9fa; font-weight: 600; font-size: 0.85rem; color: #666; }
        td { font-size: 0.9rem; }
        .num { text-align: right; font-family: 'SF Mono', Monaco, monospace; }

        .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
        .tab { padding: 8px 16px; border: none; background: #f0f0f0; border-radius: 6px; cursor: pointer; font-size: 0.9rem; }
        .tab.active { background: #e01020; color: white; }

        .tab-content { display: none; }
        .tab-content.active { display: block; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Best Sellers Report</h1>
        <p class="subtitle">${monthName} &mdash; Generated ${new Date().toLocaleString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>

        <div class="stats-grid">
            <div class="stat-card highlight">
                <div class="stat-label">Total Items Sold</div>
                <div class="stat-value">${data.totalQty.toLocaleString()}</div>
                <div class="stat-sub">${data.totalOrders} orders</div>
            </div>
            <div class="stat-card">
                <div class="stat-label">Total Revenue</div>
                <div class="stat-value">$${data.totalRevenue.toFixed(2)}</div>
                <div class="stat-sub">from item sales</div>
            </div>
            <div class="stat-card">
                <div class="stat-label">Top Type</div>
                <div class="stat-value">${sortedTypes[0]?.[0] || '-'}</div>
                <div class="stat-sub">${sortedTypes[0]?.[1].qty.toLocaleString() || 0} items sold</div>
            </div>
            <div class="stat-card">
                <div class="stat-label">Top Category</div>
                <div class="stat-value">${sortedCategories[0]?.[1].name || '-'}</div>
                <div class="stat-sub">${sortedCategories[0]?.[1].qty.toLocaleString() || 0} items sold</div>
            </div>
        </div>

        <div class="section">
            <h2>Sales by Item Type</h2>
            <div class="bar-chart">
                ${sortedTypes.map(([type, stats]) => {
                    const maxQty = sortedTypes[0][1].qty;
                    const pct = (stats.qty / maxQty * 100).toFixed(1);
                    return `<div class="bar-row">
                        <div class="bar-label"><span class="type-badge type-${type.toLowerCase()}">${type}</span></div>
                        <div class="bar-container">
                            <div class="bar bar-qty" style="width: ${pct}%">${stats.qty.toLocaleString()}</div>
                            <div class="bar-value">$${stats.revenue.toFixed(2)}</div>
                        </div>
                    </div>`;
                }).join('')}
            </div>
        </div>

        <div class="section">
            <h2>Top Categories by Quantity Sold</h2>
            <div class="tabs">
                <button class="tab active" onclick="showTab('qty')">By Quantity</button>
                <button class="tab" onclick="showTab('revenue')">By Revenue</button>
            </div>

            <div id="tab-qty" class="tab-content active">
                <table>
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>Category</th>
                            <th>Type</th>
                            <th class="num">Qty Sold</th>
                            <th class="num">Revenue</th>
                            <th class="num">Avg Price</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${sortedCategories.slice(0, 30).map(([id, stats], i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td>${stats.name}</td>
                                <td><span class="type-badge type-${(stats.type || 'part').toLowerCase()}">${stats.type || 'PART'}</span></td>
                                <td class="num">${stats.qty.toLocaleString()}</td>
                                <td class="num">$${stats.revenue.toFixed(2)}</td>
                                <td class="num">$${(stats.revenue / stats.qty).toFixed(2)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>

            <div id="tab-revenue" class="tab-content">
                <table>
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>Category</th>
                            <th>Type</th>
                            <th class="num">Revenue</th>
                            <th class="num">Qty Sold</th>
                            <th class="num">Avg Price</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${[...sortedCategories].sort((a, b) => b[1].revenue - a[1].revenue).slice(0, 30).map(([id, stats], i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td>${stats.name}</td>
                                <td><span class="type-badge type-${(stats.type || 'part').toLowerCase()}">${stats.type || 'PART'}</span></td>
                                <td class="num">$${stats.revenue.toFixed(2)}</td>
                                <td class="num">${stats.qty.toLocaleString()}</td>
                                <td class="num">$${(stats.revenue / stats.qty).toFixed(2)}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        </div>

        <div class="section" style="background: linear-gradient(135deg, #f0fff0 0%, #e8f5e9 100%);">
            <h2 style="color: #2e7d32;">Fastest Selling Categories (Velocity)</h2>
            <p style="color: #666; margin-bottom: 16px; font-size: 0.9rem;">Categories ranked by average days to sell. Lower = faster turnover. Only categories with time data shown.</p>
            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Category</th>
                        <th>Type</th>
                        <th class="num">Avg Days</th>
                        <th class="num">Items w/ Data</th>
                        <th class="num">Total Sold</th>
                        <th class="num">Revenue</th>
                    </tr>
                </thead>
                <tbody>
                    ${[...sortedCategories]
                        .filter(([id, stats]) => stats.daysCount > 0)
                        .map(([id, stats]) => ({ id, ...stats, avgDays: stats.daysTotal / stats.daysCount }))
                        .sort((a, b) => a.avgDays - b.avgDays)
                        .slice(0, 20)
                        .map((stats, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td><strong>${stats.name}</strong></td>
                                <td><span class="type-badge type-${(stats.type || 'part').toLowerCase()}">${stats.type || 'PART'}</span></td>
                                <td class="num" style="color: ${stats.avgDays < 30 ? '#2e7d32' : stats.avgDays < 90 ? '#f57c00' : '#c62828'}; font-weight: 700;">${Math.round(stats.avgDays)} days</td>
                                <td class="num">${stats.daysCount}</td>
                                <td class="num">${stats.qty.toLocaleString()}</td>
                                <td class="num">$${stats.revenue.toFixed(2)}</td>
                            </tr>
                        `).join('')}
                </tbody>
            </table>
        </div>

        <div class="section" style="background: linear-gradient(135deg, #fff8e1 0%, #ffecb3 100%);">
            <h2 style="color: #f57c00;">Best Value Categories (Volume + Speed)</h2>
            <p style="color: #666; margin-bottom: 16px; font-size: 0.9rem;">Score = Qty Sold / Avg Days. Higher = sells more AND faster.</p>
            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Category</th>
                        <th class="num">Score</th>
                        <th class="num">Avg Days</th>
                        <th class="num">Qty Sold</th>
                        <th class="num">Revenue</th>
                    </tr>
                </thead>
                <tbody>
                    ${[...sortedCategories]
                        .filter(([id, stats]) => stats.daysCount > 0)
                        .map(([id, stats]) => {
                            const avgDays = stats.daysTotal / stats.daysCount;
                            return { id, ...stats, avgDays, score: stats.qty / Math.max(avgDays, 1) };
                        })
                        .sort((a, b) => b.score - a.score)
                        .slice(0, 15)
                        .map((stats, i) => `
                            <tr>
                                <td>${i + 1}</td>
                                <td><strong>${stats.name}</strong></td>
                                <td class="num" style="font-weight: 700; color: #e65100;">${stats.score.toFixed(1)}</td>
                                <td class="num">${Math.round(stats.avgDays)} days</td>
                                <td class="num">${stats.qty.toLocaleString()}</td>
                                <td class="num">$${stats.revenue.toFixed(2)}</td>
                            </tr>
                        `).join('')}
                </tbody>
            </table>
        </div>

        <div class="section">
            <h2>Top Individual Items</h2>
            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Item</th>
                        <th>Name</th>
                        <th>Type</th>
                        <th>Category</th>
                        <th class="num">Qty Sold</th>
                        <th class="num">Revenue</th>
                    </tr>
                </thead>
                <tbody>
                    ${topItems.slice(0, 50).map((item, i) => `
                        <tr>
                            <td>${i + 1}</td>
                            <td><a href="https://www.bricklink.com/v2/catalog/catalogitem.page?P=${item.no}" target="_blank">${item.no}</a></td>
                            <td style="max-width: 250px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${item.name}</td>
                            <td><span class="type-badge type-${item.type.toLowerCase()}">${item.type}</span></td>
                            <td>${item.categoryName}</td>
                            <td class="num">${item.qty}</td>
                            <td class="num">$${item.revenue.toFixed(2)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    </div>

    <script>
        function showTab(tab) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            document.querySelector(\`.tab[onclick="showTab('\${tab}')"]\`).classList.add('active');
            document.getElementById('tab-' + tab).classList.add('active');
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
    console.log('=== Best Sellers Report ===\n');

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

    const sales = ordersResponse.data.filter(o =>
        isInDateRange(o.date_ordered, from, to) && o.seller_name === MY_STORE_NAME
    );
    console.log(`  Found ${sales.length} sales in period\n`);

    // Load historical inventory for time-to-sell calculation
    const historyFile = require('path').join(__dirname, '..', '..', 'inventory-history.json');
    let historyData = { items: {} };
    try {
        if (fs.existsSync(historyFile)) {
            historyData = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
            console.log(`Loaded inventory history: ${Object.keys(historyData.items).length} items\n`);
        }
    } catch (e) { }

    // Collect all item data
    const byType = {};
    const byCategory = {};
    const byItem = {};
    let totalQty = 0;
    let totalRevenue = 0;

    console.log('Fetching order items...');
    for (let i = 0; i < sales.length; i++) {
        const order = sales[i];
        if (i % 20 === 0) console.log(`  Processing order ${i + 1}/${sales.length}...`);

        try {
            const itemsResponse = await makeRequest(`/orders/${order.order_id}/items`);
            if (itemsResponse.data) {
                for (const batch of itemsResponse.data) {
                    const items = Array.isArray(batch) ? batch : [batch];
                    for (const item of items) {
                        const qty = parseInt(item.quantity || 0);
                        const price = parseFloat(item.unit_price || 0);
                        const revenue = qty * price;
                        const type = item.item?.type || 'UNKNOWN';
                        const catId = item.item?.category_id || 0;
                        const itemNo = item.item?.no || '';
                        const itemName = item.item?.name || '';

                        totalQty += qty;
                        totalRevenue += revenue;

                        // Calculate time-to-sell if we have listing date
                        const histKey = `${type}:${itemNo}:${item.color_id || 0}`;
                        const histItem = historyData.items[histKey];
                        let daysToSell = null;
                        if (histItem && histItem.dateCreated) {
                            const listDate = new Date(histItem.dateCreated);
                            const saleDate = new Date(order.date_ordered);
                            if (listDate <= saleDate) {
                                daysToSell = Math.floor((saleDate - listDate) / (1000 * 60 * 60 * 24));
                            }
                        }

                        // By type
                        if (!byType[type]) byType[type] = { qty: 0, revenue: 0, daysTotal: 0, daysCount: 0 };
                        byType[type].qty += qty;
                        byType[type].revenue += revenue;
                        if (daysToSell !== null) {
                            byType[type].daysTotal += daysToSell * qty;
                            byType[type].daysCount += qty;
                        }

                        // By category
                        if (!byCategory[catId]) {
                            byCategory[catId] = {
                                qty: 0,
                                revenue: 0,
                                name: getCategoryName(catId),
                                type: type,
                                daysTotal: 0,
                                daysCount: 0
                            };
                        }
                        byCategory[catId].qty += qty;
                        byCategory[catId].revenue += revenue;
                        if (daysToSell !== null) {
                            byCategory[catId].daysTotal += daysToSell * qty;
                            byCategory[catId].daysCount += qty;
                        }

                        // By individual item
                        const itemKey = `${type}:${itemNo}`;
                        if (!byItem[itemKey]) {
                            byItem[itemKey] = {
                                no: itemNo,
                                name: itemName,
                                type: type,
                                categoryId: catId,
                                categoryName: getCategoryName(catId),
                                qty: 0,
                                revenue: 0,
                                daysTotal: 0,
                                daysCount: 0
                            };
                        }
                        byItem[itemKey].qty += qty;
                        byItem[itemKey].revenue += revenue;
                        if (daysToSell !== null) {
                            byItem[itemKey].daysTotal += daysToSell * qty;
                            byItem[itemKey].daysCount += qty;
                        }
                    }
                }
            }
        } catch (e) {
            console.error(`  Error: ${e.message}`);
        }

        if (i < sales.length - 1) await sleep(150);
    }

    // Sort items by qty
    const topItems = Object.values(byItem).sort((a, b) => b.qty - a.qty);

    console.log(`\n=== Summary ===`);
    console.log(`Total items sold: ${totalQty}`);
    console.log(`Total revenue: $${totalRevenue.toFixed(2)}`);
    console.log(`\nBy Type:`);
    Object.entries(byType).sort((a, b) => b[1].qty - a[1].qty).forEach(([type, stats]) => {
        console.log(`  ${type}: ${stats.qty} items, $${stats.revenue.toFixed(2)}`);
    });

    console.log(`\nTop 10 Categories:`);
    Object.entries(byCategory).sort((a, b) => b[1].qty - a[1].qty).slice(0, 10).forEach(([id, stats], i) => {
        console.log(`  ${i + 1}. ${stats.name}: ${stats.qty} items`);
    });

    // Generate HTML
    console.log('\nGenerating HTML report...');
    const html = generateHTML({
        byType,
        byCategory,
        topItems,
        totalQty,
        totalRevenue,
        totalOrders: sales.length
    }, monthName);

    const filename = `best_sellers_${fileKey}.html`;
    const filepath = require('path').resolve(filename);
    fs.writeFileSync(filepath, html);
    console.log(`\nReport saved: ${filepath}`);
    openInBrowser(filepath);
}

main().catch(console.error);
