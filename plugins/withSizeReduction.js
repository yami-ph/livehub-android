// Expo config plugin: shrink release APKs (compressed .so, R8 code shrinking, resource shrinking).
// `expo prebuild --clean` regenerates android/ in CI, so every setting lives here.
// The Expo bare template reads these gradle.properties keys:
//   expo.useLegacyPackaging                         -> packaging.jniLibs.useLegacyPackaging
//   android.enableMinifyInReleaseBuilds             -> R8 minifyEnabled
//   android.enableShrinkResourcesInReleaseBuilds    -> shrinkResources
// useLegacyPackaging=true stores .so deflated in the APK and extracts them at install. Android's
// 16 KB page-size guide recommends compressed libs for 16 KB devices (no zip alignment needed).
const PROPS = {
  'expo.useLegacyPackaging': 'true',
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
};
const MARKER = '# maglev-size-reduction';

// consumer-rules.pro in modules/maglev-engine is not wired into the module's gradle, so R8 would
// otherwise rename the JNI entry points (Java_com_maglev_engine_NativeCore_*) and break the Rust bridge.
const KEEP_RULES = `
${MARKER}
-keep class com.maglev.engine.** { *; }
-keepnames class androidx.webkit.**
-keepclassmembers class * {
    native <methods>;
}
`;

// commons-codec arrives with expo-file-system (legacy module: DigestUtils, Hex). Its 128 files under
// language/bm/ are Beider-Morse phonetic rule tables, read only by org.apache.commons.codec.language.bm.*,
// which nothing here or in expo-file-system touches. libzstd-kmp.so is NOT excluded: expo/fetch sends
// "Accept-Encoding: zstd, br, gzip" and needs it to decode zstd replies (assistant chat).
const PACKAGING_MARKER = '// maglev-packaging-excludes';
const PACKAGING_BLOCK = `
    ${PACKAGING_MARKER}
    packaging {
        resources {
            excludes += ["org/apache/commons/codec/language/bm/**"]
        }
    }
`;

/** Pure transform for app/build.gradle text: drop the unused Beider-Morse tables. Idempotent. */
function applyPackagingExcludes(src) {
  if (src.includes(PACKAGING_MARKER)) return src;
  const m = /^android\s*\{[^\n]*\n/m.exec(src);
  if (!m) throw new Error('withSizeReduction: could not find `android {` block in app/build.gradle');
  const at = m.index + m[0].length;
  return src.slice(0, at) + PACKAGING_BLOCK + src.slice(at);
}

// youtubedl-android ships its Python runtime as lib/<abi>/libpython.zip.so (a zip, not a library). Some of what is
// inside never runs, so the file is rewritten without it by scripts/slim-python-runtime.py, which holds the list of
// removed entries and why each is safe. The hook sits at the end of mergeDebugNativeLibs and mergeReleaseNativeLibs: that task is the one that
// collects the AAR's jniLibs, and the strip and package tasks (APK and bundle) read its output. The rewrite is
// idempotent, so an up-to-date or cached task is fine. The build stops when no libpython.zip.so is found, when python3
// is missing, or when the script refuses: shipping the full runtime without notice would hide a changed layout.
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
            throw new GradleException("slim-python: no libpython.zip.so in the output of \${mergeTask.path}; the youtubedl-android layout changed, so update plugins/withSizeReduction.js")
        }
        runtimes.each { f ->
            def proc
            try {
                proc = new ProcessBuilder(['python3', '-I', ${JSON.stringify(script)}, 'rewrite', f.absolutePath]).redirectErrorStream(true).start()
            } catch (IOException e) {
                throw new GradleException("slim-python: could not start python3: \${e.message}")
            }
            def out = proc.inputStream.text
            if (proc.waitFor() != 0) throw new GradleException("slim-python failed on \${f}:\\n\${out}")
            out.readLines().each { line -> logger.lifecycle(line) }
        }
    }
}
`;

// A standalone APK cannot depend on Metro. React Native defaults to treating "debug" as
// debuggable and therefore skips JS/assets bundling. Empty this list so assembleDebug embeds
// assets/index.android.bundle just like a distributable build.
const STANDALONE_BUNDLE_MARKER = '// livehub-standalone-debug-bundle';
function applyStandaloneBundle(src) {
  if (src.includes(STANDALONE_BUNDLE_MARKER)) return src;
  const m = /^react\s*\{\s*$/m.exec(src);
  if (!m) throw new Error('withSizeReduction: could not find \`react {\` block in app/build.gradle');
  const at = m.index + m[0].length;
  const block = ['','    ' + STANDALONE_BUNDLE_MARKER,'    debuggableVariants = []',''].join('\n');
  return src.slice(0, at) + block + src.slice(at);
}

/** Pure transform for app/build.gradle text: slim the bundled Python runtime. Idempotent. */
function applySlimPython(src, script) {
  if (src.includes(SLIM_MARKER)) return src;
  return src + slimPythonBlock(script);
}

/** Pure transform for gradle.properties entries (array of {type,key,value}). Idempotent. */
function applySizeProperties(props) {
  const out = props.filter((p) => !(p.type === 'property' && p.key in PROPS));
  for (const [key, value] of Object.entries(PROPS)) out.push({ type: 'property', key, value });
  return out;
}

/** Pure transform for proguard-rules.pro text. Idempotent. */
function applyKeepRules(src) {
  if (src.includes(MARKER)) return src;
  const base = src && !src.endsWith('\n') ? src + '\n' : src || '';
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
