// Turns this repo's app.json into the separate "Streakr Test" Android app, on the build machine only.
//   node scripts/android-test-config.mjs apply   → rewrite app.json for the test app (not committed)
//   node scripts/android-test-config.mjs save-id → copy the EAS project id that `eas init` wrote into app.json
//                                                 back into variants/android-test.json (committed by the workflow)
//   node scripts/android-test-config.mjs check   → exit 1 if apiUrl is missing
import fs from 'node:fs';

const APP = 'app.json';
const VARIANT = 'variants/android-test.json';
const app = JSON.parse(fs.readFileSync(APP, 'utf8'));
const v = JSON.parse(fs.readFileSync(VARIANT, 'utf8'));
const e = app.expo;
const cmd = process.argv[2];

if (cmd === 'apply') {
  e.name = v.name;
  e.slug = v.slug;
  e.version = v.version;
  e.android.package = v.androidPackage;
  e.web.name = e.web.shortName = v.name;
  delete e.owner; // Jainil's Expo account; the test app lives in the account of the EXPO_TOKEN
  e.extra.apiUrl = v.apiUrl;
  e.extra.appVersionFile = 'app-version-test.json';
  if (v.projectId) {
    e.extra.eas = { projectId: v.projectId };
    e.updates = { ...e.updates, url: `https://u.expo.dev/${v.projectId}`, enabled: true, checkAutomatically: 'ON_LOAD' };
  } else {
    delete e.extra.eas;
    e.updates = { ...e.updates, enabled: true };
    delete e.updates.url;
  }
  fs.writeFileSync(APP, `${JSON.stringify(app, null, 2)}\n`);
  console.log(`app.json set up for ${v.name} (${v.androidPackage}), server ${v.apiUrl || '(none yet)'}, project ${v.projectId || '(new)'}`);
} else if (cmd === 'save-id') {
  const id = e.extra?.eas?.projectId;
  if (!id) throw new Error('eas init did not write a project id into app.json');
  v.projectId = id;
  fs.writeFileSync(VARIANT, `${JSON.stringify(v, null, 2)}\n`);
  console.log(`Saved EAS project id ${id}`);
} else if (cmd === 'check') {
  if (!/^https:\/\//.test(v.apiUrl)) {
    console.log('::warning::variants/android-test.json has no server URL (apiUrl) yet, so nothing was built. See INSTALL-ANDROID-TEST.md step B.');
    process.exit(1);
  }
} else {
  console.error('usage: apply | save-id | check');
  process.exit(2);
}
