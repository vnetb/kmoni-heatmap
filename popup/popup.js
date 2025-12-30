const DEFAULTS = {
    opacity: 0.5,
    radius: 15,
    displayMode: 'overlay',
    intensityPower: 2.2,
    weightMultiplier: 0.5,
    alphaMultiplier: 2.2
};

const keys = Object.keys(DEFAULTS);

function updateLabel(id, val) {
    const el = document.getElementById(id + '-val');
    if (el) el.textContent = val;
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
                document.querySelector(`input[name="displayMode"][value="${DEFAULTS[k]}"]`).checked = true;
            }
        } else {
            // displayMode はラジオボタンなので個別対応
            if (k === 'displayMode') {
                document.querySelector(`input[name="displayMode"][value="${DEFAULTS[k]}"]`).checked = true;
            }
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
            } else if (k === 'displayMode') {
                const radios = document.querySelectorAll('input[name="displayMode"]');
                radios.forEach(r => {
                    if (r.value === val) r.checked = true;
                    r.addEventListener('change', (e) => {
                        chrome.storage.local.set({ displayMode: e.target.value });
                    });
                });
            }
        });
    });

    document.getElementById('reset-btn').addEventListener('click', resetToDefaults);
}

document.addEventListener('DOMContentLoaded', init);
