import { Link } from 'react-router-dom'
import { usePageTitle } from '../lib/usePageTitle'

export function NotFoundPage() {
  usePageTitle('Page not found')
  return (
    <div className="mt-8 text-center">
      <h1 className="page-title">Page not found</h1>
      <p className="mt-2 text-stone-600">It may have been removed, or it may be private.</p>
      <Link to="/" className="link mt-4 inline-block">
        Back to home
      </Link>
    </div>
  )
}
