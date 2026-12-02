import { execSQL, querySQL } from '../db/db';

/*
 * Senha de acesso.
 * Formato atual: "pbkdf2$<iterações>$<salt hex>$<hash hex>" (PBKDF2-SHA256, salt aleatório).
 * Formato antigo: SHA-256 com salt fixo. Ainda é aceito e é convertido no primeiro login.
 */

const LEGACY_SALT = 'psychology-dashboard-salt';
const ITERATIONS = 310_000;
const PREFIX = 'pbkdf2';

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  Array.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');

const fromHex = (hex: string) => new Uint8Array((hex.match(/.{2}/g) || []).map(h => parseInt(h, 16)));

const pbkdf2 = async (password: string, salt: Uint8Array, iterations: number) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return toHex(bits);
};

const legacyHash = async (password: string) => {
  const data = new TextEncoder().encode(password + LEGACY_SALT);
  return toHex(await crypto.subtle.digest('SHA-256', data));
};

/** Comparação em tempo constante (evita medir o tempo da resposta). */
const sameHash = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/** Gera o registro da senha no formato atual. */
export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${PREFIX}$${ITERATIONS}$${toHex(salt)}$${await pbkdf2(password, salt, ITERATIONS)}`;
}

/** Confere a senha. `needsUpgrade` indica um registro no formato antigo. */
export async function verifyPassword(password: string, stored: string | null): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  if (!stored) return { ok: false, needsUpgrade: false };
  if (stored.startsWith(`${PREFIX}$`)) {
    const [, iter, saltHex, hashHex] = stored.split('$');
    const ok = sameHash(await pbkdf2(password, fromHex(saltHex), Number(iter)), hashHex);
    return { ok, needsUpgrade: ok && Number(iter) < ITERATIONS };
  }
  const ok = sameHash(await legacyHash(password), stored);
  return { ok, needsUpgrade: ok };
}

export const getStoredPassword = () => localStorage.getItem('app_password');

export const setStoredPassword = (hashedPassword: string) => {
  localStorage.setItem('app_password', hashedPassword);
};

/** Senha guardada no banco (fonte principal; o localStorage é só cópia). */
export const getDBPassword = async (): Promise<string | null> => {
  try {
    const rows = await querySQL<{ value: string }>("SELECT value FROM config WHERE key = 'app_password'");
    return rows[0]?.value || null;
  } catch {
    return null;
  }
};

export const saveDBPassword = async (hashedPassword: string) => {
  try {
    await execSQL("INSERT OR REPLACE INTO config (key, value) VALUES ('app_password', ?)", [hashedPassword]);
  } catch (e) {
    console.error('Erro ao salvar senha no DB:', e);
  }
};

export const isAuthenticated = () => sessionStorage.getItem('is_authenticated') === 'true';

export const setAuthenticated = (status: boolean) => {
  sessionStorage.setItem('is_authenticated', status.toString());
};
