/* Build the production-dataset verification bundle, stubbing native modules. */
const esbuild = require('esbuild');

const stub = {
  name: 'stub-native',
  setup(build) {
    const natives = [
      'react-native',
      '@react-native-async-storage/async-storage',
      'firebase',
      'expo-location',
      'expo-router',
    ];
    for (const m of natives) {
      build.onResolve({ filter: new RegExp('^' + m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }, (args) => ({
        path: args.path,
        namespace: 'stub',
      }));
    }
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents:
        'const f = () => { throw new Error("stubbed native module (offline verification)"); };' +
        'module.exports = new Proxy(f, { get: () => f, apply: () => { throw new Error("stubbed native module"); } });',
      loader: 'js',
    }));
  },
};

esbuild.build({
  entryPoints: ['scripts/verify-prod-dataset.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { '@': '.' },
  loader: { '.jpg': 'dataurl', '.png': 'dataurl' },
  outfile: 'scripts/.verify-prod-dataset.cjs',
  plugins: [stub],
  logLevel: 'error',
}).then(() => console.log('production-dataset verification bundle ok')).catch((e) => { console.error(e.message); process.exit(1); });
