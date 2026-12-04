import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { PLAN_REQUIRED_EVENT, api } from '../lib/api'

const BillingContext = createContext(null)

/**
 * The account's plan, trial and usage, for the trial banner and the Billing page. When the server
 * refuses something the plan does not include, `notice` holds its message until it is dismissed.
 */
export function BillingProvider({ children }) {
  const [billing, setBilling] = useState(null)
  const [notice, setNotice] = useState(null)

  const refresh = useCallback(() => api('/billing').then(setBilling).catch(() => {}), [])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    const onRefused = (e) => { setNotice(e.detail); refresh() }
    window.addEventListener(PLAN_REQUIRED_EVENT, onRefused)
    return () => window.removeEventListener(PLAN_REQUIRED_EVENT, onRefused)
  }, [refresh])

  const clearNotice = useCallback(() => setNotice(null), [])
  const value = useMemo(() => ({ billing, setBilling, refresh, notice, clearNotice }), [billing, refresh, notice, clearNotice])
  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useBilling = () => useContext(BillingContext)
