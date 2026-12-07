import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {safeIdeaBlob,visibleIdeaFiles} from './ideas-attachments.mjs';

test('attachment list accepts only exact app formats and never traverses directories',()=>{
 assert.deepEqual(visibleIdeaFiles([{name:'pdf'},{name:'jpg'},{name:'pdf'},{name:'../pdf'},{name:'jpg.svg'},{name:'html'},{name:'__proto__'},{name:'WEBM'}]),['pdf','jpg']);
});
test('private previews validate signatures, coerce trusted MIME, and reject empty/oversized files',async()=>{
 assert.equal((await safeIdeaBlob(new Blob(['%PDF-1.4\n'],{type:'application/octet-stream'}),'pdf')).type,'application/pdf');
 assert.equal(await safeIdeaBlob(new Blob(['<svg onload=alert(1)>']),'png'),null);
 assert.equal(await safeIdeaBlob(new Blob(['<html>']),'pdf'),null);
 assert.equal(await safeIdeaBlob(new Blob(),'pdf'),null);
 assert.equal(await safeIdeaBlob(new Blob(['%PDF-',new Uint8Array(10*1024*1024)]),'pdf'),null);
 assert.equal((await safeIdeaBlob(new Blob(['OggS\0']),'ogg')).type,'audio/ogg');
});
test('both screens allow only local media blobs; no external viewer or public storage is used',()=>{
 const ht=readFileSync(new URL('.htaccess',import.meta.url),'utf8'), html=readFileSync(new URL('ideias.html',import.meta.url),'utf8');
 const module=readFileSync(new URL('ideas-attachments.mjs',import.meta.url),'utf8');
 assert.match(ht,/img-src 'self' blob:; media-src 'self' blob:/);
 assert.match(ht,/frame-ancestors 'none'/);
 assert.doesNotMatch(module,/getPublicUrl|createSignedUrl|https?:\/\//);
 assert.match(module,/bucket\.download\(ideaId/);
 assert.match(html,/data-ideas-switch/);
 assert.match(html,/id="history"/);
});
