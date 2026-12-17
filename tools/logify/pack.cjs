'use strict';
// electron-builder afterPack on Windows. The installer and the portable target
// must get the same Logify, without reading an installed user's profile.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepare } = require('./prepare.cjs');
const source = 'https://github.com/SanLARAN/Justify/releases/download/v1.11.2/Logify-win64.zip';
const digest = '86a6dfb367e6817016e9052771abf30b70a015ddeb3b40eff0f79d9e0b9800ae';

module.exports = async function bundle({ electronPlatformName, appOutDir }) {
  if (electronPlatformName !== 'win32') return;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'archon-provider-'));
  try {
    const archive = process.env.ARCHON_LOGIFY_ZIP || path.join(temp,'provider.zip');
    if (!process.env.ARCHON_LOGIFY_ZIP) {
      execFileSync('curl.exe',['--proto','=https','--proto-redir','=https','-fsSL','--retry','3',
        '--max-time','360','-o',archive,source],{windowsHide:true});
    }
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(archive)) hash.update(chunk);
    if (hash.digest('hex') !== digest) throw Error('Logify archive checksum mismatch');
    execFileSync('tar.exe',['-xf',archive,'-C',temp],{windowsHide:true});
    prepare(path.join(temp,'Logify'), path.join(appOutDir,'Logify'));
    console.log('Bundled Logify 1.0.1-hush.1');
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
};
