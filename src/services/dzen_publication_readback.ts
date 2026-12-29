import {createHash} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
interface DzenFactIdentity {id:number;project_id:number;content_item_id:number;channel_id:number|null;artifact_kind:string;outcome:string;public_url:string|null;provider_object_id:string|null;
    published_at:Date|null;confirmation_mode:string;evidence_ref:string|null;confirmed_by:string|null}
export function dzenCanonicalFactHash(fact:DzenFactIdentity):string {
    return createHash('sha256').update(JSON.stringify([fact.id,fact.project_id,fact.content_item_id,fact.channel_id,fact.artifact_kind,fact.outcome,
        fact.public_url,fact.provider_object_id,fact.published_at?.toISOString()??null,fact.confirmation_mode,fact.evidence_ref,fact.confirmed_by])).digest('hex');
}
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const auditSchema=z.object({fact_id:z.number().int().positive(),attempt_id:z.number().int().positive(),accepted_revision:z.number().int().positive(),
    accepted_package_hash:digest,proof_sha256:digest,fact_sha256:digest,receipt_verified:z.literal(true),timestamp_basis:z.literal('confirmation_time')});
/** Readback proves the existing fact still matches its immutable verified audit; a mutable boolean is insufficient. */
export async function verifiedDzenFactReadback(db:Pick<Prisma.TransactionClient,'workflowEvent'>,fact:DzenFactIdentity){
    if(fact.confirmation_mode!=='automatic'||!fact.evidence_ref?.startsWith('dzen-registered-native:sha256:'))return{};
    const event=await db.workflowEvent.findFirst({where:{project_id:fact.project_id,content_item_id:fact.content_item_id,command:'dzen.verified_publication',after_state:{path:['fact_id'],equals:fact.id}},orderBy:{id:'desc'},select:{id:true,after_state:true}});
    const audit=auditSchema.safeParse(event?.after_state);
    if(!audit.success||audit.data.fact_id!==fact.id||audit.data.fact_sha256!==dzenCanonicalFactHash(fact)
        ||fact.evidence_ref!==`dzen-registered-native:sha256:${audit.data.proof_sha256}`)return{receipt_verified:false,verification:{state:'INCONSISTENT_EVIDENCE',retry_allowed:false}};
    return{receipt_verified:true,verification:{origin:'registered_dzen_native',audit_event_id:event?.id,original_attempt_id:audit.data.attempt_id,
        accepted_revision:audit.data.accepted_revision,accepted_package_hash:audit.data.accepted_package_hash,timestamp_basis:audit.data.timestamp_basis}};
}
