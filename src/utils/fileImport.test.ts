import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalFileEntry, classifyLocalFolder } from './fileImport';

test('classifyLocalFolder maps extensions and MIME types accurately', () => {
  assert.equal(classifyLocalFolder('photo.jpg', 'image/jpeg'), 'Media');
  assert.equal(classifyLocalFolder('track.mp3', 'audio/mpeg'), 'Media');
  assert.equal(classifyLocalFolder('report.pdf', 'application/pdf'), 'Documents');
  assert.equal(classifyLocalFolder('script.py', 'text/x-python'), 'Documents');
  assert.equal(classifyLocalFolder('bundle.zip', 'application/zip'), 'Archives');
  assert.equal(classifyLocalFolder('game.sb3', 'application/octet-stream'), 'Archives');
  assert.equal(classifyLocalFolder('unknown.bin', 'application/octet-stream'), 'Downloads');
});

test('buildLocalFileEntry constructs well-formed DownloadedFileEntry with proper fields', () => {
  const entry = buildLocalFileEntry({
    filename: 'avatar.png',
    mimeType: 'image/png',
    sizeBytes: 1024,
    contentBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    sha256: 'abc123sha',
  });

  assert.equal(entry.name, 'avatar.png');
  assert.equal(entry.folder, 'Media');
  assert.equal(entry.mimeType, 'image/png');
  assert.equal(entry.sizeBytes, 1024);
  assert.equal(entry.sourceUrl, 'System File Import');
  assert.equal(entry.sha256, 'abc123sha');
  assert.equal(entry.storageMode, 'firestore');
  assert.equal(entry.persisted, false);
});
