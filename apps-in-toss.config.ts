import { defineConfig } from '@apps-in-toss/web-framework/config';

export default defineConfig({
  // 앱인토스 콘솔에 등록한 앱 이름과 똑같아야 업로드돼요.
  appName: 'subway-alarm',
  permissions: [],
  webView: { allowsInlineMediaPlayback: true, mediaPlaybackRequiresUserAction: false, bounces: false, pullToRefreshEnabled: false },
  webBundleDir: 'dist',
});
