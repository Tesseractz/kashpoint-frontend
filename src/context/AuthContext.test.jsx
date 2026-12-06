import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'

// Found on 2026-12-06: after signing up, an owner saw a cashier's three tabs
// for minutes. The profile (which carries the role) was fetched with a
// 10-second limit that gave up for good, and a cold or busy server takes
// longer than that; it was also requested four times at once on every open.

const { supabaseMock, ProfileAPIMock } = vi.hoisted(() => ({
  supabaseMock: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signOut: vi.fn().mockResolvedValue({}),
    },
  },
  ProfileAPIMock: { get: vi.fn() },
}))

vi.mock('../lib/supabase', () => ({
  supabase: supabaseMock,
  recoveryInUrl: false,
  confirmedInUrl: false,
  authErrorInUrl: null,
}))
vi.mock('../api/client', () => ({ ProfileAPI: ProfileAPIMock }))

import { AuthProvider, useAuth, profileQueryOptions } from './AuthContext'

const session = (id = 'u1') => ({ access_token: 'tok', user: { id, email: `${id}@example.com` } })
const timeout = () => Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' })

function Menu() {
  const { isAdmin, profile, signOut } = useAuth()
  return (
    <div>
      <span data-testid="menu">{isAdmin ? 'owner' : 'cashier'}</span>
      <span data-testid="store">{profile?.store_name ?? ''}</span>
      <button onClick={signOut}>out</button>
    </div>
  )
}

// What the till does: reads the same profile for the receipt header.
function Till() {
  const q = useQuery(profileQueryOptions)
  return <span data-testid="till">{q.data?.store_name ?? ''}</span>
}

let client
function renderApp(children = <Menu />) {
  client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  )
}

describe('AuthContext profile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: session() }, error: null })
  })

  it('keeps asking when the server is slow, instead of leaving the owner on a cashier menu', async () => {
    ProfileAPIMock.get
      .mockRejectedValueOnce(timeout())
      .mockResolvedValueOnce({ role: 'admin', store_name: 'Spaza' })
    renderApp()
    expect(screen.getByTestId('menu').textContent).toBe('cashier')
    await waitFor(() => expect(screen.getByTestId('menu').textContent).toBe('owner'), { timeout: 4000 })
    expect(ProfileAPIMock.get).toHaveBeenCalledTimes(2)
  })

  it('asks once for the whole app, even with the till reading it too', async () => {
    ProfileAPIMock.get.mockResolvedValue({ role: 'admin', store_name: 'Spaza' })
    renderApp(
      <>
        <Menu />
        <Till />
        <Till />
      </>
    )
    await waitFor(() => expect(screen.getAllByTestId('till')[1].textContent).toBe('Spaza'))
    expect(screen.getByTestId('menu').textContent).toBe('owner')
    expect(ProfileAPIMock.get).toHaveBeenCalledTimes(1)
  })

  it('does not keep retrying a login the server rejected', async () => {
    ProfileAPIMock.get.mockRejectedValue(Object.assign(new Error('401'), { response: { status: 401 } }))
    renderApp()
    await waitFor(() => expect(ProfileAPIMock.get).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 1300))
    expect(ProfileAPIMock.get).toHaveBeenCalledTimes(1)
  })

  it('shows the role this device last saw for the user while the server answers', async () => {
    localStorage.setItem('kashpoint.profile.v1', JSON.stringify({ userId: 'u1', profile: { role: 'admin' } }))
    ProfileAPIMock.get.mockReturnValue(new Promise(() => {})) // never answers
    renderApp()
    await waitFor(() => expect(screen.getByTestId('menu').textContent).toBe('owner'))
  })

  it('never shows another user the remembered role', async () => {
    localStorage.setItem('kashpoint.profile.v1', JSON.stringify({ userId: 'someone-else', profile: { role: 'admin' } }))
    ProfileAPIMock.get.mockReturnValue(new Promise(() => {}))
    renderApp()
    await waitFor(() => expect(supabaseMock.auth.getSession).toHaveBeenCalled())
    expect(screen.getByTestId('menu').textContent).toBe('cashier')
  })

  it('signing out empties everything the session loaded', async () => {
    ProfileAPIMock.get.mockResolvedValue({ role: 'admin', store_name: 'Spaza' })
    renderApp()
    await waitFor(() => expect(screen.getByTestId('menu').textContent).toBe('owner'))
    client.setQueryData(['all-sales'], [{ id: 1 }])
    await act(async () => screen.getByText('out').click())
    expect(client.getQueryData(['all-sales'])).toBeUndefined()
    expect(client.getQueryData(['profile'])).toBeUndefined()
    expect(screen.getByTestId('menu').textContent).toBe('cashier')
  })
})
