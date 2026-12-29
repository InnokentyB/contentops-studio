import {createHash} from 'node:crypto';
import {z} from 'zod';
const sha=z.string().regex(/^[a-f0-9]{64}$/);
export interface DzenGuardFailure {code:string;summary:string}
export class DzenGuardError extends Error {
    constructor(readonly failures:ReadonlyArray<DzenGuardFailure>){super('[DZEN_PACKAGE_NOT_RELEASED] Current Dzen publication prerequisites are not satisfied.');this.name='DzenGuardError';}
}
const proofSchema=z.object({protocol:z.literal('dzen-native-publication/1'),accountId:z.string().min(1).max(200),objectId:z.string().regex(/^[\w-]{1,200}$/),
    publicUrl:z.string().url(),titleSha256:sha,bodySha256:sha,mediaSha256:sha.nullable(),observedAt:z.iso.datetime(),timestampBasis:z.literal('confirmation_time'),accountBasis:z.enum(['native_public_author','retained_original_editor'])}).strict();
export const verifiedDzenReceiptSchema=z.object({attemptId:z.number().int().positive(),generation:z.number().int().nonnegative(),packageDigest:sha,
    objectId:z.string().regex(/^[\w-]{1,200}$/),publicUrl:z.string().url(),publishedAt:z.iso.datetime(),verification:proofSchema}).strict();
export type VerifiedDzenReceipt=z.infer<typeof verifiedDzenReceiptSchema>;
export function dzenTextHash(value:string):string {
    const text=value.normalize('NFC').replace(/\s+/gu,' ').trim();
    return createHash('sha256').update(text).digest('hex');
}
function dzenPublicTarget(objectId:string,placement:string):string {const slug=/^[a-f0-9]{24}$/i.test(objectId)?Buffer.from(objectId,'hex').toString('base64url'):objectId;return `https://dzen.ru/${placement==='post'?'b':'a'}/${slug}`;}
export function requireVerifiedDzenReceipt(raw:unknown,expected:{attemptId:number;digest:string;accountId:string;title:string;text:string;placement:string;imageSha256?:string},now=Date.now()):VerifiedDzenReceipt {
    const result=verifiedDzenReceiptSchema.safeParse(raw);
    if(!result.success)throw Error('[DZEN_REMOTE_VERIFICATION_REQUIRED] The adapter returned custody without native publication verification; reconcile the original attempt, never resend.');
    const r=result.data,p=r.verification;
    if(r.attemptId!==expected.attemptId||r.generation!==1||r.packageDigest!==expected.digest||p.accountId!==expected.accountId||p.objectId!==r.objectId
        ||r.publicUrl!==dzenPublicTarget(r.objectId,expected.placement)||p.publicUrl!==r.publicUrl
        ||p.titleSha256!==dzenTextHash(expected.title)||p.bodySha256!==dzenTextHash(expected.text)||p.mediaSha256!==(expected.imageSha256??null)
        ||Math.abs(now-Date.parse(p.observedAt))>60000||r.publishedAt!==p.observedAt)throw Error('[DZEN_REMOTE_DELIVERY_RECEIPT_INVALID] Native verification does not match the retained original package; reconcile without another send.');
    return r;
}
