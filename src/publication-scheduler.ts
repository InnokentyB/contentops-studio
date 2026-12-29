import publisherService from './services/publisher.service';
import { runProductionDueSlotSweep } from './services/due_slot_scheduler.service';

async function main() {
    const startedAt = new Date();
    console.log(`[PublicationScheduler] Hourly run started at ${startedAt.toISOString()}`);

    try {
        const inspected = await publisherService.processPublicationTasks();
        const dueSlotSummary = process.env.UNIFIED_DUE_SLOT_SCHEDULER_ENABLED === 'true'
            ? await runProductionDueSlotSweep()
            : null;
        console.log(JSON.stringify({
            status: 'completed',
            inspected_due_tasks: inspected,
            due_slot_scheduler: dueSlotSummary,
            started_at: startedAt.toISOString(),
            completed_at: new Date().toISOString()
        }));
    } catch (error) {
        console.error('[PublicationScheduler] Run failed:', error);
        process.exitCode = 1;
    } finally {
        await publisherService.closeConnections();
    }
}

main().catch((error) => {
    console.error('[PublicationScheduler] Fatal error:', error);
    process.exit(1);
});
