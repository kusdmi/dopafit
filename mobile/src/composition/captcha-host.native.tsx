import { randomUUID } from 'expo-crypto';
import { useState, useSyncExternalStore } from 'react';
import { Button, Modal, SafeAreaView } from 'react-native';
import { WebView } from 'react-native-webview';
import { apiOrigin } from '../platform/api-origin';
import { currentCaptcha, nativeCaptchaMessage, subscribeCaptcha } from '../platform/captcha-bridge';
export function CaptchaHost() {
  const challenge = useSyncExternalStore(subscribeCaptcha, currentCaptcha, currentCaptcha);
  return challenge ? <Challenge key={challenge.id} challenge={challenge} /> : null;
}

function Challenge({ challenge }: { challenge: NonNullable<ReturnType<typeof currentCaptcha>> }) {
  const [nonce] = useState(randomUUID);
  // SmartCaptcha validates the host that displays the widget. Use the same
  // HTTPS origin as the API, not the vendor's hosted demo page.
  const page = `${apiOrigin()}/native-captcha.html`;
  const url = `${page}#sitekey=${encodeURIComponent(challenge.siteKey)}&nonce=${nonce}`;
  const trusted = (actual: string) => actual === url;
  const fail = () => challenge.finish();
  return <Modal visible onRequestClose={fail} animationType="none" presentationStyle="fullScreen">
    <SafeAreaView style={{ flex: 1 }}>
      <Button title="Отменить CAPTCHA" onPress={fail} />
      <WebView<object> source={{ uri: url }} originWhitelist={['*']} incognito mixedContentMode="never"
        javaScriptEnabled domStorageEnabled allowFileAccess={false} allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false} setSupportMultipleWindows={false} geolocationEnabled={false}
        onShouldStartLoadWithRequest={(request) => request.isTopFrame === false ? request.url.startsWith('https://') : trusted(request.url)}
        onError={fail} onHttpError={(event) => { if (event.nativeEvent.url.split('#', 1)[0] === page) fail(); }}
        onContentProcessDidTerminate={fail} onRenderProcessGone={fail}
        onMessage={({ nativeEvent }) => {
          const result = nativeCaptchaMessage(nativeEvent.url, nativeEvent.data, page, nonce);
          if (result) challenge.finish(result.token);
        }} />
    </SafeAreaView>
  </Modal>;
}
