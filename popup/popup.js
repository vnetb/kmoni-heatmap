const DEFAULTS = {
    opacity: 0.5,
    radius: 15,
    displayMode: 'overlay',
    renderMode: 'absolute',
    intensityPower: 2.2,
    weightMultiplier: 0.5,
    alphaMultiplier: 2.2,
    binaryThreshold: 0.0
};

const keys = Object.keys(DEFAULTS);

function updateLabel(id, val) {
    const el = document.getElementById(id + '-val');
    if (el) el.textContent = val;
    if (id === 'binaryThreshold') updateThresholdLine(val);
}

function updateThresholdLine(val) {
    const line = document.getElementById('threshold-line');
    if (line) {
        // 0.0 -> 左端(0%), 1.0 -> 右端(100%)
        line.style.left = (val * 100) + '%';
    }
}

function updateUIForRenderMode(mode) {
    const isBinary = (mode === 'binary');
    
    // 2値化設定の表示/非表示
    const binaryControls = document.getElementById('binary-controls');
    if (binaryControls) binaryControls.style.display = isBinary ? 'block' : 'none';

    // 不透明度・半径の表示/非表示（2値化時は隠す）
    const opacityGroup = document.getElementById('group-opacity');
    const radiusGroup = document.getElementById('group-radius');
    const advancedGroup = document.getElementById('group-advanced');
    
    if (opacityGroup) opacityGroup.style.display = isBinary ? 'none' : 'block';
    if (radiusGroup) radiusGroup.style.display = isBinary ? 'none' : 'block';
    if (advancedGroup) advancedGroup.style.display = isBinary ? 'none' : 'block';
}

// 設定を初期値に戻す
async function resetToDefaults() {
    if (!confirm('全ての数値を初期設定に戻しますか？')) return;

    await chrome.storage.local.set(DEFAULTS);
    keys.forEach(k => {
        const input = document.getElementById(k);
        if (input) {
            if (input.type === 'range') {
                input.value = DEFAULTS[k];
                updateLabel(k, DEFAULTS[k]);
            } else if (input.type === 'radio') {
                const radio = document.querySelector(`input[name="${k}"][value="${DEFAULTS[k]}"]`);
                if (radio) radio.checked = true;
            }
        } else {
            // Radio groups handle
            const radio = document.querySelector(`input[name="${k}"][value="${DEFAULTS[k]}"]`);
            if (radio) radio.checked = true;
        }
    });

    // Clear speed
    setSpeed(1); // Assuming 1x is default
    document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
    const defaultSpeedBtn = document.querySelector('.speed-btn[data-speed="1"]');
    if (defaultSpeedBtn) defaultSpeedBtn.classList.add('active');
}

// 気象庁から最新の地震リストを取得
async function fetchQuakeList() {
    const listEl = document.getElementById('quake-list');
    try {
        const res = await fetch('https://www.jma.go.jp/bosai/quake/data/list.json');
        const data = await res.json();
        listEl.innerHTML = '';

        const now = Date.now();
        data.slice(0, 20).forEach(q => {
            // EID(14桁: YYYYMMDDHHMMSS) を発生時刻として厳密に使用
            if (!q.eid || !/^\d{14}$/.test(q.eid)) return;

            const s = q.eid;
            const date = new Date(
                s.substring(0, 4), parseInt(s.substring(4, 6)) - 1, s.substring(6, 8),
                s.substring(8, 10), s.substring(10, 12), s.substring(12, 14)
            );

            const month = date.getMonth() + 1;
            const day = date.getDate();
            const timeStr = `${month}/${day} ${s.substring(8, 10)}:${s.substring(10, 12)}:${s.substring(12, 14)}`;

            // 1時間以内かチェック (リプレイ可能な範囲)
            const isReplayable = (now - date.getTime()) < 3600000;
            const epicenter = q.anm || '不明';

            const item = document.createElement('div');
            item.className = 'quake-item';
            item.innerHTML = `
                <span title="EID: ${s}">${timeStr} ${epicenter} (震度${q.maxi || '?'})</span>
                <button class="action-button" ${!isReplayable ? 'disabled style="background:#555"' : ''}>
                    ${isReplayable ? 'リプレイ' : '期限切'}
                </button>
            `;
            if (isReplayable) {
                item.querySelector('button').onclick = () => seekTo(s);
            }
            listEl.appendChild(item);
        });
    } catch (e) {
        listEl.innerHTML = '<div class="error">取得失敗</div>';
    }
}

// 指定時刻へのジャンプ命令を送信
function seekTo(eid) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, {
                type: 'SEEK',
                value: eid // "YYYYMMDDHHMMSS"
            });
        }
    });
}

// リプレイ状態をUIに反映
function updateReplayButtonUI(isReplaying) {
    const pauseBtn = document.getElementById('pause-btn');
    if (pauseBtn) {
        pauseBtn.textContent = isReplaying ? '⏸' : '▶';
        pauseBtn.style.background = isReplaying ? '#dc3545' : '#28a745'; // 赤(停止中) / 緑(再生待ち)
    }
}

// 状態変更通知を受信
chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'REPLAY_STATE') {
        updateReplayButtonUI(msg.isReplaying);
    } else if (msg.type === 'PIXEL_COUNT') {
        const el = document.getElementById('pixel-count');
        if (el) el.textContent = msg.count + ' px';
    }
});

// 再生速度の命令を送信
function setSpeed(speed) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) {
            chrome.tabs.sendMessage(tabs[0].id, {
                type: 'SPEED',
                value: speed
            });
        }
    });
}

// 読み込みと反映
async function init() {
    chrome.storage.local.get(keys, (res) => {
        keys.forEach(k => {
            const val = res[k] !== undefined ? res[k] : DEFAULTS[k];
            const input = document.getElementById(k);
            if (input) {
                if (input.type === 'range') {
                    input.value = val;
                    updateLabel(k, val);

                    input.addEventListener('input', (e) => {
                        const v = parseFloat(e.target.value);
                        updateLabel(k, v);
                        chrome.storage.local.set({ [k]: v });
                    });
                }
            } else {
                // Radio groups (displayMode, renderMode)
                const radios = document.querySelectorAll(`input[name="${k}"]`);
                if (radios.length > 0) {
                    radios.forEach(r => {
                        if (r.value === val) r.checked = true;
                        r.addEventListener('change', (e) => {
                            chrome.storage.local.set({ [k]: e.target.value });
                            if (k === 'renderMode') updateUIForRenderMode(e.target.value);
                        });
                    });
                    if (k === 'renderMode') updateUIForRenderMode(val);
                }
            }
        });
    });

    document.getElementById('reset-btn').addEventListener('click', resetToDefaults);

    // 日時指定ジャンプ（常に最初から）
    const seekBtn = document.getElementById('seek-btn');
    seekBtn.onclick = () => {
        const val = document.getElementById('seek-time').value;
        if (val) {
            let eid = val.replace(/\D/g, '');
            if (eid.length === 12) eid += '00';
            if (eid.length >= 14) {
                seekTo(eid.substring(0, 14));
            } else {
                alert('日時の形式が正しくありません');
            }
        } else {
            alert('ジャンプしたい日時を選択してください');
        }
    };

    // 一時停止・再開
    const pauseBtn = document.getElementById('pause-btn');
    pauseBtn.onclick = () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { type: 'TOGGLE_PAUSE' });
        });
    };

    // 最新時刻に戻る
    document.getElementById('live-btn').onclick = () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, { type: 'RESET_LIVE' });
            }
        });
        // 速度表示もx1に戻す
        document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
        const s1 = document.querySelector('.speed-btn[data-speed="1"]');
        if (s1) s1.classList.add('active');

        // リストもついでに更新
        fetchQuakeList();
    };

    // 再生速度切り替え
    document.querySelectorAll('.speed-btn').forEach(btn => {
        btn.onclick = () => {
            const speed = parseInt(btn.dataset.speed);
            setSpeed(speed);

            document.querySelectorAll('.speed-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        };
    });

    fetchQuakeList();
    // 60秒ごとに地震リストを自動更新
    setInterval(fetchQuakeList, 60000);

    // 現在のリプレイ状態を確認
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_STATE' });
    });
}

document.addEventListener('DOMContentLoaded', init);
