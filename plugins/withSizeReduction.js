// Expo config plugin: shrink release APKs and make the standalone debug APK self-contained.
// `expo prebuild --clean` regenerates android/ in CI, so every setting lives here.
const PROPS = {
  'expo.useLegacyPackaging': 'true',
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
};
const MARKER = '# maglev-size-reduction';
const KEEP_RULES = `
${MARKER}
-keep class com.maglev.engine.** { *; }
-keepnames class androidx.webkit.**
-keepclassmembers class * {
    native <methods>;
}
`;

const PACKAGING_MARKER = '// maglev-packaging-excludes';
const PACKAGING_BLOCK = `
    ${PACKAGING_MARKER}
    packaging {
        resources {
            excludes += ["org/apache/commons/codec/language/bm/**"]
        }
    }
`;

function applyPackagingExcludes(src) {
  if (src.includes(PACKAGING_MARKER)) return src;
  const m = /^android\\s*\\{[^\\n]*\\n/m.exec(src);
  if (!m) throw new Error('withSizeReduction: could not find `android {` block in app/build.gradle');
  const at = m.index + m[0].length;
  return src.slice(0, at) + PACKAGING_BLOCK + src.slice(at);
}

// A standalone APK cannot depend on Metro. React Native defaults to treating "debug" as
// debuggable and therefore skips JS/assets bundling. Empty this list so assembleDebug embeds
// assets/index.android.bundle just like a distributable build.
const STANDALONE_BUNDLE_MARKER = '// livehub-standalone-debug-bundle';
function applyStandaloneBundle(src) {
  if (src.includes(STANDALONE_BUNDLE_MARKER)) return src;
  const m = /^react\\s*\\{\\s*$/m.exec(src);
  if (!m) throw new Error('withSizeReduction: could not find `react {` block in app/build.gradle');
  const at = m.index + m[0].length;
  const block = `\\n    ${STANDALONE_BUNDLE_MARKER}\\n    debuggableVariants = []\\n`;
  return src.slice(0, at) + block + src.slice(at);
}

const SLIM_MARKER = '// maglev-slim-python';
const slimPythonBlock = (script) => `
${SLIM_MARKER}
tasks.matching { it.name ==~ /merge(Debug|Release)NativeLibs/ }.configureEach { mergeTask ->
    mergeTask.doLast {
        def runtimes = []
        mergeTask.outputs.files.files.each { root ->
            if (root.directory) root.eachFileRecurse { f -> if (f.name == 'libpython.zip.so') runtimes << f }
        }
        if (runtimes.isEmpty()) {
            throw new GradleException("slim-python: no libpython.zip.so in the output of ${mergeTask.path}; the youtubedl-android layout changed, so update plugins/withSizeReduction.js")
        }
        runtimes.each { f ->
            def proc
            try {
                proc = new ProcessBuilder(['python3', '-I', ${JSON.stringify(script)}, 'rewrite', f.absolutePath]).redirectErrorStream(true).start()
            } catch (IOException e) {
                throw new GradleException("slim-python: could not start python3: ${e.message}")
            }
            def out = proc.inputStream.text
            if (proc.waitFor() != 0) throw new GradleException("slim-python failed on ${f}:\\n${out}")
            out.readLines().each { line -> logger.lifecycle(line) }
        }
    }
}
`;

function applySlimPython(src, script) {
  if (src.includes(SLIM_MARKER)) return src;
  return src + slimPythonBlock(script);
}

function applySizeProperties(props) {
  const out = props.filter((p) => !(p.type === 'property' && p.key in PROPS));
  for (const [key, value] of Object.entries(PROPS)) out.push({ type: 'property', key, value });
  return out;
}

function applyKeepRules(src) {
  if (src.includes(MARKER)) return src;
  const base = src && !src.endsWith('\\n') ? src + '\\n' : src || '';
  return base + KEEP_RULES;
}

function withSizeReduction(config) {
  const { withGradleProperties, withDangerousMod, withAppBuildGradle } = require('expo/config-plugins');
  const fs = require('fs');
  const path = require('path');
  config = withGradleProperties(config, (c) => {
    c.modResults = applySizeProperties(c.modResults);
    return c;
  });
  config = withAppBuildGradle(config, (c) => {
    c.modResults.contents = applyPackagingExcludes(c.modResults.contents);
    c.modResults.contents = applyStandaloneBundle(c.modResults.contents);
    c.modResults.contents = applySlimPython(
      c.modResults.contents,
      path.join(c.modRequest.projectRoot, 'scripts', 'slim-python-runtime.py'),
    );
    return c;
  });
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const file = path.join(c.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      fs.writeFileSync(file, applyKeepRules(cur));
      return c;
    },
  ]);
  return config;
}

module.exports = withSizeReduction;
module.exports.applySizeProperties = applySizeProperties;
module.exports.applyKeepRules = applyKeepRules;
module.exports.applyPackagingExcludes = applyPackagingExcludes;
module.exports.applyStandaloneBundle = applyStandaloneBundle;
module.exports.applySlimPython = applySlimPython;
