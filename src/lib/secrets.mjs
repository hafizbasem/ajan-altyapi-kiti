// E1 + v3.1: Windows DPAPI <-> Node sir koprusu (sifir bagimlilik).
// - scripts/secret-store.ps1 ile ayni bicim: DPAPI blob'u 01000000 ile baslayan >200 karakterlik hex.
// - Sifreleme/cozme sirasinda sir degeri ASLA komut satiri argumanina (argv) yazilmaz;
//   yalnizca cocuk powershell.exe surecinin stdin/stdout borusundan akar.
// - v3.1: (path, mtimeMs, size) bazli surec-ici cozum onbellegi ile tekrarli soguk powershell.exe
//   baslatmalari elenir; strictDpapi modu ve legacy duz-metin uyari kancasi desteklenir.
// - Windows'ta yazilan dosyaya yalniz mevcut kullanici + SYSTEM erisimi (miras kapali) uygulanir;
//   POSIX ortamlarinda 0600 kipi ile atomik yazilir.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { atomicWriteFile } from './fs-atomic.mjs';

const SECRET_CACHE_MAX = 64;
const secretCache = new Map();
const warnedLegacyPaths = new Set();

export function clearSecretCache(filePath = null) {
  if (filePath) {
    secretCache.delete(path.resolve(filePath));
    return;
  }
  secretCache.clear();
}

export function isDpapiBlob(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.length > 200 && /^01000000[0-9a-fA-F]+$/.test(t);
}

function runPowerShellStdin(script, stdinText, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* yok */ }
      reject(new Error(`DPAPI PowerShell zaman asimi (${timeoutMs} ms)`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        const msg = (stderr || stdout || '').trim().slice(0, 400);
        return reject(new Error(`DPAPI PowerShell hatasi (cikis ${code}): ${msg}`));
      }
      resolve(stdout.trim());
    });
    child.stdin.end(String(stdinText ?? ''), 'utf8');
  });
}

export async function dpapiDecrypt(blob, { timeoutMs = 15000 } = {}) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$raw = [Console]::In.ReadToEnd().Trim()',
    'if (-not $raw) { exit 0 }',
    '$sec = $raw | ConvertTo-SecureString',
    '$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
    'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }'
  ].join('; ');
  return runPowerShellStdin(script, blob, { timeoutMs });
}

export async function dpapiEncrypt(plain, { timeoutMs = 15000 } = {}) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$raw = [Console]::In.ReadToEnd()',
    'if (-not $raw) { exit 0 }',
    '$sec = ConvertTo-SecureString -String $raw -AsPlainText -Force',
    '[Console]::Out.Write(($sec | ConvertFrom-SecureString))'
  ].join('; ');
  return runPowerShellStdin(script, plain, { timeoutMs });
}

async function applyStrictWindowsAcl(filePath) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$p = [Console]::In.ReadToEnd().Trim()',
    'if (-not $p -or -not (Test-Path -LiteralPath $p)) { exit 0 }',
    '$userSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$systemSid = New-Object System.Security.Principal.SecurityIdentifier("S-1-5-18")',
    '$acl = New-Object System.Security.AccessControl.FileSecurity',
    '$acl.SetAccessRuleProtection($true, $false)',
    '$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($userSid, "FullControl", "Allow")))',
    '$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($systemSid, "FullControl", "Allow")))',
    'Set-Acl -LiteralPath $p -AclObject $acl'
  ].join('; ');
  await runPowerShellStdin(script, filePath, { timeoutMs: 10000 }).catch(() => { /* best-effort ACL */ });
}

// Sir dosyasini okur: DPAPI sifreliyse Windows'ta seffaf cozer (ve mtime/size degismedikce onbellekler).
// strictDpapi=true iken Windows'ta duz-metin dosya reddedilir; varsayilan modda uyari uretilir.
export async function readSecretFile(filePath, {
  platform = process.platform,
  readFileFn = null,
  decryptFn = null,
  strictDpapi = false,
  useCache = true,
  onLegacyPlaintext = null
} = {}) {
  const resolved = path.resolve(filePath);
  const canCache = useCache && !readFileFn && !decryptFn;
  let statSig = null;
  if (canCache) {
    try {
      const st = await fsp.stat(resolved);
      statSig = `${st.mtimeMs}:${st.size}`;
      const hit = secretCache.get(resolved);
      if (hit && hit.sig === statSig) {
        if (strictDpapi && platform === 'win32' && !hit.encrypted) {
          throw new Error(`Duz-metin sir dosyasi reddedildi (strictDpapi): ${filePath}`);
        }
        return hit.value;
      }
    } catch (err) {
      if (err && /strictDpapi/.test(String(err.message))) throw err;
    }
  }

  const reader = readFileFn || ((p, o) => fsp.readFile(p, o));
  const raw = String(await reader(filePath, 'utf8') ?? '').replace(/^\uFEFF/, '').trim();
  if (!raw) return '';

  let value = raw;
  let encrypted = false;
  if (isDpapiBlob(raw)) {
    encrypted = true;
    if (decryptFn) value = String(await decryptFn(raw)).trim();
    else if (platform !== 'win32') {
      throw new Error(`DPAPI ile sifrelenmis sir dosyasi bu platformda (${platform}) cozulemez: ${filePath}`);
    } else {
      value = (await dpapiDecrypt(raw)).trim();
    }
  } else if (platform === 'win32') {
    if (strictDpapi) {
      throw new Error(`Duz-metin sir dosyasi reddedildi (strictDpapi): ${filePath}`);
    }
    if (typeof onLegacyPlaintext === 'function') {
      try { onLegacyPlaintext(filePath); } catch { /* yok */ }
    } else if (!readFileFn && !decryptFn && !warnedLegacyPaths.has(resolved)) {
      warnedLegacyPaths.add(resolved);
      if (process.env.AJAN_SILENCE_PLAINTEXT_WARN !== '1') {
        process.stderr.write(`[ajan-secrets] UYARI: duz-metin sir dosyasi okundu (DPAPI ile yeniden sifrelenmeli): ${resolved}\n`);
      }
    }
  }

  if (canCache && statSig) {
    if (secretCache.size >= SECRET_CACHE_MAX) {
      const oldest = secretCache.keys().next().value;
      if (oldest) secretCache.delete(oldest);
    }
    secretCache.set(resolved, { sig: statSig, value, encrypted });
  }
  return value;
}

// Sir dosyasini guvenli yazar: Windows'ta DPAPI + dar NTFS ACL (E1); POSIX'te 0600 atomik yazim.
export async function writeSecretFile(filePath, value, {
  platform = process.platform,
  encryptFn = null,
  skipAcl = false
} = {}) {
  const secret = String(value ?? '').trim();
  if (!secret) throw new Error('sir degeri bos olamaz');
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  let payload = secret + '\n';
  let encrypted = false;
  if (encryptFn) {
    payload = String(await encryptFn(secret)).trim();
    encrypted = isDpapiBlob(payload);
  } else if (platform === 'win32') {
    payload = await dpapiEncrypt(secret);
    encrypted = isDpapiBlob(payload);
    if (!encrypted) throw new Error('DPAPI sifreleme beklenen ciktiyi uretmedi');
  }
  await atomicWriteFile(filePath, payload, { encoding: 'utf8', mode: platform === 'win32' ? undefined : 0o600 });
  clearSecretCache(filePath);
  if (platform === 'win32' && !encryptFn && !skipAcl) {
    await applyStrictWindowsAcl(filePath);
  }
  return { file: filePath, encrypted };
}
