import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface StaticEnvConfig {
  youtubeClientId: string;
  youtubeClientSecret: string;
  geminiApiKey: string;
  anthropicApiKey?: string;
  groqApiKey?: string;
}

export function loadStaticEnv(envFilePath: string, processEnv: NodeJS.ProcessEnv = process.env): StaticEnvConfig {
  const fileValues: Record<string, string> = {};
  if (fs.existsSync(envFilePath)) {
    const raw = fs.readFileSync(envFilePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
        val = val.slice(1, -1);
      }
      fileValues[key] = val;
    }
  }

  const pick = (key: string): string => {
    const fromFile = fileValues[key];
    if (fromFile && fromFile.length > 0) return fromFile;
    return processEnv[key] ?? '';
  };

  return {
    youtubeClientId: pick('YOUTUBE_CLIENT_ID'),
    youtubeClientSecret: pick('YOUTUBE_CLIENT_SECRET'),
    geminiApiKey: pick('GEMINI_API_KEY'),
    anthropicApiKey: pick('ANTHROPIC_API_KEY'),
    groqApiKey: pick('GROQ_API_KEY'),
  };
}

export interface SecretStore {
  putToken(tokenRef: string, plaintext: string): Promise<void>;
  getToken(tokenRef: string): Promise<string | null>;
  deleteToken(tokenRef: string): Promise<void>;
}

function sanitizeTokenRef(tokenRef: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(tokenRef)) {
    throw new Error(`Invalid tokenRef: ${tokenRef}`);
  }
  return tokenRef;
}

/**
 * Windows DPAPI (CurrentUser scope) encrypted token store writing ciphertext to `data/tokens/<ref>.dpapi`.
 * Plaintext refresh tokens are never stored in SQLite or logged.
 */
export class WindowsDpapiSecretStore implements SecretStore {
  readonly tokensDir: string;

  constructor(tokensDir: string) {
    this.tokensDir = tokensDir;
  }

  private tokenPath(tokenRef: string): string {
    return path.join(this.tokensDir, `${sanitizeTokenRef(tokenRef)}.dpapi`);
  }

  async putToken(tokenRef: string, plaintext: string): Promise<void> {
    fs.mkdirSync(this.tokensDir, { recursive: true });
    const filePath = this.tokenPath(tokenRef);
    const b64Plain = Buffer.from(plaintext, 'utf8').toString('base64');
    const script = [
      'Add-Type -AssemblyName System.Security;',
      `$plain = [System.Convert]::FromBase64String($env:AUTOCLIP_SECRET_B64);`,
      `$enc = [System.Security.Cryptography.ProtectedData]::Protect($plain, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);`,
      `[System.IO.File]::WriteAllBytes($env:AUTOCLIP_SECRET_PATH, $enc);`,
    ].join(' ');
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, AUTOCLIP_SECRET_B64: b64Plain, AUTOCLIP_SECRET_PATH: filePath },
    });
  }

  async getToken(tokenRef: string): Promise<string | null> {
    const filePath = this.tokenPath(tokenRef);
    if (!fs.existsSync(filePath)) return null;
    const script = [
      'Add-Type -AssemblyName System.Security;',
      `$enc = [System.IO.File]::ReadAllBytes($env:AUTOCLIP_SECRET_PATH);`,
      `$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);`,
      `[System.Console]::Write([System.Convert]::ToBase64String($plain));`,
    ].join(' ');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { env: { ...process.env, AUTOCLIP_SECRET_PATH: filePath } },
    );
    return Buffer.from(stdout.trim(), 'base64').toString('utf8');
  }

  async deleteToken(tokenRef: string): Promise<void> {
    const filePath = this.tokenPath(tokenRef);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
}

export class InMemorySecretStore implements SecretStore {
  private readonly tokens = new Map<string, string>();

  async putToken(tokenRef: string, plaintext: string): Promise<void> {
    this.tokens.set(sanitizeTokenRef(tokenRef), plaintext);
  }

  async getToken(tokenRef: string): Promise<string | null> {
    return this.tokens.get(sanitizeTokenRef(tokenRef)) ?? null;
  }

  async deleteToken(tokenRef: string): Promise<void> {
    this.tokens.delete(sanitizeTokenRef(tokenRef));
  }
}
