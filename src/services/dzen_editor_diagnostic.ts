import {z} from 'zod';
import {RemotePublicationError} from './publication_trace';
const pathWords=new Set(['editor-api','v1','v2','v3','v4','profile','editor','id','publisher','publishers','publication','publications','article','articles','post','posts','create','new','edit','draft','drafts','publish','save','add-image','status','client-error-proxy','add-publication','create-publication','create-article','new-publication','new-article','create-draft',':account',':object',':other']);
const requestSchema=z.object({method:z.enum(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS','OTHER']),pathTemplate:z.string().max(256).refine(p=>p.startsWith('/')&&p.slice(1).split('/').every(s=>pathWords.has(s))).nullable(),target:z.enum(['same_page','popup','unattributed']),resourceKind:z.enum(['script','stylesheet','font','document','xhr','fetch','other']).optional(),blocked:z.boolean().optional(),publisherBinding:z.enum(['matched','mismatched','not_present','unreadable']).optional(),httpStatus:z.number().int().min(100).max(599).optional(),requestFailed:z.boolean().optional()}).strict();
export const dzenEditorInspectionSchema=z.object({protocol:z.literal('dzen-editor-inspection/1'),accountMatched:z.literal(true),
    articleChoices:z.number().int().min(0).max(8),articleTarget:z.enum(['blank','same','unspecified','ambiguous']),
    articleHrefPath:z.string().regex(/^\/profile\/editor\/id\/[\w-]+\/[\w/-]*$/).max(512).nullable(),blockedWrites:z.number().int().min(0).max(1000),
    creationProbe:z.enum(['offline','static_assets_only']).optional(),popupCount:z.number().int().min(0).max(8).optional(),
    creationRequestKinds:z.array(z.enum(['editor_navigation','legacy_create','other_editor_api','other_native','external'])).max(8).optional(),
    creationRequests:z.array(requestSchema).max(8).optional(),probeTruncated:z.boolean().optional()}).strict();
export type DzenEditorInspection=z.infer<typeof dzenEditorInspectionSchema>;
/** Closed native inspection only; it is neither object identity nor permission to send. */
export class DzenEditorInspectionError extends RemotePublicationError {
    constructor(traceId:string,readonly inspection:DzenEditorInspection,readonly originalTraceSha256?:string){super('[DZEN_EDITOR_OBJECT_NOT_RECORDED] Original creation did not retain an object; native menu inspection is read-only.',traceId);}
}
export const dzenRetainedDraftSchema=z.object({protocol:z.literal('dzen-retained-draft/1'),objectId:z.string().regex(/^[\w-]{1,200}$/),accountMatched:z.literal(true),editorLoaded:z.boolean(),titleMatches:z.boolean(),bodyMatches:z.boolean(),fileInputCount:z.number().int().min(0).max(100),imageInputCount:z.number().int().min(0).max(100),fileAccepts:z.array(z.string().regex(/^[a-zA-Z0-9*/., +_-]{0,160}$/)).max(12),imageCount:z.number().int().min(0).max(100),imageControlLabels:z.array(z.string().max(80)).max(8),publishControlCount:z.number().int().min(0).max(20),blockedWrites:z.number().int().min(0).max(1000)}).strict();
export class DzenRetainedDraftError extends RemotePublicationError {
    constructor(traceId:string,readonly inspection:z.infer<typeof dzenRetainedDraftSchema>){super('[DZEN_RETAINED_DRAFT_UNSUBMITTED] Original draft is retained; no final Submit was reached. Read-only inspection grants no retry.',traceId);}
}
