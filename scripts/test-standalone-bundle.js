#!/usr/bin/env node
// Ensure standalone debug APK builds embed the React Native JS bundle rather than requiring Metro.
const plugin = require('../plugins/withSizeReduction');

let failed = 0;
function check(name, ok) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
  if (!ok) failed++;
}

const fixture = [
  'apply plugin: "com.facebook.react"',
  '',
  'react {',
  '    entryFile = file("index.js")',
  '    autolinkLibrariesWithApp()',
  '}',
  '',
  'android {',
  '}',
  '',
].join('\n');
const transformed = plugin.applyStandaloneBundle(fixture);
check('debuggableVariants is explicitly empty', /debuggableVariants\s*=\s*\[\s*\]/.test(transformed));
check('standalone bundle marker is present', transformed.includes('// livehub-standalone-debug-bundle'));
check('configuration is inserted inside react block', transformed.indexOf('debuggableVariants') > transformed.indexOf('react {') && transformed.indexOf('debuggableVariants') < transformed.indexOf('android {'));
check('transform is idempotent', plugin.applyStandaloneBundle(transformed) === transformed);
let threw = false;
try { plugin.applyStandaloneBundle('android {\n}\n'); } catch (e) { threw = /react/.test(e.message); }
check('missing react block fails loudly', threw);

if (failed) process.exit(1);
console.log('\nstandalone bundle checks passed');
