/* Build the Firestore-Explore verification bundle, stubbing native-only modules. */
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
      // Callable + property access both work, so a stubbed module can be called
      // (and will throw) inside the production try/catch blocks that guard
      // Firestore access — which is exactly the offline behaviour we verify.
      contents:
        'const f = () => { throw new Error("stubbed native module (offline verification)"); };' +
        'module.exports = new Proxy(f, { get: () => f, apply: () => { throw new Error("stubbed native module"); } });',
      loader: 'js',
    }));
  },
};

esbuild.build({
  entryPoints: ['scripts/verify-firestore-explore.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { '@': '.' },
  loader: { '.jpg': 'dataurl', '.png': 'dataurl' },
  outfile: 'scripts/.verify-firestore.cjs',
  plugins: [stub],
  logLevel: 'error',
}).then(() => console.log('firestore-verify bundle ok')).catch((e) => { console.error(e.message); process.exit(1); });
