import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders } from './helpers'
import { focusManager } from '@tanstack/react-query'
import { Cron } from '../pages/Cron'
import { fireEvent, waitFor } from '@testing-library/react'
import type { CronJob } from '@tenshu/shared'

vi.mock('@/hooks/useTheme', async () => {
  const actual = await vi.importActual('@/hooks/useTheme')
  return {
    ...actual,
    useTheme: vi.fn(() => ({ theme: 'warroom', setTheme: vi.fn() })),
  }
})

const mockJobs: CronJob[] = [
  {
    id: 'job-1',
    name: 'Orchestrate Cycle',
    schedule: '*/30 * * * *',
    enabled: true,
    lastRun: '2024-01-01T10:00:00Z',
    nextRun: '2024-01-01T10:30:00Z',
    lastStatus: 'success',
  },
  {
    id: 'job-2',
    name: 'Health Check',
    schedule: '0 * * * *',
    enabled: false,
    lastStatus: 'error',
  },
]

// Mock fetch
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve(mockJobs),
    ok: true,
  })
})

describe('Cron', () => {
  it('renders loading state initially', () => {
    mockFetch.mockResolvedValue({
      json: () => new Promise(() => {}),
      ok: true,
    })
    const { getByText } = renderWithProviders(<Cron />)
    expect(getByText('Loading cron jobs...')).toBeTruthy()
  })

  it('renders the scheduled ops header', async () => {
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('SCHEDULED OPS')).toBeTruthy()
  })

  it('renders sr-only heading for accessibility', async () => {
    const { container, findByText } = renderWithProviders(<Cron />)
    await findByText('SCHEDULED OPS')
    const srHeading = container.querySelector('.sr-only')
    expect(srHeading?.textContent).toBe('Scheduled Operations')
  })

  it('displays job names', async () => {
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('Orchestrate Cycle')).toBeTruthy()
    expect(await findByText('Health Check')).toBeTruthy()
  })

  it('displays cron schedules', async () => {
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('*/30 * * * *')).toBeTruthy()
    expect(await findByText('0 * * * *')).toBeTruthy()
  })

  it('displays last status badges', async () => {
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('success')).toBeTruthy()
    expect(await findByText('error')).toBeTruthy()
  })

  it('shows paused badge for disabled jobs', async () => {
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('paused')).toBeTruthy()
  })

  it('shows empty state when no jobs', async () => {
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve([]),
      ok: true,
    })
    const { findByText } = renderWithProviders(<Cron />)
    expect(await findByText('No cron jobs configured')).toBeTruthy()
  })

  it('distinguishes HTTP failure from an empty schedule and retries', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: 'openclaw unavailable' }),
    })
    const { findByRole, findByText, queryByText } = renderWithProviders(
      <Cron />,
    )
    expect((await findByRole('alert')).textContent).toContain(
      'Could not load cron jobs',
    )
    expect(queryByText('No cron jobs configured')).toBeNull()
    fireEvent.click(await findByRole('button', { name: 'Retry' }))
    expect(await findByText('Orchestrate Cycle')).toBeTruthy()
  })

  it.each([
    [{ error: 'bad payload' }],
    [[null]],
    [[{ ...mockJobs[0], enabled: 'false' }]],
  ])('rejects malformed successful cron list (%j)', async (payload) => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(payload),
    })
    const { findByRole, queryByText } = renderWithProviders(<Cron />)
    expect((await findByRole('alert')).textContent).toContain(
      'Could not load cron jobs',
    )
    expect(queryByText('No cron jobs configured')).toBeNull()
  })

  it('reports network failure without displaying an empty list', async () => {
    mockFetch.mockRejectedValue(new Error('offline'))
    const { findByRole, queryByText } = renderWithProviders(<Cron />)
    expect((await findByRole('alert')).textContent).toContain(
      'Could not load cron jobs',
    )
    expect(queryByText('No cron jobs configured')).toBeNull()
  })

  it('marks the cached list stale and disables operations until retry succeeds', async () => {
    const { findByText, findByRole, queryByRole } = renderWithProviders(
      <Cron />,
    )
    expect(await findByText('Orchestrate Cycle')).toBeTruthy()
    mockFetch.mockRejectedValue(new Error('offline'))
    try {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
      expect((await findByRole('alert')).textContent).toContain(
        'Showing the last successful results',
      )
      expect(
        (
          (await findByRole('button', {
            name: 'Run Orchestrate Cycle now',
          })) as HTMLButtonElement
        ).disabled,
      ).toBe(true)
      expect(
        (
          (await findByRole('button', {
            name: 'Pause Orchestrate Cycle',
          })) as HTMLButtonElement
        ).disabled,
      ).toBe(true)
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockJobs),
      })
      fireEvent.click(await findByRole('button', { name: 'Retry' }))
      await waitFor(() => expect(queryByRole('alert')).toBeNull())
      expect(
        (
          (await findByRole('button', {
            name: 'Run Orchestrate Cycle now',
          })) as HTMLButtonElement
        ).disabled,
      ).toBe(false)
    } finally {
      focusManager.setFocused(undefined)
    }
  })

  it.each([
    ['Pause Orchestrate Cycle', false, 500, { error: 'cli failed' }],
    ['Run Orchestrate Cycle now', false, 500, { error: 'cli failed' }],
    ['Run Orchestrate Cycle now', true, 200, { ok: false }],
  ] as const)(
    'does not report success for %s failure',
    async (name, ok, status, body) => {
      const { findByRole, findByText, queryByRole } = renderWithProviders(
        <Cron />,
      )
      await findByText('Orchestrate Cycle')
      mockFetch.mockClear()
      mockFetch.mockResolvedValueOnce({
        ok,
        status,
        json: () => Promise.resolve(body),
      })
      fireEvent.click(await findByRole('button', { name }))
      expect((await findByRole('alert')).textContent).toContain(
        'Could not confirm',
      )
      expect(queryByRole('status')).toBeNull()
      expect(
        mockFetch.mock.calls.filter(
          ([, opts]) => opts?.method === 'POST' || opts?.method === 'PUT',
        ),
      ).toHaveLength(1)
      expect(await findByText('Orchestrate Cycle')).toBeTruthy()
    },
  )

  it('confirms only an acknowledged run and refreshes actual data', async () => {
    const { findByRole, findByText } = renderWithProviders(<Cron />)
    await findByText('Orchestrate Cycle')
    mockFetch.mockClear()
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true }),
    })
    fireEvent.click(
      await findByRole('button', { name: 'Run Orchestrate Cycle now' }),
    )
    expect((await findByRole('status')).textContent).toContain('Run requested')
    expect(mockFetch.mock.calls.some(([url]) => url === '/api/cron')).toBe(true)
  })

  it('calls toggle mutation when play/pause button is clicked', async () => {
    const { findByText, container } = renderWithProviders(<Cron />)
    await findByText('Orchestrate Cycle')
    // Reset mock after initial data fetch calls
    mockFetch.mockClear()
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve(mockJobs),
      ok: true,
    })
    // Find all buttons - first two per job (toggle + run)
    const buttons = container.querySelectorAll('button')
    expect(buttons.length).toBeGreaterThanOrEqual(2)
    // Click the first toggle button (pause for enabled job)
    fireEvent.click(buttons[0])
    // Mutation fires asynchronously
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/cron/job-1',
        expect.objectContaining({
          method: 'PUT',
        }),
      )
    })
  })

  it('calls run mutation when refresh button is clicked', async () => {
    const { findByText, container } = renderWithProviders(<Cron />)
    await findByText('Orchestrate Cycle')
    // Reset mock after initial data fetch calls
    mockFetch.mockClear()
    mockFetch.mockResolvedValue({
      json: () => Promise.resolve(mockJobs),
      ok: true,
    })
    const buttons = container.querySelectorAll('button')
    // Second button per job is the run button
    fireEvent.click(buttons[1])
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/cron/job-1/run',
        expect.objectContaining({
          method: 'POST',
        }),
      )
    })
  })
})
