const assert = require('node:assert/strict');
const fastify = require('fastify');
const {prisma, pool} = require('./dist/db');
const {importPlan} = require('./dist/services/publication_plan/importer');
const strategyRoutes = require('./dist/routes/api/strategy_chat.routes').default;
const gateway = require('./dist/services/ai_gateway.service').default;

const date = '2027-04-19';
const place = 'SYNTHETIC North Observatory 749';
const tagA = 'ISOLATION TASK A';
const tagB = 'ISOLATION TASK B';
const marker = `Date ${date}. Place ${place}.`;
const failed = [];
const print = result => {
    console.log(JSON.stringify(result));
    if (result.passed === false) failed.push(result.scenario);
};
const hasFacts = text => text.includes(date) && text.includes(place);
const hasNoFacts = text => !text.includes(date) && !text.includes(place);
const basePlan = {
    meta: {plan_id: 'isolation-fixture-749', timezone_default: 'UTC', cycle_start: '2027-04-19', cycle_end: '2027-04-25'},
    accounts: {test: {platform: 'manual'}},
    assets: {},
};
const makeAction = (id, name, notes) => ({id, display_name: name, channel: 'manual', account_ref: 'test',
                                        action_type: 'post', status: 'planned', notes});

async function checkImport() {
    const user = await prisma.user.create({data: {email: 'fixture@example.invalid', name: 'Fixture', password_hash: 'fixture-only'}});
    await prisma.organization.create({data: {name: 'Fixture', slug: 'fixture', members: {create: {user_id: user.id, role: 'owner'}}}});
    const a = {...makeAction('isolation-a', tagA, marker), scheduled_at: date + 'T09:30:00Z'};
    const b = makeAction('isolation-b', tagB, 'Independent task; event details are absent.');
    await importPlan({rawPlan: JSON.stringify({...basePlan, actions: [a]}), userId: user.id});
    await importPlan({rawPlan: JSON.stringify({...basePlan, actions: [b]}), userId: user.id});
    const source = await prisma.contentItem.findFirstOrThrow({where: {title: tagA}});
    const target = await prisma.contentItem.findFirstOrThrow({where: {title: tagB}});
    assert.equal(source.project_id, target.project_id);
    assert.notEqual(source.id, target.id);
    assert.equal(source.schedule_at.toISOString(), date + 'T09:30:00.000Z');
    assert(hasFacts(source.brief));
    const payload = JSON.stringify(target);
    print({scenario: 'independent-delta-imports', passed: !payload.includes(date) && !payload.includes(place)
              && target.schedule_at === null && target.publish_at === null,
           a_contains_date_and_place: true, b_schedule_is_null: target.schedule_at === null,
           b_has_event_date: payload.includes(date), b_has_location: payload.includes(place)});
    const second = await importPlan({rawPlan: JSON.stringify({...basePlan,
        meta: {...basePlan.meta, plan_id: 'isolation-fixture-second-project'}, actions: [b]}), userId: user.id});
    return [source.project_id, second.project.id];
}

async function checkConversation(projectA, projectB) {
    const app = fastify();
    app.addHook('onRequest', async request => { request.projectId = +request.headers['x-fixture-project']; });
    await app.register(strategyRoutes);
    const path = '/api/v2/strategy-chat';
    const inflight = Promise.withResolvers();
    const release = Promise.withResolvers();
    const prompts = new Map();
    gateway.getOpenAIClient = () => ({chat: {completions: {create: async ({messages}) => {
        const request = messages.at(-1).content;
        const values = messages.map(entry => entry.content).join('\n');
        prompts.set(request, values);
        if (request.includes('DELAY')) {
            inflight.resolve();
            await release.promise;
        }
        return {choices: [{message: {content: hasFacts(values) ? marker : 'Date and place unknown.'}}]};
    }}}});
    async function request(project, method, url, payload) {
        const response = await app.inject({method, url, headers: {'x-fixture-project': String(project)}, payload});
        assert.equal(response.statusCode, 200);
        return response.json();
    }
    const post = (project, message) => request(project, 'POST', path, {message, language: 'en'});
    const history = (project, method = 'GET') => request(project, method, path + '/history');
    try {
        await post(projectA, `${tagA} ${marker}`);
        await post(projectB, tagB + ' SEPARATE PROJECT');
        print({scenario: 'strategy-chat-separate-projects', passed: hasNoFacts(prompts.get(tagB + ' SEPARATE PROJECT'))});
        await post(projectA, tagB + ' SAME CHAT');
        print({scenario: 'strategy-chat-continued-dialogue', passed: hasFacts(prompts.get(tagB + ' SAME CHAT')),
               model_received_a_date_and_place: hasFacts(prompts.get(tagB + ' SAME CHAT'))});
        const lateA = post(projectA, `${tagA} DELAY ${marker}`);
        await inflight.promise;
        await history(projectA, 'DELETE');
        await post(projectA, tagB + ' AFTER RESET');
        assert(hasNoFacts(prompts.get(tagB + ' AFTER RESET')));
        release.resolve();
        const lateResponse = await lateA;
        const savedA = (await history(projectA)).messages;
        const savedB = (await history(projectB)).messages;
        const savedText = list => JSON.stringify(list);
        const oldHistoryRestored = !hasNoFacts(savedText(savedA));
        const newHistoryPresent = savedText(savedA).includes('AFTER RESET');
        const otherProjectUnchanged = hasNoFacts(savedText(savedB)) && savedText(savedB).includes('SEPARATE PROJECT');
        print({scenario: 'strategy-chat-reset-while-a-pending',
               passed: lateResponse.reply === '' && !oldHistoryRestored && newHistoryPresent && otherProjectUnchanged,
               late_reply_discarded: lateResponse.reply === '',
               b_prompt_after_reset_clean: true, late_a_restored_previous_history: oldHistoryRestored,
               b_after_reset_still_present: newHistoryPresent, other_project_untouched: otherProjectUnchanged});
    } finally {
        release.resolve();
        await app.close();
    }
}

async function main() {
    const [projectA, projectB] = await checkImport();
    await checkConversation(projectA, projectB);
    const publicationFacts = await prisma.publicationFact.count();
    print({publication_facts: publicationFacts, model_calls_external: 0});
    assert.equal(publicationFacts, 0);
    assert.deepEqual(failed, [], 'Isolation regressions');
}

main().catch(error => { console.error(error.stack); process.exitCode = 1; })
    .finally(async () => { await prisma.$disconnect(); await pool.end(); });
