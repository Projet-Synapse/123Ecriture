// Expo config plugin (Android) : active android:largeHeap="true" sur
// <application> lors de `expo prebuild` (CI comprise) pour donner davantage
// de marge mémoire aux appareils 32 bits (ex. Galaxy A13) sur les gros coffres.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

module.exports = function withAndroidLargeHeap(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$['android:largeHeap'] = 'true';
    return cfg;
  });
};
