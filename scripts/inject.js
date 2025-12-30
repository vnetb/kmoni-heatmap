(function() {
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url) {
        this._url = url;
        return originalOpen.apply(this, arguments);
    };

    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function() {
        this.addEventListener('load', function() {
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
})();
