import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {z} from 'zod';
import type {RemotePrincipal} from '../mcp/remote-auth';
import {mediaUploadBegin,mediaUploadScope,mediaUploadPart,MEDIA_CHUNK_BYTES,mediaDigest,mediaChunk,type MediaUploadRow} from './media_upload_contract';
import {mediaUploadOwner,expireMediaUploads,getMediaUpload,currentMediaSnapshot,mediaUploadStatus} from './media_upload_repository';
import {inspectVisualBinary,isServerResolvableVisualUrl} from './visual_asset_binding.service';
export interface MediaUploadDependencies{
    transaction<T>(work:(tx:Prisma.TransactionClient)=>Promise<T>):Promise<T>;
    store(bytes:Buffer,objectKey:string,signal:AbortSignal):Promise<string>;
    attach(tx:Prisma.TransactionClient,row:MediaUploadRow,fileUrl:string,metadata:ReturnType<typeof inspectVisualBinary>,actorId:string):Promise<number>;
}
/** Private resumable staging. No provider, editorial approval, release or publication port exists. */
export class MediaUploadService{
    constructor(private readonly deps:MediaUploadDependencies){}
    async begin(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
        const args=mediaUploadBegin.parse(raw),requestHash=mediaDigest(JSON.stringify(args));
        return this.deps.transaction(async tx=>{
            const userId=await mediaUploadOwner(tx,args.projectId,principal);await expireMediaUploads(tx,args.projectId,userId);
            const prior=await tx.$queryRaw<{id:string,request_hash:string}[]>`SELECT id,request_hash FROM planner.media_uploads WHERE project_id=${args.projectId} AND user_id=${userId} AND idempotency_key=${args.idempotencyKey}`;
            if(prior[0]){
                if(prior[0].request_hash!==requestHash)throw Error('[MEDIA_UPLOAD_IDEMPOTENCY_CONFLICT]');
                return mediaUploadStatus(tx,await getMediaUpload(tx,args.projectId,userId,prior[0].id));
            }
            const snapshot=await currentMediaSnapshot(tx,args.projectId,args.taskId);
            if(snapshot.revision!==args.expectedAcceptedRevision||snapshot.decisionId!==args.expectedDecisionId)throw Error('[MEDIA_UPLOAD_PACKAGE_CHANGED]');
            const quota=await tx.$queryRaw<{count:bigint}[]>`SELECT count(*) FROM planner.media_uploads WHERE project_id=${args.projectId} AND user_id=${userId} AND state IN ('open','completing')`;
            if(Number(quota[0]?.count??0)>=2)throw Error('[MEDIA_UPLOAD_QUOTA]');
            const id=randomUUID();
            await tx.$executeRaw`INSERT INTO planner.media_uploads(id,project_id,user_id,task_id,idempotency_key,request_hash,snapshot,file_name,sha256,byte_size,expires_at)
                VALUES(${id},${args.projectId},${userId},${args.taskId},${args.idempotencyKey},${requestHash},${JSON.stringify(snapshot)}::jsonb,${args.fileName},${args.sha256},${args.byteSize},now()+interval '24 hours')`;
            return mediaUploadStatus(tx,await getMediaUpload(tx,args.projectId,userId,id));
        });
    }
    async part(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
        const args=mediaUploadPart.parse(raw),bytes=mediaChunk(args.dataBase64,args.sha256);
        return this.deps.transaction(async tx=>{
            const row=await this.scoped(tx,args,principal);this.open(row);
            const expected=Math.min(MEDIA_CHUNK_BYTES,row.byte_size-args.part*MEDIA_CHUNK_BYTES);
            if(expected<=0||bytes.length!==expected)throw Error('[MEDIA_UPLOAD_CHUNK_INVALID]');
            const existing=await tx.$queryRaw<{sha256:string}[]>`SELECT sha256 FROM planner.media_upload_chunks WHERE upload_id=${row.id} AND part=${args.part}`;
            if(existing[0]&&existing[0].sha256!==args.sha256)throw Error('[MEDIA_UPLOAD_IDEMPOTENCY_CONFLICT]');
            if(!existing[0])await tx.$executeRaw`INSERT INTO planner.media_upload_chunks(upload_id,part,sha256,data) VALUES(${row.id},${args.part},${args.sha256},${bytes})`;
            return mediaUploadStatus(tx,row);
        });
    }
    async status(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
        const args=mediaUploadScope.parse(raw);
        return this.deps.transaction(async tx=>mediaUploadStatus(tx,await this.scoped(tx,args,principal)));
    }
    async abort(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
        const args=mediaUploadScope.parse(raw);
        return this.deps.transaction(async tx=>{
            const row=await this.scoped(tx,args,principal);
            if(row.state==='completed')throw Error('[MEDIA_UPLOAD_ALREADY_COMPLETED]');
            await tx.$executeRaw`UPDATE planner.media_uploads SET state='aborted' WHERE id=${row.id}`;
            await tx.$executeRaw`DELETE FROM planner.media_upload_chunks WHERE upload_id=${row.id}`;
            return mediaUploadStatus(tx,{...row,state:'aborted'});
        });
    }
    async complete(raw:unknown,principal:Readonly<RemotePrincipal>|null|undefined):Promise<Record<string,unknown>>{
        const args=mediaUploadScope.parse(raw);
        const input=await this.deps.transaction(async tx=>{
            const row=await this.scoped(tx,args,principal);
            if(row.state==='completed')return{row,bytes:null};
            if(row.state==='completing'&&(row.lease_until?.getTime()??Infinity)>Date.now())throw Error('[MEDIA_UPLOAD_BUSY]');
            if(row.state!=='completing')this.open(row);
            await this.unchanged(tx,row);
            const leaseId=randomUUID();
            await tx.$executeRaw`UPDATE planner.media_uploads SET state='completing',lease_id=${leaseId},lease_until=now()+interval '2 minutes' WHERE id=${row.id}`;
            const rawParts=await tx.$queryRaw<unknown[]>`SELECT part,sha256,data FROM planner.media_upload_chunks WHERE upload_id=${row.id} ORDER BY part`;
            const parts=z.array(z.object({part:z.number().int(),sha256:z.string(),data:z.instanceof(Uint8Array)})).parse(rawParts);
            if(parts.length!==Math.ceil(row.byte_size/MEDIA_CHUNK_BYTES)||parts.some((part,index)=>part.part!==index||mediaDigest(Buffer.from(part.data))!==part.sha256))throw Error('[MEDIA_UPLOAD_INCOMPLETE]');
            const bytes=Buffer.concat(parts.map(part=>Buffer.from(part.data)));
            if(bytes.length!==row.byte_size||mediaDigest(bytes)!==row.sha256)throw Error('[MEDIA_UPLOAD_HASH_MISMATCH]');
            inspectVisualBinary(bytes,'video/mp4');return{row,bytes,leaseId};
        });
        if(!input.bytes)return{upload_id:input.row.id,state:'completed',asset_id:input.row.asset_id};
        const key=`visual-sources/project-${args.projectId}/content-${input.row.task_id}/${input.row.sha256}.mp4`;
        try{
        const url=await this.deps.store(input.bytes,key,AbortSignal.timeout(60000));
        if(!isServerResolvableVisualUrl(url))throw Error('[MEDIA_UPLOAD_STORAGE_UNAVAILABLE]');
        const metadata=inspectVisualBinary(input.bytes,'video/mp4');
        return await this.deps.transaction(async tx=>{
            const row=await this.scoped(tx,args,principal);
            if(row.state!=='completing'||row.lease_id!==input.leaseId||(row.lease_until?.getTime()??0)<=Date.now())throw Error('[MEDIA_UPLOAD_NOT_OPEN]');
            await this.unchanged(tx,row);
            const assetId=await this.deps.attach(tx,row,url,metadata,`user:${row.user_id}`);
            await tx.$executeRaw`UPDATE planner.media_uploads SET state='completed',lease_id=NULL,lease_until=NULL,asset_id=${assetId} WHERE id=${row.id}`;
            await tx.$executeRaw`DELETE FROM planner.media_upload_chunks WHERE upload_id=${row.id}`;
            return{upload_id:row.id,state:'completed',asset_id:assetId,visual_state:'IN_REVIEW',published:false};
        });
        }catch(error:unknown){
            await this.deps.transaction(async tx=>{await tx.$executeRaw`UPDATE planner.media_uploads SET state='open',lease_id=NULL,lease_until=NULL WHERE id=${input.row.id} AND state='completing' AND lease_id=${input.leaseId}`;});
            throw error;
        }
    }
    private async scoped(tx:Prisma.TransactionClient,args:z.infer<typeof mediaUploadScope>,principal:Readonly<RemotePrincipal>|null|undefined):Promise<MediaUploadRow>{
        const userId=await mediaUploadOwner(tx,args.projectId,principal);
        const row=await getMediaUpload(tx,args.projectId,userId,args.uploadId);
        return ['open','completing'].includes(row.state)&&row.expires_at.getTime()<=Date.now()?{...row,state:'expired'}:row;
    }
    private open(row:MediaUploadRow):void{if(row.state!=='open'||row.expires_at.getTime()<=Date.now())throw Error('[MEDIA_UPLOAD_NOT_OPEN]');}
    private async unchanged(tx:Prisma.TransactionClient,row:MediaUploadRow):Promise<void>{
        if(JSON.stringify(await currentMediaSnapshot(tx,row.project_id,row.task_id))!==JSON.stringify(row.snapshot))throw Error('[MEDIA_UPLOAD_PACKAGE_CHANGED]');
    }
}
