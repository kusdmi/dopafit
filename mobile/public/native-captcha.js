(() => {
  const params = new URLSearchParams(location.hash.slice(1));
  const sitekey = params.get('sitekey');
  const nonce = params.get('nonce');
  const bridge = window.ReactNativeWebView;
  const container = document.getElementById('captcha');
  if (window.top !== window || typeof bridge?.postMessage !== 'function' ||
      !sitekey || !/^[A-Za-z0-9_.-]{1,256}$/.test(sitekey) || !nonce || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(nonce)) {
    container.textContent = 'Откройте проверку безопасности в приложении DopaFit.';
    return;
  }

  let finished = false;
  const finish = (token) => {
    if (finished) return;
    finished = true;
    clearTimeout(loading);
    bridge.postMessage(JSON.stringify({ nonce, token }));
  };
  const fail = () => finish(null);
  const loading = setTimeout(fail, 15000);
  window.dopafitRenderCaptcha = () => {
    if (finished) return;
    clearTimeout(loading);
    try {
      container.textContent = '';
      const captcha = window.smartCaptcha;
      const widget = captcha.render(container, { sitekey, webview: true, hl: 'ru', callback: finish });
      for (const event of ['network-error', 'javascript-error', 'token-expired']) captcha.subscribe(widget, event, fail);
    } catch { fail(); }
  };
  const script = document.createElement('script');
  script.src = 'https://smartcaptcha.cloud.yandex.ru/captcha.js?render=onload&onload=dopafitRenderCaptcha';
  script.onerror = fail;
  document.head.appendChild(script);
})();
