const DERIV_WS_PRIMARY = "wss://ws.derivws.com/websockets/v3?app_id=1089";
const DERIV_WS_BACKUP = "wss://api.derivws.com/trading/v1/options/ws/public";

const RF_ASSETS = [
    // Volatility Indices
    { symbol: 'R_10',    name: 'Volatility 10',      group: 'volatility',    pip: 3, base: 6321.456, tv: 'FX:EURUSD' },
    { symbol: 'R_25',    name: 'Volatility 25',      group: 'volatility',    pip: 3, base: 3120.104, tv: 'FX:GBPUSD' },
    { symbol: 'R_50',    name: 'Volatility 50',      group: 'volatility',    pip: 3, base: 2450.752, tv: 'FX:USDJPY' },
    { symbol: 'R_75',    name: 'Volatility 75',      group: 'volatility',    pip: 3, base: 8940.208, tv: 'FX:AUDUSD' },
    { symbol: 'R_100',   name: 'Volatility 100',     group: 'volatility',    pip: 3, base: 4120.905, tv: 'FX:USDCAD' },
    // Volatility 1s Indices
    { symbol: '1HZ10V',  name: 'Volatility 10 (1s)', group: 'volatility_1s', pip: 2, base: 9452.18,  tv: 'FX:EURUSD' },
    { symbol: '1HZ25V',  name: 'Volatility 25 (1s)', group: 'volatility_1s', pip: 2, base: 5320.44,  tv: 'FX:GBPUSD' },
    { symbol: '1HZ50V',  name: 'Volatility 50 (1s)', group: 'volatility_1s', pip: 2, base: 48912.36, tv: 'FX:USDJPY' },
    { symbol: '1HZ75V',  name: 'Volatility 75 (1s)', group: 'volatility_1s', pip: 2, base: 12450.82, tv: 'FX:AUDUSD' },
    { symbol: '1HZ100V', name: 'Volatility 100 (1s)',group: 'volatility_1s', pip: 2, base: 1428.64,  tv: 'FX:USDCHF' },
    // Jump Indices
    { symbol: 'JD50',    name: 'Jump 50 Index',      group: 'jump',          pip: 2, base: 3420.16,  tv: 'FX:AUDJPY' },
    { symbol: 'JD100',   name: 'Jump 100 Index',     group: 'jump',          pip: 2, base: 8940.28,  tv: 'FX:EURUSD' }
];

let selectedGroup = 'all';
let activeSymbol = 'R_75';
let candleStore = {};
let digitStore = {};
let evaluations = {};
let lastLiveTickTime = 0;

function extractDigit(quote, pip) {
    const num = Number(quote);
    if (isNaN(num)) return 0;
    const str = num.toFixed(pip);
    const ch = str.charAt(str.length - 1);
    return /\d/.test(ch) ? Number(ch) : 0;
}

function getDominantDigit(symbol, fallbackDigit) {
    const arr = digitStore[symbol];
    if (!arr || arr.length === 0) return fallbackDigit;
    const counts = Array(10).fill(0);
    arr.slice(-20).forEach(d => counts[d]++);
    let bestD = fallbackDigit;
    let bestC = -1;
    counts.forEach((c, d) => {
        if (c > bestC) { bestC = c; bestD = d; }
    });
    return bestD;
}

function initSeedBars() {
    RF_ASSETS.forEach((asset, idx) => {
        const bars = [];
        let p = asset.base;
        const dir = idx % 2 === 0 ? 1 : -1;
        const stepUnit = Math.pow(10, -asset.pip) * 18;
        for (let i = 0; i < 215; i++) {
            const wave = Math.sin(i * 0.24) * stepUnit * 0.9;
            const move = ((Math.random() - 0.45) * dir) * stepUnit * 1.3 + wave * 0.3;
            const open = p;
            const close = Math.max(Math.pow(10, -asset.pip) * 10, open + move);
            const high = Math.max(open, close) + Math.abs(move) * 0.55;
            const low = Math.min(open, close) - Math.abs(move) * 0.55;
            bars.push({ open, high, low, close, ticksInBar: 10 });
            p = close;
        }
        candleStore[asset.symbol] = bars;
        digitStore[asset.symbol] = [extractDigit(p, asset.pip)];
    });
}

function onIncomingTick(symbol, quote, pipSize) {
    const asset = RF_ASSETS.find(a => a.symbol === symbol);
    if (!asset) return;
    const price = Number(quote);
    if (isNaN(price)) return;

    const pip = typeof pipSize === 'number' && !isNaN(pipSize) ? pipSize : asset.pip;
    lastLiveTickTime = Date.now();
    const d = extractDigit(price, pip);
    digitStore[symbol].push(d);
    if (digitStore[symbol].length > 80) digitStore[symbol].shift();

    const bars = candleStore[symbol];
    const curBar = bars[bars.length - 1];
    curBar.high = Math.max(curBar.high, price);
    curBar.low = Math.min(curBar.low, price);
    curBar.close = price;
    curBar.ticksInBar = (curBar.ticksInBar || 0) + 1;

    if (curBar.ticksInBar >= 10) {
        bars.push({ open: price, high: price, low: price, close: price, ticksInBar: 0 });
        if (bars.length > 240) bars.shift();
    }

    rescanAllMarkets();
}

function connectDerivStream() {
    const subscribeAll = (sock) => {
        RF_ASSETS.forEach((a, i) => {
            setTimeout(() => {
                if (sock.readyState === WebSocket.OPEN) {
                    sock.send(JSON.stringify({
                        ticks_history: a.symbol,
                        style: 'ticks',
                        count: 100,
                        end: 'latest',
                        subscribe: 1
                    }));
                }
            }, i * 40);
        });
    };

    const openSocket = (url, isBackup = false) => {
        try {
            const ws = new WebSocket(url);
            ws.onopen = () => {
                subscribeAll(ws);
                updateFeedBadge();
            };
            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    if (msg.msg_type === 'tick' && msg.tick) {
                        onIncomingTick(msg.tick.symbol, msg.tick.quote, msg.tick.pip_size);
                    } else if (msg.msg_type === 'history' && msg.history && msg.echo_req?.ticks_history) {
                        const sym = msg.echo_req.ticks_history;
                        const prices = msg.history.prices || [];
                        const pip = msg.pip_size;
                        prices.slice(-80).forEach(q => onIncomingTick(sym, q, pip));
                    }
                } catch (e) {}
            };
            ws.onerror = () => {
                if (!isBackup) openSocket(DERIV_WS_BACKUP, true);
            };
            ws.onclose = () => {
                updateFeedBadge();
                setTimeout(() => openSocket(isBackup ? DERIV_WS_PRIMARY : url, false), 3500);
            };
        } catch (e) {
            if (!isBackup) openSocket(DERIV_WS_BACKUP, true);
        }
    };

    openSocket(DERIV_WS_PRIMARY, false);
}

function updateFeedBadge() {
    const badge = document.getElementById('feed-status-badge');
    if (!badge) return;
    const isLive = lastLiveTickTime && (Date.now() - lastLiveTickTime < 20000);
    if (isLive) {
        badge.innerText = 'LIVE DERIV TICKS (24/7)';
        badge.className = 'px-2.5 py-1 rounded-lg bg-emerald-950/80 border border-fxgreen/50 text-fxgreen font-bold';
    } else {
        badge.innerText = 'RECONNECTING DERIV STREAM';
        badge.className = 'px-2.5 py-1 rounded-lg bg-amber-950/80 border border-gold/40 text-gold font-bold';
    }
}

function getFilterConfig() {
    return {
        rsiPeriod: parseInt(document.getElementById('rsi-period-select')?.value, 10) || 7,
        minAdx: parseFloat(document.getElementById('min-adx-val')?.value) || 25,
        minScore: parseFloat(document.getElementById('min-aplus-score')?.value) || 85,
        setupFocus: document.getElementById('setup-focus-select')?.value || 'all',
        expiryOverride: document.getElementById('expiry-override-select')?.value || 'auto',
        defaultTfMinutes: parseInt(document.getElementById('default-tf-select')?.value, 10) || 1,
        guards: {
            blockFlatEma: Boolean(document.getElementById('guard-flat-ema')?.checked),
            blockRsiExhaustion: Boolean(document.getElementById('guard-rsi-ext')?.checked),
            blockRoundBarrier: Boolean(document.getElementById('guard-round-num')?.checked)
        }
    };
}

function rescanAllMarkets() {
    updateFeedBadge();
    const cfg = getFilterConfig();

    RF_ASSETS.forEach(asset => {
        const res = RiseFallAPlusEngine.evaluateSetup({
            asset,
            candles: candleStore[asset.symbol],
            rsiPeriod: cfg.rsiPeriod,
            minAdx: cfg.minAdx,
            minScore: cfg.minScore,
            setupFocus: cfg.setupFocus,
            expiryOverride: cfg.expiryOverride,
            defaultTfMinutes: cfg.defaultTfMinutes,
            guards: cfg.guards
        });
        const lastD = digitStore[asset.symbol]?.slice(-1)[0] ?? 0;
        res.confirmDigit = getDominantDigit(asset.symbol, lastD);
        evaluations[asset.symbol] = res;
    });

    renderScannerList();
    renderTicket();
}

function renderScannerList() {
    const container = document.getElementById('scanner-asset-rows');
    const readyBadge = document.getElementById('aplus-ready-badge');
    if (!container) return;

    const list = selectedGroup === 'all'
        ? RF_ASSETS
        : RF_ASSETS.filter(a => a.group === selectedGroup);

    const rows = list.map(a => ({ asset: a, res: evaluations[a.symbol] }))
        .filter(x => Boolean(x.res))
        .sort((a, b) => {
            if (b.res.isAPlus !== a.res.isAPlus) return b.res.isAPlus ? 1 : -1;
            return b.res.score - a.res.score;
        });

    const aPlusCount = rows.filter(r => r.res.isAPlus).length;
    if (readyBadge) readyBadge.innerText = `${aPlusCount} A+`;

    container.innerHTML = '';
    rows.forEach(({ asset, res }) => {
        const selected = asset.symbol === activeSymbol;
        const dirClass = res.direction === 'RISE' ? 'text-fxgreen' : 'text-rose-400';
        const pill = res.isAPlus
            ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 text-fxgreen border border-fxgreen/50 font-black">ACTIVE ${res.score}</span>`
            : res.guardBlockReason
                ? `<span class="text-[9px] px-1.5 py-0.5 rounded bg-rose-950/70 text-rose-300 border border-rose-500/30">GUARD</span>`
                : `<span class="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">WAIT ${res.score}</span>`;

        const el = document.createElement('div');
        el.onclick = () => selectAsset(asset.symbol);
        el.className = `cursor-pointer p-2.5 rounded-xl border transition ${
            selected
                ? 'bg-emerald-950/50 border-fxgreen shadow-[0_0_12px_rgba(0,255,136,0.2)]'
                : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
        }`;

        el.innerHTML = `
            <div class="flex justify-between items-center">
                <div>
                    <span class="font-black text-xs text-white">${asset.symbol}</span>
                    <span class="text-[9px] text-cyan-400 ml-1">${res.defaultTfMinutes}m TF</span>
                </div>
                ${pill}
            </div>
            <div class="flex justify-between items-center text-[10px] mt-1">
                <span class="${dirClass} font-bold">${res.direction} @ ${res.entryStrike.toFixed(res.decimals)}</span>
                <span class="text-gold font-bold">${res.durationSummary}</span>
            </div>
            <div class="flex justify-between text-[9px] text-slate-400 mt-0.5">
                <span>ADX: ${res.adxInfo.adx}</span>
                <span>RSI: ${res.rsiVal}</span>
                <span>Cue D:${res.confirmDigit}</span>
            </div>
        `;
        container.appendChild(el);
    });
}

function renderTicket() {
    const asset = RF_ASSETS.find(a => a.symbol === activeSymbol) || RF_ASSETS[3];
    const res = evaluations[asset.symbol];
    if (!res) return;

    const card = document.getElementById('signal-ticket-card');
    if (card) {
        card.className = res.isAPlus
            ? 'bg-slate-950/95 border-2 border-fxgreen rounded-2xl p-4 sm:p-5 space-y-4 font-mono shadow-[0_0_30px_rgba(0,255,136,0.18)] transition'
            : 'bg-slate-950/95 border-2 border-slate-700 rounded-2xl p-4 sm:p-5 space-y-4 font-mono shadow-xl transition';
    }

    document.getElementById('sig-asset-name').innerText = `${asset.name} (${asset.symbol})`;
    document.getElementById('sig-tf-tag').innerText = `TF: ${res.defaultTfMinutes}m`;

    const dirBadge = document.getElementById('sig-direction-badge');
    dirBadge.innerText = `${res.direction} (${res.contract})`;
    dirBadge.className = res.direction === 'RISE'
        ? 'text-xs font-black px-2.5 py-0.5 rounded bg-emerald-500 text-slate-950'
        : 'text-xs font-black px-2.5 py-0.5 rounded bg-rose-500 text-white';

    document.getElementById('sig-setup-tag').innerText = res.activeSetup;

    const gradeEl = document.getElementById('sig-grade-badge');
    gradeEl.innerText = res.isAPlus ? `SIGNAL ACTIVE • ${res.score}/100` : `WAIT • ${res.score}/100`;
    gradeEl.className = res.isAPlus ? 'text-sm font-black text-fxgreen' : 'text-sm font-black text-gold';

    const minScore = getFilterConfig().minScore;
    document.getElementById('sig-guard-status').innerText = res.isAPlus
        ? `ACTIVE (${res.defaultTfMinutes}m TF): Take ${res.direction} (${res.contract}) • ${res.exactTicks} Ticks or ${res.exactMinutes}m`
        : `NOT ACTIVE: ${res.guardBlockReason || `Score ${res.score} < ${minScore}`} • Default TF: ${res.defaultTfMinutes}m`;

    document.getElementById('sig-entry-price').innerText = res.entryStrike.toFixed(res.decimals);
    document.getElementById('sig-spot-price').innerText = `Live Spot: ${res.spotPrice.toFixed(res.decimals)}`;

    document.getElementById('sig-confirm-cue').innerText = `Digit ${res.confirmDigit} • Body ${res.bodyPct}%`;
    document.getElementById('sig-candle-body').innerText = res.cleanBody ? 'Clean Close (>65% Body)' : 'Wick / Small Body (<65%)';

    document.getElementById('sig-expiry').innerText = res.durationSummary;
    document.getElementById('sig-expiry-note').innerText = res.expiryNote;

    const b = res.breakdown;
    document.getElementById('sig-score-pts').innerText = `EMA:${b.ptsEma} ADX:${b.ptsAdx} RSI:${b.ptsRsi}`;
    document.getElementById('sig-score-extra').innerText = `Vol:${b.ptsVol} Body:${b.ptsBody}`;

    const emaAligned = b.ptsEma >= 25;
    const emaEl = document.getElementById('pillar-ema');
    emaEl.innerText = emaAligned ? `${res.direction} STACK` : 'PARTIAL STACK';
    emaEl.className = `font-bold mt-0.5 ${emaAligned ? 'text-fxgreen' : 'text-amber-300'}`;

    const bbkcEl = document.getElementById('pillar-bbkc');
    bbkcEl.innerText = res.bbkc.isSqueeze
        ? `SQUEEZE (${res.bbkc.squeezeBars}b)`
        : res.bbkc.expandedOutside
            ? 'BB > KC BURST'
            : 'NORMAL BANDS';

    document.getElementById('pillar-rsi').innerText = `${res.rsiVal}`;

    const adxEl = document.getElementById('pillar-adx');
    adxEl.innerText = `${res.adxInfo.adx} (+${res.adxInfo.plusDI}/-${res.adxInfo.minusDI})`;
    adxEl.className = `font-bold mt-0.5 ${res.adxInfo.adx >= getFilterConfig().minAdx ? 'text-fxgreen' : 'text-amber-300'}`;

    document.getElementById('sig-copy-preview').innerText =
        `${res.isAPlus ? 'ACTIVE' : 'WAIT'} | ${asset.symbol} (${res.defaultTfMinutes}m TF) ${res.direction} (${res.contract}) | Strike: ${res.entryStrike.toFixed(res.decimals)} | ${res.durationSummary} | Cue D:${res.confirmDigit} | Score: ${res.score}/100`;
    document.getElementById('tv-chart-title').innerText = `Reference Chart: ${asset.name} (${asset.symbol}) • ${res.defaultTfMinutes}m TF`;
}

function loadChart(asset) {
    const el = document.getElementById('tv_rf_chart');
    if (!el || typeof TradingView === 'undefined') return;
    const tfMinutes = getFilterConfig().defaultTfMinutes;
    el.innerHTML = '';
    new TradingView.widget({
        width: '100%',
        height: '100%',
        symbol: asset.tv,
        interval: String(tfMinutes),
        timezone: 'Africa/Nairobi',
        theme: 'dark',
        style: '1',
        locale: 'en',
        container_id: 'tv_rf_chart'
    });
}

function onDefaultTimeframeChange() {
    rescanAllMarkets();
    const asset = RF_ASSETS.find(a => a.symbol === activeSymbol);
    if (asset) loadChart(asset);
}

function selectAsset(symbol) {
    activeSymbol = symbol;
    const asset = RF_ASSETS.find(a => a.symbol === symbol);
    renderScannerList();
    renderTicket();
    if (asset) loadChart(asset);
}

function setGroup(grp) {
    selectedGroup = grp;
    ['all', 'volatility', 'volatility_1s', 'jump'].forEach(k => {
        const btn = document.getElementById(`grp-${k}`);
        if (!btn) return;
        btn.className = k === grp
            ? 'bg-emerald-500 text-slate-950 font-black py-1.5 rounded-lg'
            : 'bg-slate-900 text-slate-300 border border-slate-800 py-1.5 rounded-lg';
    });
    const pool = grp === 'all' ? RF_ASSETS : RF_ASSETS.filter(a => a.group === grp);
    if (pool.length && !pool.some(a => a.symbol === activeSymbol)) {
        selectAsset(pool[0].symbol);
    } else {
        renderScannerList();
    }
}

function rotateToNextAsset() {
    const pool = selectedGroup === 'all' ? RF_ASSETS : RF_ASSETS.filter(a => a.group === selectedGroup);
    if (!pool.length) return;
    const idx = pool.findIndex(a => a.symbol === activeSymbol);
    const next = pool[(idx + 1) % pool.length];
    selectAsset(next.symbol);
}

function copyRiseFallSignal() {
    const asset = RF_ASSETS.find(a => a.symbol === activeSymbol) || RF_ASSETS[3];
    const res = evaluations[asset.symbol];
    if (!res) return;
    const txt = [
        `${res.isAPlus ? 'ACTIVE A+ SIGNAL' : 'WAIT / WATCH SIGNAL'} — ${asset.name} (${asset.symbol})`,
        `Default Chart TF: ${res.defaultTfMinutes}m | Contract: ${res.direction} (${res.contract}) | ${res.activeSetup}`,
        `Precise Entry Strike: ${res.entryStrike.toFixed(res.decimals)} (Live Spot: ${res.spotPrice.toFixed(res.decimals)})`,
        `Duration to Set: ${res.durationSummary} (Ticks: ${res.exactTicks} | Minutes: ${res.exactMinutes})`,
        `Tick Confirm Cue: Last Digit ${res.confirmDigit} | Candle Body ${res.bodyPct}%`,
        `Score: ${res.score}/100 | ADX(14): ${res.adxInfo.adx} (+DI ${res.adxInfo.plusDI} / -DI ${res.adxInfo.minusDI}) | RSI: ${res.rsiVal}`
    ].join('\n');
    navigator.clipboard?.writeText(txt);
    alert(`Copied Signal:\n\n${txt}`);
}

function boot() {
    initSeedBars();
    rescanAllMarkets();
    const initial = RF_ASSETS.find(a => a.symbol === activeSymbol);
    if (initial) loadChart(initial);
    connectDerivStream();
    setInterval(updateFeedBadge, 4000);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
