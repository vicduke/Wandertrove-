import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

/** Shows a friendly message instead of a blank page if a screen crashes. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="mt-8 text-center">
        <h1 className="page-title">Something went wrong</h1>
        <p className="mt-2 text-stone-600">This page hit an unexpected problem. Your saved trips are safe.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn btn-primary mt-4">
          Reload the page
        </button>
      </div>
    )
  }
}
