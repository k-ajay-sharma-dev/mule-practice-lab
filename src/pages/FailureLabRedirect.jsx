import { Navigate, useSearchParams } from 'react-router-dom'

// The Failure Lab is now production incidents in the Platform Lab: old links go to the same failure there.
export default function FailureLabRedirect() {
  const [params] = useSearchParams()
  const f = params.get('f')
  return <Navigate to={f ? `/platform-lab?lab=${encodeURIComponent(`fx-${f}`)}` : `/platform-lab?incidents=${encodeURIComponent(params.get('sys') ?? '')}`} replace />
}
