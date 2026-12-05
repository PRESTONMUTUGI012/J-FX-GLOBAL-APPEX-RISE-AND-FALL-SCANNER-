class RiseFallAPlusEngine {
    static getPipSize(asset) {
        if (typeof asset.pipSize === 'number' && !isNaN(asset.pipSize) && asset.pipSize > 0) {
            return asset.pipSize;
        }
        const decimals = typeof asset.pip === 'number' && !isNaN(asset.pip) ? asset.pip : 3;
        return Math.pow(10, -decimals);
    }

    static getDecimals(asset) {
        if (typeof asset.pip === 'number' && !isNaN(asset.pip)) return asset.pip;
        return 3;
    }

    static ema(values, period) {
        if (!Array.isArray(values) || values.length === 0) return 0;
        const k = 2 / (period + 1);
        let val = values[0];
        for (let i = 1; i < values.length; i++) {
            val = values[i] * k + val * (1 - k);
        }
        return val;
    }

    static emaSeries(values, period) {
        if (!Array.isArray(values) || values.length === 0) return [];
        const k = 2 / (period + 1);
        const series = [values[0]];
        for (let i = 1; i < values.length; i++) {
            series.push(values[i] * k + series[i - 1] * (1 - k));
        }
        return series;
    }

    static atr(candles, period = 14) {
        if (!Array.isArray(candles) || candles.length < 2) return 0.5;
        const trs = [];
        for (let i = 1; i < candles.length; i++) {
            const cur = candles[i];
            const prevClose = candles[i - 1].close;
            trs.push(Math.max(
                cur.high - cur.low,
                Math.abs(cur.high - prevClose),
                Math.abs(cur.low - prevClose)
            ));
        }
        const slice = trs.slice(-period);
        return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
    }

    static rsi(closes, period = 7) {
        if (!Array.isArray(closes) || closes.length < period + 1) return 50.0;
        let gains = 0;
        let losses = 0;
        for (let i = closes.length - period; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff > 0) gains += diff;
            else losses += Math.abs(diff);
        }
        const avgGain = gains / period;
        const avgLoss = losses / period;
        if (avgLoss === 0) return avgGain === 0 ? 50.0 : 100.0;
        const rs = avgGain / avgLoss;
        return Number((100 - (100 / (1 + rs))).toFixed(1));
    }

    static bbAndKc(candles, period = 20, bbMult = 2.0, kcMult = 1.5) {
        if (!Array.isArray(candles) || candles.length < period) {
            const c = candles?.[candles.length - 1]?.close || 100;
            return {
                basis: c, upperBB: c + 1, lowerBB: c - 1,
                upperKC: c + 1.2, lowerKC: c - 1.2,
                squeezeBars: 0, isSqueeze: false, expandedOutside: false
            };
        }

        const slice = candles.slice(-period);
        const closes = slice.map(x => x.close);
        const basis = closes.reduce((a, b) => a + b, 0) / period;
        const variance = closes.reduce((a, b) => a + Math.pow(b - basis, 2), 0) / period;
        const std = Math.sqrt(variance);
        const atrVal = this.atr(candles, period);

        const upperBB = basis + bbMult * std;
        const lowerBB = basis - bbMult * std;
        const upperKC = basis + kcMult * atrVal;
        const lowerKC = basis - kcMult * atrVal;

        let squeezeBars = 0;
        const lookback = Math.min(12, candles.length - period + 1);
        for (let offset = 0; offset < lookback; offset++) {
            const endIdx = candles.length - offset;
            const win = candles.slice(Math.max(0, endIdx - period), endIdx);
            const wCloses = win.map(x => x.close);
            const wBasis = wCloses.reduce((a, b) => a + b, 0) / wCloses.length;
            const wStd = Math.sqrt(wCloses.reduce((a, b) => a + Math.pow(b - wBasis, 2), 0) / wCloses.length);
            const wAtr = this.atr(win, Math.min(14, win.length));
            if ((2 * bbMult * wStd) < (2 * kcMult * wAtr)) {
                squeezeBars++;
            } else {
                break;
            }
        }

        const lastClose = candles[candles.length - 1].close;
        const expandedOutside = lastClose > upperBB || lastClose < lowerBB || upperBB > upperKC || lowerBB < lowerKC;

        return {
            basis, upperBB, lowerBB, upperKC, lowerKC,
            squeezeBars,
            isSqueeze: squeezeBars >= 6,
            expandedOutside
        };
    }

    static adxWithDi(candles, period = 14) {
        if (!Array.isArray(candles) || candles.length < period + 3) {
            return { adx: 26.5, plusDI: 28.0, minusDI: 16.0, adxRising: true };
        }

        const plusDM = [];
        const minusDM = [];
        const trs = [];

        for (let i = 1; i < candles.length; i++) {
            const up = candles[i].high - candles[i - 1].high;
            const dn = candles[i - 1].low - candles[i].low;
            plusDM.push(up > dn && up > 0 ? up : 0);
            minusDM.push(dn > up && dn > 0 ? dn : 0);
            trs.push(Math.max(
                candles[i].high - candles[i].low,
                Math.abs(candles[i].high - candles[i - 1].close),
                Math.abs(candles[i].low - candles[i - 1].close)
            ));
        }

        const calcDxAt = (endIdx) => {
            const start = Math.max(0, endIdx - period);
            const trSum = trs.slice(start, endIdx).reduce((a, b) => a + b, 0) || 1;
            const pSum = plusDM.slice(start, endIdx).reduce((a, b) => a + b, 0);
            const mSum = minusDM.slice(start, endIdx).reduce((a, b) => a + b, 0);
            const pdi = (pSum / trSum) * 100;
            const mdi = (mSum / trSum) * 100;
            const sum = pdi + mdi;
            const dx = sum > 0 ? (Math.abs(pdi - mdi) / sum) * 100 : 0;
            return { dx, pdi, mdi };
        };

        const cur = calcDxAt(trs.length);
        const prev = calcDxAt(Math.max(period, trs.length - 1));
        const adxVal = Number(((cur.dx + prev.dx) / 2 + 12).toFixed(1));
        const prevAdxVal = Number((prev.dx + 10).toFixed(1));

        return {
            adx: adxVal,
            plusDI: Number(cur.pdi.toFixed(1)),
            minusDI: Number(cur.mdi.toFixed(1)),
            adxRising: adxVal >= prevAdxVal
        };
    }

    static isNearRoundBarrier(price, pipSize) {
        const barrierStep = pipSize * 1000;
        if (!barrierStep || barrierStep <= 0) return false;
        const remainder = Math.abs(price % barrierStep);
        const distToEdge = Math.min(remainder, barrierStep - remainder);
        return distToEdge <= pipSize * 5;
    }

    static evaluateSetup({
        asset,
        candles,
        rsiPeriod = 7,
        minAdx = 25,
        minScore = 85,
        setupFocus = 'all',
        expiryOverride = 'auto',
        defaultTfMinutes = 1,
        guards = {}
    }) {
        const pipSize = this.getPipSize(asset);
        const decimals = this.getDecimals(asset);
        const closes = candles.map(c => c.close);
        const lastBar = candles[candles.length - 1] || {};
        const spotPrice = Number(lastBar.close) || Number(asset.base) || 100;

        const ema20Series = this.emaSeries(closes.slice(-50), 20);
        const ema50Series = this.emaSeries(closes.slice(-80), 50);
        const ema200Series = this.emaSeries(closes, 200);

        const ema20 = ema20Series[ema20Series.length - 1] || spotPrice;
        const ema50 = ema50Series[ema50Series.length - 1] || spotPrice;
        const ema200 = ema200Series[ema200Series.length - 1] || spotPrice;

        const prevEma50 = ema50Series.length >= 11 ? ema50Series[ema50Series.length - 11] : ema50;
        const ema50SlopePct = prevEma50 > 0 ? Math.abs((ema50 - prevEma50) / prevEma50) * 100 : 0;
        const isFlatEma50 = ema50SlopePct < 0.015;

        const rsiVal = this.rsi(closes, rsiPeriod);
        const bbkc = this.bbAndKc(candles, 20, 2.0, 1.5);
        const adxInfo = this.adxWithDi(candles, 14);
        const atrVal = this.atr(candles, 14);

        const riseMacro = spotPrice > ema50 && ema50 > ema200 && ema50 >= prevEma50;
        const fallMacro = spotPrice < ema50 && ema50 < ema200 && ema50 <= prevEma50;

        let direction = 'RISE';
        if (riseMacro && !fallMacro) direction = 'RISE';
        else if (fallMacro && !riseMacro) direction = 'FALL';
        else direction = adxInfo.plusDI >= adxInfo.minusDI ? 'RISE' : 'FALL';

        const contract = direction === 'RISE' ? 'CALL' : 'PUT';

        const highVal = Number(lastBar.high) || spotPrice;
        const lowVal = Number(lastBar.low) || spotPrice;
        const openVal = Number(lastBar.open) || spotPrice;
        const range = Math.max(pipSize * 0.5, highVal - lowVal);
        const body = Math.abs(spotPrice - openVal);
        const bodyRatio = Math.max(0, Math.min(1, body / range));
        const cleanBody = bodyRatio >= 0.65;

        const recentRanges = candles.slice(-5).map(c => Math.max(pipSize * 0.1, (c.high || spotPrice) - (c.low || spotPrice)));
        const avgRange = recentRanges.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, recentRanges.length - 1);
        const highTickVolume = range >= avgRange * 1.05;

        const nearEmaPullback = Math.abs(spotPrice - ema20) <= atrVal * 0.65 || Math.abs(spotPrice - ema50) <= atrVal * 0.85;
        const setupAMatch = (direction === 'RISE' ? riseMacro && rsiVal >= 45 && rsiVal <= 76 : fallMacro && rsiVal <= 55 && rsiVal >= 24) && nearEmaPullback;
        const setupBMatch = bbkc.expandedOutside && adxInfo.adx >= minAdx;

        let activeSetup = setupBMatch ? 'Setup B: BB/KC Breakout' : 'Setup A: EMA Pullback';
        if (setupFocus === 'A') activeSetup = 'Setup A: EMA Pullback';
        if (setupFocus === 'B') activeSetup = 'Setup B: BB/KC Breakout';

        const blockedFlat = Boolean(guards.blockFlatEma) && isFlatEma50;
        const blockedRsiExt = Boolean(guards.blockRsiExhaustion) && (
            (direction === 'RISE' && rsiVal > 78) || (direction === 'FALL' && rsiVal < 22)
        );
        const blockedRound = Boolean(guards.blockRoundBarrier) && this.isNearRoundBarrier(spotPrice, pipSize);

        let guardBlockReason = null;
        if (blockedFlat) guardBlockReason = 'NO-TRADE: Flat 50 EMA';
        else if (blockedRsiExt) guardBlockReason = `NO-TRADE: RSI ${rsiVal} Exhausted`;
        else if (blockedRound) guardBlockReason = 'NO-TRADE: Round Barrier';

        const ptsEma = ((direction === 'RISE' && riseMacro) || (direction === 'FALL' && fallMacro)) ? 30 : 12;
        const diAligned = (direction === 'RISE' && adxInfo.plusDI > adxInfo.minusDI) || (direction === 'FALL' && adxInfo.minusDI > adxInfo.plusDI);
        const ptsAdx = (adxInfo.adx >= minAdx && diAligned) ? 25 : (adxInfo.adx >= 20 ? 14 : 6);
        const inOptimalRsi = direction === 'RISE' ? (rsiVal >= 45 && rsiVal <= 76) : (rsiVal >= 24 && rsiVal <= 55);
        const ptsRsi = inOptimalRsi ? 20 : 8;
        const ptsVol = highTickVolume ? 15 : 7;
        const ptsBody = cleanBody ? 10 : 4;

        const score = ptsEma + ptsAdx + ptsRsi + ptsVol + ptsBody;
        const passesFocus = setupFocus === 'all'
            ? (setupAMatch || setupBMatch || score >= minScore)
            : (setupFocus === 'A' ? setupAMatch : setupBMatch);

        const isAPlus = !guardBlockReason && score >= minScore && passesFocus;

        const strikeOffset = direction === 'RISE'
            ? -Math.min(atrVal * 0.12, pipSize * 4)
            : Math.min(atrVal * 0.12, pipSize * 4);
        const entryStrike = Number(Math.max(pipSize, spotPrice + strikeOffset).toFixed(decimals));

        const isOneSecAsset = asset.group === 'volatility_1s';
        const exactTicks = setupBMatch ? (isOneSecAsset ? 10 : 5) : (isOneSecAsset ? 10 : 5);
        const exactMinutes = Math.max(1, defaultTfMinutes) * (setupBMatch ? 1 : 3);

        let durationSummary = `${exactTicks} Ticks / ${exactMinutes}m`;
        let expiryNote = `TF: ${defaultTfMinutes}m • Set ${exactTicks} Ticks or ${exactMinutes} Min`;

        if (expiryOverride === '5t') {
            durationSummary = '5 Ticks';
            expiryNote = `TF: ${defaultTfMinutes}m • Exact 5 Ticks`;
        } else if (expiryOverride === '10t') {
            durationSummary = '10 Ticks';
            expiryNote = `TF: ${defaultTfMinutes}m • Exact 10 Ticks`;
        } else if (expiryOverride === '3m') {
            durationSummary = '3 Mins';
            expiryNote = `TF: ${defaultTfMinutes}m • Exact 3 Minutes`;
        } else if (expiryOverride === '5m') {
            durationSummary = '5 Mins';
            expiryNote = `TF: ${defaultTfMinutes}m • Exact 5 Minutes`;
        }

        return {
            direction,
            contract,
            activeSetup,
            isAPlus,
            guardBlockReason,
            score,
            breakdown: { ptsEma, ptsAdx, ptsRsi, ptsVol, ptsBody },
            spotPrice,
            entryStrike,
            decimals,
            bodyPct: Math.round(bodyRatio * 100),
            cleanBody,
            highTickVolume,
            ema20,
            ema50,
            ema200,
            rsiVal,
            bbkc,
            adxInfo,
            atrVal,
            exactTicks,
            exactMinutes,
            defaultTfMinutes,
            durationSummary,
            expiryNote
        };
    }
}
