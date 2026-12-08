import { useLayoutEffect, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { publicationTasksApi } from '../api'

type TaskScope = { projectId: number; taskId: number }
type CriticRequest = { scope: TaskScope; text: string }
type FixResult<Review> = { updated_text?: string; critic_review?: Review }
type Options<Review> = {
    projectId?: number;
    taskId?: number | null;
    reviewText: () => string;
    fixText: () => string;
    onReview: (result: Review) => void;
    onFix: (result: FixResult<Review>) => void;
}
type CriticAction = { mutate: () => void; isPending: boolean }

export function usePublicationTaskCritic<Review>(options: Options<Review>): { review: CriticAction; fix: CriticAction } {
    const { projectId, taskId, reviewText, fixText, onReview, onFix } = options
    const currentScope = useRef<TaskScope | null>(null)
    const client = useQueryClient()

    function refresh({ projectId, taskId }: TaskScope): void {
        void client.invalidateQueries({ queryKey: ['publication_tasks', projectId] })
        void client.invalidateQueries({ queryKey: ['publication_tasks_by_date', projectId] })
        void client.invalidateQueries({ queryKey: ['publication_task_detail', projectId, taskId] })
    }

    const review = useMutation({
        mutationFn: ({ scope, text }: CriticRequest): Promise<Review> =>
            publicationTasksApi.criticCheck(scope.taskId, { text }),
        onSuccess: (result, { scope }) => {
            if (currentScope.current === scope) onReview(result)
            refresh(scope)
        }
    })
    const fix = useMutation({
        mutationFn: ({ scope, text }: CriticRequest): Promise<FixResult<Review>> =>
            publicationTasksApi.fixWithCritic(scope.taskId, { text }),
        onSuccess: (result, { scope }) => {
            if (currentScope.current === scope) onFix(result)
            refresh(scope)
        }
    })
    const resetReview = review.reset
    const resetFix = fix.reset

    useLayoutEffect(() => {
        currentScope.current = projectId && taskId ? { projectId, taskId } : null
        resetReview()
        resetFix()
        return () => { currentScope.current = null }
    }, [projectId, taskId, resetReview, resetFix])

    return {
        review: {
            mutate: () => {
                if (currentScope.current) review.mutate({ scope: currentScope.current, text: reviewText() })
            },
            isPending: review.isPending
        },
        fix: {
            mutate: () => {
                if (currentScope.current) fix.mutate({ scope: currentScope.current, text: fixText() })
            },
            isPending: fix.isPending
        }
    }
}
