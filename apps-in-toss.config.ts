import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  // 앱인토스 콘솔에 등록한 앱 이름과 똑같아야 업로드돼요.
  appName: 'subway-alarm',
  // 지상 구간에서 지금 어느 역인지 확인할 때만 위치를 써요.
  permissions: [{ name: 'geolocation', access: 'access' }],
  webView: { allowsInlineMediaPlayback: true, mediaPlaybackRequiresUserAction: false, bounces: false, pullToRefreshEnabled: false },
  webBundleDir: 'dist',
});
