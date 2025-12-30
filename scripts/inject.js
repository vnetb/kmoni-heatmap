(function () {
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
        this._url = url;
        return originalOpen.apply(this, arguments);
    };

    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
        this.addEventListener('load', function () {
            if (this._url && this._url.includes('/webservice/hypo/eew/')) {
                try {
                    const data = JSON.parse(this.responseText);
                    window.dispatchEvent(new CustomEvent('kmoni_eew_data', { detail: data }));
                } catch (e) {
                    // Ignore non-json or malformed
                }
            }
        });
        return originalSend.apply(this, arguments);
    };
    console.log('K-MONI Interceptor: XHR monitoring injected.');

    // サイト側のタイマーを停止させる (V2.3)
    document.addEventListener('KMoniStopSiteTimer', () => {
        console.log('K-MONI: Stopping site timer...');
        const stopRadio = document.getElementById('time-button-radio1');
        const stopLabel = document.querySelector('label[for="time-button-radio1"]');
        if (stopLabel) stopLabel.click();
        if (stopRadio) {
            stopRadio.checked = true;
            stopRadio.dispatchEvent(new Event('change', { bubbles: true }));
        }
    });

    // サイト側のタイマーを再開させる
    document.addEventListener('KMoniStartSiteTimer', () => {
        console.log('K-MONI: Starting site timer...');
        const playLabel = document.querySelector('label[for="time-button-radio0"]');
        const latestBtn = document.getElementById('latesttime-button');
        if (playLabel) playLabel.click();
        if (latestBtn) latestBtn.click();
    });
})();
