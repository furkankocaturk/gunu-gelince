import { blankLedger, calendarFile, categories, dateKey, daysBetween, demoLedger, entries, kindOf, kinds, money, moveDays, moveMonths, parseDate, periods, plannedRenewals, readBackup, reminderRules } from './ledger.js';

const $ = selector => document.querySelector(selector);
const androidFiles = globalThis.VadeAndroid;
if (androidFiles) $('.footer span:last-child').textContent = 'Kayıtlar bu cihazda saklanır.';
const storageKey = 'vade-defteri/1';
const prefKey = 'vade-defteri/defter';
let today = dateKey();
const monthOf = key => key.slice(0, 7) + '-01';
let currentMonth = monthOf(today);
const fullDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
const monthDate = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' });
const shortMonth = new Intl.DateTimeFormat('tr-TR', { month: 'short' });
const price = cents => money.format(cents / 100);
const safe = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const sum = rows => rows.reduce((total, row) => total + (row.noAmount ? 0 : row.amount), 0);
const rowPrice = row => row.noAmount ? 'Tutar belirsiz' : price(row.amount);
const reminderTime = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const reminders = androidFiles?.updateReminders ? androidFiles : null;
let postponed = {};
let notificationEnabled = false;
let pendingSnooze;
const option = (value, label = value, selected) => `<option value="${safe(value)}"${selected === value ? ' selected' : ''}>${safe(label)}</option>`;
const addButton = '<button class="button" data-action="add"><span class="plus" aria-hidden="true">+</span> Yeni kayıt</button>';

let personal = blankLedger();
let example = demoLedger(today);
let isDemo = !reminders;
let storageWarning = '';
let selectedMonth = currentMonth;
let selectedDay = '';
let paymentFilter = 'all';
let historyQuery = '';
let itemQuery = '';
let categoryFilter = '';
let activityFilter = '';
let editingId;
let confirmAction;
let noticeTimer;

try {
  const saved = localStorage.getItem(storageKey);
  if (saved) personal = readBackup(JSON.parse(saved));
  const mode = localStorage.getItem(prefKey);
  if (mode) isDemo = mode === 'demo';
} catch {
  storageWarning = 'Tarayıcı kaydı okunamadı. Verilerine erişmek için yedeğini yükleyebilirsin.';
}

const ledger = () => isDemo ? example : personal;
const route = () => ['abonelik-takibi', 'abonelikler', 'gecmis'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'takvim';

function notify(message, undo) {
  clearTimeout(noticeTimer);
  const notice = $('#notice');
  notice.textContent = message;
  if (undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link-button';
    button.textContent = 'Geri al';
    button.addEventListener('click', undo, { once: true });
    notice.append(button);
  }
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, undo ? 10000 : 4500);
}

function refreshReminders() {
  if (!reminders) return;
  notificationEnabled = reminders.remindersEnabled();
  postponed = JSON.parse(reminders.postponedReminders());
}

function syncReminders() {
  if (!reminders || storageWarning) return;
  reminders.updateReminders(JSON.stringify(reminderRules(personal, moveDays(today, -2))));
  refreshReminders();
}

function commit(next) {
  if (isDemo) {
    example = next;
  } else {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ version: 1, ...next }));
      storageWarning = '';
    } catch {
      notify('Kayıt yazılamadı. Tarayıcının depolama ayarını kontrol et.');
      return false;
    }
    personal = next;
    syncReminders();
  }
  render();
  return true;
}

function setMode(demo) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = '';
  try {
    localStorage.setItem(prefKey, demo ? 'demo' : 'personal');
  } catch {
    storageWarning = 'Tarayıcı depolaması kapalı. Kayıtlar kaydedilemeyebilir.';
  }
  isDemo = demo;
  paymentFilter = 'all';
  selectedDay = '';
  render();
  $('#mode button').focus();
}

function pageHead(title, description, action = '') {
  return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div>${action}</div>`;
}

function dateStamp(key) {
  return `<time class="date-stamp" datetime="${key}" aria-label="${fullDate.format(parseDate(key))}"><b>${Number(key.slice(-2))}</b><span>${shortMonth.format(parseDate(key))}</span></time>`;
}

function rowStatus(due) {
  const days = daysBetween(today, due);
  if (days < 0) return '<span class="late">Gecikti</span>';
  if (days === 0) return 'Bugün';
  if (days === 1) return 'Yarın';
  if (days <= 7) return days + ' gün kaldı';
  return '';
}

function empty(text) {
  return `<p class="empty">${text}</p>`;
}

function paymentRows(rows, history = false) {
  if (!rows.length) return empty(history ? 'Bu aramaya uyan ödeme yok.' : 'Bu görünümde ödeme yok.');
  return `<ul class="rows">${rows.map(row => {
    const paid = row.status === 'paid';
    const statement = row.status === 'statement';
    const label = safe(row.name);
    const type = statement ? 'Hesap kesimi' : kindOf(row) === 'card' ? 'Kart son ödeme' : row.category;
    const reminderId = row.itemId + (statement ? ':statement' : '');
    const snoozed = postponed[reminderId + '@' + row.due];
    const canSnooze = reminders && !isDemo && !paid && row.reminder !== false && row.due <= today;
    const meta = [type, paid ? `<span class="paid">Ödendi${history ? ' · ' + fullDate.format(parseDate(row.paidOn)) : ''}</span>` : statement ? '' : periods[row.period],
      paid || statement ? '' : rowStatus(row.due), snoozed > Date.now() ? 'Hatırlatma ' + reminderTime.format(snoozed) : ''].filter(Boolean).join(' · ');
    const name = paid ? `<strong class="row-title">${label}</strong>` : `<button class="row-title row-title-button" data-action="edit" data-id="${row.itemId}">${label}</button>`;
    return `<li class="row">${dateStamp(row.due)}<div class="row-main">${name}<span class="row-meta">${meta}</span></div>
      <div class="row-tail"><span class="row-price${statement ? ' statement-label' : ''}">${statement ? 'Kesim' : rowPrice(row)}</span>
      <div class="row-buttons">${statement ? '' : `<button class="row-action" data-action="${paid ? 'unpay' : 'pay'}" data-id="${row.itemId}" data-date="${row.due}" aria-label="${label}, ${fullDate.format(parseDate(row.due))}, ${paid ? 'ödeme kaydını geri al' : 'ödendi olarak işaretle'}">${paid ? 'Geri al' : 'Ödendi işaretle'}</button>`}
      ${canSnooze ? `<button class="row-action" data-action="snooze" data-id="${row.itemId}" data-date="${row.due}" data-reminder="${reminderId}" aria-label="${label}, hatırlatmayı ertele">Ertele</button>` : ''}</div></div></li>`;
  }).join('')}</ul>`;
}

function calendar(rows) {
  const start = parseDate(selectedMonth);
  const left = (start.getDay() + 6) % 7;
  const monthNumber = start.getMonth();
  const length = new Date(start.getFullYear(), monthNumber + 1, 0).getDate();
  const count = Math.ceil((left + length) / 7) * 7;
  const byDay = new Map();
  for (const row of rows) {
    const tally = byDay.get(row.due) || { open: 0, paid: 0, statement: 0 };
    tally[row.status]++;
    byDay.set(row.due, tally);
  }

  const tabDate = selectedDay || (selectedMonth === currentMonth ? today : selectedMonth);
  const cells = Array.from({ length: count }, (_, index) => {
    const number = index - left + 1;
    if (number < 1 || number > length) return '<span class="blank-day" aria-hidden="true"></span>';
    const date = selectedMonth.slice(0, 8) + String(number).padStart(2, '0');
    const { open, paid, statement } = byDay.get(date) || { open: 0, paid: 0, statement: 0 };
    const summary = [open ? open + ' bekleyen' : '', paid ? paid + ' ödenen' : '', statement ? statement + ' hesap kesimi' : ''].filter(Boolean).join(', ') || 'ödeme yok';
    return `<button class="day" data-action="date" data-date="${date}" tabindex="${date === tabDate ? 0 : -1}" aria-label="${fullDate.format(parseDate(date))}, ${summary}" aria-pressed="${selectedDay === date}"${date === today ? ' aria-current="date"' : ''}>${number}
      <span class="dots" aria-hidden="true">${open ? '<i class="dot"></i>' : ''}${paid ? '<i class="dot green"></i>' : ''}${statement ? '<i class="dot blue"></i>' : ''}</span></button>`;
  }).join('');
  return `<section class="calendar-panel" aria-labelledby="calendar-title">
    <div class="section-head"><h2 id="calendar-title">Ay takvimi</h2></div>
    <div class="calendar">
      <div class="calendar-heading"><strong>${monthDate.format(start)}</strong><div class="calendar-controls">
        <button class="arrow today" data-action="today">Bugün</button>
        <button class="arrow" data-action="previous" aria-label="Önceki ay"${selectedMonth <= '2000-01-01' ? ' disabled' : ''}>‹</button>
        <button class="arrow" data-action="next" aria-label="Sonraki ay"${selectedMonth >= '2100-12-01' ? ' disabled' : ''}>›</button>
      </div></div>
      <div class="weekdays" aria-hidden="true">${['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'].map(day => '<span>' + day + '</span>').join('')}</div>
      <div class="days" role="group" aria-label="${monthDate.format(start)} günleri">${cells}</div>
      <div class="legend"><span><i class="dot"></i> Bekleyen</span><span><i class="dot green"></i> Ödendi</span>${rows.some(row => row.status === 'statement') ? '<span><i class="dot blue"></i> Hesap kesimi</span>' : ''}</div>
    </div>
  </section>`;
}

function overview() {
  const all = entries(ledger(), selectedMonth, moveDays(moveMonths(selectedMonth, 1), -1));
  const paid = all.filter(row => row.status === 'paid');
  const hasStatements = all.some(row => row.status === 'statement');
  const due = all.filter(row => row.status === 'open');
  const filter = paymentFilter === 'statement' && !hasStatements ? 'all' : paymentFilter;
  const visible = all.filter(row => (!selectedDay || row.due === selectedDay) && (filter === 'all' || row.status === filter));
  return `${pageHead('Ödeme takvimi', 'Ödeme, abonelik ve kart tarihlerini takip et.', addButton)}
    <dl class="amounts">
      <div><dt>Ayın toplamı</dt><dd>${price(sum(all))}</dd></div>
      <div><dt>Bekleyen</dt><dd>${price(sum(due))}</dd></div>
      <div><dt>Ödendi</dt><dd>${price(sum(paid))}</dd></div>
    </dl>
    <div class="ledger-grid">
      <section aria-labelledby="payments-title">
        <div class="section-head"><h2 id="payments-title">Ödemeler</h2><span class="muted">${visible.length} kayıt</span></div>
        <div class="filters">${Object.entries({ all: 'Tümü', open: 'Bekleyen', paid: 'Ödendi', ...(hasStatements ? { statement: 'Hesap kesimi' } : {}) }).map(([id, label]) =>
          `<button class="filter" aria-pressed="${filter === id}" data-action="filter" data-id="${id}">${label}</button>`).join('')}</div>
        ${selectedDay ? `<div class="selection"><strong>${fullDate.format(parseDate(selectedDay))}</strong><button class="link-button" data-action="clear-day">Tüm ayı göster</button></div>` : ''}
        ${paymentRows(visible)}
      </section>
      ${calendar(all)}
    </div>`;
}

function managementRows() {
  const data = ledger();
  const query = itemQuery.trim().toLocaleLowerCase('tr');
  const subscriptionsOnly = route() === 'abonelik-takibi';
  const source = subscriptionsOnly ? data.items.filter(item => kindOf(item) === 'subscription') : data.items;
  const items = source.filter(item => item.name.toLocaleLowerCase('tr').includes(query) &&
    (!categoryFilter || item.category === categoryFilter) &&
    (!activityFilter || item.active === (activityFilter === 'active')))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'tr'));
  if (!source.length) return empty(subscriptionsOnly ? 'Henüz abonelik yok. İlk aboneliğini ekle.' : 'Henüz kayıt yok. Ödeme, abonelik veya kredi kartı ekle.');
  if (!items.length) return empty('Filtrelere uyan kayıt yok.');
  const scheduled = new Map();
  for (const row of entries(data, today, moveMonths(today, 12))) {
    if (row.status === 'open' && !scheduled.has(row.itemId)) scheduled.set(row.itemId, row.due);
  }
  return `<ul class="rows">${items.map(item => {
    const label = safe(item.name);
    const mark = Math.max(0, categories.indexOf(item.category)) % 5;
    const next = scheduled.get(item.id);
    const status = item.active ? (next ? 'Sonraki vade ' + fullDate.format(parseDate(next)) : 'Gelecek vade yok') : 'Duraklatıldı';
    return `<li class="row"><span class="service-mark mark-${mark}" aria-hidden="true">${safe([...item.name][0].toLocaleUpperCase('tr'))}</span>
      <div class="row-main"><button class="row-title row-title-button" data-action="edit" data-id="${item.id}">${label}</button>
      <span class="row-meta">${kinds[kindOf(item)]} · ${periods[item.period]} · ${status}</span>
      ${item.note ? '<span class="row-meta">' + safe(item.note) + '</span>' : ''}</div>
      <div class="row-tail"><span class="row-price">${rowPrice(item)}</span><div>
        <button class="row-action" data-action="active" data-id="${item.id}" aria-label="${label}, ${item.active ? 'duraklat' : 'etkinleştir'}">${item.active ? 'Duraklat' : 'Etkinleştir'}</button>
        <button class="row-action" data-action="delete" data-id="${item.id}" aria-label="${label}, kaydı sil">Sil</button>
      </div></div></li>`;
  }).join('')}</ul>`;
}

function management() {
  return `${pageHead('Kayıtlar', 'Ödemelerini, aboneliklerini ve kredi kartlarını yönet.', addButton)}${managementList()}`;
}

function managementList() {
  return `<div class="management">
      <div class="filters-wide">
        <label>Ara<input id="item-search" type="search" placeholder="Ad ile ara" value="${safe(itemQuery)}"></label>
        <label>Kategori<select id="category-filter">${option('', 'Tüm kategoriler', categoryFilter)}${categories.map(value => option(value, value, categoryFilter)).join('')}</select></label>
        <label>Durum<select id="activity-filter">${option('', 'Tümü', activityFilter)}${option('active', 'Etkin', activityFilter)}${option('paused', 'Duraklatılmış', activityFilter)}</select></label>
      </div>
      <div id="list-content">${managementRows()}</div>
    </div>`;
}

function subscriptionOverview() {
  const data = ledger();
  const active = data.items.filter(item => kindOf(item) === 'subscription' && item.active).length;
  const year = plannedRenewals(data, today, moveDays(moveMonths(today, 12), -1));
  const upcoming = year.filter(row => row.due <= moveDays(today, 29));
  const first = upcoming.slice(0, 5);
  const rest = upcoming.slice(5);
  const add = '<button class="button" data-action="add"><span class="plus" aria-hidden="true">+</span> Abonelik ekle</button>';
  return `${pageHead('Abonelikler', 'Yenileme tarihlerini ve bekleyen abonelik ödemelerini takip et.', add)}
    <dl class="amounts">
      <div><dt>30 günde bekleyen</dt><dd>${price(sum(upcoming))}</dd></div>
      <div><dt>12 ayda bekleyen</dt><dd>${price(sum(year))}</dd></div>
      <div><dt>Etkin abonelik</dt><dd>${active}</dd></div>
    </dl>
    <div class="ledger-grid subscription-grid">
      <section aria-labelledby="subscriptions-title">
        <div class="section-head"><h2 id="subscriptions-title">Abonelik listesi</h2></div>
        ${managementList()}
      </section>
      <section aria-labelledby="renewals-title">
        <div class="section-head"><h2 id="renewals-title">Yaklaşan yenilemeler</h2></div>
        ${first.length ? paymentRows(first) : empty('Önümüzdeki 30 gün içinde bekleyen yenileme yok.')}
        ${rest.length ? `<details class="more-renewals"><summary>${rest.length} yenileme daha</summary>${paymentRows(rest)}</details>` : ''}
      </section>
    </div>`;
}

function historyRows() {
  const search = historyQuery.trim().toLocaleLowerCase('tr');
  const records = ledger().paid.filter(row => row.name.toLocaleLowerCase('tr').includes(search))
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.due.localeCompare(a.due))
    .map(row => ({ ...row, status: 'paid' }));
  if (!ledger().paid.length) return empty('Henüz ödeme kaydı yok. Takvimden bir ödemeyi ödendi olarak işaretleyebilirsin.');
  return paymentRows(records, true);
}

function history() {
  return `${pageHead('Ödeme geçmişi', 'Ödendi olarak işaretlediğin kayıtlar.')}
    <div class="filters-wide"><label>Ara<input id="history-search" type="search" placeholder="Ad ile ara" value="${safe(historyQuery)}"></label></div>
    <div id="list-content">${historyRows()}</div>`;
}

function render() {
  const active = document.activeElement;
  const key = active?.closest('#view') && active.dataset.action ? [active.dataset.action, active.dataset.id, active.dataset.date] : null;
  const page = route();
  for (const link of document.querySelectorAll('nav a')) {
    if (link.dataset.route === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#mode').innerHTML = `<div class="mode"><p>${isDemo ? '<strong>Örnek defter</strong> Tutarlar örnektir. Denemeler saklanmaz.' : '<strong>Kişisel defter</strong>'}</p>
    <button class="subtle" data-action="mode">${isDemo ? 'Kendi defterime geç' : 'Örnek defteri gör'}</button></div>
    ${storageWarning ? `<p class="storage-warning" role="alert">${storageWarning}</p>` : ''}
    ${reminders && !isDemo && !notificationEnabled ? '<div class="reminder-banner"><span>Ödeme günü bildirim almak için izin ver.</span><button class="link-button" data-action="notifications">Bildirimleri aç</button></div>' : ''}`;
  const pages = { 'abonelik-takibi': subscriptionOverview, abonelikler: management, gecmis: history, takvim: overview };
  $('#view').innerHTML = pages[page]();
  $('h1').tabIndex = -1;
  if (key) {
    const buttons = [...document.querySelectorAll('#view button[data-action]')];
    const match = buttons.find(button => ['action', 'id', 'date'].every((field, i) => button.dataset[field] === key[i]));
    const swapped = { pay: 'unpay', unpay: 'pay' }[key[0]];
    const replacement = swapped && buttons.find(button => button.dataset.action === swapped &&
      button.dataset.id === key[1] && button.dataset.date === key[2]);
    (match || replacement || (key[0] === 'clear-day' && $('.day[aria-current]')) || $('h1'))?.focus({ preventScroll: true });
  }
}

function configureEditor(kind) {
  const form = $('#edit-form');
  const card = kind === 'card';
  $('#record-name-label').textContent = card ? 'Kart adı' : kind === 'subscription' ? 'Abonelik adı' : 'Ödeme adı';
  form.elements.name.placeholder = card ? 'Örn. Maaş kartı' : kind === 'subscription' ? 'Örn. Spotify' : 'Örn. Ev interneti';
  $('#start-label').textContent = card ? 'Son ödeme tarihi' : kind === 'subscription' ? 'İlk yenileme tarihi' : 'Ödeme tarihi';
  $('#amount-label').textContent = card ? 'Tutar (isteğe bağlı)' : 'Tutar (TL)';
  $('#statement-field').hidden = !card;
  form.elements.statement.disabled = !card;
  $('#period-field').hidden = card;
  form.elements.period.disabled = card;
  $('#category-field').hidden = card;
  form.elements.category.disabled = card;
  form.elements.amount.required = !card;
}

function edit(item) {
  editingId = item?.id;
  const newSubscription = !item && route() === 'abonelik-takibi';
  $('#edit-title').textContent = item ? 'Kaydı düzenle' : newSubscription ? 'Abonelik ekle' : 'Yeni kayıt';
  $('#edit-error').textContent = '';
  const form = $('#edit-form');
  form.elements.name.value = item?.name || '';
  form.elements.amount.value = item && !item.noAmount ? (item.amount / 100).toFixed(2).replace('.', ',') : '';
  form.elements.start.value = item?.start || (route() === 'takvim' && selectedDay) || today;
  form.elements.category.innerHTML = categories.map(value => option(value, value, item?.category || 'Diğer')).join('');
  form.elements.period.innerHTML = Object.entries(periods).map(([value, label]) => option(value, label, item?.period || (newSubscription ? 'monthly' : 'once'))).join('');
  form.elements.kind.value = item ? kindOf(item) : newSubscription ? 'subscription' : 'payment';
  form.elements.statement.value = item?.statement || '';
  form.elements.reminder.checked = item?.reminder !== false;
  form.elements.note.value = item?.note || '';
  $('.record-details').open = Boolean(item?.note);
  $('#reminder-field').hidden = !reminders;
  configureEditor(form.elements.kind.value);
  $('#editor').showModal();
}

function ask(title, description, label, action) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = description;
  $('#confirm-button').textContent = label;
  confirmAction = action;
  $('#confirm').showModal();
}

function togglePaid(id, due, pay) {
  const data = ledger();
  const existing = data.paid.find(row => row.itemId === id && row.due === due);
  const item = data.items.find(row => row.id === id);
  if (pay && (existing || !item)) return;
  if (!pay && !existing) return;
  const origin = isDemo;
  const record = pay ? { itemId: id, name: item.name, amount: item.amount, category: item.category, due, paidOn: today, ...(item.noAmount ? { noAmount: true } : {}) } : existing;
  const without = data.paid.filter(row => row !== existing);
  if (!commit({ ...data, paid: pay ? [...without, record] : without })) return;
  notify(pay ? 'Ödeme kaydedildi.' : 'Ödeme işareti kaldırıldı.', () => {
    if (isDemo !== origin) return;
    const current = ledger();
    const others = current.paid.filter(row => row.itemId !== id || row.due !== due);
    if (commit({ ...current, paid: pay ? others : [...others, record] })) notify('İşlem geri alındı.');
  });
}

function download(filename, content, type) {
  if (androidFiles) {
    androidFiles.saveFile(filename, content);
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function applySnooze(choice) {
  if (!pendingSnooze) return;
  const { id, date } = pendingSnooze;
  const until = reminders.snoozeReminder(id, date, choice);
  $('#snooze').close();
  pendingSnooze = null;
  refreshReminders();
  render();
  notify(until > 0 ? 'Hatırlatma ertelendi. Vade değişmedi.' : 'Bu hatırlatma ertelenemedi.');
}

const actions = {
  notifications: () => reminders?.requestReminderAccess(),
  snooze: (item, button) => {
    if (!item || !reminders) return;
    if (!notificationEnabled) {
      reminders.requestReminderAccess();
      return;
    }
    pendingSnooze = { id: button.dataset.reminder, date: button.dataset.date };
    $('#snooze-name').textContent = item.name + ' · vade ' + fullDate.format(parseDate(button.dataset.date));
    $('#snooze').showModal();
  },
  'snooze-hour': () => applySnooze('hour'),
  'snooze-tomorrow': () => applySnooze('tomorrow'),
  add: () => edit(),
  edit: item => { if (item) edit(item); },
  mode: () => setMode(!isDemo),
  tools: () => {
    $('#tools-error').textContent = '';
    $('#notification-settings').hidden = !reminders;
    $('#tools').showModal();
  },
  close: (_, button) => button.closest('dialog').close(),
  previous: () => switchMonth(moveMonths(selectedMonth, -1)),
  next: () => switchMonth(moveMonths(selectedMonth, 1)),
  today: () => {
    selectedMonth = currentMonth;
    selectedDay = today;
    paymentFilter = 'all';
    render();
  },
  'clear-day': () => { selectedDay = ''; render(); },
  date: (_, button) => {
    selectedDay = selectedDay === button.dataset.date ? '' : button.dataset.date;
    paymentFilter = 'all';
    render();
  },
  filter: (_, button) => { paymentFilter = button.dataset.id; render(); },
  pay: (_, button) => togglePaid(button.dataset.id, button.dataset.date, true),
  unpay: (_, button) => togglePaid(button.dataset.id, button.dataset.date, false),
  active: item => {
    if (!item) return;
    const change = () => {
      const data = ledger();
      if (commit({ ...data, items: data.items.map(row => row.id === item.id ? { ...row, active: !item.active } : row) })) {
        notify(item.active ? 'Kayıt duraklatıldı.' : 'Kayıt etkinleştirildi.');
      }
    };
    if (item.active) change();
    else ask('Kayıt etkinleştirilsin mi?', 'İlk takip tarihinden sonraki ödenmemiş vadeler yeniden takvimde görünür.', 'Etkinleştir', change);
  },
  delete: item => {
    if (!item) return;
    ask('Kayıt silinsin mi?', item.name + ' takvimden kaldırılır. Önceki ödemeler geçmişte kalır.', 'Kaydı sil', () => {
      const data = ledger();
      if (commit({ ...data, items: data.items.filter(row => row.id !== item.id) })) notify('Kayıt silindi.');
    });
  },
  'export-calendar': () => {
    const rows = entries(ledger(), today, moveDays(moveMonths(today, 12), -1)).filter(row => row.status !== 'paid');
    if (!rows.length) {
      $('#tools-error').textContent = 'Önümüzdeki 12 ayda aktarılacak bir vade yok.';
      return;
    }
    $('#tools-error').textContent = '';
    download('gunu-gelince.ics', calendarFile(rows), 'text/calendar;charset=utf-8');
    notify('Takvim dosyası hazır.');
  },
  'export-backup': () => {
    $('#tools-error').textContent = '';
    download('gunu-gelince-' + today + '.json', JSON.stringify({ version: 1, ...ledger() }, null, 2), 'application/json;charset=utf-8');
    notify('Yedek dosyası hazır.');
  },
  'import-backup': () => $('#import-file').click()
};

document.addEventListener('keydown', event => {
  if (!event.target.matches('.day')) return;
  const date = event.target.dataset.date;
  const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
    Home: -((parseDate(date).getDay() + 6) % 7), End: 6 - ((parseDate(date).getDay() + 6) % 7) }[event.key];
  if (offset === undefined) return;
  event.preventDefault();
  const candidate = moveDays(date, offset);
  const next = [...document.querySelectorAll('.day')].find(day => day.dataset.date === candidate);
  if (!next) return;
  const prior = $('.day[tabindex="0"]');
  if (prior) prior.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
});

function switchMonth(month) {
  selectedMonth = month;
  selectedDay = '';
  paymentFilter = 'all';
  render();
}

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const item = button.dataset.id && ledger().items.find(row => row.id === button.dataset.id);
  if (Object.hasOwn(actions, button.dataset.action)) actions[button.dataset.action](item, button);
});

$('#edit-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const name = form.get('name').trim();
  const amountText = form.get('amount').trim();
  const kind = form.get('kind');
  const card = kind === 'card';
  const noAmount = card && !amountText;
  const error = $('#edit-error');
  if (!name || (!noAmount && !/^\d{1,7}(?:[.,]\d{1,2})?$/.test(amountText))) {
    error.textContent = 'Bir ad ve geçerli bir tutar gir. Örnek tutar 249,90.';
    return;
  }
  const creatingFromDemo = isDemo && !editingId;
  const data = creatingFromDemo ? personal : ledger();
  const amount = Math.round(Number(amountText.replace(',', '.')) * 100);
  if (amount > 100000000) {
    error.textContent = 'Tutar en fazla 1.000.000 TL olabilir.';
    return;
  }
  if (!editingId && data.items.length >= 500) {
    error.textContent = 'Defter en fazla 500 kayıt tutabilir.';
    return;
  }
  const previous = data.items.find(item => item.id === editingId);
  const id = previous?.id || (globalThis.crypto.randomUUID?.() ?? 'kayit-' + Date.now() + '-' + Math.random().toString(36).slice(2));
  const entry = { id, name, amount, kind, note: form.get('note').trim(), period: card ? 'monthly' : form.get('period'),
    category: card ? 'Fatura' : form.get('category'), start: form.get('start'), active: previous?.active ?? true,
    ...(card ? { statement: form.get('statement'), noAmount } : {}),
    reminder: reminders ? form.has('reminder') : previous?.reminder !== false };
  const items = previous ? data.items.map(item => item.id === id ? entry : item) : [...data.items, entry];
  if (creatingFromDemo) isDemo = false;
  if (!commit({ ...data, items })) {
    if (creatingFromDemo) isDemo = true;
    error.textContent = 'Kayıt yazılamadı. Tarayıcı depolama ayarını kontrol et.';
    return;
  }
  $('#editor').close();
  if (creatingFromDemo) setMode(false);
  if (!previous && route() === 'takvim') switchMonth(monthOf(entry.start));
  notify(previous ? 'Kayıt güncellendi.' : 'Yeni kayıt eklendi.');
  const focus = previous ? [...document.querySelectorAll('[data-action="edit"]')].find(button => button.dataset.id === id) : $('[data-action="add"]');
  focus?.focus({ preventScroll: true });
});

$('#confirm-button').addEventListener('click', () => {
  $('#confirm').close();
  confirmAction?.();
  confirmAction = null;
});

$('#import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  $('#tools-error').textContent = '';
  try {
    if (file.size > 20_000_000) throw new Error('Yedek en fazla 20 MB olabilir.');
    const incoming = readBackup(JSON.parse(await file.text()));
    $('#tools').close();
    ask('Defter değiştirilsin mi?', `Yedekte ${incoming.items.length} kayıt ve ${incoming.paid.length} ödeme var. Bunlar kişisel defterinin yerine geçer.`, 'Yedeği yükle', () => {
      const oldMode = isDemo;
      isDemo = false;
      if (!commit(incoming)) {
        isDemo = oldMode;
        return;
      }
      setMode(false);
      notify('Yedek yüklendi.');
    });
  } catch (error) {
    $('#tools-error').textContent = error instanceof SyntaxError ? 'Dosya okunamadı. Geçerli bir JSON yedeği seç.' : error.message;
  }
});

document.addEventListener('input', event => {
  if (event.target.id === 'item-search') {
    itemQuery = event.target.value;
    $('#list-content').innerHTML = managementRows();
  }
  if (event.target.id === 'history-search') {
    historyQuery = event.target.value;
    $('#list-content').innerHTML = historyRows();
  }
});

document.addEventListener('change', event => {
  if (event.target.name === 'kind') {
    const kind = event.target.value;
    $('#edit-form').elements.period.value = kind === 'payment' ? 'once' : 'monthly';
    configureEditor(kind);
  }
  if (event.target.id === 'category-filter' || event.target.id === 'activity-filter') {
    categoryFilter = $('#category-filter').value;
    activityFilter = $('#activity-filter').value;
    $('#list-content').innerHTML = managementRows();
  }
});

window.addEventListener('hashchange', () => {
  render();
  $('h1').focus();
});

window.addEventListener('storage', event => {
  if (event.key !== storageKey) return;
  try {
    personal = event.newValue ? readBackup(JSON.parse(event.newValue)) : blankLedger();
    syncReminders();
    if (!isDemo) render();
  } catch {
    notify('Diğer sekmenin kaydı okunamadı.');
  }
});

function refreshDay() {
  const previousMonth = currentMonth;
  today = dateKey();
  currentMonth = monthOf(today);
  if (selectedMonth === previousMonth) selectedMonth = currentMonth;
  if (selectedDay && monthOf(selectedDay) !== selectedMonth) selectedDay = '';
  refreshReminders();
  render();
}

window.addEventListener('vade-reminders-change', refreshDay);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDay(); });
syncReminders();
refreshReminders();
render();
