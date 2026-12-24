import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import type { CronJob } from '@tenshu/shared'
import { ThemedPageHeader } from '@/components/ThemedPageHeader'
import { ThemedCard } from '@/components/ThemedCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Pause, Play, RefreshCw } from 'lucide-react'
import { useTheme } from '@/hooks/useTheme'

type CronAction =
  | { kind: 'toggle'; id: string; enabled: boolean; name: string }
  | { kind: 'run'; id: string; name: string }

function isCronJob(value: unknown): value is CronJob {
  if (!value || typeof value !== 'object') return false
  const job = value as Record<string, unknown>
  return (
    typeof job.id === 'string' &&
    /^[\w-]{1,64}$/.test(job.id) &&
    typeof job.name === 'string' &&
    typeof job.schedule === 'string' &&
    typeof job.enabled === 'boolean' &&
    (job.lastRun === undefined || typeof job.lastRun === 'string') &&
    (job.nextRun === undefined || typeof job.nextRun === 'string') &&
    (job.lastStatus === undefined ||
      job.lastStatus === 'success' ||
      job.lastStatus === 'error')
  )
}

async function fetchCronJobs(): Promise<CronJob[]> {
  const response = await fetch('/api/cron')
  if (!response.ok) throw new Error('Cron list request failed')
  const data: unknown = await response.json()
  if (!Array.isArray(data) || !data.every(isCronJob)) {
    throw new Error('Invalid cron list response')
  }
  return data
}

async function executeCronAction(action: CronAction): Promise<void> {
  const url = `/api/cron/${encodeURIComponent(action.id)}`
  const response =
    action.kind === 'toggle'
      ? await fetch(url, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: action.enabled }),
        })
      : await fetch(`${url}/run`, { method: 'POST' })
  if (!response.ok) throw new Error('Cron action request failed')
  const data: unknown = await response.json()
  if (
    typeof data !== 'object' ||
    data === null ||
    !('ok' in data) ||
    data.ok !== true
  ) {
    throw new Error('Cron action was not acknowledged')
  }
}

export function Cron() {
  const queryClient = useQueryClient()
  const { theme } = useTheme()
  const accent =
    theme === 'warroom' ? '#f59e0b' : theme === 'deck' ? '#06b6d4' : '#f472b6'

  const {
    data: jobs,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useQuery<CronJob[]>({
    queryKey: ['cron'],
    queryFn: fetchCronJobs,
    refetchInterval: 10000,
  })

  const actionMutation = useMutation({
    mutationFn: executeCronAction,
    // Reconcile the actual server state, even when the request failed.
    // Never retry a potentially already-executed mutation automatically.
    retry: false,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cron'] }),
  })

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-zinc-400">Loading cron jobs...</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <h1 className="sr-only">Scheduled Operations</h1>
      <ThemedPageHeader kanji="定時任務" title="SCHEDULED OPS" />

      {isError && (
        <ThemedCard>
          <div role="alert" className="space-y-3">
            <p className="font-medium text-zinc-100">
              Could not load cron jobs
            </p>
            <p className="text-sm text-zinc-400">
              {jobs
                ? 'Showing the last successful results. Operations are disabled until the schedule is refreshed.'
                : 'Check that OpenClaw is configured and reachable, then retry.'}
            </p>
            <Button
              variant="outline"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              {isFetching ? 'Retrying...' : 'Retry'}
            </Button>
          </div>
        </ThemedCard>
      )}

      {actionMutation.isError && (
        <ThemedCard>
          <p role="alert" className="text-sm text-zinc-100">
            Could not confirm{' '}
            {actionMutation.variables?.kind === 'run'
              ? 'run request'
              : 'schedule update'}{' '}
            for {actionMutation.variables?.name}. Check the current schedule and
            run status before trying again.
          </p>
        </ThemedCard>
      )}
      {actionMutation.isSuccess && (
        <ThemedCard>
          <p role="status" className="text-sm text-zinc-100">
            {actionMutation.variables?.kind === 'run'
              ? 'Run requested'
              : 'Schedule update acknowledged'}{' '}
            for {actionMutation.variables?.name}.
          </p>
        </ThemedCard>
      )}

      {!jobs ? null : jobs.length === 0 ? (
        <p className="text-zinc-500">No cron jobs configured</p>
      ) : (
        <div className="grid gap-4">
          {jobs.map((job) => (
            <ThemedCard key={job.id}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-zinc-100">{job.name}</span>
                  <Badge
                    variant="outline"
                    className="text-xs font-mono"
                    style={{ borderColor: `${accent}44`, color: accent }}
                  >
                    {job.schedule}
                  </Badge>
                  {job.lastStatus && (
                    <Badge
                      variant="outline"
                      className={`text-xs ${
                        job.lastStatus === 'success'
                          ? 'text-emerald-500 border-emerald-500'
                          : 'text-red-500 border-red-500'
                      }`}
                    >
                      {job.lastStatus}
                    </Badge>
                  )}
                  {!job.enabled && (
                    <Badge
                      variant="outline"
                      className="text-xs text-zinc-500 border-zinc-500"
                    >
                      paused
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      actionMutation.mutate({
                        kind: 'toggle',
                        id: job.id,
                        name: job.name,
                        enabled: !job.enabled,
                      })
                    }
                    aria-label={`${job.enabled ? 'Pause' : 'Resume'} ${job.name}`}
                    disabled={isError || actionMutation.isPending}
                  >
                    {job.enabled ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      actionMutation.mutate({
                        kind: 'run',
                        id: job.id,
                        name: job.name,
                      })
                    }
                    aria-label={`Run ${job.name} now`}
                    disabled={isError || actionMutation.isPending}
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </div>
              </div>
              <div className="flex gap-4 mt-3 text-xs text-zinc-500">
                {job.nextRun && (
                  <span>Next: {new Date(job.nextRun).toLocaleString()}</span>
                )}
                {job.lastRun && (
                  <span>Last: {new Date(job.lastRun).toLocaleString()}</span>
                )}
              </div>
            </ThemedCard>
          ))}
        </div>
      )}
    </div>
  )
}
