/**
 * K-MONI Heatmap Extension
 * Modular Refactored Version
 */

// --- 1. Settings & Config ---
const CONFIG = {
    defaults: {
        opacity: 0.5,
        radius: 15,
        displayMode: 'overlay',
        renderMode: 'absolute',
        intensityPower: 2.2,
        weightMultiplier: 0.5,
        alphaMultiplier: 2.2,
        binaryThreshold: 0.0
    },
    urls: {
        baseMap: 'http://www.kmoni.bosai.go.jp/data/map_img/CommonImg/base_map_w.gif',
        colorMap: 'http://www.kmoni.bosai.go.jp/data/map_img/ScaleImg/nied_jma_s_w_scale.gif'
    }
};

class SettingsManager {
    constructor() {
        this.current = { ...CONFIG.defaults };
        this.onChanged = null;
    }

    async load() {
        return new Promise(resolve => {
            const keys = Object.keys(CONFIG.defaults);
            chrome.storage.local.get(keys, (res) => {
                keys.forEach(k => {
                    if (res[k] !== undefined) this.current[k] = res[k];
                });
                resolve(this.current);
            });
        });
    }

    listen() {
        chrome.storage.onChanged.addListener((changes) => {
            let updated = false;
            let modeChanged = false;
            Object.keys(changes).forEach(k => {
                if (CONFIG.defaults[k] !== undefined) {
                    this.current[k] = changes[k].newValue;
                    updated = true;
                    if (k === 'displayMode') modeChanged = true;
                }
            });
            if (updated && this.onChanged) this.onChanged(this.current, modeChanged);
        });
    }
}

// --- 2. Resources (Maps & Scales) ---
class ResourceLoader {
    constructor() {
        this.baseMap = null;
        this.colorScale = [];
        this.gradientData = null;
    }

    async init() {
        await Promise.all([this.loadBaseMap(), this.loadColorScale()]);
        this.initGradient();
    }

    async loadBaseMap() {
        const img = new Image();
        img.crossOrigin = "Anonymous";
        img.src = CONFIG.urls.baseMap;
        try {
            await img.decode();
            this.baseMap = img;
            console.log('K-MONI: Base map loaded.');
        } catch (e) { console.error('K-MONI: Base map load failed', e); }
    }

    async loadColorScale() {
        const img = new Image();
        img.crossOrigin = "Anonymous";
        img.src = CONFIG.urls.colorMap;
        try {
            await img.decode();
            const canvas = new OffscreenCanvas(img.width, img.height);
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, img.width, img.height).data;
            const colors = new Set();
            
            // 画像全体をスキャンするが、無彩色（白・黒・グレー）は徹底的に除外する
            // これにより、文字や枠線、背景を無視してグラデーション部分だけを取り出す
            for (let i = 0; i < data.length; i += 4) {
                const r = data[i], g = data[i + 1], b = data[i + 2];
                
                // 彩度判定: RGBの最大値と最小値の差が小さい場合は「色がない（グレー）」とみなす
                const max = Math.max(r, g, b);
                const min = Math.min(r, g, b);
                const diff = max - min;

                // 差が小さい(10未満)なら除外（白、黒、グレー）
                if (diff < 10) continue;

                colors.add(`${r},${g},${b}`);
            }
            this.colorScale = Array.from(colors);
            if (this.colorScale.length > 0) {
                console.log('K-MONI: Scale loaded.', this.colorScale.length, 'colors');
                console.log('K-MONI: Top color (Intensity 1.0):', this.colorScale[0]);
                console.log('K-MONI: Bottom color (Intensity 0.0):', this.colorScale[this.colorScale.length - 1]);
            }
        } catch (e) { console.error('K-MONI: Color scale load failed', e); }
    }

    initGradient() {
        const canvas = new OffscreenCanvas(256, 1);
        const ctx = canvas.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 256, 0);
        grad.addColorStop(0.1, 'rgba(0,0,255,0)');
        grad.addColorStop(0.3, 'blue');
        grad.addColorStop(0.5, 'cyan');
        grad.addColorStop(0.7, 'lime');
        grad.addColorStop(0.85, 'yellow');
        grad.addColorStop(1.0, 'red');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 256, 1);
        this.gradientData = ctx.getImageData(0, 0, 256, 1).data;
    }

    getIntensity(r, g, b) {
        if (this.colorScale.length === 0) return 0.5;
        let minDist = Infinity;
        let closestIdx = 0;
        for (let i = 0; i < this.colorScale.length; i++) {
            const [cr, cg, cb] = this.colorScale[i].split(',').map(Number);
            const d = Math.pow(r - cr, 2) + Math.pow(g - cg, 2) + Math.pow(b - cb, 2);
            if (d < minDist) { minDist = d; closestIdx = i; }
        }
        // スケール画像: 上が強(0)、下が弱(末尾)
        // 1.0 (強) ~ 0.0 (弱)
        return 1.0 - (closestIdx / (this.colorScale.length - 1));
    }
}

// --- 3. Rendering Engine ---
class HeatmapRenderer {
    constructor(settings) {
        this.settings = settings;
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'kmoni-heatmap-overlay';
        this.canvas.style.cssText = 'pointer-events:none; z-index:10000; opacity:1.0; position:absolute; display:none;';

        this.layerBuffers = {
            density: document.createElement('canvas'),
            coloring: document.createElement('canvas'),
            final: document.createElement('canvas')
        };
        this.animationFrameId = null;
    }

    updateSettings(newSettings) {
        this.settings = newSettings;
    }

    syncSize(targetImg) {
        const nw = targetImg.naturalWidth;
        const nh = targetImg.naturalHeight;
        if (this.canvas.width !== nw || this.canvas.height !== nh) {
            this.canvas.width = nw;
            this.canvas.height = nh;
            Object.values(this.layerBuffers).forEach(b => { b.width = nw; b.height = nh; });
        }

        const imgRect = targetImg.getBoundingClientRect();
        const parent = targetImg.offsetParent || targetImg.parentElement;
        const pRect = parent.getBoundingClientRect();

        this.canvas.style.width = imgRect.width + 'px';
        this.canvas.style.height = imgRect.height + 'px';
        this.canvas.style.top = (imgRect.top - pRect.top) + 'px';
        this.canvas.style.display = 'block';

        if (this.settings.displayMode === 'side') {
            const offset = (imgRect.left - pRect.left) + imgRect.width + 20;
            this.canvas.style.left = offset + 'px';
            parent.style.overflow = 'visible';
            targetImg.style.opacity = '1.0'; // 横並び時は元画像を表示
        } else {
            this.canvas.style.left = (imgRect.left - pRect.left) + 'px';
            targetImg.style.opacity = '0'; // 重ね合わせ時は元画像を隠す(チラつき防止)
        }

        if (!this.canvas.parentElement) parent.appendChild(this.canvas);
    }

    render(points, sourceImg, resources) {
        const { width, height } = this.canvas;
        const mode = this.settings.renderMode;
        let fCtx;

        if (mode === 'binary') {
            // --- 2値化モード: ヒートマップを生成せず、ドットを直接描画 ---
            fCtx = this.layerBuffers.final.getContext('2d', { willReadFrequently: true });
            fCtx.clearRect(0, 0, width, height);
            
            // 背景地図を描画（横並びモードの時のみ。重ね合わせ時は下の地図が見えるので不要）
            if (resources.baseMap && this.settings.displayMode === 'side') {
                fCtx.globalAlpha = 1.0;
                fCtx.drawImage(resources.baseMap, 0, 0, width, height);
            }

            points.forEach(p => {
                fCtx.fillStyle = p.color || 'red';
                const size = 2; 
                fCtx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
            });

            // 左上の時刻表示エリア (0,0)-(225,40) を元画像からコピーして表示
            // これにより、2値化モードで他が消えても時刻だけは見えるようになる
            fCtx.globalAlpha = 1.0;
            fCtx.drawImage(sourceImg, 0, 0, 225, 40, 0, 0, 225, 40);

            fCtx.globalAlpha = 1.0;

        } else {
            // --- 通常モード: ヒートマップ生成 ---
            // A. Density Calculation (Grayscale buffer)
            const dCtx = this.layerBuffers.density.getContext('2d', { willReadFrequently: true });
            dCtx.clearRect(0, 0, width, height);

            points.forEach(p => {
                const rad = this.settings.radius;
                const grad = dCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
                const weight = (Math.pow(p.intensity, this.settings.intensityPower) * this.settings.weightMultiplier) + 0.02;
                grad.addColorStop(0, `rgba(0, 0, 0, ${weight})`);
                grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                dCtx.fillStyle = grad;
                dCtx.beginPath();
                dCtx.arc(p.x, p.y, rad, 0, Math.PI * 2);
                dCtx.fill();
            });

            // B. Coloring
            const dImg = dCtx.getImageData(0, 0, width, height);
            const dPixels = dImg.data;
            const gData = resources.gradientData;

            for (let i = 0; i < dPixels.length; i += 4) {
                const alpha = dPixels[i + 3];
                if (alpha > 0) {
                    const cIdx = Math.min(255, alpha) * 4;
                    dPixels[i] = gData[cIdx];
                    dPixels[i + 1] = gData[cIdx + 1];
                    dPixels[i + 2] = gData[cIdx + 2];
                    dPixels[i + 3] = alpha * this.settings.alphaMultiplier;
                }
            }
            this.layerBuffers.coloring.getContext('2d', { willReadFrequently: true }).putImageData(dImg, 0, 0);

            // C. Final Composition
            fCtx = this.layerBuffers.final.getContext('2d', { willReadFrequently: true });
            fCtx.clearRect(0, 0, width, height);

            if (this.settings.displayMode === 'side') {
                fCtx.globalAlpha = 1.0;
                if (resources.baseMap) fCtx.drawImage(resources.baseMap, 0, 0, width, height);
                fCtx.drawImage(sourceImg, 0, 0);
                fCtx.globalAlpha = this.settings.opacity;
                fCtx.drawImage(this.layerBuffers.coloring, 0, 0);
            } else {
                fCtx.globalAlpha = 1.0;
                fCtx.drawImage(sourceImg, 0, 0);
                fCtx.globalAlpha = this.settings.opacity;
                fCtx.drawImage(this.layerBuffers.coloring, 0, 0);
            }
            fCtx.globalAlpha = 1.0;
        }

        // D. Commit to Screen ... (既存のコードと同じ)
        if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = requestAnimationFrame(() => {
            const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
            ctx.globalCompositeOperation = 'copy'; // 完全置換（チラつき・蓄積防止）
            ctx.drawImage(this.layerBuffers.final, 0, 0);
            ctx.globalCompositeOperation = 'source-over';
            this.animationFrameId = null;
        });
    }
}
// --- 4. History Manager (For Delta Mode) ---
class HistoryManager {
    constructor(maxFrames = 5) {
        this.maxFrames = maxFrames;
        this.buffer = [];
    }

    addFrame(points, timestamp) {
        const pointsMap = new Map();
        points.forEach(p => pointsMap.set(`${Math.round(p.x)},${Math.round(p.y)}`, p.intensity));

        if (this.buffer.length > 0) {
            const lastTs = this.buffer[this.buffer.length - 1].timestamp;
            if (Math.abs(timestamp - lastTs) > 5000 || timestamp <= lastTs) {
                this.buffer = [];
            }
        }

        this.buffer.push({ timestamp, pointsMap });
        if (this.buffer.length > this.maxFrames) this.buffer.shift();
    }

    getVariation(p) {
        if (this.buffer.length < 2) return 0;
        const key = `${Math.round(p.x)},${Math.round(p.y)}`;
        const values = [];
        this.buffer.forEach(item => { if (item.pointsMap.has(key)) values.push(item.pointsMap.get(key)); });
        if (values.length < 2) return 0;

        const avg = values.reduce((a, b) => a + b, 0) / values.length;
        const variance = values.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / values.length;
        // 5秒間の標準偏差をベースに変化を可視化（本来のV2.0仕様）
        return Math.min(1.0, Math.sqrt(variance) * 5.0);
    }
}

// --- 5. Core Controller ---
class KMoniHeatmapApp {
    constructor() {
        this.settings = new SettingsManager();
        this.resources = new ResourceLoader();
        this.history = new HistoryManager(5);
        this.renderer = null;
        this.isProcessing = false;
        this.playbackSpeed = 1;
        this.virtualTime = 0;
        this.isReplaying = false;
        this.replayTimer = null;
    }

    listenMessages() {
        chrome.runtime.onMessage.addListener((msg) => {
            if (msg.type === 'SEEK') {
                this.seekTo(msg.value);
            } else if (msg.type === 'SPEED') {
                this.playbackSpeed = msg.value;
            } else if (msg.type === 'RESET_LIVE') {
                this.isReplaying = false;
                clearTimeout(this.replayTimer);
                // サイト側のタイマーは再始動させず、その場で停止させる
                this.notifyState();
            } else if (msg.type === 'TOGGLE_PAUSE') {
                if (this.isReplaying) {
                    this.isReplaying = false;
                    clearTimeout(this.replayTimer);
                } else if (this.virtualTime > 0) {
                    this.isReplaying = true;
                    this.scheduleNextReplayStep();
                }
                this.notifyState();
            } else if (msg.type === 'GET_STATE') {
                this.notifyState();
            }
        });
    }

    notifyState() {
        chrome.runtime.sendMessage({
            type: 'REPLAY_STATE',
            isReplaying: this.isReplaying
        }).catch(() => { /* Popup closed */ });
    }

    formatEid(timeMs) {
        const d = new Date(timeMs);
        const f = (n) => String(n).padStart(2, '0');
        return d.getFullYear() + f(d.getMonth() + 1) + f(d.getDate()) + f(d.getHours()) + f(d.getMinutes()) + f(d.getSeconds());
    }

    seekTo(eid) {
        document.dispatchEvent(new CustomEvent('KMoniStopSiteTimer'));
        clearTimeout(this.replayTimer);
        this.isReplaying = true;
        this.virtualTime = new Date(
            eid.substring(0, 4), eid.substring(4, 6) - 1, eid.substring(6, 8),
            eid.substring(8, 10), eid.substring(10, 12), eid.substring(12, 14)
        ).getTime();

        const target = document.querySelector('img[src*="RealTimeImg"]');
        if (!target) return;
        target.src = target.src.replace(/\d{8}\/\d{14}/, `${eid.substring(0, 8)}/${eid}`);
        this.notifyState();
    }

    async start() {
        console.log('K-MONI: App initializing...');
        const s = await this.settings.load();
        this.renderer = new HeatmapRenderer(s);
        await this.resources.init();

        this.settings.onChanged = (newSettings, modeChanged) => {
            this.renderer.updateSettings(newSettings);
            const target = document.querySelector('img[src*="RealTimeImg"]');
            if (target) {
                if (modeChanged) {
                    if (this.renderer.canvas.parentElement) this.renderer.canvas.parentElement.removeChild(this.renderer.canvas);
                    this.renderer.syncSize(target);
                }
                // 設定変更を即座に反映させるため再処理を実行
                this.handleImageUpdate(target);
            }
        };
        this.settings.listen();

        this.listenMessages();
        this.initInjectScript();
        this.observeImages();
    }

    initInjectScript() {
        const s = document.createElement('script');
        s.src = chrome.runtime.getURL('scripts/inject.js');
        (document.head || document.documentElement).appendChild(s);
    }

    observeImages() {
        const observer = new MutationObserver((muts) => {
            muts.forEach(m => {
                if (m.type === 'attributes' && m.attributeName === 'src' && m.target.src.includes('RealTimeImg')) {
                    this.handleImageUpdate(m.target);
                }
            });
        });

        const check = () => {
            const target = document.querySelector('img[src*="RealTimeImg"]');
            if (target) {
                observer.observe(target, { attributes: true });
                this.handleImageUpdate(target);
                window.addEventListener('resize', () => this.renderer.syncSize(target));
                return true;
            }
            return false;
        };

        if (!check()) {
            const bodyObs = new MutationObserver(() => { if (check()) bodyObs.disconnect(); });
            bodyObs.observe(document.body, { childList: true, subtree: true });
        }
    }

    async handleImageUpdate(img) {
        if (!img.complete || img.naturalWidth === 0) {
            img.onload = () => this.handleImageUpdate(img);
            return;
        }

        if (this.isProcessing) return;
        this.isProcessing = true;

        try {
            this.renderer.syncSize(img);

            let ts = Date.now();
            const timeMatch = img.src.match(/(\d{14})\./);
            if (timeMatch) {
                const s = timeMatch[1];
                ts = new Date(s.substring(0, 4), s.substring(4, 6) - 1, s.substring(6, 8), s.substring(8, 10), s.substring(10, 12), s.substring(12, 14)).getTime();
            }

            if (this.isReplaying) {
                // サイト側タイマーによる割り込みを排除 (5秒以上の乖離は無視)
                if (Math.abs(ts - this.virtualTime) > 5000) {
                    this.seekTo(this.formatEid(this.virtualTime));
                    return;
                }
                this.virtualTime = ts;
            }

            const rawPoints = this.extractPoints(img);
            this.history.addFrame(rawPoints, ts);

            let renderPoints = [];
            let pixelCount = 0;
            const mode = this.settings.current.renderMode;

            if (mode === 'delta') {
                renderPoints = rawPoints.map(p => ({ ...p, intensity: this.history.getVariation(p) }));
            } else if (mode === 'binary') {
                const threshold = this.settings.current.binaryThreshold || 0.0;
                renderPoints = rawPoints.filter(p => {
                    if (p.intensity >= threshold) {
                        pixelCount++;
                        return true;
                    }
                    return false;
                });
                // Send pixel count to popup
                if (chrome.runtime?.id) {
                    chrome.runtime.sendMessage({ type: 'PIXEL_COUNT', count: pixelCount }).catch(() => {});
                }
            } else {
                renderPoints = rawPoints;
            }

            this.renderer.render(renderPoints, img, this.resources);
            
            // EEW予測円などのレイヤー順序を調整 (Canvasより上に来るようにする)
            this.ensureEEWLayerVisibility();

            if (this.isReplaying) {
                this.scheduleNextReplayStep();
            }
        } finally {
            this.isProcessing = false;
        }
    }

    ensureEEWLayerVisibility() {
        // PSWaveImg (EEW予測円) や EstShindoImg (推定震度) を含む画像を探す
        const overlays = document.querySelectorAll('img[src*="PSWaveImg"], img[src*="EstShindoImg"]');
        overlays.forEach(img => {
            // 現在のz-indexを確認し、低ければ上げる
            const style = window.getComputedStyle(img);
            if (style.zIndex !== 'auto' && parseInt(style.zIndex) <= 10000) {
                img.style.zIndex = '10001';
                // 必要ならpositionも確認（z-index効かせるため）
                if (style.position === 'static') {
                    img.style.position = 'absolute'; 
                }
            } else if (style.zIndex === 'auto') {
                img.style.zIndex = '10001';
                if (style.position === 'static') img.style.position = 'absolute';
            }
        });
    }

    extractPoints(img) {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = new OffscreenCanvas(w, h);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, w, h).data;
        const points = [];

        for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            if (a === 0) continue;

            const x = (i / 4) % w, y = Math.floor((i / 4) / w);

            // 左上の時刻表示エリア (0,0)-(225,40) は解析対象外としてスキップ
            if (x < 225 && y < 40) continue;

            if (this.isObservationPoint(r, g, b)) {
                const intensity = this.resources.getIntensity(r, g, b);
                points.push({ x: x + 0.5, y: y + 0.5, intensity, color: `rgb(${r},${g},${b})` });
            }
        }
        return points;
    }

    isObservationPoint(r, g, b) {
        const max = Math.max(r, g, b), min = Math.min(r, g, b), diff = max - min;
        if (diff < 15) return false;
        if (max > 245 && min > 245) return false;
        if (max < 30) return false;
        if (b > r + 30 && b > g + 30 && b > 140) return false; // Blue Sea filter
        return true;
    }

    scheduleNextReplayStep() {
        clearTimeout(this.replayTimer);
        const nextT = this.virtualTime + 1000;
        if (nextT > Date.now() - 20000) {
            this.isReplaying = false;
            this.notifyState();
            return;
        }
        this.replayTimer = setTimeout(() => {
            if (this.isReplaying) this.seekTo(this.formatEid(nextT));
        }, 1000 / this.playbackSpeed);
    }
}

// Launch
const app = new KMoniHeatmapApp();
app.start();

window.addEventListener('kmoni_eew_data', (e) => {
    // console.log('K-MONI EEW Data:', e.detail);
});
