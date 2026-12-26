// The phone app ships with the same version as the Mac app: the release tag
// (APP_VERSION=0.2.0 in CI) or the repo's package.json.
import type { ExpoConfig } from 'expo/config';
import fs from 'node:fs';
import path from 'node:path';
import rootPkg from '../package.json';

const version = String(process.env.APP_VERSION || rootPkg.version).replace(/^v/, '');
const [major = 0, minor = 0, patch = 0] = version.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
// Same scheme as the old Android app (0.2.1 → 201), so installs update in place.
const buildNumber = Math.max(major * 10000 + minor * 100 + patch, 1);
const id = 'io.github.llmcontrolcenter.app';

// Android notifications need the Firebase project's settings file (relay-worker/README.md). Without it
// the app builds and runs, and says that this version can't receive them.
const google = process.env.GOOGLE_SERVICES_JSON || './google-services.json';
const googleServicesFile = fs.existsSync(path.resolve(__dirname, google)) ? google : undefined;

const config: ExpoConfig = {
  name: 'LLM Control Center',
  slug: 'llm-control-center',
  scheme: 'llmcc',
  version,
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0f1115',
  splash: { image: './assets/splash-icon.png', backgroundColor: '#0f1115', resizeMode: 'contain' },
  ios: {
    bundleIdentifier: id,
    buildNumber: String(buildNumber),
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // http only to the Mac on the same Wi-Fi / Tailscale IPs; everything else is https.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: '같은 Wi-Fi에 있는 맥 앱과 연결해서 세션과 내 차례를 보여 줘요.',
    },
  },
  android: {
    package: id,
    versionCode: buildNumber,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    adaptiveIcon: {
      backgroundColor: '#3D63F5',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Rooms stay on this phone (and in encrypted sync), not in Google Drive backups.
    allowBackup: false,
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'react-native-quick-crypto',
    ['expo-image-picker', { photosPermission: '대화방에 사진을 붙이려고 사진에 접근해요.', cameraPermission: false, microphonePermission: false }],
    // Plain http is needed for the Mac on the home network (192.168.x / Tailscale 100.x).
    ['expo-notifications', { icon: './assets/android-icon-monochrome.png', color: '#3D63F5', defaultChannel: 'turn' }],
    './plugins/withReleaseSigning',
    ['expo-build-properties', { android: { usesCleartextTraffic: true } }],
  ],
  experiments: { typedRoutes: false },
};

export default config;
