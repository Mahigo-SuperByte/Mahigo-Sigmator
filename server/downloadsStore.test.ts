import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyLambdaFolder,
  ensureDownloadsBaseDir,
  getStoredDownloadArtifact,
  registerCompletedDownload,
  sanitizeDownloadFilename,
  saveImportedFile,
} from './downloadsStore';

test('sanitizes filenames against path traversal and null bytes', () => {
  assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeDownloadFilename('my\0report?.pdf'), 'my_report_.pdf');
  assert.equal(sanitizeDownloadFilename('...'), 'download.bin');
});

test('classifies files into proper Lambdafiles folders', () => {
  assert.equal(classifyLambdaFolder('sprite.png', 'image/png'), 'Media');
  assert.equal(classifyLambdaFolder('notes.pdf', 'application/pdf'), 'Documents');
  assert.equal(classifyLambdaFolder('project.sb3', 'application/octet-stream'), 'Archives');
  assert.equal(classifyLambdaFolder('app.bin', 'application/octet-stream'), 'Downloads');
});

test('registers confined downloads and blocks out-of-bounds paths', () => {
  const dir = ensureDownloadsBaseDir('unit_test_downloads');
  const file = path.join(dir, 'sample-guid');
  fs.writeFileSync(file, Buffer.from('hello lambdafiles'));

  const entry = registerCompletedDownload({
    baseDir: dir,
    filePath: file,
    suggestedFilename: 'hello.txt',
    sourceUrl: 'https://example.com/hello.txt',
    mimeTypeHeader: 'text/plain',
  });

  assert.equal(entry.name, 'hello.txt');
  assert.equal(entry.folder, 'Documents');
  assert.equal(entry.storageMode, 'firestore');
  assert.equal(Buffer.from(entry.contentBase64, 'base64').toString('utf8'), 'hello lambdafiles');
  assert.ok(getStoredDownloadArtifact(entry.serverFileId));

  assert.throws(() => {
    registerCompletedDownload({
      baseDir: dir,
      filePath: path.resolve(dir, '..', 'escape.txt'),
      suggestedFilename: 'escape.txt',
      sourceUrl: 'https://example.com',
    });
  });

  fs.rmSync(dir, { recursive: true, force: true });
});

test('saveImportedFile writes base64 buffer and creates valid entry in store', () => {
  const content = 'Sigmator imported content';
  const base64 = Buffer.from(content, 'utf8').toString('base64');
  const entry = saveImportedFile({
    sessionSubdir: 'unit_test_imports',
    filename: 'imported-doc.json',
    mimeType: 'application/json',
    contentBase64: base64,
  });

  assert.equal(entry.name, 'imported-doc.json');
  assert.equal(entry.folder, 'Documents');
  assert.equal(entry.mimeType, 'application/json');
  assert.equal(Buffer.from(entry.contentBase64, 'base64').toString('utf8'), content);
  assert.equal(entry.sourceUrl, 'System File Import');

  const artifact = getStoredDownloadArtifact(entry.serverFileId);
  assert.ok(artifact);
  assert.equal(fs.readFileSync(artifact.diskPath, 'utf8'), content);

  fs.rmSync(path.dirname(artifact.diskPath), { recursive: true, force: true });
});
