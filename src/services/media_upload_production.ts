import {MediaUploadService} from './media_upload.service';
/** Production ports reuse the canonical source/review lifecycle; no provider credentials are exposed. */
export async function productionMediaUpload():Promise<MediaUploadService>{
    const[{default:db},{default:storage},{default:art}]=await Promise.all([import('../db'),import('./storage.service'),import('./art_direction.service')]);
    return new MediaUploadService({
        transaction:work=>db.$transaction(work,{isolationLevel:'Serializable',maxWait:5000,timeout:15000}),
        store:(bytes,key,signal)=>storage.uploadFileFromBuffer(bytes,'video/mp4',key,signal),
        attach:async(tx,row,fileUrl,metadata,actorId)=>{
            const result=await art.attachVisualSource({projectId:row.project_id,actorId,contentItemId:row.task_id,fileUrl,
                reassessmentGeneration:row.snapshot.reassessmentGeneration??undefined,fileName:row.file_name,mimeType:'video/mp4',decisionId:row.snapshot.decisionId,
                provenance:{source:'owner_provided_video',planner_storage:{managed:true,provider:storage.getProvider(),original_file_name:row.file_name,...metadata}}},tx);
            return result.asset_id;
        }
    });
}
