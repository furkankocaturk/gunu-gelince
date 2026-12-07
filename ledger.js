export const periods = { weekly: 'Haftalık', monthly: 'Aylık', quarterly: '3 ayda bir', yearly: 'Yıllık', once: 'Tek sefer' };
export const categories = ['Eğlence', 'Yazılım', 'Fatura', 'Sağlık', 'Eğitim', 'Diğer'];
export const kinds = { payment: 'Ödeme', subscription: 'Abonelik', card: 'Kredi kartı' };
export const kindOf = item => item.kind ?? (item.period === 'once' ? 'payment' : 'subscription');
const minimum = '2000-01-01';
const maximum = '2100-12-31';
const dayMs = 86400000;
const empty = () => ({ items: [], paid: [] });
export const blankLedger = empty;

export function dateKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}
export function parseDate(key) {
  return new Date(key + 'T12:00:00');
}
const utc = key => Date.parse(key + 'T00:00:00Z');
export const daysBetween = (start, end) => Math.round((utc(end) - utc(start)) / dayMs);
export const moveDays = (key, days) => new Date(utc(key) + days * dayMs).toISOString().slice(0, 10);

export function moveMonths(key, count) {
  const [year, month, day] = key.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + count + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + count, Math.min(last, day))).toISOString().slice(0, 10);
}

export function datesFor(item, from, to) {
  if (item.start > to || from > to) return [];
  if (item.period === 'once') return item.start >= from ? [item.start] : [];
  const step = { monthly: 1, quarterly: 3, yearly: 12 }[item.period];
  const monthlyIndex = key => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
  let index = step ? Math.floor((monthlyIndex(from) - monthlyIndex(item.start)) / step) : Math.floor(daysBetween(item.start, from) / 7);
  index = Math.max(0, index);
  const at = n => step ? moveMonths(item.start, n * step) : moveDays(item.start, n * 7);
  const result = [];
  for (let date = at(index); date <= to; date = at(++index)) {
    if (date >= from) result.push(date);
  }
  return result;
}

export function entries(ledger, from, to) {
  const paidKeys = new Set(ledger.paid.map(record => record.itemId + ':' + record.due));
  const result = ledger.paid.filter(record => record.due >= from && record.due <= to).map(record => ({ ...record, status: 'paid' }));
  for (const item of ledger.items) {
    if (!item.active) continue;
    if (kindOf(item) === 'card' && item.statement) {
      for (const due of datesFor({ start: item.statement, period: 'monthly' }, from, to)) {
        result.push({ ...item, amount: 0, due, itemId: item.id, status: 'statement' });
      }
    }
    for (const due of datesFor(item, from, to)) {
      if (!paidKeys.has(item.id + ':' + due)) result.push({ ...item, due, itemId: item.id, status: 'open' });
    }
  }
  return result.sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name, 'tr'));
}

export function plannedRenewals(ledger, from, to) {
  const subscriptions = ledger.items.filter(item => kindOf(item) === 'subscription');
  return entries({ items: subscriptions, paid: ledger.paid }, from, to).filter(row => row.status === 'open');
}

export function reminderRules(ledger, from) {
  const rules = ledger.items.filter(item => item.active && item.reminder !== false).flatMap(item => {
    const kind = kindOf(item);
    const rules = [{ id: item.id, title: item.name, start: item.start, period: item.period, kind }];
    if (kind === 'card' && item.statement) {
      rules.push({ id: item.id + ':statement', title: item.name, start: item.statement, period: 'monthly', kind: 'statement' });
    }
    return rules;
  });
  const ids = new Set(rules.map(rule => rule.id));
  return { rules, paid: ledger.paid.filter(row => row.due >= from && ids.has(row.itemId)).map(row => row.itemId + '@' + row.due) };
}

function validDate(key) {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= minimum && key <= maximum &&
    Number.isFinite(utc(key)) && new Date(utc(key)).toISOString().slice(0, 10) === key;
}
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const validBasic = value => value && typeof value.name === 'string' && value.name.trim() && value.name.length <= 70 &&
  Number.isInteger(value.amount) && value.amount >= 0 && value.amount <= 100000000 && categories.includes(value.category);

export function readBackup(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.items) || !Array.isArray(value.paid)) {
    throw new Error('Günü Gelince yedeği seçin.');
  }
  const ids = new Set();
  const paid = new Set();
  if (value.items.length > 500 || value.paid.length > 100000) throw new Error('Yedek çok büyük.');
  for (const item of value.items) {
    if (!validBasic(item) || !validId(item.id) || ids.has(item.id) || !validDate(item.start) ||
      !Object.hasOwn(periods, item.period) || typeof item.active !== 'boolean' ||
      typeof item.note !== 'string' || item.note.length > 280 ||
      (item.kind !== undefined && !Object.hasOwn(kinds, item.kind)) ||
      (item.reminder !== undefined && typeof item.reminder !== 'boolean') ||
      (item.noAmount !== undefined && typeof item.noAmount !== 'boolean') ||
      (item.statement !== undefined && item.statement !== '' && (item.kind !== 'card' || !validDate(item.statement))) ||
      (item.kind === 'card' && item.period !== 'monthly')) throw new Error('Yedekte geçersiz bir kayıt var.');
    ids.add(item.id);
  }
  for (const record of value.paid) {
    if (!validBasic(record) || !validId(record.itemId) || !validDate(record.due) || !validDate(record.paidOn) ||
      (record.noAmount !== undefined && typeof record.noAmount !== 'boolean')) {
      throw new Error('Yedekte geçersiz bir ödeme var.');
    }
    const key = record.itemId + ':' + record.due;
    if (paid.has(key)) throw new Error('Yedekte yinelenen bir ödeme var.');
    paid.add(key);
  }
  return { items: value.items, paid: value.paid };
}

export function demoLedger(today) {
  const fixtures = [
    ['Netflix', 24999, 'Eğlence', 'monthly', 1],
    ['Spotify', 9999, 'Eğlence', 'monthly', 3],
    ['Ev interneti', 48990, 'Fatura', 'monthly', 6],
    ['Notion', 22000, 'Yazılım', 'monthly', 9],
    ['Alan adı', 59900, 'Yazılım', 'yearly', 14],
    ['Spor salonu', 65000, 'Sağlık', 'monthly', 18],
    ['iCloud+', 3999, 'Yazılım', 'monthly', -4]
  ];
  const items = fixtures.map(([name, amount, category, period, offset], i) => ({
    id: 'ornek-' + i, name, amount, category, period, start: moveDays(today, offset), active: true, note: ''
  }));
  const last = items.at(-1);
  return { items, paid: [{ itemId: last.id, name: last.name, amount: last.amount, category: last.category, due: last.start, paidOn: last.start }] };
}

export const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const icsDate = key => key.replaceAll('-', '');
const icsText = text => text.replaceAll('\\', '\\\\').replaceAll('\r', '').replaceAll('\n', '\\n').replaceAll(',', '\\,').replaceAll(';', '\\;');

function foldLine(line) {
  const encoder = new TextEncoder();
  let column = 0;
  let result = '';
  for (const symbol of line) {
    const size = encoder.encode(symbol).length;
    if (column + size > 75) {
      result += '\r\n ';
      column = 1;
    }
    result += symbol;
    column += size;
  }
  return result;
}

export function calendarFile(records, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Günü Gelince//Odeme Takvimi//TR', 'CALSCALE:GREGORIAN'];
  for (const row of records) {
    const statement = row.status === 'statement';
    const id = statement ? row.itemId + '-kesim' : row.itemId;
    const caption = statement ? 'Hesap kesimi' : row.noAmount ? 'Son ödeme' : money.format(row.amount / 100);
    lines.push('BEGIN:VEVENT', 'UID:' + id + '-' + row.due + '@vade-defteri', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + icsDate(row.due), 'DTEND;VALUE=DATE:' + icsDate(moveDays(row.due, 1)),
      'SUMMARY:' + icsText(row.name + ' · ' + caption), 'BEGIN:VALARM',
      'TRIGGER:-P1D', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(row.name + ' ödeme hatırlatması'), 'END:VALARM', 'END:VEVENT');
  }
  return lines.concat('END:VCALENDAR', '').map(foldLine).join('\r\n');
}
