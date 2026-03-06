/**
 * MONTHLY REVENUE BAR CHART REPORT
 * =================================
 * Generates an interactive HTML bar chart showing monthly revenue (minus refunds)
 * from December 2023 onwards.
 */

const crypto = require('crypto');
const https = require('https');
const querystring = require('querystring');
const fs = require('fs');

// BrickLink API Credentials (from .env)
require('dotenv').config();
function cleanEnv(val) {
    if (!val) return '';
    return val.replace(/^['";]+|['";]+$/g, '').trim();
}
const CONSUMER_KEY = cleanEnv(process.env.CONSUMER_KEY);
const CONSUMER_SECRET = cleanEnv(process.env.CONSUMER_SECRET);
const ACCESS_TOKEN = cleanEnv(process.env.ACCESS_TOKEN);
const TOKEN_SECRET = cleanEnv(process.env.TOKEN_SECRET);

// Store name - filter for sales where you are the seller
const MY_STORE_NAME = cleanEnv(process.env.STORE_NAME);
if (!MY_STORE_NAME) {
    console.error('Error: STORE_NAME not set in .env file. This is your BrickLink seller username.');
    process.exit(1);
}

// Start date for the report — change this to when you opened your store
const START_DATE = new Date('2023-12-01T00:00:00Z');

// MANUAL REFUNDS - Add refunded orders here
// Format: { order_id: refund_amount }
// BrickLink API does NOT expose refund status, so you must track them manually.
const MANUAL_REFUNDS = {
    // Example:
    // 12345678: 9.54,   // Full refund for order #12345678
};

// OAuth 1.0a helpers
function generateNonce() {
    return crypto.randomBytes(16).toString('hex');
}
function generateTimestamp() {
    return Math.floor(Date.now() / 1000).toString();
}
function percentEncode(str) {
    return encodeURIComponent(str)
        .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}
function generateSignature(method, url, params, consumerSecret, tokenSecret) {
    const sortedParams = Object.keys(params).sort();
    const paramString = sortedParams
        .map(key => `${percentEncode(key)}=${percentEncode(params[key])}`)
        .join('&');
    const signatureBase = `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(paramString)}`;
    const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`;
    const hmac = crypto.createHmac('sha1', signingKey);
    hmac.update(signatureBase);
    return hmac.digest('base64');
}

function makeRequest(endpoint, method = 'GET', params = {}) {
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
        const allParams = { ...oauthParams, ...params };
        const signature = generateSignature(
            method,
            `${urlParts.protocol}//${urlParts.host}${urlParts.pathname}`,
            allParams,
            CONSUMER_SECRET,
            TOKEN_SECRET
        );
        oauthParams.oauth_signature = signature;

        const authHeader = 'OAuth ' + Object.keys(oauthParams)
            .sort()
            .map(key => `${percentEncode(key)}="${percentEncode(oauthParams[key])}"`)
            .join(', ');

        const requestOptions = {
            hostname: urlParts.hostname,
            path: urlParts.pathname + (Object.keys(params).length > 0 ? '?' + querystring.stringify(params) : ''),
            method: method,
            headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            }
        };

        const req = https.request(requestOptions, (res) => {
            let data = '';
            res.on('data', chunk => { data += chunk; });
            res.on('end', () => {
                try {
                    const jsonData = JSON.parse(data);
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve(jsonData);
                    } else {
                        reject(new Error(`API Error (${res.statusCode}): ${JSON.stringify(jsonData)}`));
                    }
                } catch (error) {
                    reject(new Error(`Failed to parse response: ${data}`));
                }
            });
        });
        req.on('error', error => reject(error));
        req.end();
    });
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function isAfterStartDate(dateStr) {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    return d >= START_DATE;
}

function isMySale(order) {
    return order.seller_name === MY_STORE_NAME;
}

async function fetchAllOrders() {
    console.log(`Fetching all SALES from BrickLink (since ${START_DATE.toDateString()})...`);
    console.log(`  Filtering for seller_name = "${MY_STORE_NAME}"`);
    const allOrders = [];

    try {
        console.log('  Fetching all orders...');
        const response = await makeRequest('/orders', 'GET', {});
        if (response.data && response.data.length > 0) {
            console.log(`    API returned ${response.data.length} total orders`);

            const mySales = response.data.filter(order =>
                isAfterStartDate(order.date_ordered) && isMySale(order)
            );
            allOrders.push(...mySales);
            console.log(`    Found ${mySales.length} SALES since ${START_DATE.toDateString()}`);
        }
    } catch (error) {
        console.error(`    Error: ${error.message}`);
    }

    // Also try with direction=out
    try {
        await sleep(300);
        const response = await makeRequest('/orders', 'GET', { direction: 'out' });
        if (response.data && response.data.length > 0) {
            const newOrders = response.data.filter(order =>
                !allOrders.some(existing => existing.order_id === order.order_id) &&
                isAfterStartDate(order.date_ordered) &&
                isMySale(order)
            );
            if (newOrders.length > 0) {
                allOrders.push(...newOrders);
                console.log(`    Found ${newOrders.length} additional sales`);
            }
        }
    } catch (error) {
        console.error(`    Error: ${error.message}`);
    }

    allOrders.sort((a, b) => new Date(a.date_ordered) - new Date(b.date_ordered));
    console.log(`Total SALES found: ${allOrders.length}`);
    return allOrders;
}

function formatCurrency(amount) {
    const num = parseFloat(amount);
    if (isNaN(num)) return '$0.00';
    return '$' + num.toFixed(2);
}

function generateHTML(orders) {
    // Build monthly data from December 2023 to current month
    const monthlyData = {};
    const now = new Date();

    // Initialize all months from Dec 2023 to current
    let current = new Date(2023, 11, 1); // December 2023
    while (current <= now) {
        const key = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}`;
        monthlyData[key] = { revenue: 0, refunds: 0, orders: 0 };
        current.setMonth(current.getMonth() + 1);
    }

    // Populate with order data
    for (const order of orders) {
        const orderDate = new Date(order.date_ordered);
        if (isNaN(orderDate.getTime())) continue;

        const monthKey = `${orderDate.getFullYear()}-${String(orderDate.getMonth() + 1).padStart(2, '0')}`;
        if (!monthlyData[monthKey]) continue;

        const subtotal = parseFloat(order.disp_cost?.subtotal || order.cost?.subtotal || 0);
        const credit = parseFloat(order.disp_cost?.credit || order.cost?.credit || 0);
        const manualRefund = parseFloat(MANUAL_REFUNDS[order.order_id] || 0);

        monthlyData[monthKey].revenue += subtotal;
        monthlyData[monthKey].refunds += credit + manualRefund;
        monthlyData[monthKey].orders++;
    }

    // Calculate net revenue for each month
    const sortedMonths = Object.keys(monthlyData).sort();
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    const chartData = sortedMonths.map(key => {
        const [year, month] = key.split('-');
        const data = monthlyData[key];
        const netRevenue = data.revenue - data.refunds;
        return {
            key,
            label: `${monthNames[parseInt(month) - 1]} ${year}`,
            shortLabel: `${monthNames[parseInt(month) - 1]} '${year.slice(2)}`,
            revenue: data.revenue,
            refunds: data.refunds,
            netRevenue: netRevenue,
            orders: data.orders
        };
    });

    // Stats
    const totalRevenue = chartData.reduce((sum, m) => sum + m.revenue, 0);
    const totalRefunds = chartData.reduce((sum, m) => sum + m.refunds, 0);
    const totalNetRevenue = totalRevenue - totalRefunds;
    const totalOrders = chartData.reduce((sum, m) => sum + m.orders, 0);
    const maxNetRevenue = Math.max(...chartData.map(m => m.netRevenue), 1);
    const avgMonthlyRevenue = chartData.length > 0 ? totalNetRevenue / chartData.length : 0;

    // Find best month
    const bestMonth = chartData.reduce((best, m) => m.netRevenue > best.netRevenue ? m : best, chartData[0]);

    // LEGO colors for bars (cycle through)
    const legoColors = ['#c91a09', '#0055bf', '#237841', '#fe8a18', '#f5cd2f'];

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Monthly Revenue Report - ${MY_STORE_NAME}</title>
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
            grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
            gap: 16px;
            margin-bottom: 24px;
        }

        .stat-card {
            background: var(--bg-primary);
            border-radius: 10px;
            padding: 18px 22px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            transition: transform 0.2s, box-shadow 0.2s;
        }

        .stat-card:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 16px rgba(0,0,0,0.12);
        }

        .stat-card.highlight { background: linear-gradient(135deg, var(--lego-green) 0%, #2e9d54 100%); color: white; }
        .stat-card.warning { background: linear-gradient(135deg, var(--lego-orange) 0%, #ff9933 100%); color: white; }
        .stat-card.primary { background: linear-gradient(135deg, var(--lego-blue) 0%, #0066dd 100%); color: white; }
        .stat-card.accent { background: linear-gradient(135deg, var(--lego-red) 0%, #e02010 100%); color: white; }

        .stat-label { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.85; margin-bottom: 4px; }
        .stat-value { font-size: 1.5rem; font-weight: 700; }
        .stat-sub { font-size: 0.75rem; opacity: 0.8; margin-top: 2px; }

        .chart-container {
            background: var(--bg-primary);
            border-radius: 12px;
            padding: 28px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            margin-bottom: 24px;
        }

        .chart-title {
            font-size: 1.2rem;
            font-weight: 700;
            margin-bottom: 8px;
            color: var(--text-primary);
        }

        .chart-subtitle {
            font-size: 0.9rem;
            color: var(--text-secondary);
            margin-bottom: 24px;
        }

        .chart-wrapper {
            position: relative;
            overflow-x: auto;
            padding-bottom: 20px;
        }

        .chart {
            display: flex;
            align-items: flex-end;
            gap: 8px;
            height: 320px;
            min-width: fit-content;
            padding: 0 10px 50px;
        }

        .chart-bar-group {
            display: flex;
            flex-direction: column;
            align-items: center;
            min-width: 50px;
            flex: 1;
            max-width: 70px;
            height: 100%;
            justify-content: flex-end;
            position: relative;
        }

        .chart-bar {
            width: 100%;
            border-radius: 6px 6px 0 0;
            min-height: 4px;
            transition: all 0.3s ease;
            cursor: pointer;
            position: relative;
        }

        .chart-bar:hover {
            filter: brightness(1.1);
            transform: scaleX(1.05);
        }

        .chart-bar::after {
            content: '';
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 8px;
            background: linear-gradient(to bottom, rgba(255,255,255,0.3), transparent);
            border-radius: 6px 6px 0 0;
        }

        .chart-bar-label {
            font-size: 0.7rem;
            color: var(--text-secondary);
            margin-top: 8px;
            text-align: center;
            white-space: nowrap;
            position: absolute;
            bottom: -45px;
            transform: rotate(-45deg);
            transform-origin: top left;
            left: 50%;
        }

        /* Tooltip */
        .tooltip {
            position: fixed;
            background: #2d2d2d;
            color: white;
            padding: 12px 16px;
            border-radius: 8px;
            font-size: 0.85rem;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.2s;
            z-index: 1000;
            box-shadow: 0 4px 20px rgba(0,0,0,0.3);
            max-width: 220px;
        }

        .tooltip.visible {
            opacity: 1;
        }

        .tooltip-title {
            font-weight: 700;
            font-size: 0.95rem;
            margin-bottom: 8px;
            padding-bottom: 6px;
            border-bottom: 1px solid rgba(255,255,255,0.2);
        }

        .tooltip-row {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            margin: 4px 0;
        }

        .tooltip-label { opacity: 0.7; }
        .tooltip-value { font-weight: 600; font-family: 'SF Mono', Monaco, monospace; }
        .tooltip-net { color: #4ade80; font-size: 1.1rem; }
        .tooltip-refund { color: #f87171; }

        /* Data table */
        .data-table-container {
            background: var(--bg-primary);
            border-radius: 12px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.08);
            overflow: hidden;
        }

        .table-title {
            padding: 20px 24px;
            font-size: 1.1rem;
            font-weight: 700;
            border-bottom: 2px solid var(--lego-yellow);
        }

        table {
            width: 100%;
            border-collapse: collapse;
        }

        thead th {
            background: linear-gradient(135deg, #fafafa, #f0f0f0);
            padding: 14px 16px;
            font-size: 0.8rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--text-secondary);
            text-align: left;
            border-bottom: 2px solid var(--border-light);
        }

        tbody td {
            padding: 14px 16px;
            border-bottom: 1px solid var(--border-light);
            font-size: 0.9rem;
        }

        tbody tr:hover { background: #f8faff; }
        tbody tr:nth-child(even) { background: #fafafa; }
        tbody tr:nth-child(even):hover { background: #f0f4ff; }

        .month-cell { font-weight: 600; }
        .num-cell { text-align: center; }
        .price-cell {
            text-align: right;
            font-family: 'SF Mono', Monaco, monospace;
            font-size: 0.85rem;
        }
        .price-cell.positive { color: var(--lego-green); font-weight: 600; }
        .price-cell.negative { color: #dc3545; }
        .net-cell {
            font-weight: 700;
            color: var(--lego-blue);
        }

        .color-indicator {
            display: inline-block;
            width: 12px;
            height: 12px;
            border-radius: 3px;
            margin-right: 8px;
            vertical-align: middle;
        }

        .footer {
            text-align: center;
            padding: 32px;
            color: var(--text-secondary);
            font-size: 0.85rem;
        }

        .legend {
            display: flex;
            gap: 24px;
            flex-wrap: wrap;
            margin-top: 16px;
            padding-top: 16px;
            border-top: 1px solid var(--border-light);
        }

        .legend-item {
            display: flex;
            align-items: center;
            gap: 8px;
            font-size: 0.85rem;
            color: var(--text-secondary);
        }

        .legend-color {
            width: 16px;
            height: 16px;
            border-radius: 4px;
        }

        @media (max-width: 768px) {
            body { padding: 12px; }
            .stats-bar { grid-template-columns: repeat(2, 1fr); gap: 8px; }
            .chart { height: 250px; }
            .chart-bar-group { min-width: 40px; }
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>Monthly Revenue Report</h1>
        <div class="header-subtitle">${MY_STORE_NAME} &mdash; December 2023 to Present &mdash; Generated ${new Date().toLocaleString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</div>
    </div>

    <div class="stats-bar">
        <div class="stat-card highlight">
            <div class="stat-label">Total Net Revenue</div>
            <div class="stat-value">${formatCurrency(totalNetRevenue)}</div>
            <div class="stat-sub">after refunds</div>
        </div>
        <div class="stat-card primary">
            <div class="stat-label">Gross Revenue</div>
            <div class="stat-value">${formatCurrency(totalRevenue)}</div>
            <div class="stat-sub">${chartData.length} months</div>
        </div>
        <div class="stat-card warning">
            <div class="stat-label">Total Refunds</div>
            <div class="stat-value">${formatCurrency(totalRefunds)}</div>
            <div class="stat-sub">${((totalRefunds / totalRevenue) * 100 || 0).toFixed(1)}% of gross</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Total Orders</div>
            <div class="stat-value">${totalOrders.toLocaleString()}</div>
            <div class="stat-sub">all time</div>
        </div>
        <div class="stat-card accent">
            <div class="stat-label">Avg Monthly</div>
            <div class="stat-value">${formatCurrency(avgMonthlyRevenue)}</div>
            <div class="stat-sub">net revenue</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Best Month</div>
            <div class="stat-value">${bestMonth ? bestMonth.shortLabel : 'N/A'}</div>
            <div class="stat-sub">${bestMonth ? formatCurrency(bestMonth.netRevenue) : ''}</div>
        </div>
    </div>

    <div class="chart-container">
        <div class="chart-title">Monthly Net Revenue (Revenue - Refunds)</div>
        <div class="chart-subtitle">Hover over bars for detailed breakdown</div>
        <div class="chart-wrapper">
            <div class="chart" id="revenueChart">
                ${chartData.map((m, i) => {
                    const heightPct = maxNetRevenue > 0 ? (Math.max(m.netRevenue, 0) / maxNetRevenue * 100) : 0;
                    const color = legoColors[i % legoColors.length];
                    return `
                <div class="chart-bar-group">
                    <div class="chart-bar"
                         style="height: ${heightPct}%; background: linear-gradient(180deg, ${color} 0%, ${color}dd 100%);"
                         data-month="${m.label}"
                         data-revenue="${m.revenue.toFixed(2)}"
                         data-refunds="${m.refunds.toFixed(2)}"
                         data-net="${m.netRevenue.toFixed(2)}"
                         data-orders="${m.orders}">
                    </div>
                    <div class="chart-bar-label">${m.shortLabel}</div>
                </div>`;
                }).join('')}
            </div>
        </div>
        <div class="legend">
            <div class="legend-item">
                <div class="legend-color" style="background: var(--lego-red)"></div>
                Net Revenue (Revenue minus Refunds)
            </div>
        </div>
    </div>

    <div class="data-table-container">
        <div class="table-title">Monthly Breakdown</div>
        <table>
            <thead>
                <tr>
                    <th>Month</th>
                    <th style="text-align: center">Orders</th>
                    <th style="text-align: right">Gross Revenue</th>
                    <th style="text-align: right">Refunds</th>
                    <th style="text-align: right">Net Revenue</th>
                </tr>
            </thead>
            <tbody>
                ${chartData.slice().reverse().map((m, i) => {
                    const color = legoColors[(chartData.length - 1 - i) % legoColors.length];
                    return `
                <tr>
                    <td class="month-cell">
                        <span class="color-indicator" style="background: ${color}"></span>
                        ${m.label}
                    </td>
                    <td class="num-cell">${m.orders}</td>
                    <td class="price-cell">${formatCurrency(m.revenue)}</td>
                    <td class="price-cell ${m.refunds > 0 ? 'negative' : ''}">${m.refunds > 0 ? '-' : ''}${formatCurrency(m.refunds)}</td>
                    <td class="price-cell net-cell positive">${formatCurrency(m.netRevenue)}</td>
                </tr>`;
                }).join('')}
            </tbody>
            <tfoot>
                <tr style="background: #f0f0f0; font-weight: 700;">
                    <td class="month-cell">TOTAL</td>
                    <td class="num-cell">${totalOrders}</td>
                    <td class="price-cell">${formatCurrency(totalRevenue)}</td>
                    <td class="price-cell negative">${totalRefunds > 0 ? '-' : ''}${formatCurrency(totalRefunds)}</td>
                    <td class="price-cell net-cell positive">${formatCurrency(totalNetRevenue)}</td>
                </tr>
            </tfoot>
        </table>
    </div>

    <div class="footer">
        Monthly Revenue Report &mdash; ${MY_STORE_NAME} &mdash; Generated with BrickLink API
    </div>

    <!-- Tooltip element -->
    <div class="tooltip" id="tooltip"></div>

    <script>
        const tooltip = document.getElementById('tooltip');
        const bars = document.querySelectorAll('.chart-bar');

        bars.forEach(bar => {
            bar.addEventListener('mouseenter', (e) => {
                const month = bar.dataset.month;
                const revenue = parseFloat(bar.dataset.revenue);
                const refunds = parseFloat(bar.dataset.refunds);
                const net = parseFloat(bar.dataset.net);
                const orders = bar.dataset.orders;

                tooltip.innerHTML = \`
                    <div class="tooltip-title">\${month}</div>
                    <div class="tooltip-row">
                        <span class="tooltip-label">Orders:</span>
                        <span class="tooltip-value">\${orders}</span>
                    </div>
                    <div class="tooltip-row">
                        <span class="tooltip-label">Revenue:</span>
                        <span class="tooltip-value">$\${revenue.toFixed(2)}</span>
                    </div>
                    <div class="tooltip-row">
                        <span class="tooltip-label">Refunds:</span>
                        <span class="tooltip-value tooltip-refund">-$\${refunds.toFixed(2)}</span>
                    </div>
                    <div class="tooltip-row" style="margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.2);">
                        <span class="tooltip-label">Net:</span>
                        <span class="tooltip-value tooltip-net">$\${net.toFixed(2)}</span>
                    </div>
                \`;
                tooltip.classList.add('visible');
            });

            bar.addEventListener('mousemove', (e) => {
                const x = e.clientX + 15;
                const y = e.clientY - 10;

                // Keep tooltip on screen
                const tooltipRect = tooltip.getBoundingClientRect();
                const maxX = window.innerWidth - tooltipRect.width - 20;
                const maxY = window.innerHeight - tooltipRect.height - 20;

                tooltip.style.left = Math.min(x, maxX) + 'px';
                tooltip.style.top = Math.min(y, maxY) + 'px';
            });

            bar.addEventListener('mouseleave', () => {
                tooltip.classList.remove('visible');
            });
        });
    </script>
</body>
</html>`;

    return html;
}

async function main() {
    try {
        console.log('=== Monthly Revenue Bar Chart Report Generator ===\n');

        if (!CONSUMER_KEY || !ACCESS_TOKEN) {
            console.error('Error: API credentials not found in .env file');
            console.log('Please ensure your .env file contains CONSUMER_KEY, CONSUMER_SECRET, ACCESS_TOKEN, and TOKEN_SECRET');
            return;
        }

        const orders = await fetchAllOrders();

        console.log('\nGenerating HTML report...');
        const html = generateHTML(orders);
        const filename = `monthly_revenue_report_${new Date().toISOString().split('T')[0]}.html`;
        fs.writeFileSync(filename, html);
        console.log(`\nReport saved to: ${filename}`);
        console.log('Open it in your browser to view the interactive chart!');

    } catch (error) {
        console.error('Error:', error.message);
        if (error.message.includes('401')) {
            console.error('Authentication failed. Check your API credentials.');
        }
    }
}

main();