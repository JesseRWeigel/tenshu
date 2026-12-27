import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithProviders } from './helpers'
import { Results } from '../pages/Results'
import { fireEvent, waitFor } from '@testing-library/react'
import { useDemo } from '@/hooks/useDemo'
import { focusManager } from '@tanstack/react-query'

vi.mock('@/hooks/useTheme', async () => {
  const actual = await vi.importActual('@/hooks/useTheme')
  return {
    ...actual,
    useTheme: vi.fn(() => ({ theme: 'warroom', setTheme: vi.fn() })),
  }
})
vi.mock('@/hooks/useDemo', () => ({
  useDemo: vi.fn(() => ({ isDemo: true })),
}))
vi.mock('@/hooks/useMockData', () => ({
  useMockResults: vi.fn(() => ({
    data: [
      {
        timestamp: '2024-01-01T00:00:00Z',
        cycle: 1,
        task: 'code-review',
        agent: 'Bulma',
        score: 8.5,
        status: 'keep',
        description: 'Reviewed PR #42',
      },
      {
        timestamp: '2024-01-01T01:00:00Z',
        cycle: 2,
        task: 'tool-building',
        agent: 'Senku',
        score: 4.0,
        status: 'discard',
        description: 'Built a tool',
      },
      {
        timestamp: '2024-01-01T02:00:00Z',
        cycle: 3,
        task: 'code-review',
        agent: 'Bulma',
        score: 9.0,
        status: 'keep',
        description: 'Another review',
      },
    ],
    isLoading: false,
  })),
}))

// Mock fetch
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useDemo).mockReturnValue({ isDemo: true })
  mockFetch.mockResolvedValue({
    json: () => Promise.resolve([]),
    ok: true,
  })
})

describe('Results', () => {
  it('renders the battle record header', () => {
    const { getByText } = renderWithProviders(<Results />)
    expect(getByText('BATTLE RECORD')).toBeTruthy()
  })

  it('renders sr-only heading for accessibility', () => {
    const { container } = renderWithProviders(<Results />)
    const srHeading = container.querySelector('.sr-only')
    expect(srHeading?.textContent).toBe('Results')
  })

  it('displays stats cards with correct values', () => {
    const { getByText } = renderWithProviders(<Results />)
    // Total Cycles
    expect(getByText('Total Cycles')).toBeTruthy()
    expect(getByText('3')).toBeTruthy()
    // Kept
    expect(getByText('Kept')).toBeTruthy()
    expect(getByText('2')).toBeTruthy()
    // Success Rate
    expect(getByText('Success Rate')).toBeTruthy()
    expect(getByText('67%')).toBeTruthy()
  })

  it('shows agent filter buttons', () => {
    const { getAllByText } = renderWithProviders(<Results />)
    expect(getAllByText('all').length).toBeGreaterThan(0)
    expect(getAllByText('Bulma').length).toBeGreaterThan(0)
    expect(getAllByText('Senku').length).toBeGreaterThan(0)
  })

  it('filters results by agent when filter clicked', () => {
    const { container } = renderWithProviders(<Results />)
    // Find the filter buttons area (gap-1 container)
    const filterButtons = container.querySelectorAll(
      '.flex.items-center.gap-1 button',
    )
    // Click the "Bulma" filter (second button after "all")
    const bulmaBtn = Array.from(filterButtons).find(
      (b) => b.textContent === 'Bulma',
    )
    expect(bulmaBtn).toBeTruthy()
    fireEvent.click(bulmaBtn!)
    // After filtering to Bulma, should see Bulma's results only
    const rows = container.querySelectorAll('tbody tr')
    expect(rows.length).toBe(2)
  })

  it('renders results table with correct columns', () => {
    const { getByText } = renderWithProviders(<Results />)
    expect(getByText('Time')).toBeTruthy()
    expect(getByText('Cycle')).toBeTruthy()
    expect(getByText('Task')).toBeTruthy()
    expect(getByText('Agent')).toBeTruthy()
    expect(getByText('Score')).toBeTruthy()
    expect(getByText('Status')).toBeTruthy()
    expect(getByText('Description')).toBeTruthy()
  })

  it('renders score trend chart', () => {
    const { getByText } = renderWithProviders(<Results />)
    expect(getByText(/Score Trend/)).toBeTruthy()
  })

  it('renders task type performance breakdown', () => {
    const { getByText } = renderWithProviders(<Results />)
    expect(getByText('Task Type Performance')).toBeTruthy()
  })
})

const liveRow = {
  timestamp: '2024-01-01T00:00:00Z',
  cycle: 1,
  task: 'benchmark',
  agent: 'Synthetic',
  score: 8.5,
  status: 'keep',
  description: 'Synthetic live result',
}

describe('live results recovery', () => {
  beforeEach(() => {
    vi.mocked(useDemo).mockReturnValue({ isDemo: false })
  })

  it('distinguishes failed fetches from an empty result and retries', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, json: async () => [] })
    const { findByRole, queryByText, getByRole, findByText, queryByRole } =
      renderWithProviders(<Results />)
    expect(await findByRole('alert')).toBeTruthy()
    expect(queryByText('Total Cycles')).toBeNull()
    expect(queryByText(/No results yet/)).toBeNull()
    mockFetch.mockResolvedValue({ ok: true, json: async () => [liveRow] })
    fireEvent.click(getByRole('button', { name: 'Retry' }))
    expect(await findByText('Synthetic live result')).toBeTruthy()
    expect(queryByRole('alert')).toBeNull()
  })

  it.each([
    null,
    {},
    [null],
    [{ ...liveRow, score: 'bad' }],
    [{ ...liveRow, status: 'unknown' }],
  ])('rejects malformed results: %j', async (rows) => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => rows })
    const { findByRole, queryByText } = renderWithProviders(<Results />)
    expect(await findByRole('alert')).toBeTruthy()
    expect(queryByText('Total Cycles')).toBeNull()
  })

  it('preserves the best kept score before the chart window and ratchets upward only on keeps', async () => {
    const rows = [
      { ...liveRow, score: 9.5 },
      { ...liveRow, cycle: 2, score: 10, status: 'discard' },
      ...Array.from({ length: 20 }, (_, i) => ({
        ...liveRow,
        cycle: i + 3,
        score: i === 10 ? 9.8 : 6,
        status: i === 10 ? 'keep' : 'discard',
      })),
    ]
    mockFetch.mockResolvedValue({ ok: true, json: async () => rows })
    const { container, findByText } = renderWithProviders(<Results />)
    await findByText('Score Trend (last 20)')
    const line = container.querySelector('polyline[stroke-dasharray="2,2"]')
    const points = line?.getAttribute('points')?.split(' ') ?? []
    expect(points).toHaveLength(20)
    const levels = points.map((point) => Number(point.split(',')[1]))
    for (const y of levels.slice(0, 10)) expect(y).toBeCloseTo(4)
    for (const y of levels.slice(10)) expect(y).toBeCloseTo(1.6)
  })

  it('computes the ratchet floor from the selected agent history', async () => {
    const rows = [
      { ...liveRow, score: 9.5, agent: 'Alpha' },
      { ...liveRow, cycle: 2, score: 8, agent: 'Beta' },
      ...Array.from({ length: 20 }, (_, i) => ({
        ...liveRow,
        cycle: i + 3,
        score: 7,
        agent: 'Beta',
        status: 'keep',
      })),
    ]
    mockFetch.mockResolvedValue({ ok: true, json: async () => rows })
    const { container, findByRole } = renderWithProviders(<Results />)
    fireEvent.click(await findByRole('button', { name: 'Beta' }))
    const line = container.querySelector('polyline[stroke-dasharray="2,2"]')
    const points = line?.getAttribute('points')?.split(' ') ?? []
    expect(points).toHaveLength(20)
    for (const point of points)
      expect(Number(point.split(',')[1])).toBeCloseTo(16)
  })

  it('groups task names that collide with object prototype properties', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [{ ...liveRow, task: 'constructor' }],
    })
    const { findByText } = renderWithProviders(<Results />)
    expect(await findByText('Task Type Performance')).toBeTruthy()
  })

  it('uses the last successful rows after an invalidated refresh then recovers to true empty', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => [liveRow] })
    const { findByText, getByRole, findByRole, queryByRole, queryByText } =
      renderWithProviders(<Results />)
    expect(await findByText('Synthetic live result')).toBeTruthy()
    mockFetch.mockResolvedValue({ ok: true, json: async () => null })
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    focusManager.setFocused(undefined)
    expect(await findByRole('alert', {}, { timeout: 2000 })).toBeTruthy()
    expect(await findByText(/last successful results/)).toBeTruthy()
    expect(await findByText('Synthetic live result')).toBeTruthy()
    mockFetch.mockResolvedValue({ ok: true, json: async () => [] })
    fireEvent.click(getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(queryByRole('alert')).toBeNull())
    expect(await findByText(/No results yet/)).toBeTruthy()
    expect(queryByText('Synthetic live result')).toBeNull()
  })
})
