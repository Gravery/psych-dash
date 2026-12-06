import { describe, it, expect } from 'vitest';
import { normalizePhone, describeDay, buildMessage, whatsappUrl, spokenTime, DEFAULT_TEMPLATE } from '../utils/whatsapp';

// Segunda-feira, 7/12/2026, 10h (horário local).
const now = new Date(2026, 11, 7, 10, 0);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

describe('normalizePhone', () => {
  it('aceita os formatos comuns do cadastro', () => {
    expect(normalizePhone('(11) 98888-7777')).toBe('5511988887777');
    expect(normalizePhone('11988887777')).toBe('5511988887777');
    expect(normalizePhone('+55 11 98888-7777')).toBe('5511988887777');
    expect(normalizePhone('011 98888 7777')).toBe('5511988887777');
    expect(normalizePhone('0055 11 98888 7777')).toBe('5511988887777');
    expect(normalizePhone('(21) 3333-4444')).toBe('552133334444');
  });

  it('aceita número de outro país quando vem com +', () => {
    expect(normalizePhone('+351 912 345 678')).toBe('351912345678');
  });

  it('recusa vazio ou incompleto', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone('98888-7777')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
  });
});

describe('describeDay', () => {
  it('hoje, amanhã e outros dias', () => {
    expect(describeDay(at(7, 15), now)).toBe('hoje');
    expect(describeDay(at(8, 9), now)).toBe('amanhã (terça, 8/12)');
    expect(describeDay(at(11, 9), now)).toBe('na sexta, 11/12');
    expect(describeDay(at(12, 9), now)).toBe('no sábado, 12/12');
  });
});

describe('buildMessage', () => {
  it('preenche nome, dia e hora', () => {
    const msg = buildMessage('Oi, {nome}! Sessão {dia} às {hora}.', { patient_name: 'Ana Souza', start_time: at(8, 14, 30).toISOString() }, now);
    expect(msg).toBe('Oi, Ana! Sessão amanhã (terça, 8/12) às 14h30.');
  });

  it('usa o texto padrão quando o modelo está vazio', () => {
    const msg = buildMessage('   ', { patient_name: 'Bruno', start_time: at(8, 9).toISOString() }, now);
    expect(msg).toBe(DEFAULT_TEMPLATE.replace('{nome}', 'Bruno').replace('{dia}', 'amanhã (terça, 8/12)').replace('{hora}', '9h'));
  });

  it('aceita campos em maiúsculas e deixa os desconhecidos como estão', () => {
    const msg = buildMessage('{NOME} {outro}', { patient_name: 'Carla Lima', start_time: at(8, 9).toISOString() }, now);
    expect(msg).toBe('Carla {outro}');
  });

  it('hora redonda sem minutos', () => {
    expect(spokenTime(at(8, 9))).toBe('9h');
    expect(spokenTime(at(8, 18, 5))).toBe('18h05');
  });
});

describe('whatsappUrl', () => {
  it('monta o link do navegador e do aplicativo com o texto codificado', () => {
    expect(whatsappUrl('5511988887777', 'Olá & até!')).toBe('https://wa.me/5511988887777?text=Ol%C3%A1%20%26%20at%C3%A9!');
    expect(whatsappUrl('5511988887777', 'oi', 'app')).toBe('whatsapp://send?phone=5511988887777&text=oi');
  });
});
