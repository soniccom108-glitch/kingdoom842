const path = require('path');
const fs = require('fs');

/**
 * Electron-builder afterPack hook.
 * Embeds the multi-size Windows icon (desktop/icon.ico) and version strings directly into
 * the unpacked EXE using rcedit — avoiding winCodeSign macOS symlink extraction errors
 * on unsigned Windows CI runners.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.resolve(__dirname, 'icon.ico');

  if (!fs.existsSync(exePath) || !fs.existsSync(icoPath)) {
    console.log('[afterPack] EXE or icon.ico not found, skipping icon patch.');
    return;
  }

  let rceditFn;
  try {
    const mod = require('rcedit');
    rceditFn = typeof mod === 'function' ? mod : mod.rcedit || mod.default;
  } catch {
    console.log('[afterPack] rcedit package not installed, skipping EXE icon patch.');
    return;
  }

  if (typeof rceditFn !== 'function') {
    console.log('[afterPack] rcedit callable not found, skipping EXE icon patch.');
    return;
  }

  await rceditFn(exePath, {
    icon: icoPath,
    'version-string': {
      ProductName: 'Mamlakat Al-Ghadha POS',
      FileDescription: 'مملكة الغذاء POS v2.4',
      CompanyName: 'Mamlakat Al-Ghadha POS',
      OriginalFilename: exeName,
    },
    'product-version': context.packager.appInfo.version || '2.4.0',
    'file-version': context.packager.appInfo.version || '2.4.0',
  });

  console.log(`[afterPack] Embedded icon.ico into ${exeName}`);
};
