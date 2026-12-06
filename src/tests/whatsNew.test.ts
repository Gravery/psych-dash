import { describe, it, expect } from 'vitest';
import { compareVersions, pendingReleases } from '../utils/whatsNew';
import { CHANGELOG, type Release } from '../data/changelog';

const rel = (version: string): Release => ({ version, when: '', title: version, items: [] });
const log = [rel('1.6.0'), rel('1.5.2'), rel('1.5.0')];
const versions = (list: Release[]) => list.map((r) => r.version);

describe('compareVersions', () => {
  it('compara número a número', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.5.2', '1.6.0')).toBe(-1);
    expect(compareVersions('v1.6.0', '1.6')).toBe(0);
  });
});

describe('pendingReleases', () => {
  it('depois de atualizar, mostra as versões ainda não vistas', () => {
    expect(versions(pendingReleases(log, '1.5.0', '1.6.0'))).toEqual(['1.6.0', '1.5.2']);
    expect(versions(pendingReleases(log, '1.5.2', '1.6.0'))).toEqual(['1.6.0']);
  });

  it('nada a mostrar quando a versão já foi vista', () => {
    expect(pendingReleases(log, '1.6.0', '1.6.0')).toEqual([]);
  });

  it('sem registro anterior, mostra só a mais recente até a versão instalada', () => {
    expect(versions(pendingReleases(log, null, '1.6.0'))).toEqual(['1.6.0']);
    expect(versions(pendingReleases(log, null, '1.5.2'))).toEqual(['1.5.2']);
  });

  it('versão sem novidades cadastradas (ex.: correção 1.6.1) não abre a aba', () => {
    expect(pendingReleases(log, '1.6.0', '1.6.1')).toEqual([]);
  });

  it('o changelog está da mais nova para a mais antiga e sem versões repetidas', () => {
    const v = versions(CHANGELOG);
    expect(new Set(v).size).toBe(v.length);
    for (let i = 1; i < v.length; i++) expect(compareVersions(v[i - 1], v[i])).toBe(1);
  });
});
