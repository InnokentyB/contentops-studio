import {z} from 'zod';
import {RemotePublicationError} from './publication_trace';
export const dzenEditorInspectionSchema=z.object({protocol:z.literal('dzen-editor-inspection/1'),accountMatched:z.literal(true),
    articleChoices:z.number().int().min(0).max(8),articleTarget:z.enum(['blank','same','unspecified','ambiguous']),
    articleHrefPath:z.string().regex(/^\/profile\/editor\/id\/[\w-]+\/[\w/-]*$/).max(512).nullable(),blockedWrites:z.number().int().min(0).max(1000)}).strict();
export type DzenEditorInspection=z.infer<typeof dzenEditorInspectionSchema>;
/** Closed native inspection only; it is neither object identity nor permission to send. */
export class DzenEditorInspectionError extends RemotePublicationError {
    constructor(traceId:string,readonly inspection:DzenEditorInspection){super('[DZEN_EDITOR_OBJECT_NOT_RECORDED] Original creation did not retain an object; native menu inspection is read-only.',traceId);}
}
