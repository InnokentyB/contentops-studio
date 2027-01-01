const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

const origin = 'http://127.0.0.1:18440';
const date = '2027-04-19';
const place = 'SYNTHETIC North Observatory 749';
const common = {
    type: 'manual:post', status: 'planned', publication_mode: 'manual', content_state: 'ready',
    content_revision: 1, channel: {id: 117, type: 'manual', name: 'Offline'},
};
const a = {...common, id: 1048, title: 'TASK A ISOLATION', draft_text: `A initial: ${date} at ${place}`,
           schedule_at: date + 'T09:30:00Z'};
const b = {...common, id: 1049, title: 'TASK B ISOLATION', draft_text: 'B initial: topic only'};
const ownEditB = 'B keeps its own unsaved edit';
const lateText = `LATE A: ${date} at ${place}`;
const started = Promise.withResolvers();
const finishA = Promise.withResolvers();
const refreshB = Promise.withResolvers();
const written = [];
let shouldHoldRefresh = false;

async function checkTaskCard(browser) {
    try {
        const page = await browser.newPage({viewport: {width: 1440, height: 1100}});
        await page.addInitScript(() => {
            localStorage.setItem('token', 'offline-fixture');
            localStorage.setItem('projectId', '10');
            localStorage.setItem('locale', 'en');
        });
        await page.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            const path = url.pathname;
            const method = route.request().method();
            if (path === '/api/publication-tasks/1048/fix-with-critic' && method === 'POST') {
                assert(route.request().postDataJSON().text.includes(place));
                started.resolve();
                await finishA.promise;
                return route.fulfill({json: {updated_text: lateText}});
            }
            if (path === '/api/publication-tasks/1049/content' && method === 'PUT') {
                written.push({id: 1049, body: route.request().postDataJSON().body});
                return route.fulfill({json: {success: true}});
            }
            if (path.startsWith('/api/')) {
                if (method !== 'GET') throw new Error('Unexpected non-fixture write');
                if (path === '/api/publication-tasks/1049' && shouldHoldRefresh) await refreshB.promise;
                const data = path === '/api/auth/me' ? {user: {id: 2}, projects: [{id: 10, name: 'Fixture'}]}
                    : path === '/api/publication-tasks/1048' ? a : path === '/api/publication-tasks/1049' ? b
                    : path === '/api/publication-tasks' ? [a, b]
                    : path.endsWith('/visual-readiness') ? {ready: false} : [];
                return route.fulfill({json: data});
            }
            const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
            const file = path.startsWith('/assets/') ? '/qa/site' + path : '/qa/site/index.html';
            return route.fulfill({contentType: type, body: await fs.readFile(file)});
        });
        await page.goto(origin + '/publication-tasks?taskId=1048');
        const editor = page.getByPlaceholder(/Build a draft from the task context|Соберите черновик из контекста задачи/);
        const fixer = page.getByRole('button', {name: /Fix from report|Исправить по отчёту/});
        await editor.waitFor();
        await page.waitForFunction(text => Array.from(document.querySelectorAll('textarea')).some(e => e.value === text), a.draft_text);
        await fixer.click();
        await Promise.race([started.promise, new Promise((_, reject) => setTimeout(() => reject(new Error('A did not start')), 5000))]);
        await page.getByRole('button', {name: /#1049/}).click();
        await page.waitForFunction(text => Array.from(document.querySelectorAll('textarea')).some(e => e.value === text), b.draft_text);
        await editor.fill(ownEditB);
        shouldHoldRefresh = true;
        const response = page.waitForResponse(res => res.url().endsWith('/1048/fix-with-critic'));
        finishA.resolve();
        await response;
        const lateSeen = await page.waitForFunction(text => Array.from(document.querySelectorAll('textarea')).some(e => e.value === text),
                                                  lateText, {timeout: 2000}).then(() => true, () => false);
        const textInB = await editor.inputValue();
        await Promise.all([
            page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/1049/content')),
            page.getByRole('button', {name: /Save content|Сохранить текст/}).click(),
        ]);
        const ownEditSaved = written.length === 1 && written[0].body === ownEditB;
        const passed = !lateSeen && textInB === ownEditB && ownEditSaved;
        console.log(JSON.stringify({scenario: 'card-switch-while-critic-fixer-pending', passed,
                                    response_was_for_a: true, current_editor_contains_a: lateSeen,
                                    saving_b_sends_a_text: written.some(row => row.body === lateText),
                                    b_own_edit_saved: ownEditSaved, publication_calls: 0}));
        return passed;
    } finally {
        finishA.resolve();
        refreshB.resolve();
    }
}

async function checkChat(browser) {
    const page = await browser.newPage({viewport: {width: 1440, height: 1100}});
    const finish = Promise.withResolvers();
    const requestA = Promise.withResolvers();
    const stale = 'STALE RESPONSE A';
    const answerB = 'FRESH RESPONSE B';
    const newMessage = 'B after clearing';
    let history = [];
    try {
        await page.addInitScript(() => {
            localStorage.setItem('token', 'offline-fixture');
            localStorage.setItem('projectId', '10');
            localStorage.setItem('locale', 'en');
        });
        await page.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin) return route.abort();
            const path = url.pathname;
            const method = route.request().method();
            if (path === '/api/v2/strategy-chat/history') {
                if (method === 'DELETE') history = [];
                return route.fulfill({json: method === 'DELETE' ? {success: true} : {messages: history}});
            }
            if (path === '/api/v2/strategy-chat' && method === 'POST') {
                const message = route.request().postDataJSON().message;
                if (message === newMessage) {
                    history = [{role: 'user', content: newMessage}, {role: 'assistant', content: answerB}];
                    return route.fulfill({json: {reply: answerB, messages: history}});
                }
                requestA.resolve();
                await finish.promise;
                return route.fulfill({json: {reply: stale, messages: [{role: 'assistant', content: stale}]}});
            }
            if (path.startsWith('/api/')) {
                assert.equal(method, 'GET');
                const data = path === '/api/auth/me' ? {user: {id: 2}, projects: [{id: 10, name: 'Fixture'}]} : [];
                return route.fulfill({json: data});
            }
            const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
            const file = path.startsWith('/assets/') ? '/qa/site' + path : '/qa/site/index.html';
            return route.fulfill({contentType: type, body: await fs.readFile(file)});
        });
        await page.goto(origin + '/orchestrator');
        const input = page.getByPlaceholder('Message AI...');
        await input.fill(`A: ${date} at ${place}`);
        await input.press('Enter');
        await requestA.promise;
        await page.getByRole('button', {name: /delete_sweep|Clear conversation|Очистить диалог/}).click();
        const canSend = await page.waitForFunction(() => !document.querySelector('[placeholder="Message AI..."]').disabled,
                                                   undefined, {timeout: 3000}).then(() => true, () => false);
        if (canSend) {
            await input.fill(newMessage);
            await input.press('Enter');
            await page.getByText(answerB, {exact: true}).waitFor();
        }
        const response = page.waitForResponse(res => res.url().endsWith('/strategy-chat') && res.request().method() === 'POST');
        finish.resolve();
        await response;
        const oldReplySeen = await page.getByText(stale, {exact: true}).waitFor({timeout: 1200}).then(() => true, () => false);
        const passed = canSend && !oldReplySeen && await page.getByText(answerB, {exact: true}).isVisible();
        console.log(JSON.stringify({scenario: 'chat-cleared-before-old-response', passed,
                                    new_message_can_start_after_clear: canSend, old_reply_visible: oldReplySeen, publication_calls: 0}));
        return passed;
    } finally {
        finish.resolve();
        await page.close();
    }
}

async function main() {
    const browser = await chromium.launch({headless: true, chromiumSandbox: true, channel: 'chromium'});
    try {
        const taskSafe = await checkTaskCard(browser);
        const chatSafe = await checkChat(browser);
        assert(taskSafe && chatSafe, 'Browser isolation regressions');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
