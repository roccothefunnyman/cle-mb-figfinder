<div align="center">

<!-- LEGO-style color bar -->
<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=2,3,12,27&height=8&section=header" width="100%"/>

<br>

<!-- Header brick -->
<picture>
  <img alt="Fig Finder" src="https://img.shields.io/badge/%F0%9F%A7%B1_FIG_FINDER-Find_Minifigs_in_Your_Parts-c91a09?style=for-the-badge&labelColor=222"/>
</picture>

<br><br>

<a href="#-quick-start"><img src="https://img.shields.io/badge/Quick_Start-0055bf?style=flat-square&logo=rocket&logoColor=white" alt="Quick Start"/></a>&nbsp;
<a href="#-how-it-works"><img src="https://img.shields.io/badge/How_It_Works-237841?style=flat-square&logo=gear&logoColor=white" alt="How It Works"/></a>&nbsp;
<a href="#-setup"><img src="https://img.shields.io/badge/Setup-f5cd2f?style=flat-square&logo=wrench&logoColor=333" alt="Setup"/></a>&nbsp;
<a href="#-output"><img src="https://img.shields.io/badge/Output-c91a09?style=flat-square&logo=file&logoColor=white" alt="Output"/></a>

<br><br>

<img src="https://img.shields.io/badge/python-3.10+-0055bf?style=flat-square&logo=python&logoColor=white" alt="Python 3.10+"/>
<img src="https://img.shields.io/badge/API-BrickLink-c91a09?style=flat-square" alt="BrickLink API"/>
<img src="https://img.shields.io/badge/license-MIT-237841?style=flat-square" alt="License"/>

---

**Fig Finder takes your BrickLink parts inventory and finds every complete<br>minifigure you can build — prioritized by market value so you build the best ones first.**

</div>

<br>

<!-- Stat cards like the HTML report -->
<table>
<tr>
<td align="center" width="33%">
<br>
<img src="https://img.shields.io/badge/SEARCHES-BrickLink_Catalog-0055bf?style=for-the-badge&labelColor=f0f0f0&logoColor=0055bf" alt=""/>
<br><br>
<sub>Finds every minifig that uses your parts</sub>
<br><br>
</td>
<td align="center" width="33%">
<br>
<img src="https://img.shields.io/badge/ALLOCATES-Smart_Part_Priority-237841?style=for-the-badge&labelColor=f0f0f0&logoColor=237841" alt=""/>
<br><br>
<sub>Most valuable minifigs get first pick of shared parts</sub>
<br><br>
</td>
<td align="center" width="33%">
<br>
<img src="https://img.shields.io/badge/REPORTS-Interactive_HTML-c91a09?style=for-the-badge&labelColor=f0f0f0&logoColor=c91a09" alt=""/>
<br><br>
<sub>Searchable cards with build checklists & progress tracking</sub>
<br><br>
</td>
</tr>
</table>

<br>

## 🧱 Quick Start

The fastest way to run it — async mode with 10 concurrent API connections:

```bash
python -m fig_finder torsos.xml -i inventory.xml --async -c 10 -o my_report.html
```

This will:
1. Read your parts from `torsos.xml`
2. Query BrickLink to find every minifig that uses those parts
3. Cross-reference your full `inventory.xml` for all required parts
4. Allocate parts intelligently (most valuable minifigs get priority)
5. Generate an interactive HTML report and open it in your browser

<br>

## 🔧 Setup

<details>
<summary><b>1 — Install Python dependencies</b></summary>
<br>

```bash
pip install -r requirements.txt
```
</details>

<details>
<summary><b>2 — Get BrickLink API credentials</b></summary>
<br>

You need API access to your own BrickLink store:

1. Go to [BrickLink API Registration](https://www.bricklink.com/v2/api/register_consumer.page)
2. Register a new consumer (give it any name, like "Fig Finder")
3. Generate an access token — you'll get four values:
   - Consumer Key
   - Consumer Secret
   - Access Token
   - Token Secret

Copy `.env.example` to `.env` and fill them in:

```bash
cp .env.example .env
```

```
BRICKLINK_CONSUMER_KEY=your_consumer_key_here
BRICKLINK_CONSUMER_SECRET=your_consumer_secret_here
BRICKLINK_ACCESS_TOKEN=your_access_token_here
BRICKLINK_TOKEN_SECRET=your_token_secret_here
```

> **No quotes** around the values!
</details>

<details>
<summary><b>3 — Export your XML files from BrickLink</b></summary>
<br>

You need two XML files:

### `torsos.xml` — Parts to search

The list of parts Fig Finder will look up minifigures for. Typically **minifig torsos** (they're the most unique part), but can be anything.

**Export from BrickLink:** Inventory → filter to your target parts → Download as XML

```xml
<INVENTORY>
  <ITEM>
    <ITEMID>973c27</ITEMID>
    <ITEMTYPE>P</ITEMTYPE>
    <COLOR>11</COLOR>
    <QTY>5</QTY>
  </ITEM>
  <!-- ... -->
</INVENTORY>
```

**Why torsos?** A printed torso usually appears in only a few minifigs. Heads, legs, and accessories are shared across dozens. Starting from torsos gives the most targeted results.

### `inventory.xml` — Your full inventory

Your **complete** store inventory. Fig Finder checks this to verify you have ALL parts for each minifig (not just torsos — heads, legs, hair, accessories, everything).

**Export from BrickLink:** My Store → Inventory → Download → BrickLink XML format
</details>

<br>

## ⚙ How It Works

<table>
<tr>
<td width="40" align="center"><img src="https://img.shields.io/badge/1-c91a09?style=for-the-badge" alt="1"/></td>
<td><b>Parse</b> your parts XML to get part numbers and colors</td>
</tr>
<tr>
<td align="center"><img src="https://img.shields.io/badge/2-f5cd2f?style=for-the-badge" alt="2"/></td>
<td><b>Search</b> BrickLink API for every minifig containing each part</td>
</tr>
<tr>
<td align="center"><img src="https://img.shields.io/badge/3-0055bf?style=for-the-badge" alt="3"/></td>
<td><b>Fetch</b> complete parts lists for each candidate minifig</td>
</tr>
<tr>
<td align="center"><img src="https://img.shields.io/badge/4-237841?style=for-the-badge" alt="4"/></td>
<td><b>Check</b> your inventory for every required part in the right color & quantity</td>
</tr>
<tr>
<td align="center"><img src="https://img.shields.io/badge/5-c91a09?style=for-the-badge" alt="5"/></td>
<td><b>Allocate</b> shared parts using a greedy algorithm — highest value wins</td>
</tr>
<tr>
<td align="center"><img src="https://img.shields.io/badge/6-f5cd2f?style=for-the-badge" alt="6"/></td>
<td><b>Report</b> results as an interactive HTML page with build checklists</td>
</tr>
</table>

<br>

## 📋 All Options

```
python -m fig_finder [parts_file] [options]

Arguments:
  parts_file              Path to your BrickLink parts XML file
                          (runs in interactive mode if not provided)

Options:
  -i, --inventory FILE    Path to your inventory XML file
                          (fetches live from BrickLink API if not provided)
  -o, --output FILE       Output HTML report path (default: minifig_parts_list.html)
  --async                 Use async/concurrent processing (much faster)
  -c, --concurrency N     Max concurrent API requests with --async (default: 5)
  --no-browser            Don't auto-open the report in your browser
  --no-cache              Disable disk caching of API responses
  --clear-cache           Clear the cache and exit
  --version               Show version
```

### Examples

```bash
# Async mode, 10 concurrent connections (fastest)
python -m fig_finder torsos.xml -i inventory.xml --async -c 10

# Sync mode (slower but simpler)
python -m fig_finder torsos.xml -i inventory.xml

# Skip the local inventory file — fetch live from BrickLink
python -m fig_finder torsos.xml --async -c 10

# Interactive mode (prompts you for everything)
python -m fig_finder

# Custom output file, don't open browser
python -m fig_finder torsos.xml -i inventory.xml --async -c 10 -o results.html --no-browser

# Clear cached API responses
python -m fig_finder --clear-cache
```

<br>

## 📊 Output

The HTML report mirrors LEGO's signature color palette and includes:

<table>
<tr>
<td align="center">🃏</td>
<td><b>Minifig cards</b> with BrickLink images and market prices</td>
</tr>
<tr>
<td align="center">📦</td>
<td><b>Expandable parts lists</b> for each minifig with color and bin info</td>
</tr>
<tr>
<td align="center">✅</td>
<td><b>Build checkboxes</b> saved to your browser's localStorage</td>
</tr>
<tr>
<td align="center">🔍</td>
<td><b>Search & filter</b> by ID, part number, description, price range, status</td>
</tr>
<tr>
<td align="center">📤</td>
<td><b>Export built parts</b> as JSON for inventory removal</td>
</tr>
<tr>
<td align="center">📈</td>
<td><b>Progress bar</b> tracking your build completion and total value</td>
</tr>
</table>

<br>

## 💡 Tips

- **Use `--async -c 10`** — concurrent requests make a huge difference against the BrickLink API bottleneck
- **Use a local inventory file (`-i`)** — downloading your full inventory from the API every run is slow
- **Caching is on by default** — responses are cached 24 hours in `~/.fig_finder/cache`. Use `--clear-cache` for fresh data
- **Start with torsos** — you'll get the most targeted minifig matches

<br>

## 🗂 Project Structure

```
fig_finder/           Python package
  api/                BrickLink API client (sync + async)
  cache/              Disk-based response caching
  core/               Minifig finding, inventory checking, part allocation
  inventory/          Tools for removing built parts from inventory
  parsers/            XML file parsers
  report/             HTML report generation (Jinja2 templates)
tests/                Test suite
.env.example          Template for API credentials
requirements.txt      Python dependencies
```

<br>

## 🔥 Troubleshooting

| Problem | Fix |
|---|---|
| `Missing required environment variable` | Your `.env` file is missing or incomplete — set all four API keys |
| `No parts found in file` | Check XML format: needs `<INVENTORY>` root with `<ITEM>` children |
| `No minifigures found` | Your parts might not appear in any known minifigs (e.g. regular bricks) |
| Slow performance | Use `--async -c 10` and make sure caching is enabled |
| 429 / rate limiting errors | Reduce concurrency: `--async -c 3` — built-in retry with backoff handles the rest |

<br>

---

<div align="center">
<sub>Built with the same colors as the bricks 🧱</sub>
<br>
<img src="https://capsule-render.vercel.app/api?type=rect&color=gradient&customColorList=2,3,12,27&height=4&section=footer" width="100%"/>
</div>
