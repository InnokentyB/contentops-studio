import {z} from 'zod';
import {RemotePublicationError} from './publication_trace';
const pathWords=new Set(['editor-api','v1','v2','v3','v4','profile','editor','id','publisher','publishers','publication','publications','article','articles','post','posts','create','new','edit','draft','drafts','publish','save','add-image','status',':account',':object',':other']);
const requestSchema=z.object({method:z.enum(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS','OTHER']),pathTemplate:z.string().max(256).refine(p=>p.startsWith('/')&&p.slice(1).split('/').every(s=>pathWords.has(s))).nullable(),target:z.enum(['same_page','popup','unattributed'])}).strict();
export const dzenEditorInspectionSchema=z.object({protocol:z.literal('dzen-editor-inspection/1'),accountMatched:z.literal(true),
    articleChoices:z.number().int().min(0).max(8),articleTarget:z.enum(['blank','same','unspecified','ambiguous']),
    articleHrefPath:z.string().regex(/^\/profile\/editor\/id\/[\w-]+\/[\w/-]*$/).max(512).nullable(),blockedWrites:z.number().int().min(0).max(1000),
    creationProbe:z.literal('offline').optional(),popupCount:z.number().int().min(0).max(8).optional(),
    creationRequestKinds:z.array(z.enum(['editor_navigation','legacy_create','other_editor_api','other_native','external'])).max(8).optional(),
    creationRequests:z.array(requestSchema).max(8).optional(),probeTruncated:z.boolean().optional()}).strict();
export type DzenEditorInspection=z.infer<typeof dzenEditorInspectionSchema>;
/** Closed native inspection only; it is neither object identity nor permission to send. */
export class DzenEditorInspectionError extends RemotePublicationError {
    constructor(traceId:string,readonly inspection:DzenEditorInspection){super('[DZEN_EDITOR_OBJECT_NOT_RECORDED] Original creation did not retain an object; native menu inspection is read-only.',traceId);}
}
