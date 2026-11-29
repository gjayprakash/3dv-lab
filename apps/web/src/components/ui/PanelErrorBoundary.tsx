import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'

interface BoundaryProps {
  readonly children: ReactNode
  readonly title: string
  readonly onReset?: () => void
}

/**
 * Keeps a failing panel from taking down the app.
 *
 * PDF handling is the motivating case: a malformed plan or mood board can throw
 * from inside a panel's render tree, and without a boundary that would blank
 * the whole page rather than one section. Shared by the rail and the phone's
 * library, which show the same panels in two arrangements.
 */
export class PanelErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  public constructor(props: BoundaryProps) {
    super(props)
    this.state = { error: null }
  }

  public static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  public override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.title}:`, error, info.componentStack)
  }

  private readonly reset = (): void => {
    this.setState({ error: null })
    this.props.onReset?.()
  }

  public override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-[12px] text-red-200">
        <p className="flex items-center gap-2 font-semibold">
          <TriangleAlert size={14} /> {this.props.title}
        </p>
        <p className="mt-1 break-words text-red-200/80">{error.message}</p>
        <button
          type="button"
          onClick={this.reset}
          className="mt-2 rounded-md border border-red-400/40 px-2 py-1 font-medium text-red-100 hover:bg-red-500/20"
        >
          Try again
        </button>
      </div>
    )
  }
}
