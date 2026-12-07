import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {checkOfficialLogo, download, preflight, prepareRelease, requireHttps200, TARGET, validatePackage, verifyResponseBytes, versionAssetReferences} from './release-check.mjs';

const COMMIT = '56a0b7dca94b2616bd8f6fe112fa516ffc9bd253';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-release-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = path.join(root, 'source'), output = path.join(root, 'release');
  fs.mkdirSync(source);
  for (const name of ['index.html', 'marketplace-sales-ui.mjs', 'ideias.html', 'ideias.webmanifest', 'ideias-favicon.svg', 'ideias-icon-180.png', 'ideias-icon-192.png', 'ideias-icon-512.png', 'ideas-app.mjs', 'muse-setup.mjs', 'ideas-management.mjs', 'ideas-workflow.mjs', 'ideas-intelligence.mjs', 'idea-alert-settings.mjs', 'ideas-shell.mjs', 'ideas-attachments.mjs', 'ideas-standalone.css', 'ideas-dashboard.css', 'command-room.svg', 'tower-engine.mjs', 'tower-ui.mjs', 'tower-abc-ui.mjs', 'tower-pricing-engine.mjs', 'tower.css', 'tower-live-office.mjs', 'tower-office-3d.mjs', 'tower-live-office.css', 'command-center-engine.mjs', 'command-center-ui.mjs', 'command-center.css', 'ops-consumption-engine.mjs', 'ops-consumption-ui.mjs', 'ops-consumption.css', 'navigation.css', 'navigation-data.mjs', 'navigation-ui.mjs', 'readiness.mjs', 'cip-auth.js', 'presentation.mjs', 'presentation.css', 'supabase-js-2.57.0.mjs', 'doquita-insights.mjs', 'erp-ui.mjs', 'stock-reference.mjs', 'procfit-status-ui.mjs', 'procfit-catalog-ui.mjs', 'erp-engine.mjs', 'pricing-ui.mjs', 'pricing-desk-ui.mjs', 'pricing-evidence-view.mjs', 'pricing-desk-engine.mjs', 'pricing-desk.css', 'market-radar-ui.mjs', 'market-directory-ui.mjs', 'market-watch-ui.mjs', 'market-specialties.mjs', 'market-radar-engine.mjs', 'market-radar.css', 'faro-hourly-ui.mjs', 'faro-hourly.css', 'pricing-engine.mjs', 'pricing-intelligence.mjs', 'campaign-planner.css', 'campaign-planner-engine.mjs', 'pricing-campaign-engine.mjs', 'shopping-position.mjs', 'stock-action-engine.mjs', 'stock-actions-ui.mjs', 'agent-capabilities.mjs', 'process-engine.mjs', 'process-consultant.mjs', 'process-ui.mjs', 'bot-ui.mjs', 'agents-data.mjs', 'agents-ui.mjs', 'agent-operations-ui.mjs', 'agent-operations-engine.mjs', 'academy-ui.mjs', 'admin-ui.mjs', 'ativar.html', 'cip-activation.js', 'academy-engine.mjs', 'agents.css', 'b2g-radar.mjs', 'b2g-research.mjs', 'b2g-research-ui.mjs', 'b2g-discovery.mjs', 'b2g-discovery-ui.mjs', 'b2g-sources.mjs', 'b2g-vocabulary.mjs', 'b2g-catalog.json', 'b2g-snapshot.json', 'recuperar.html', 'grit-recovery.js', '.htaccess', 'robots.txt', 'health.json', 'manifest.webmanifest', 'sw.js', 'icon-192.png', 'icon-512.png', 'logo-cip-512.jpg']) fs.writeFileSync(path.join(source, name), name === 'sw.js' ? "const RELEASE_ID='__CIP_RELEASE_ID__';\n" : `fixture:${name}\n`);
  return {source, output};
}

test('creates deterministic manifest with commit, byte sizes and hashes', t => {
  const {source, output} = fixture(t);
  const manifest = prepareRelease(source, output, COMMIT);
  assert.equal(manifest.commit_sha, COMMIT);
  assert.equal(Object.keys(manifest.files).length, 102);
  assert.match(manifest.files['index.html'].sha256, /^[a-f0-9]{64}$/);
  const publishedWorker = fs.readFileSync(path.join(output, 'sw.js'), 'utf8');
  assert.ok(publishedWorker.includes(COMMIT));
  assert.ok(!publishedWorker.includes('__CIP_RELEASE_ID__'));
  assert.equal(validatePackage(output, COMMIT, false).commit_sha, COMMIT);
});

test('production validation rejects missing original logo', t => {
  const {source, output} = fixture(t);
  prepareRelease(source, output, COMMIT);
  assert.throws(() => validatePackage(output, COMMIT), /missing or unexpected files/);
});

test('rejects any substituted logo despite JPEG-like bytes', t => {
  const {source, output} = fixture(t);
  const wrongLogo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(30000)]);
  fs.writeFileSync(path.join(source, 'logo-grupo-prohospital.jpg'), wrongLogo);
  assert.throws(() => checkOfficialLogo(wrongLogo), /SHA-256 mismatch/);
  assert.throws(() => prepareRelease(source, output, COMMIT), /SHA-256 mismatch/);
});

test('rejects invalid or mismatched commit', t => {
  const {source, output} = fixture(t);
  assert.throws(() => prepareRelease(source, output, 'main'), /complete Git commit SHA/);
  prepareRelease(source, output, COMMIT);
  assert.throws(() => validatePackage(output, '0'.repeat(40), false), /does not match/);
});

test('rejects changed bytes even when file size stays the same', t => {
  const {source, output} = fixture(t);
  prepareRelease(source, output, COMMIT);
  const file = path.join(output, 'index.html');
  const bytes = fs.readFileSync(file);
  bytes[0] ^= 1;
  fs.writeFileSync(file, bytes);
  assert.throws(() => validatePackage(output, COMMIT, false), /SHA-256 mismatch/);
});

test('rejects unexpected release files', t => {
  const {source, output} = fixture(t);
  prepareRelease(source, output, COMMIT);
  fs.writeFileSync(path.join(output, '.env'), 'fixture only');
  assert.throws(() => validatePackage(output, COMMIT, false), /missing or unexpected files/);
});

test('preflight allows empty first-deploy target 403/404 and successful 200', async () => {
  for (const status of [200, 403, 404]) await preflight(async url => {
    assert.equal(url.origin, TARGET);
    assert.equal(url.protocol, 'https:');
    return {status, bytes: Buffer.alloc(0)};
  });
});

test('preflight rejects redirects, server failures and certificate failures', async () => {
  for (const status of [301, 302, 500]) await assert.rejects(preflight(async () => ({status, bytes: Buffer.alloc(0)})), /without redirects/);
  await assert.rejects(preflight(async () => { throw new Error('certificate mismatch'); }), /certificate mismatch/);
});

test('published resources must return exactly HTTP 200', async () => {
  for (const status of [201, 301, 403, 404, 500]) await assert.rejects(requireHttps200(new URL('/', TARGET), async () => ({status, bytes: Buffer.alloc(0)})), /Expected HTTP 200/);
  assert.deepEqual(await requireHttps200(new URL('/', TARGET), async () => ({status: 200, bytes: Buffer.from('ok')})), Buffer.from('ok'));
});

test('rejects HTTP and foreign origin before making a network request', async () => {
  const noNetwork = () => assert.fail('Network request must not run');
  await assert.rejects(requireHttps200(new URL('http://cip.gritnews.com.br/'), noNetwork), /production origin|HTTPS/);
  await assert.rejects(requireHttps200(new URL('https://gritnews.com.br/'), noNetwork), /production origin/);
  assert.throws(() => download(new URL('http://cip.gritnews.com.br/')), /HTTPS/);
  assert.throws(() => download(new URL('https://gritnews.com.br/')), /production origin/);
});

test('published-byte comparison rejects stale, truncated or modified content', () => {
  const local = Buffer.from('current release');
  verifyResponseBytes(Buffer.from(local), local, 'index.html');
  for (const remote of [Buffer.from('previous release'), Buffer.from('current'), Buffer.from('Current release')]) assert.throws(() => verifyResponseBytes(remote, local, 'index.html'), /Published bytes differ/);
});

test('versions static imports, lazy imports and styles through the same release graph',t=>{
 const {source,output}=fixture(t);
 fs.writeFileSync(path.join(source,'index.html'),'<script type="module" src="./cip-auth.js?v=old"></script><link href="./pricing-desk.css" rel="stylesheet">');
 fs.writeFileSync(path.join(source,'cip-auth.js'),"import {mountPricing} from './pricing-ui.mjs'; import('./pricing-desk-ui.mjs');");
 fs.writeFileSync(path.join(source,'pricing-desk-ui.mjs'),"import {evidenceView} from './pricing-evidence-view.mjs'; const version='__CIP_CLIENT_RELEASE__';");
 prepareRelease(source,output,COMMIT);
 for(const [file,target] of [['index.html','cip-auth.js'],['index.html','pricing-desk.css'],['cip-auth.js','pricing-ui.mjs'],['cip-auth.js','pricing-desk-ui.mjs'],['pricing-desk-ui.mjs','pricing-evidence-view.mjs']])assert.ok(fs.readFileSync(path.join(output,file),'utf8').includes('./'+target+'?cip_release='+COMMIT));
 assert.ok(fs.readFileSync(path.join(output,'pricing-desk-ui.mjs'),'utf8').includes(COMMIT));
 validatePackage(output,COMMIT,false);
});
test('new releases use different module identities and versioning is idempotent',()=>{
 const source="import('./pricing-desk-ui.mjs');";const other='a'.repeat(40);
 const first=versionAssetReferences(source,COMMIT),next=versionAssetReferences(first,other);
 assert.notEqual(first,next);assert.equal(versionAssetReferences(first,COMMIT),first);
 assert.ok(next.includes(other));assert.ok(!next.includes(COMMIT));
});
test('versioning leaves worker registration, API calls and external addresses alone',()=>{
 const text="navigator.serviceWorker.register('./sw.js'); fetch('https://external.com/app.js'); fetch('./private.json'); import('./not-in-release.mjs');";
 assert.equal(versionAssetReferences(text,COMMIT),text);
});


test('packages and versions the management tab and its lazy dependencies',t=>{
 const {source,output}=fixture(t);
 fs.writeFileSync(path.join(source,'ideas-app.mjs'),"import('./ideas-management.mjs');");
 fs.writeFileSync(path.join(source,'ideas-management.mjs'),"import('./ideas-workflow.mjs');");
 const manifest=prepareRelease(source,output,COMMIT);
 assert.ok(manifest.files['ideas-management.mjs']);
 assert.match(fs.readFileSync(path.join(output,'ideas-app.mjs'),'utf8'),new RegExp('ideas-management[.]mjs[?]cip_release='+COMMIT));
 assert.match(fs.readFileSync(path.join(output,'ideas-management.mjs'),'utf8'),new RegExp('ideas-workflow[.]mjs[?]cip_release='+COMMIT));
});
test('blocks a release with an omitted lazy Ideas dependency, even if present in source',t=>{
 const {source,output}=fixture(t);
 fs.writeFileSync(path.join(source,'extra-view.mjs'),"export const extra=true;");
 fs.writeFileSync(path.join(source,'ideas-app.mjs'),"import('./ideas-management.mjs');");
 fs.writeFileSync(path.join(source,'ideas-management.mjs'),"import('./extra-view.mjs');");
 assert.throws(()=>prepareRelease(source,output,COMMIT),/Ideas dependency missing from release: ideas-management[.]mjs.*extra-view[.]mjs/);
});


test('packages and versions the Muse settings module with Ideas',t=>{
 const {source,output}=fixture(t);
 fs.writeFileSync(path.join(source,'ideas-app.mjs'),"import {mountMuseSetup} from './muse-setup.mjs';");
 const manifest=prepareRelease(source,output,COMMIT);
 assert.ok(manifest.files['muse-setup.mjs']);
 assert.ok(fs.readFileSync(path.join(output,'ideas-app.mjs'),'utf8').includes('muse-setup.mjs?cip_release='+COMMIT));
});
