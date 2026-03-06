/**
 * BRICKLINK SALES HTML REPORT GENERATOR
 * ======================================
 * Fetches sales data from BrickLink API and generates a styled HTML report
 * matching the LEGO-themed design of minifig_parts_list.html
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

// Date range filter - CHANGE THESE TO FILTER YOUR REPORT
const DATE_FROM = new Date('2026-01-01T00:00:00Z');
const DATE_TO = new Date('2026-01-31T23:59:59Z');

// Your store/seller name - orders where you are the SELLER (not buyer)
const MY_STORE_NAME = cleanEnv(process.env.STORE_NAME);
if (!MY_STORE_NAME) {
    console.error('Error: STORE_NAME not set in .env file. This is your BrickLink seller username.');
    process.exit(1);
}

// MANUAL REFUNDS - Add refunded orders here
// Format: { order_id: refund_amount }
// BrickLink API does NOT expose refund status, so you must add them manually.
// For "Full" refunds, use the order's subtotal amount.
// For "Partial" refunds, use the refunded amount.
const MANUAL_REFUNDS = {
    // Example:
    // 12345678: 9.54,   // Full refund for order #12345678
};

function isInDateRange(dateStr) {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    return d >= DATE_FROM && d <= DATE_TO;
}

function isMySale(order) {
    // Only include orders where I am the seller, not the buyer
    return order.seller_name === MY_STORE_NAME;
}

// Fetch all orders
async function fetchAllOrders() {
    console.log(`Fetching SALES from BrickLink (${DATE_FROM.toDateString()} to ${DATE_TO.toDateString()})...`);
    console.log(`  Filtering for seller_name = "${MY_STORE_NAME}"`);
    const allOrders = [];

    // First, get all orders without direction filter (returns more results)
    try {
        console.log('  Fetching all orders...');
        const response = await makeRequest('/orders', 'GET', {});
        if (response.data && response.data.length > 0) {
            console.log(`    API returned ${response.data.length} total orders`);

            // Filter: in date range AND where I am the seller (not buyer)
            const mySales = response.data.filter(order =>
                isInDateRange(order.date_ordered) && isMySale(order)
            );
            allOrders.push(...mySales);
            console.log(`    Found ${mySales.length} SALES in date range (where I am seller)`);

            // Log how many were excluded
            const purchases = response.data.filter(order =>
                isInDateRange(order.date_ordered) && !isMySale(order)
            );
            if (purchases.length > 0) {
                console.log(`    Excluded ${purchases.length} PURCHASES (where I am buyer)`);
            }
        }
    } catch (error) {
        console.error(`    Error: ${error.message}`);
    }

    // Also try with direction=out in case it has different orders
    try {
        await sleep(300);
        console.log('  Double-checking with direction=out...');
        const response = await makeRequest('/orders', 'GET', { direction: 'out' });
        if (response.data && response.data.length > 0) {
            const newOrders = response.data.filter(order =>
                !allOrders.some(existing => existing.order_id === order.order_id) &&
                isInDateRange(order.date_ordered) &&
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

    // Sort by date descending (newest first)
    allOrders.sort((a, b) => new Date(b.date_ordered) - new Date(a.date_ordered));

    console.log(`Total SALES in date range: ${allOrders.length}`);
    return allOrders;
}

// Fetch items for a single order
async function fetchOrderItems(orderId) {
    try {
        const response = await makeRequest(`/orders/${orderId}/items`);
        // The response.data is typically an array of arrays (batches)
        if (Array.isArray(response.data)) {
            // Flatten if nested
            const items = [];
            for (const batch of response.data) {
                if (Array.isArray(batch)) {
                    items.push(...batch);
                } else {
                    items.push(batch);
                }
            }
            return items;
        }
        return [];
    } catch (error) {
        console.error(`  Error fetching items for order ${orderId}: ${error.message}`);
        return [];
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatDate(dateStr) {
    if (!dateStr) return 'N/A';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatCurrency(amount) {
    const num = parseFloat(amount);
    if (isNaN(num)) return '$0.00';
    return '$' + num.toFixed(2);
}

function getStatusClass(status) {
    switch ((status || '').toUpperCase()) {
        case 'COMPLETED': case 'RECEIVED': return 'status-completed';
        case 'SHIPPED': case 'SENT': return 'status-shipped';
        case 'PAID': case 'PACKED': return 'status-paid';
        case 'PENDING': case 'UPDATED': return 'status-pending';
        case 'CANCELLED': case 'PURGED': return 'status-cancelled';
        default: return 'status-other';
    }
}

function generateHTML(orders, salesData) {
    // Calculate summary stats
    let totalRevenue = 0;
    let totalRefunds = 0;
    let totalItemsSold = 0;
    let totalOrders = orders.length;
    const buyerSet = new Set();
    const monthlyRevenue = {};
    const itemSales = {};
    const statusCounts = {};
    const orderRefunds = {}; // Track refunds per order

    for (const order of orders) {
        // Use subtotal (items only) - excludes shipping, tax, etc.
        const orderSubtotal = parseFloat(order.disp_cost?.subtotal || order.cost?.subtotal || 0);
        // Track credits/refunds (from BrickLink credit field)
        const orderCredit = parseFloat(order.disp_cost?.credit || order.cost?.credit || 0);
        // Check for manual refund from MANUAL_REFUNDS config
        const manualRefund = parseFloat(MANUAL_REFUNDS[order.order_id] || 0);
        const totalOrderRefund = orderCredit + manualRefund;

        totalRevenue += orderSubtotal;
        totalRefunds += totalOrderRefund;
        orderRefunds[order.order_id] = totalOrderRefund;

        totalItemsSold += parseInt(order.total_count || 0);
        if (order.buyer_name) buyerSet.add(order.buyer_name);

        const status = (order.status || 'UNKNOWN').toUpperCase();
        statusCounts[status] = (statusCounts[status] || 0) + 1;

        const orderDate = new Date(order.date_ordered);
        if (!isNaN(orderDate.getTime())) {
            const monthKey = `${orderDate.getFullYear()}-${String(orderDate.getMonth() + 1).padStart(2, '0')}`;
            monthlyRevenue[monthKey] = (monthlyRevenue[monthKey] || 0) + orderSubtotal;
        }
    }

    // Aggregate item sales
    for (const sale of salesData) {
        if (sale.items) {
            for (const item of sale.items) {
                const itemNo = item.item?.no || 'unknown';
                const key = `${item.item?.type || ''}:${itemNo}`;
                if (!itemSales[key]) {
                    itemSales[key] = {
                        no: itemNo,
                        name: item.item?.name || 'Unknown Item',
                        type: item.item?.type || '',
                        totalQty: 0,
                        totalRevenue: 0,
                        orderCount: 0,
                        color_name: item.color_name || ''
                    };
                }
                const qty = parseInt(item.quantity || 0);
                const price = parseFloat(item.unit_price || 0);
                itemSales[key].totalQty += qty;
                itemSales[key].totalRevenue += qty * price;
                itemSales[key].orderCount++;
            }
        }
    }

    const topItems = Object.values(itemSales)
        .sort((a, b) => b.totalRevenue - a.totalRevenue);

    const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
    const uniqueBuyers = buyerSet.size;

    // Sort orders by date descending
    const sortedOrders = [...orders].sort((a, b) => {
        return new Date(b.date_ordered || 0) - new Date(a.date_ordered || 0);
    });

    // Get date range
    const dates = orders.map(o => new Date(o.date_ordered)).filter(d => !isNaN(d.getTime())).sort((a, b) => a - b);
    const firstDate = dates.length > 0 ? formatDate(dates[0]) : 'N/A';
    const lastDate = dates.length > 0 ? formatDate(dates[dates.length - 1]) : 'N/A';

    // Monthly data for chart
    const sortedMonths = Object.keys(monthlyRevenue).sort();
    const monthLabels = sortedMonths.map(m => {
        const [y, mo] = m.split('-');
        const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
        return `${months[parseInt(mo) - 1]} ${y}`;
    });
    const monthValues = sortedMonths.map(m => monthlyRevenue[m].toFixed(2));

    // Build order items map
    const orderItemsMap = {};
    for (const sale of salesData) {
        orderItemsMap[sale.order_id] = sale.items || [];
    }

    // Generate order rows
    let orderRowsHtml = '';
    for (const order of sortedOrders) {
        const items = orderItemsMap[order.order_id] || [];
        // Use subtotal (items only) - excludes shipping, tax, etc.
        const orderSubtotal = parseFloat(order.disp_cost?.subtotal || order.cost?.subtotal || 0);
        const itemCount = parseInt(order.total_count || 0);
        const statusClass = getStatusClass(order.status);

        let itemsHtml = '';
        if (items.length > 0) {
            for (const item of items) {
                const itemNo = item.item?.no || '';
                const itemName = escapeHtml(item.item?.name || 'Unknown');
                const itemType = item.item?.type || '';
                const qty = item.quantity || 0;
                const unitPrice = parseFloat(item.unit_price || 0);
                const totalPrice = qty * unitPrice;
                const colorName = escapeHtml(item.color_name || '');

                // Build BrickLink image URL based on item type
                let imgUrl = '';
                if (itemType === 'PART') {
                    imgUrl = `https://img.bricklink.com/ItemImage/PT/0/${itemNo}.t1.png`;
                } else if (itemType === 'MINIFIG') {
                    imgUrl = `https://img.bricklink.com/ItemImage/MN/0/${itemNo}.t1.png`;
                } else if (itemType === 'SET') {
                    imgUrl = `https://img.bricklink.com/ItemImage/SN/0/${itemNo}.t1.png`;
                }

                itemsHtml += `
                    <div class="order-item">
                        ${imgUrl ? `<img src="${imgUrl}" class="item-thumb" alt="${itemNo}" onerror="this.style.display='none'">` : '<div class="item-thumb-placeholder"></div>'}
                        <div class="item-details">
                            <span class="item-number">${escapeHtml(itemNo)}</span>
                            <span class="item-name">${itemName}</span>
                            ${colorName ? `<span class="item-color">${colorName}</span>` : ''}
                        </div>
                        <div class="item-qty">${qty}x</div>
                        <div class="item-price">${formatCurrency(unitPrice)}</div>
                        <div class="item-total">${formatCurrency(totalPrice)}</div>
                    </div>`;
            }
        }

        orderRowsHtml += `
        <div class="order-card" data-status="${(order.status || '').toLowerCase()}" data-buyer="${escapeHtml(order.buyer_name || '')}" data-date="${order.date_ordered || ''}">
            <div class="card-header">
                <div class="order-badge">#${order.order_id}</div>
                <div class="order-info">
                    <div class="order-date">${formatDate(order.date_ordered)}</div>
                    <div class="order-buyer">${escapeHtml(order.buyer_name || 'Unknown Buyer')}</div>
                </div>
                <div class="order-meta">
                    <span class="status-badge ${statusClass}">${escapeHtml(order.status || 'UNKNOWN')}</span>
                    <div class="order-total-value">${formatCurrency(orderSubtotal)}</div>
                    <div class="order-item-count">${itemCount} item${itemCount !== 1 ? 's' : ''}</div>
                </div>
            </div>
            ${items.length > 0 ? `
            <button class="parts-toggle" onclick="toggleItems(this)">
                <span>View ${items.length} item${items.length !== 1 ? 's' : ''} in this order</span>
                <span class="arrow">&#9660;</span>
            </button>
            <div class="items-list">
                <div class="items-header">
                    <span></span>
                    <span>Item</span>
                    <span>Qty</span>
                    <span>Unit Price</span>
                    <span>Total</span>
                </div>
                ${itemsHtml}
            </div>` : ''}
        </div>`;
    }

    // Top items table
    let topItemsHtml = '';
    const top25 = topItems.slice(0, 25);
    for (let i = 0; i < top25.length; i++) {
        const item = top25[i];
        const avgPrice = item.totalQty > 0 ? item.totalRevenue / item.totalQty : 0;
        topItemsHtml += `
            <tr>
                <td class="rank">${i + 1}</td>
                <td class="item-no-cell">${escapeHtml(item.no)}</td>
                <td>${escapeHtml(item.name)}</td>
                <td class="type-badge-cell"><span class="type-badge type-${(item.type || '').toLowerCase()}">${escapeHtml(item.type)}</span></td>
                <td class="num-cell">${item.totalQty}</td>
                <td class="num-cell">${item.orderCount}</td>
                <td class="price-cell">${formatCurrency(avgPrice)}</td>
                <td class="price-cell total">${formatCurrency(item.totalRevenue)}</td>
            </tr>`;
    }

    // Status breakdown cards
    let statusHtml = '';
    const statusOrder = ['COMPLETED', 'RECEIVED', 'SHIPPED', 'SENT', 'PAID', 'PACKED', 'PENDING', 'CANCELLED', 'PURGED'];
    const allStatuses = [...new Set([...statusOrder, ...Object.keys(statusCounts)])];
    for (const status of allStatuses) {
        if (statusCounts[status]) {
            statusHtml += `<div class="status-chip ${getStatusClass(status)}"><span class="status-count">${statusCounts[status]}</span> ${status}</div>`;
        }
    }

    // Monthly chart bars
    let chartBarsHtml = '';
    const maxMonthlyVal = Math.max(...monthValues.map(Number), 1);
    for (let i = 0; i < sortedMonths.length; i++) {
        const heightPct = (Number(monthValues[i]) / maxMonthlyVal * 100).toFixed(1);
        chartBarsHtml += `
            <div class="chart-bar-group">
                <div class="chart-bar-value">${formatCurrency(monthValues[i])}</div>
                <div class="chart-bar" style="height: ${heightPct}%"></div>
                <div class="chart-bar-label">${monthLabels[i]}</div>
            </div>`;
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>BrickLink Sales Report</title>
    <style>
        :root {
            --lego-red: #c91a09;
            --lego-yellow: #f5cd2f;
            --lego-blue: #0055bf;
            --lego-green: #237841;
            --text-primary: #2d2d2d;
            --text-secondary: #666;
            --bg-primary: #ffffff;
            --bg-secondary: #f8f9fa;
            --border-light: #e9ecef;
            --shadow-sm: 0 1px 3px rgba(0,0,0,0.08);
            --shadow-md: 0 4px 12px rgba(0,0,0,0.1);
            --shadow-lg: 0 8px 24px rgba(0,0,0,0.12);
            --radius-sm: 8px;
            --radius-md: 12px;
            --radius-lg: 16px;
        }

        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, sans-serif;
            background: var(--bg-secondary);
            color: var(--text-primary);
            line-height: 1.6;
            padding: 24px;
        }

        /* Header */
        .header {
            background: var(--bg-primary);
            border-radius: var(--radius-lg);
            padding: 32px;
            margin-bottom: 24px;
            box-shadow: var(--shadow-sm);
        }
        .header h1 {
            font-size: 2rem;
            font-weight: 700;
            color: var(--lego-red);
            margin-bottom: 8px;
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .header h1::before {
            content: "";
            display: inline-block;
            width: 8px;
            height: 32px;
            background: linear-gradient(180deg, var(--lego-red) 33%, var(--lego-yellow) 33%, var(--lego-yellow) 66%, var(--lego-blue) 66%);
            border-radius: 4px;
        }
        .header-subtitle { color: var(--text-secondary); font-size: 0.95rem; }

        /* Stats Bar */
        .stats-bar {
            display: flex;
            gap: 16px;
            flex-wrap: wrap;
            margin-bottom: 24px;
        }
        .stat-card {
            background: var(--bg-primary);
            border-radius: var(--radius-md);
            padding: 20px 24px;
            box-shadow: var(--shadow-sm);
            flex: 1;
            min-width: 160px;
        }
        .stat-card.highlight {
            background: linear-gradient(135deg, var(--lego-green) 0%, #2e9d54 100%);
            color: white;
        }
        .stat-label {
            font-size: 0.85rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            opacity: 0.8;
            margin-bottom: 4px;
        }
        .stat-value { font-size: 1.75rem; font-weight: 700; }
        .stat-card.highlight .stat-value { color: white; }

        /* Controls */
        .controls {
            background: var(--bg-primary);
            border-radius: var(--radius-md);
            padding: 20px;
            margin-bottom: 24px;
            box-shadow: var(--shadow-sm);
            display: flex;
            gap: 16px;
            flex-wrap: wrap;
            align-items: center;
        }
        .search-box {
            flex: 1;
            min-width: 250px;
            position: relative;
        }
        .search-box input {
            width: 100%;
            padding: 12px 16px 12px 44px;
            border: 2px solid var(--border-light);
            border-radius: var(--radius-sm);
            font-size: 1rem;
            transition: border-color 0.2s, box-shadow 0.2s;
        }
        .search-box input:focus {
            outline: none;
            border-color: var(--lego-blue);
            box-shadow: 0 0 0 3px rgba(0, 85, 191, 0.1);
        }
        .search-box::before {
            content: "\\1F50D";
            position: absolute;
            left: 14px;
            top: 50%;
            transform: translateY(-50%);
            font-size: 1.1rem;
        }
        .filter-group {
            display: flex;
            gap: 8px;
            align-items: center;
        }
        .filter-group label { font-size: 0.9rem; color: var(--text-secondary); }
        .filter-group select {
            padding: 10px 14px;
            border: 2px solid var(--border-light);
            border-radius: var(--radius-sm);
            font-size: 0.95rem;
            background: white;
            cursor: pointer;
        }
        .refund-toggle {
            background: #fff3cd;
            padding: 8px 14px;
            border-radius: var(--radius-sm);
            border: 1px solid #ffc107;
        }
        .checkbox-label {
            display: flex;
            align-items: center;
            gap: 8px;
            cursor: pointer;
            font-size: 0.9rem;
            color: var(--text-primary);
            user-select: none;
        }
        .checkbox-label input[type="checkbox"] {
            width: 18px;
            height: 18px;
            accent-color: var(--lego-red);
            cursor: pointer;
        }

        /* Tabs */
        .tabs {
            display: flex;
            gap: 4px;
            margin-bottom: 24px;
        }
        .tab {
            padding: 12px 24px;
            background: var(--bg-primary);
            border: 2px solid var(--border-light);
            border-radius: var(--radius-sm) var(--radius-sm) 0 0;
            cursor: pointer;
            font-weight: 600;
            color: var(--text-secondary);
            transition: all 0.2s;
            border-bottom: none;
        }
        .tab.active {
            color: var(--lego-red);
            border-color: var(--lego-red);
            background: white;
            border-bottom: 2px solid white;
            margin-bottom: -2px;
            position: relative;
            z-index: 1;
        }
        .tab:hover:not(.active) { background: var(--bg-secondary); }
        .tab-content { display: none; }
        .tab-content.active { display: block; }

        /* Orders Grid */
        .orders-grid {
            display: grid;
            grid-template-columns: 1fr;
            gap: 16px;
        }
        .order-card {
            background: var(--bg-primary);
            border-radius: var(--radius-md);
            box-shadow: var(--shadow-sm);
            overflow: visible;
            position: relative;
            transition: transform 0.2s, box-shadow 0.2s;
        }
        .order-card:hover {
            transform: translateY(-2px);
            box-shadow: var(--shadow-md);
        }
        .card-header {
            display: flex;
            align-items: center;
            padding: 16px 20px;
            background: linear-gradient(135deg, #fafafa 0%, #f0f0f0 100%);
            border-bottom: 1px solid var(--border-light);
            gap: 16px;
            border-radius: var(--radius-md) var(--radius-md) 0 0;
            flex-wrap: wrap;
        }
        .order-badge {
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
            font-size: 0.95rem;
            font-weight: 700;
            color: var(--lego-blue);
            background: rgba(0, 85, 191, 0.08);
            padding: 6px 12px;
            border-radius: 6px;
            white-space: nowrap;
        }
        .order-info { flex: 1; min-width: 120px; }
        .order-date { font-size: 0.9rem; color: var(--text-secondary); }
        .order-buyer { font-weight: 600; font-size: 1rem; }
        .order-meta {
            display: flex;
            align-items: center;
            gap: 12px;
            flex-shrink: 0;
        }
        .order-total-value {
            font-size: 1.25rem;
            font-weight: 700;
            color: var(--lego-red);
        }
        .order-item-count {
            font-size: 0.85rem;
            color: var(--text-secondary);
        }

        /* Status Badges */
        .status-badge {
            padding: 4px 10px;
            border-radius: 20px;
            font-size: 0.75rem;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            white-space: nowrap;
        }
        .status-completed { background: #d4edda; color: #155724; }
        .status-shipped { background: #cce5ff; color: #004085; }
        .status-paid { background: #fff3cd; color: #856404; }
        .status-pending { background: #ffeeba; color: #856404; }
        .status-cancelled { background: #f8d7da; color: #721c24; }
        .status-other { background: #e2e3e5; color: #383d41; }

        /* Status chips in summary */
        .status-breakdown {
            display: flex;
            gap: 8px;
            flex-wrap: wrap;
            margin-top: 12px;
        }
        .status-chip {
            padding: 6px 14px;
            border-radius: 20px;
            font-size: 0.85rem;
            font-weight: 600;
        }
        .status-chip .status-count {
            font-weight: 800;
            margin-right: 4px;
        }

        /* Items toggle */
        .parts-toggle {
            width: 100%;
            padding: 12px 16px;
            background: var(--bg-primary);
            border: none;
            border-top: 1px solid var(--border-light);
            border-radius: 0 0 var(--radius-md) var(--radius-md);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 0.9rem;
            color: var(--text-secondary);
            transition: background 0.2s;
        }
        .parts-toggle:hover { background: var(--bg-secondary); }
        .parts-toggle .arrow { transition: transform 0.2s; }
        .parts-toggle.expanded .arrow { transform: rotate(180deg); }

        .items-list {
            display: none;
            border-top: 1px solid var(--border-light);
            padding: 0 16px 16px;
            background: var(--bg-primary);
            border-radius: 0 0 var(--radius-md) var(--radius-md);
        }
        .items-list.show { display: block; }

        .items-header {
            display: grid;
            grid-template-columns: 48px 1fr 60px 90px 90px;
            gap: 8px;
            padding: 10px 0;
            border-bottom: 2px solid var(--border-light);
            font-size: 0.8rem;
            font-weight: 600;
            color: var(--text-secondary);
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }
        .order-item {
            display: grid;
            grid-template-columns: 48px 1fr 60px 90px 90px;
            gap: 8px;
            padding: 10px 0;
            border-bottom: 1px solid var(--border-light);
            align-items: center;
        }
        .order-item:last-child { border-bottom: none; }
        .item-thumb {
            width: 44px;
            height: 44px;
            object-fit: contain;
            background: #f5f5f5;
            border-radius: 4px;
            padding: 2px;
        }
        .item-thumb-placeholder {
            width: 44px;
            height: 44px;
            background: #f0f0f0;
            border-radius: 4px;
        }
        .item-details { min-width: 0; }
        .item-number {
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
            font-size: 0.8rem;
            color: var(--lego-blue);
            display: block;
        }
        .item-name {
            font-size: 0.85rem;
            color: var(--text-primary);
            display: block;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .item-color {
            font-size: 0.75rem;
            color: var(--text-secondary);
            display: block;
        }
        .item-qty {
            font-weight: 600;
            color: var(--text-primary);
            text-align: center;
        }
        .item-price {
            text-align: right;
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
            font-size: 0.85rem;
        }
        .item-total {
            text-align: right;
            font-weight: 600;
            color: var(--lego-red);
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
            font-size: 0.85rem;
        }

        /* Top Items Table */
        .top-items-table {
            width: 100%;
            border-collapse: collapse;
            background: var(--bg-primary);
            border-radius: var(--radius-md);
            overflow: hidden;
            box-shadow: var(--shadow-sm);
        }
        .top-items-table thead th {
            background: linear-gradient(135deg, #fafafa, #f0f0f0);
            padding: 14px 16px;
            font-size: 0.85rem;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: var(--text-secondary);
            text-align: left;
            border-bottom: 2px solid var(--border-light);
        }
        .top-items-table tbody td {
            padding: 12px 16px;
            border-bottom: 1px solid var(--border-light);
            font-size: 0.9rem;
        }
        .top-items-table tbody tr:hover { background: #f5f8ff; }
        .top-items-table tbody tr:nth-child(even) { background: #fafafa; }
        .top-items-table tbody tr:nth-child(even):hover { background: #f0f4ff; }
        .rank {
            font-weight: 700;
            color: var(--lego-blue);
            text-align: center;
            width: 40px;
        }
        .item-no-cell {
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
            font-size: 0.85rem;
            color: var(--lego-blue);
        }
        .num-cell { text-align: center; font-weight: 600; }
        .price-cell {
            text-align: right;
            font-family: 'SF Mono', Monaco, 'Courier New', monospace;
        }
        .price-cell.total { color: var(--lego-red); font-weight: 700; }
        .type-badge {
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 0.75rem;
            font-weight: 600;
            text-transform: uppercase;
        }
        .type-badge-cell { text-align: center; }
        .type-part { background: var(--lego-yellow); color: #333; }
        .type-minifig { background: var(--lego-blue); color: white; }
        .type-set { background: var(--lego-red); color: white; }
        .type-gear { background: #6c757d; color: white; }

        /* Chart */
        .chart-container {
            background: var(--bg-primary);
            border-radius: var(--radius-md);
            padding: 24px;
            box-shadow: var(--shadow-sm);
            margin-bottom: 24px;
        }
        .chart-title {
            font-size: 1.1rem;
            font-weight: 700;
            margin-bottom: 16px;
            color: var(--text-primary);
        }
        .chart {
            display: flex;
            align-items: flex-end;
            gap: 4px;
            height: 200px;
            padding: 0 8px;
            overflow-x: auto;
        }
        .chart-bar-group {
            display: flex;
            flex-direction: column;
            align-items: center;
            flex: 1;
            min-width: 50px;
            height: 100%;
            justify-content: flex-end;
        }
        .chart-bar {
            width: 100%;
            max-width: 40px;
            background: linear-gradient(180deg, var(--lego-red) 0%, #e63946 100%);
            border-radius: 4px 4px 0 0;
            min-height: 4px;
            transition: opacity 0.2s;
        }
        .chart-bar:hover { opacity: 0.8; }
        .chart-bar-label {
            font-size: 0.65rem;
            color: var(--text-secondary);
            margin-top: 6px;
            text-align: center;
            white-space: nowrap;
            transform: rotate(-45deg);
            transform-origin: top center;
            width: 60px;
        }
        .chart-bar-value {
            font-size: 0.65rem;
            color: var(--text-secondary);
            margin-bottom: 4px;
            white-space: nowrap;
        }

        /* No Results */
        .no-results {
            text-align: center;
            padding: 60px 20px;
            color: var(--text-secondary);
        }
        .no-results h3 { font-size: 1.2rem; margin-bottom: 8px; }

        /* Footer */
        .footer {
            text-align: center;
            padding: 32px;
            color: var(--text-secondary);
            font-size: 0.85rem;
        }

        /* Export Button */
        .export-btn {
            padding: 10px 20px;
            background: var(--lego-red);
            color: white;
            border: none;
            border-radius: var(--radius-sm);
            font-size: 0.9rem;
            font-weight: 600;
            cursor: pointer;
            transition: background 0.2s, transform 0.1s;
            white-space: nowrap;
        }
        .export-btn:hover { background: #a81508; }
        .export-btn:active { transform: scale(0.97); }

        /* Section heading */
        .section-heading {
            font-size: 1.2rem;
            font-weight: 700;
            color: var(--text-primary);
            margin-bottom: 16px;
            padding-bottom: 8px;
            border-bottom: 3px solid var(--lego-red);
            display: inline-block;
        }

        @media (max-width: 768px) {
            body { padding: 12px; }
            .header { padding: 20px; }
            .header h1 { font-size: 1.4rem; }
            .stats-bar { gap: 8px; }
            .stat-card { min-width: 140px; padding: 14px 16px; }
            .stat-value { font-size: 1.3rem; }
            .controls { flex-direction: column; }
            .search-box { min-width: unset; width: 100%; }
            .items-header, .order-item { grid-template-columns: 40px 1fr 50px 70px 70px; }
            .card-header { flex-direction: column; align-items: flex-start; }
        }
    </style>
</head>
<body>
    <div class="header">
        <h1>BrickLink Sales Report</h1>
        <div class="header-subtitle">
            Sales data from ${firstDate} to ${lastDate} &mdash; Generated ${new Date().toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
        </div>
    </div>

    <div class="stats-bar">
        <div class="stat-card highlight">
            <div class="stat-label">Total Revenue</div>
            <div class="stat-value" id="revenueValue">${formatCurrency(totalRevenue)}</div>
            <div class="stat-refund-note" id="refundNote" style="display:none; font-size: 0.75rem; opacity: 0.8; margin-top: 4px;">
                (after ${formatCurrency(totalRefunds)} refunds)
            </div>
        </div>
        <div class="stat-card" id="refundsCard" style="${totalRefunds > 0 ? '' : 'display:none;'}">
            <div class="stat-label">Total Refunds</div>
            <div class="stat-value" style="color: #e63946;">${formatCurrency(totalRefunds)}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Total Orders</div>
            <div class="stat-value">${totalOrders}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Items Sold</div>
            <div class="stat-value">${totalItemsSold.toLocaleString()}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Avg Order Value</div>
            <div class="stat-value">${formatCurrency(avgOrderValue)}</div>
        </div>
        <div class="stat-card">
            <div class="stat-label">Unique Buyers</div>
            <div class="stat-value">${uniqueBuyers}</div>
        </div>
    </div>

    <div class="controls">
        <div class="search-box">
            <input type="text" id="searchInput" placeholder="Search orders, buyers, items..." oninput="filterOrders()">
        </div>
        <div class="filter-group">
            <label>Status:</label>
            <select id="statusFilter" onchange="filterOrders()">
                <option value="">All Statuses</option>
                ${allStatuses.filter(s => statusCounts[s]).map(s => `<option value="${s.toLowerCase()}">${s} (${statusCounts[s]})</option>`).join('\n                ')}
            </select>
        </div>
        <div class="filter-group refund-toggle">
            <label class="checkbox-label">
                <input type="checkbox" id="subtractRefunds" onchange="toggleRefunds()">
                <span>Subtract refunds</span>
            </label>
        </div>
        <button class="export-btn" onclick="exportCSV()">Export CSV</button>
    </div>

    <div class="tabs">
        <div class="tab active" onclick="switchTab('orders', this)">Orders</div>
        <div class="tab" onclick="switchTab('topitems', this)">Top Items</div>
        <div class="tab" onclick="switchTab('trends', this)">Monthly Trends</div>
    </div>

    <div id="tab-orders" class="tab-content active">
        <div class="status-breakdown">
            ${statusHtml}
        </div>
        <br>
        <div class="orders-grid" id="ordersGrid">
            ${orderRowsHtml}
        </div>
        <div class="no-results" id="noResults" style="display:none">
            <h3>No orders match your filters</h3>
            <p>Try adjusting your search or status filter</p>
        </div>
    </div>

    <div id="tab-topitems" class="tab-content">
        <h3 class="section-heading">Top Selling Items by Revenue</h3>
        <table class="top-items-table">
            <thead>
                <tr>
                    <th>#</th>
                    <th>Item No</th>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Qty Sold</th>
                    <th>Orders</th>
                    <th>Avg Price</th>
                    <th>Total Revenue</th>
                </tr>
            </thead>
            <tbody>
                ${topItemsHtml || '<tr><td colspan="8" style="text-align:center;padding:40px;color:var(--text-secondary)">No item-level data available (older orders may have been purged)</td></tr>'}
            </tbody>
        </table>
    </div>

    <div id="tab-trends" class="tab-content">
        ${sortedMonths.length > 0 ? `
        <div class="chart-container">
            <div class="chart-title">Monthly Revenue</div>
            <div class="chart">
                ${chartBarsHtml}
            </div>
        </div>` : '<div class="no-results"><h3>No monthly data available</h3><p>Order dates are needed for trend analysis</p></div>'}
    </div>

    <div class="footer">
        BrickLink Sales Report &mdash; Generated with BrickLink API &mdash; ${new Date().toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
    </div>

    <script>
        function toggleItems(btn) {
            const card = btn.closest('.order-card');
            const list = card.querySelector('.items-list');
            btn.classList.toggle('expanded');
            list.classList.toggle('show');
        }

        function switchTab(tabName, el) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
            el.classList.add('active');
            document.getElementById('tab-' + tabName).classList.add('active');
        }

        function filterOrders() {
            const search = document.getElementById('searchInput').value.toLowerCase();
            const status = document.getElementById('statusFilter').value.toLowerCase();
            const cards = document.querySelectorAll('.order-card');
            let visible = 0;

            cards.forEach(card => {
                const cardText = card.textContent.toLowerCase();
                const cardStatus = card.dataset.status || '';
                const matchSearch = !search || cardText.includes(search);
                const matchStatus = !status || cardStatus === status;

                if (matchSearch && matchStatus) {
                    card.style.display = '';
                    visible++;
                } else {
                    card.style.display = 'none';
                }
            });

            document.getElementById('noResults').style.display = visible === 0 ? '' : 'none';
        }

        // Revenue and refund data for toggle
        const TOTAL_REVENUE = ${totalRevenue.toFixed(2)};
        const TOTAL_REFUNDS = ${totalRefunds.toFixed(2)};

        function toggleRefunds() {
            const checkbox = document.getElementById('subtractRefunds');
            const revenueEl = document.getElementById('revenueValue');
            const refundNote = document.getElementById('refundNote');

            if (checkbox.checked) {
                const netRevenue = TOTAL_REVENUE - TOTAL_REFUNDS;
                revenueEl.textContent = '$' + netRevenue.toFixed(2);
                if (TOTAL_REFUNDS > 0) {
                    refundNote.style.display = 'block';
                }
            } else {
                revenueEl.textContent = '$' + TOTAL_REVENUE.toFixed(2);
                refundNote.style.display = 'none';
            }
        }

        function exportCSV() {
            const orders = ${JSON.stringify(sortedOrders.map(o => ({
                order_id: o.order_id,
                date_ordered: o.date_ordered,
                buyer_name: o.buyer_name,
                status: o.status,
                total_count: o.total_count,
                subtotal: o.disp_cost?.subtotal || o.cost?.subtotal || 0
            })))};

            let csv = 'Order ID,Order Date,Buyer,Status,Item Count,Subtotal\\n';
            orders.forEach(o => {
                csv += [o.order_id, o.date_ordered, '"'+(o.buyer_name||'')+'"', o.status, o.total_count, o.subtotal].join(',') + '\\n';
            });

            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'bricklink_sales_export.csv';
            a.click();
            URL.revokeObjectURL(url);
        }
    </script>
</body>
</html>`;

    return html;
}

// Main
async function main() {
    try {
        console.log('=== BrickLink Sales HTML Report Generator ===\n');

        const orders = await fetchAllOrders();

        if (orders.length === 0) {
            console.log('No orders found. Check your API credentials.');
            return;
        }

        // Fetch items for each order
        console.log('\nFetching order items...');
        const salesData = [];
        for (let i = 0; i < orders.length; i++) {
            const order = orders[i];
            console.log(`  [${i + 1}/${orders.length}] Order #${order.order_id}`);
            const items = await fetchOrderItems(order.order_id);
            salesData.push({ ...order, items });
            if (i < orders.length - 1) await sleep(200);
        }

        console.log('\nGenerating HTML report...');
        const html = generateHTML(orders, salesData);
        const filename = `bricklink_sales_report_${new Date().toISOString().split('T')[0]}.html`;
        fs.writeFileSync(filename, html);
        console.log(`\nReport saved to: ${filename}`);
        console.log('Open it in your browser to view the interactive sales dashboard.');

    } catch (error) {
        console.error('Error:', error.message);
        if (error.message.includes('401')) {
            console.error('Authentication failed. Check your API credentials.');
        }
    }
}

main();
