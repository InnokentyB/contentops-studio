import {createHash} from 'node:crypto';
import {z} from 'zod';
import {Prisma} from '@prisma/client';
import prisma from '../db';
import {requirePublicationPrincipal} from '../mcp/publication-principal';
import {requireProjectActorAccess} from './project_access.service';
import {resolveVkRemoteDeliveryConfig,extractNormalizedVkAccountId} from './vk_remote_delivery.client';
import {fetchVkClipMetrics} from './vk_clip_metrics.client';
export const collectVkClipMetricsSchema=z.object({projectId:z.number().int().positive().safe(),contentItemId:z.number().int().positive().safe(),requestId:z.string().regex(/^[a-zA-Z0-9._:-]{1,120}$/)}).strict();
/** One confirmed Clip per call. New captures use the existing snapshot table, never overwrite a T+24h/T+7d checkpoint. */
export async function collectVkClipMetrics(raw:z.infer<typeof collectVkClipMetricsSchema>){
    const input=collectVkClipMetricsSchema.parse(raw),principal=requirePublicationPrincipal(input.projectId);
    if(!['owner','growth_analyst'].includes(principal.profile??''))throw Error('VK_METRICS_ROLE');
    await requireProjectActorAccess(input.projectId,principal.actorId);
    const config=resolveVkRemoteDeliveryConfig();
    if(!config||config.projectId!==input.projectId)throw Error('VK_METRICS_SCOPE');
    const fact=await prisma.publicationFact.findFirst({where:{project_id:input.projectId,content_item_id:input.contentItemId,outcome:'published'},include:{channel:true,content_item:{select:{channel_id:true,project_id:true}}}});
    const channelConfig=z.record(z.string(),z.unknown()).safeParse(fact?.channel?.config);
    if(!fact?.channel||fact.channel.project_id!==input.projectId||fact.channel.type!=='vk'||!fact.channel.is_active||fact.content_item.project_id!==input.projectId||fact.content_item.channel_id!==fact.channel.id||!fact.published_at||!channelConfig.success||extractNormalizedVkAccountId(channelConfig.data)!==config.accountId||!fact.provider_object_id||!/^clip-[1-9]\d{0,18}_[1-9]\d{0,18}$/.test(fact.provider_object_id)||!fact.provider_object_id.startsWith(`clip${config.accountId}_`)||fact.public_url!==`https://vk.com/${fact.provider_object_id}`)throw Error('VK_METRICS_FACT_UNCONFIRMED');
    const hash=createHash('sha256').update(JSON.stringify([input.projectId,input.contentItemId,fact.channel.id,input.requestId])).digest('hex');
    const checkpoint=`vk_lifetime_${hash}`,key=`vk-clip-metrics:${hash}`;
    const where={project_id_content_item_id_channel_id_checkpoint:{project_id:input.projectId,content_item_id:input.contentItemId,channel_id:fact.channel.id,checkpoint}};
    const existing=await prisma.metricSnapshot.findUnique({where});
    if(existing)return{snapshot:existing,replayed:true};
    const observed=await fetchVkClipMetrics(config,{objectId:fact.provider_object_id,requestId:input.requestId});
    const current=await prisma.publicationFact.findFirst({where:{id:fact.id,project_id:input.projectId,outcome:'published',provider_object_id:fact.provider_object_id,public_url:fact.public_url,channel_id:fact.channel.id,updated_at:fact.updated_at}});
    if(!current)throw Error('VK_METRICS_FACT_CHANGED');
    const count=Object.values(observed.metrics).filter(value=>value.status==='observed').length;
    const data={project_id:input.projectId,content_item_id:input.contentItemId,channel_id:fact.channel.id,checkpoint,scheduled_for:null,captured_at:new Date(observed.capturedAt),collection_mode:'automatic',source:'public_page',collection_status:count===7?'collected':count>0?'partial':'unknown',evidence_ref:observed.source,idempotency_key:key,window_start:fact.published_at,window_end:new Date(observed.capturedAt),late:false,metrics:{schema_version:1,values:observed.metrics,publication_fact_id:fact.id,provider_object_id:observed.objectId,protocol:observed.protocol,window:'lifetime',published_at:fact.published_at.toISOString(),captured_at:observed.capturedAt}};
    try{return{snapshot:await prisma.metricSnapshot.create({data}),replayed:false};}
    catch(error:unknown){
        if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002'){
            const replay=await prisma.metricSnapshot.findUnique({where});
            if(replay)return{snapshot:replay,replayed:true};
        }
        throw Error('VK_METRICS_SAVE_FAILED');
    }
}
