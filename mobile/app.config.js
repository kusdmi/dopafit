// Test routing is a separate build graph. Never include it in a release export.
module.exports = ({ config }) => {
  if (process.env.DOPAFIT_TEST_HARNESS !== '1') return config;
  if (process.env.NODE_ENV === 'production') throw new Error('Test harness cannot be exported for production');
  return { ...config, web: { ...config.web, output: 'static' },
    plugins: config.plugins.map((plugin) => plugin === 'expo-router'
      ? ['expo-router', { root: './tests/harness/app' }] : plugin) };
};
