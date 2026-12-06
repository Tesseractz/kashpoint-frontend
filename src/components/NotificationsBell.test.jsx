import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Opening the till used to send ten requests at once, five of them the bell's
// counts, and the server answered them in a queue (2026-12-06). The bell now
// waits a few seconds, or until it is opened.

const { api } = vi.hoisted(() => ({
  api: {
    AlertsAPI: { getLowStock: vi.fn() },
    NotificationsAPI: { status: vi.fn(), getSettings: vi.fn(), sendLowStockAlert: vi.fn() },
    PlanAPI: { get: vi.fn() },
    PrivacyAPI: { updateSettings: vi.fn() },
    PushAPI: { test: vi.fn() },
    ReportsAPI: { get: vi.fn() },
  },
}))
vi.mock('../api/client', () => api)
vi.mock('../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }))
vi.mock('../lib/push', () => ({ enrollPushNotifications: vi.fn(), isPushSupported: () => false }))

import NotificationsBell, { BELL_START_DELAY_MS } from './NotificationsBell'

const flush = () => act(async () => { await Promise.resolve() })

function renderBell() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <NotificationsBell />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('NotificationsBell start-up', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    for (const group of Object.values(api)) for (const fn of Object.values(group)) fn.mockReset()
    api.NotificationsAPI.status.mockResolvedValue({ email_configured: true })
    api.NotificationsAPI.getSettings.mockResolvedValue({ low_stock_threshold: 10 })
    api.PlanAPI.get.mockResolvedValue({ limits: { low_stock_alerts: true } })
    api.AlertsAPI.getLowStock.mockResolvedValue([])
    api.ReportsAPI.get.mockResolvedValue({ total_sales: 0 })
  })
  afterEach(() => vi.useRealTimers())

  it('leaves the server to the page for the first few seconds', async () => {
    renderBell()
    await flush()
    expect(api.NotificationsAPI.status).not.toHaveBeenCalled()
    expect(api.NotificationsAPI.getSettings).not.toHaveBeenCalled()
    expect(api.ReportsAPI.get).not.toHaveBeenCalled()
    expect(api.AlertsAPI.getLowStock).not.toHaveBeenCalled()

    await act(async () => { vi.advanceTimersByTime(BELL_START_DELAY_MS) })
    await flush()
    expect(api.NotificationsAPI.status).toHaveBeenCalledTimes(1)
    expect(api.NotificationsAPI.getSettings).toHaveBeenCalledTimes(1)
    expect(api.ReportsAPI.get).toHaveBeenCalledTimes(1)
  })

  it('loads at once when the bell is opened', async () => {
    renderBell()
    await flush()
    fireEvent.click(screen.getByLabelText('Notifications'))
    await flush()
    expect(api.NotificationsAPI.status).toHaveBeenCalledTimes(1)
    expect(api.ReportsAPI.get).toHaveBeenCalledTimes(1)
  })
})
