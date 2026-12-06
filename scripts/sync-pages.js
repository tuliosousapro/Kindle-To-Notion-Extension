const fs = require('fs');
const path = require('path');

// Configuration
const SOURCE_DIR = path.join(__dirname, '../docs');
const EXTENSION_DIRS = [
  path.join(__dirname, '../source/chrome'),
  path.join(__dirname, '../source/edge'),
  path.join(__dirname, '../source/mozilla')
];

// Files to sync (relative to docs root)
const FILES_TO_SYNC = [
  'onboarding.html',
  'onboarding.css',
  'onboarding.js',
  'onboarding-check.js'
];

// Validate all inputs and destinations before writing any files.
const missingSources = FILES_TO_SYNC.filter(file => !fs.existsSync(path.join(SOURCE_DIR, file)));
const missingTargets = EXTENSION_DIRS.filter(dir => !fs.existsSync(dir));
if (missingSources.length || missingTargets.length) {
  for (const file of missingSources) console.error(`Required source file not found: ${path.join(SOURCE_DIR, file)}`);
  for (const dir of missingTargets) console.error(`Target directory not found: ${dir}`);
  console.error('Synchronization aborted; no files were copied.');
  process.exitCode = 1;
  return;
}

/**
 * Copy a file from source to destination
 * @param {string} srcPath - Absolute path to source file
 * @param {string} destPath - Absolute path to destination file
 */
function copyFile(srcPath, destPath) {
  const content = fs.readFileSync(srcPath, 'utf8');
  fs.writeFileSync(destPath, content);
  console.log(`Copied ${path.basename(srcPath)} to ${destPath}`);
}

// Main execution
console.log('Starting page synchronization...');

EXTENSION_DIRS.forEach(extDir => {
  console.log(`\nSyncing to ${path.basename(extDir)}...`);
  
  FILES_TO_SYNC.forEach(file => {
    const docPath = path.join(SOURCE_DIR, file);
    copyFile(docPath, path.join(extDir, file));
  });
});

console.log('\nSynchronization complete.');
