import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { tr } from '@aibo/words'

/**
 * One part of the window. When something goes wrong while it is drawn, the rest of the app goes on,
 * and only this part says so.
 */
export class Part extends Component<{ children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  /** When somebody last asked to open it again. Nothing reloads the page without that. */
  tried = -Infinity
  override componentDidCatch() {
    // Failed again at once. A fresh page can still help, for example on a phone that has been open
    // since before the app was updated.
    if (performance.now() - this.tried < 3000) location.reload()
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="aibo-part" role="alert">
        {tr('Something went wrong here.')}
        <button
          type="button"
          className="aibo-again"
          onClick={() => {
            this.tried = performance.now()
            this.setState({ failed: false })
          }}
        >
          <RotateCw size={16} />
          {tr('Open again')}
        </button>
      </div>
    )
  }
}
