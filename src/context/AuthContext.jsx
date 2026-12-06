import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, recoveryInUrl } from '../lib/supabase'
import { ProfileAPI } from '../api/client'
import { readCachedProfile, writeCachedProfile, clearCachedProfile } from '../lib/profileCache'

const AuthContext = createContext(null)

export const PROFILE_QUERY_KEY = ['profile']

// The profile carries the user's role, so it decides the menu: until it
// arrives an owner sees a cashier's three tabs. It used to be fetched with a
// 10-second limit that gave up for good, and on Render's free instance the
// first answer after a sign-up or a quiet spell takes longer than that, so the
// owner's tabs stayed missing for minutes, until some unrelated auth event
// asked again. It was also asked for four times at once on every open, which
// queued the server behind it (measured 2026-12-06).
//
// Now it is one query for the whole app (the till and the cash-up share it),
// and it keeps asking, a little slower each time, until it gets an answer.
// A rejected login (401/403) is not retried; signing in again fixes that.
export const profileQueryOptions = {
  queryKey: PROFILE_QUERY_KEY,
  queryFn: () => ProfileAPI.get(),
  staleTime: 60_000,
  retry: (_failures, error) => {
    const status = error?.response?.status
    return status !== 401 && status !== 403
  },
  retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState(null)
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)
  // True from the first render when the page was opened from a password
  // recovery link. A recovery link also creates a real session, so without
  // this flag the app cannot tell 'reset your password' apart from a normal
  // sign-in and just drops the user on the dashboard.
  const [passwordRecovery, setPasswordRecovery] = useState(recoveryInUrl)

  // Whoever was signed in on this tab before. When that changes, everything
  // the previous person's requests left in the query cache goes with them.
  const lastUserId = useRef(null)
  const noteUser = (nextUser) => {
    const nextId = nextUser?.id ?? null
    if (lastUserId.current && lastUserId.current !== nextId) queryClient.clear()
    lastUserId.current = nextId
  }

  const profileQuery = useQuery({ ...profileQueryOptions, enabled: !!user })

  // The role this device last saw for THIS user, so an owner is not shown a
  // cashier's navigation while the request runs.
  const remembered = useMemo(() => (user?.id ? readCachedProfile(user.id) : null), [user?.id])
  const profile = profileQuery.data ?? remembered

  useEffect(() => {
    if (user?.id && profileQuery.data) writeCachedProfile(user.id, profileQuery.data)
  }, [user?.id, profileQuery.data])

  useEffect(() => {
    const loadSession = async () => {
      try {
        console.log('[AuthContext] Loading session...')
        const { data: { session }, error } = await supabase.auth.getSession()
        console.log('[AuthContext] Session loaded:', { hasSession: !!session, hasUser: !!session?.user, error })
        
        if (error) {
          console.error('[AuthContext] Session error:', error)
        }
        noteUser(session?.user)
        setSession(session)
        setUser(session?.user ?? null)
        setLoading(false)  // The profile loads on its own (profileQuery), never blocking this
      } catch (error) {
        console.error('[AuthContext] Error loading session:', error)
        setLoading(false)  // Always complete loading
      }
    }
    
    loadSession()

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      try {
        console.log('[AuthContext] Auth state changed:', { event: _event, hasSession: !!session, hasUser: !!session?.user })
        // Backstop for the case where the fragment was already gone by the
        // time this module loaded: supabase-js announces recovery itself.
        if (_event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
        noteUser(session?.user)
        setSession(session)
        setUser(session?.user ?? null)
        setLoading(false)
      } catch (error) {
        console.error('[AuthContext] Error in auth state change:', error)
        setLoading(false)
      }
    })

    return () => subscription?.unsubscribe?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Called once the new password has actually been saved, so the app stops
  // holding the user on the reset screen.
  const endPasswordRecovery = () => setPasswordRecovery(false)

  const signOut = async () => {
    setPasswordRecovery(false)
    clearCachedProfile()
    await supabase.auth.signOut()
    noteUser(null)
    queryClient.clear()
    setUser(null)
    setSession(null)
  }

  const value = {
    user,
    session,
    loading: loading,  // Don't block on profile loading - profile can load in background
    // Still asking (retries included), so PlatformRoute waits instead of refusing.
    profileLoading: !!user && profileQuery.isFetching,
    profile,
    role: profile?.role || null,
    isAdmin: profile?.role === 'admin',
    // The admin portal: 'owner' (KashPoint staff) or 'partner' (a hardware
    // reseller who sees the stores they brought in). Server-enforced; this
    // only decides whether the link is shown.
    platformRole: profile?.platform_role || null,
    isPlatformAdmin: !!profile?.platform_role,
    isPlatformOwner: profile?.platform_role === 'owner',
    signOut,
    isAuthenticated: !!user,
    refreshProfile: () => profileQuery.refetch(),
    passwordRecovery,
    endPasswordRecovery,
  }

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
