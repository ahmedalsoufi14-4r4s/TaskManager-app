import { chromium } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:8765/TaskManager-app/';
const STEPS = (process.argv[2] || 'group,relative,stats,filters').split(',');
const results = [];
// Prints each result as it happens, so a crash never hides the ones before it
const printResult = line => { results.push(line); console.log(line); };
process.on('exit', code => { if (code) console.log(`CRASH  exit code ${code} after ${results.length} results`); });
const check = (name, ok, extra = '') => printResult(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Fixed "now": 17 Oct 2026, 12:00 local time
const NOW = new Date(2026, 9, 17, 12, 0);
const at = (d, h, m = 0) => {
  const x = new Date(2026, 9, d, h, m);
  const p = n => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
};
const SEED = [
  { id: '1', name: 'Old report',  datetime: at(16, 9),  label: 'work',       priority: 'high',   completed: false },
  { id: '2', name: 'Missed call', datetime: at(17, 8),  label: 'personal',   priority: 'low',    completed: false },
  { id: '3', name: 'Lunch prep',  datetime: at(17, 18), label: 'health',     priority: 'low',    completed: false },
  { id: '4', name: 'Gym session', datetime: at(17, 13), label: 'gym',        priority: 'high',   completed: false },
  { id: '5', name: 'Essay',       datetime: at(20, 10), label: 'university', priority: 'medium', completed: false },
  { id: '6', name: 'Dentist',     datetime: at(18, 9),  label: 'health',     priority: 'low',    completed: false },
  { id: '7', name: 'Big project', datetime: at(25, 9),  label: 'work',       priority: 'high',   completed: false },
  { id: '8', name: 'Done thing',  datetime: at(17, 10), label: 'personal',   priority: 'medium', completed: true },
  { id: '9', name: 'Done later',  datetime: at(19, 10), label: 'university', priority: 'low',    completed: true },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
await context.addInitScript(() => { try { if (localStorage.getItem('tour') === null) localStorage.setItem('tour', 'done'); } catch {} });
const fillDeadline = async v => { const [y, mo, d] = v.slice(0, 10).split('-'); const [h, mi] = v.slice(11, 16).split(':').map(Number); await page.fill('#input-date', `${d}/${mo}/${y}`); await page.fill('#input-time', `${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`); };
const page = await context.newPage();
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(e.message));
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });

// Sort control: the old <select id="sort-select"> or the newer buttons
const setSort = async value => {
  if (await page.$('#sort-select')) await page.selectOption('#sort-select', value);
  else await page.click(`[data-sort="${value}"]`);
};
const getSort = async () => (await page.$('#sort-select'))
  ? page.inputValue('#sort-select')
  : page.$eval('[data-sort][aria-pressed="true"]', b => b.dataset.sort);

await page.clock.install({ time: NOW });
await page.goto(BASE);

async function fresh(seed = SEED) {
  await page.clock.setSystemTime(NOW);
  await page.evaluate(s => { localStorage.clear(); localStorage.setItem('tasks', JSON.stringify(s)); }, seed);
  await page.reload();
  await page.waitForSelector(seed.length ? '.task-row' : '#empty-state');
}
await fresh();

// Groups as [[title, [names...]], ...]
const groups = () => page.$$eval('#task-list > *', els => {
  const out = [];
  els.forEach(el => {
    if (el.classList.contains('group-header')) out.push([el.firstChild.textContent.trim(), []]);
    else out[out.length - 1][1].push(el.querySelector('.task-name').textContent);
  });
  return out;
});
const names = async () => (await groups()).flatMap(g => g[1]);
const rowFor = name => page.locator('.task-row', { hasText: name });
const toastText = () => page.$eval('#toast', el => el.classList.contains('active') ? el.textContent.replace(/\s+/g, ' ').trim() : '');

if (STEPS.includes('group')) {
  let g = await groups();
  check('groups by deadline', eq(g, [
    ['Overdue', ['Old report', 'Missed call']],
    ['Today', ['Gym session', 'Lunch prep']],
    ['Upcoming', ['Dentist', 'Essay', 'Big project']],
    ['Completed', ['Done thing', 'Done later']],
  ]), JSON.stringify(g));
  check('group counts', eq(await page.$$eval('.group-count', els => els.map(e => e.textContent)), ['2', '2', '3', '2']));

  await setSort('priority');
  g = await groups();
  check('groups by priority', eq(g, [
    ['Overdue', ['Old report', 'Missed call']],
    ['Today', ['Gym session', 'Lunch prep']],
    ['Upcoming', ['Big project', 'Essay', 'Dentist']],
    ['Completed', ['Done thing', 'Done later']],
  ]), JSON.stringify(g));
  check('sort saved', (await page.evaluate(() => localStorage.getItem('sort'))) === 'priority');
  await page.reload();
  await page.waitForSelector('.task-row');
  check('sort remembered after reload', (await getSort()) === 'priority' && (await groups())[2][1][0] === 'Big project');
  await setSort('deadline');

  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="completed"]');
  check('completed filter one header', eq((await groups()).map(x => x[0]), ['Completed']));
  await page.click('.filter-btn[data-filter="active"]');
  check('active filter headers', eq((await groups()).map(x => x[0]), ['Today', 'Upcoming']));
  await page.click('.filter-btn[data-filter="overdue"]');
  check('overdue filter headers', eq((await groups()).map(x => x[0]), ['Overdue']));
  await page.click('.filter-btn[data-filter="all"]');

  await page.click('#btn-search');
  await page.fill('#search-input', 'd');
  g = await groups();
  check('search across groups', eq(g, [
    ['Overdue', ['Old report', 'Missed call']],
    ['Upcoming', ['Dentist']],
    ['Completed', ['Done thing', 'Done later']],
  ]), JSON.stringify(g));
  await page.click('#btn-close-search');

  await page.click('#btn-select');
  await rowFor('Gym session').locator('.task-name').click();
  await rowFor('Essay').locator('.task-name').click();
  await rowFor('Old report').locator('.task-name').click();
  check('selection across groups', (await page.$$eval('.task-row.selected', els => els.length)) === 3);
  await page.click('#btn-select-delete');
  check('delete across groups', !(await names()).some(n => ['Gym session', 'Essay', 'Old report'].includes(n)));
  check('delete toast', (await toastText()) === '3 tasks deleted Undo', await toastText());
  await page.click('#toast-action');
  g = await groups();
  check('undo restores into groups', eq(g, [
    ['Overdue', ['Old report', 'Missed call']],
    ['Today', ['Gym session', 'Lunch prep']],
    ['Upcoming', ['Dentist', 'Essay', 'Big project']],
    ['Completed', ['Done thing', 'Done later']],
  ]), JSON.stringify(g));
  check('undo keeps stored order', eq((await page.evaluate(() => JSON.parse(localStorage.getItem('tasks')).map(t => t.id))), SEED.map(t => t.id)));

  await rowFor('Dentist').locator('.task-name').click();
  await fillDeadline(at(17, 15));
  await page.click('#btn-save');
  check('edit moves task to Today', eq((await groups())[1], ['Today', ['Gym session', 'Dentist', 'Lunch prep']]), JSON.stringify((await groups())[1]));
  check('focus back on the moved card after edit', await rowFor('Dentist').evaluate(el => el.contains(document.activeElement)));

  await rowFor('Lunch prep').locator('.task-checkbox').check();
  check('checked task moves to Completed', (await groups()).find(x => x[0] === 'Completed')[1].includes('Lunch prep'));
  await rowFor('Lunch prep').locator('.task-checkbox').uncheck();

  await page.clock.runFor(61 * 60000);
  check('task moves to Overdue at its deadline', (await groups())[0][1].includes('Gym session'), JSON.stringify(await groups()));
}

if (STEPS.includes('relative')) {
  await fresh();
  const rel = () => page.$$eval('.task-row', els => Object.fromEntries(els.map(e => [e.querySelector('.task-name').textContent, e.querySelector('.task-relative').textContent])));
  const r = await rel();
  check('relative labels', eq(r, {
    'Old report': 'overdue by 1 day', 'Missed call': 'overdue by 4 h',
    'Gym session': 'in 1 h', 'Lunch prep': 'in 6 h',
    'Dentist': 'in 21 h', 'Essay': 'in 3 days', 'Big project': 'in 8 days',
    'Done thing': '2 h ago', 'Done later': 'in 2 days',
  }), JSON.stringify(r));
  check('full date still visible', (await rowFor('Essay').locator('.task-date').textContent()) === '20 Oct 2026, 10:00 AM');
  const title = await rowFor('Essay').locator('.task-relative').getAttribute('title');
  check('exact timestamp in tooltip', /^Tuesday, 20 October 2026 at 10:00 AM$/.test(title), title);
  check('overdue label is red pill', await rowFor('Missed call').locator('.task-relative').evaluate(el => el.classList.contains('task-overdue')));

  await page.click('#btn-select');
  await rowFor('Gym session').locator('.task-name').click();
  await rowFor('Gym session').evaluate(el => { el.dataset.marker = 'same'; });
  await page.clock.runFor(30 * 60000);
  check('label refreshed', (await rowFor('Gym session').locator('.task-relative').textContent()) === 'in 30 min', await rowFor('Gym session').locator('.task-relative').textContent());
  check('rows not rebuilt on plain refresh', (await rowFor('Gym session').getAttribute('data-marker')) === 'same');
  check('selection kept after refresh', await rowFor('Gym session').evaluate(el => el.classList.contains('selected')));
  await page.clock.runFor(31 * 60000);
  check('label after deadline', (await rowFor('Gym session').locator('.task-relative').textContent()) === 'overdue by 1 min', await rowFor('Gym session').locator('.task-relative').textContent());
  check('selection kept after regroup', await rowFor('Gym session').evaluate(el => el.classList.contains('selected')));
  await page.click('#btn-select-cancel');
}

if (STEPS.includes('stats')) {
  const stats = () => page.evaluate(() => ({
    text: document.getElementById('stats-text').textContent,
    width: document.getElementById('progress-bar').style.width,
    aria: document.getElementById('progress').getAttribute('aria-valuenow'),
    nan: document.body.innerText.includes('NaN'),
  }));
  await fresh();
  let s = await stats();
  check('stats with seed', s.text === '1 of 4 done today' && s.width === '25%' && s.aria === '25', JSON.stringify(s));
  await rowFor('Lunch prep').locator('.task-checkbox').check();
  s = await stats();
  check('stats after completing', s.text === '2 of 4 done today' && s.width === '50%', JSON.stringify(s));
  await page.click('#btn-filter');
  await page.click('.filter-btn[data-filter="overdue"]');
  check('stats ignore filters', (await stats()).text === '2 of 4 done today');
  await page.click('.filter-btn[data-filter="all"]');
  await page.click('#btn-select');
  await rowFor('Gym session').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('stats after delete', (await stats()).text === '2 of 3 done today', (await stats()).text);
  await page.click('#toast-action');
  check('stats after undo', (await stats()).text === '2 of 4 done today', (await stats()).text);

  await fresh([]);
  s = await stats();
  check('stats with zero tasks', s.text === 'Nothing due today' && s.width === '0%' && s.aria === '0' && !s.nan, JSON.stringify(s));
  check('zero tasks shows empty state', await page.isVisible('#empty-state'));

  await fresh([SEED[4]]);
  s = await stats();
  check('stats with nothing due today', s.text === 'Nothing due today' && s.width === '0%' && !s.nan, JSON.stringify(s));

  await fresh([SEED[7]]);
  s = await stats();
  check('stats all done', s.text === '1 of 1 done today' && s.width === '100%', JSON.stringify(s));
}

if (STEPS.includes('filters')) {
  await fresh();
  const labelOptions = () => page.$$eval('#filter-label option', os => os.map(o => o.textContent));
  const emptyText = () => page.$eval('#empty-state', el => el.style.display === 'block' ? el.querySelector('.empty-text').textContent.trim() : '');
  check('label options from tasks', eq(await labelOptions(), ['All labels', 'Gym', 'Health', 'Personal', 'University', 'Work']), (await labelOptions()).join(','));

  const nowMs = NOW.getTime();
  const statusOf = t => t.completed ? 'completed' : (new Date(t.datetime).getTime() <= nowMs ? 'overdue' : 'active');
  await page.click('#btn-filter');
  await page.click('#btn-search');
  let mismatches = [];
  let combos = 0;
  for (const status of ['all', 'active', 'overdue', 'completed']) {
    await page.click(`.filter-btn[data-filter="${status}"]`);
    for (const label of ['all', 'gym', 'health', 'personal', 'university', 'work']) {
      await page.selectOption('#filter-label', label);
      for (const priority of ['all', 'high', 'medium', 'low']) {
        await page.selectOption('#filter-priority', priority);
        for (const query of ['', 'e']) {
          await page.fill('#search-input', query);
          const expected = SEED.filter(t =>
            (status === 'all' || statusOf(t) === status)
            && (label === 'all' || t.label === label)
            && (priority === 'all' || t.priority === priority)
            && t.name.toLowerCase().includes(query)).map(t => t.name).sort();
          const got = (await names()).sort();
          combos++;
          if (!eq(got, expected)) mismatches.push(`${status}/${label}/${priority}/${query}: ${got} vs ${expected}`);
          if (!expected.length && (await emptyText()) !== 'No tasks match your filters') mismatches.push(`${status}/${label}/${priority}/${query}: empty text ${await emptyText()}`);
        }
      }
    }
  }
  check(`all ${combos} filter combinations`, mismatches.length === 0, mismatches.slice(0, 3).join(' | '));

  await page.click('.filter-btn[data-filter="active"]');
  await page.selectOption('#filter-label', 'all');
  await page.selectOption('#filter-priority', 'high');
  await page.fill('#search-input', '');
  check('active + high', eq(await names(), ['Gym session', 'Big project']), (await names()).join(','));
  check('active filter styles', await page.$eval('#filter-priority', el => el.classList.contains('active')) && !(await page.$eval('#filter-label', el => el.classList.contains('active'))));

  await page.click('.filter-btn[data-filter="all"]');
  await page.selectOption('#filter-priority', 'all');
  check('cleared filters show all', (await names()).length === SEED.length);

  await page.click('#btn-add');
  await page.fill('#input-name', 'Pitch deck');
  await fillDeadline(at(21, 9));
  await page.selectOption('#input-label', 'other');
  await page.fill('#input-custom-label', 'side hustle');
  await page.click('#btn-save');
  check('custom label added to options', (await labelOptions()).includes('Side Hustle'), (await labelOptions()).join(','));
  await page.selectOption('#filter-label', 'side hustle');
  check('custom label filter', eq(await names(), ['Pitch deck']));
  await page.click('#btn-select');
  await rowFor('Pitch deck').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('selected label kept after its last task is deleted', (await page.inputValue('#filter-label')) === 'side hustle' && (await emptyText()) === 'No tasks match your filters', await emptyText());
  await page.click('#toast-action');
  check('undo brings it back under the filter', eq(await names(), ['Pitch deck']));
  await page.selectOption('#filter-label', 'all');
  await page.click('#btn-select');
  await rowFor('Pitch deck').locator('.task-name').click();
  await page.click('#btn-select-delete');
  check('unused label removed from options', !(await labelOptions()).includes('Side Hustle'), (await labelOptions()).join(','));

  await page.click('#btn-add');
  await page.fill('#input-name', 'Odd label');
  await fillDeadline(at(22, 9));
  await page.selectOption('#input-label', 'other');
  await page.fill('#input-custom-label', '<b>"x"</b>');
  await page.click('#btn-save');
  await page.selectOption('#filter-label', '<b>"x"</b>');
  check('odd label escaped and filterable', eq(await names(), ['Odd label']));
  await page.selectOption('#filter-label', 'all');

  await page.setViewportSize({ width: 375, height: 740 });
  check('no horizontal page scroll on mobile', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
  await page.setViewportSize({ width: 1000, height: 900 });
}

check('no console errors', errors.length === 0, errors.join(' | '));
console.log(`\n${results.filter(r => r.startsWith('FAIL')).length} failed of ${results.length}`);
await browser.close();
