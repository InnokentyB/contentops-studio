import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../db';

const HISTORY = 'strategy_assistant_history';
const GENERATION = 'strategy_assistant_history_generation';

export type StrategyChatMessage = { role: 'user' | 'assistant'; content: string };
type ChatHistory = { generation: string | null; messages: StrategyChatMessage[] };

function isMessage(value: unknown): value is StrategyChatMessage {
    return typeof value === 'object' && value !== null
        && 'role' in value && (value.role === 'user' || value.role === 'assistant')
        && 'content' in value && typeof value.content === 'string';
}

function parseMessages(value?: string): StrategyChatMessage[] {
    try {
        const parsed: unknown = JSON.parse(value ?? '[]');
        return Array.isArray(parsed) ? parsed.filter(isMessage).slice(-40) : [];
    } catch {
        return []; // A legacy malformed history is treated as empty.
    }
}

export async function readStrategyChatHistory(
    projectId: number, db: Prisma.TransactionClient = prisma
): Promise<ChatHistory> {
    const records = await db.projectSettings.findMany({
        where: { project_id: projectId, key: { in: [HISTORY, GENERATION] } },
        select: { key: true, value: true }
    });
    return {
        generation: records.find(record => record.key === GENERATION)?.value ?? null,
        messages: parseMessages(records.find(record => record.key === HISTORY)?.value)
    };
}

async function lockHistory(tx: Prisma.TransactionClient, projectId: number): Promise<void> {
    const key = `planner:strategy-chat:${projectId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
}

async function saveSetting(tx: Prisma.TransactionClient, projectId: number, key: string, value: string): Promise<void> {
    await tx.projectSettings.upsert({
        where: { project_id_key: { project_id: projectId, key } },
        update: { value },
        create: { project_id: projectId, key, value }
    });
}

export async function clearStrategyChatHistory(projectId: number): Promise<void> {
    await prisma.$transaction(async tx => {
        await lockHistory(tx, projectId);
        await saveSetting(tx, projectId, GENERATION, randomUUID());
        await tx.projectSettings.deleteMany({ where: { project_id: projectId, key: HISTORY } });
    });
}

export async function appendStrategyChatHistory(
    projectId: number, generation: string | null, turn: StrategyChatMessage[]
): Promise<{ discarded: boolean; messages: StrategyChatMessage[] }> {
    return prisma.$transaction(async tx => {
        await lockHistory(tx, projectId);
        const current = await readStrategyChatHistory(projectId, tx);
        if (current.generation !== generation) return { discarded: true, messages: current.messages };

        const messages = [...current.messages, ...turn].slice(-40);
        await saveSetting(tx, projectId, HISTORY, JSON.stringify(messages));
        return { discarded: false, messages };
    });
}
