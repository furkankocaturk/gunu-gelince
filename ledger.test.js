import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarFile, datesFor, daysBetween, demoLedger, entries, moveDays, plannedRenewals, readBackup, reminderRules } from './ledger.js';

const item = { id: 'a', name: 'Ev interneti', amount: 24990, category: 'Fatura', start: '2028-01-31', period: 'monthly', active: true, note: '' };

test('Aylık ödeme kısa aya sığar ve sonraki ay ilk gününe döner', () => {
  assert.deepEqual(datesFor(item, '2028-02-01', '2028-04-30'), ['2028-02-29', '2028-03-31', '2028-04-30']);
  assert.deepEqual(datesFor({ ...item, start: '2027-01-31' }, '2027-02-01', '2027-03-31'), ['2027-02-28', '2027-03-31']);
});

test('Yıllık, üç aylık, haftalık ve tek ödemeler doğru günlere gelir', () => {
  assert.deepEqual(datesFor({ ...item, start: '2028-02-29', period: 'yearly' }, '2029-01-01', '2029-12-31'), ['2029-02-28']);
  assert.deepEqual(datesFor({ ...item, period: 'quarterly' }, '2028-02-01', '2028-07-31'), ['2028-04-30', '2028-07-31']);
  assert.deepEqual(datesFor({ ...item, period: 'weekly' }, '2028-02-04', '2028-02-18'), ['2028-02-07', '2028-02-14']);
  assert.deepEqual(datesFor({ ...item, period: 'once' }, '2028-01-01', '2028-07-31'), ['2028-01-31']);
});

test('Gün farkı ay geçişinde de takvim günü olarak hesaplanır', () => {
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(moveDays('2028-02-28', 2), '2028-03-01');
});

test('Ödeme geçmişi tutarı korur ve aynı vade ikinci kez sayılmaz', () => {
  const paid = [{ itemId: 'a', due: '2028-02-29', paidOn: '2028-02-28', name: item.name, amount: 23000, category: item.category }];
  const rows = entries({ items: [item], paid }, '2028-02-01', '2028-03-31');
  assert.deepEqual(rows.map(row => [row.due, row.amount, row.status]), [
    ['2028-02-29', 23000, 'paid'], ['2028-03-31', 24990, 'open']
  ]);
  assert.deepEqual(entries({ items: [{ ...item, active: false }], paid }, '2028-02-01', '2028-03-31'), rows.slice(0, 1));
  assert.deepEqual(entries({ items: [], paid }, '2028-02-01', '2028-03-31'), rows.slice(0, 1));
});

test('Yenilemeler etkin aboneliklerin ödenmemiş vadelerini tarih sırasıyla gösterir', () => {
  const weekly = { ...item, id: 'b', period: 'weekly', start: '2028-02-22' };
  const data = {
    items: [
      item, weekly,
      { ...item, id: 'paused', kind: 'subscription', active: false },
      { ...item, id: 'bill', kind: 'payment' },
      { ...item, id: 'card', kind: 'card' }
    ],
    paid: [{ itemId: item.id, due: '2028-02-29' }]
  };
  const rows = plannedRenewals(data, '2028-02-29', '2028-03-07');
  assert.deepEqual(rows.map(row => [row.itemId, row.due, row.amount]), [
    ['b', '2028-02-29', 24990], ['b', '2028-03-07', 24990]
  ]);
});

test('Yedek korumalı alanları, tarihleri ve tekrarlanan kayıtları doğrular', () => {
  const example = demoLedger('2026-12-06');
  assert.deepEqual(readBackup({ version: 1, ...example }), example);
  for (const value of [
    { version: 2, ...example },
    { version: 1, items: [{ ...item, start: '2027-02-29' }], paid: [] },
    { version: 1, items: [{ ...item, period: 'constructor' }], paid: [] },
    { version: 1, items: [item, item], paid: [] },
    { version: 1, items: example.items, paid: [...example.paid, ...example.paid] }
  ]) assert.throws(() => readBackup(value));
});

test('Kartın kesim tarihi tutarları etkilemez ve iki tarihi de ayrı hatırlatır', () => {
  const card = { ...item, kind: 'card', name: 'Örnek Kart', statement: '2028-01-20', start: '2028-01-31', amount: 0, noAmount: true };
  const paid = [{ itemId: card.id, due: '2028-02-29', paidOn: '2028-02-25', name: card.name, amount: 0, category: card.category, noAmount: true }];
  const data = readBackup({ version: 1, items: [card], paid });
  assert.deepEqual(entries(data, '2028-02-01', '2028-02-29').map(row => [row.status, row.due, row.amount]), [
    ['statement', '2028-02-20', 0], ['paid', '2028-02-29', 0]
  ]);
  const schedule = reminderRules(data, '2028-02-01');
  assert.deepEqual(schedule.rules.map(rule => [rule.id, rule.start]), [['a', '2028-01-31'], ['a:statement', '2028-01-20']]);
  assert.deepEqual(schedule.paid, ['a@2028-02-29']);
  assert.deepEqual(reminderRules({ ...data, items: [{ ...card, reminder: false }] }, '2028-02-01'), { rules: [], paid: [] });
  assert.match(calendarFile(entries(data, '2028-02-01', '2028-02-20')), /UID:a-kesim-2028-02-20/);
});

test('Eski defter yeni sürümde dönüştürülmeden okunur ve önceki tekrar sıklığı korunur', () => {
  const data = readBackup({ version: 1, items: [item], paid: [] });
  assert.deepEqual(data.items[0], item);
  assert.equal(reminderRules(data, '2028-01-01').rules[0].period, 'monthly');
  assert.throws(() => readBackup({ version: 1, items: [{ ...item, kind: 'card', statement: '2028-02-30' }], paid: [] }));
});

test('Takvim dosyası tüm gün vadesi, güvenli metin ve bir gün önce uyarı içerir', () => {
  const file = calendarFile([{ itemId: 'a', name: 'Ödeme, özel;\\test\nYeni satır', amount: 110, due: '2028-02-29' }], new Date('2028-01-01T00:00:00Z'));
  assert.match(file, /DTSTART;VALUE=DATE:20280229\r\nDTEND;VALUE=DATE:20280301/);
  assert.match(file, /DTSTAMP:20280101T000000Z/);
  assert.ok(file.includes('Ödeme\\, özel\\;\\\\test\\nYeni satır'));
  assert.match(file, /TRIGGER:-P1D/);
  assert.ok(file.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
});
