// Quando mostrar a aba "Novidades": depois de uma atualização, uma vez por versão.
import type { Release } from '../data/changelog';

/** Compara versões "1.10.2" × "1.9.0" número a número. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/**
 * Versões com novidades ainda não vistas, da mais nova para a mais antiga.
 * - lastSeen: última versão cuja aba já foi mostrada (null = nunca registrada).
 * - Sem registro (quem atualiza a partir de uma versão anterior a esta função), mostra só a mais recente.
 */
export function pendingReleases(changelog: Release[], lastSeen: string | null, current: string): Release[] {
  if (!current) return [];
  const upToCurrent = changelog.filter((r) => compareVersions(r.version, current) <= 0);
  if (!lastSeen) return upToCurrent.slice(0, 1);
  return upToCurrent.filter((r) => compareVersions(r.version, lastSeen) > 0);
}
