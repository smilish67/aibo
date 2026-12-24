import { Component, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import { tr } from '@aibo/words'

type Props = {
  children?: ReactNode
  /** For a part that covers the rest of the app: a way out of it. */
  leave?: () => void
}
/**
 * One part of the window. When something goes wrong while it is drawn, the rest of the app goes on,
 * and only this part says so.
 */
export class Part extends Component<Props, { failed: boolean; still: boolean }> {
  override state = { failed: false, still: false }
  static getDerivedStateFromError = () => ({ failed: true })
  /** When somebody last asked to open it again. */
  tried = -Infinity
  override componentDidCatch() {
    // Failed again at once. A fresh page can still help, for example on a phone that has been open
    // since before the app was updated. It costs what was not saved, so the person decides.
    if (performance.now() - this.tried < 3000) this.setState({ still: true })
  }
  override render() {
    const { children, leave } = this.props
    const { failed, still } = this.state
    if (!failed) return children
    return (
      <div className="aibo-part" role="alert">
        {still ? tr('Something is still wrong here.') : tr('Something went wrong here.')}
        <div>
          {still ? (
            <button type="button" className="aibo-again" onClick={() => location.reload()}>
              {tr('Load the app again')}
            </button>
          ) : (
            <button
              type="button"
              className="aibo-again"
              onClick={() => {
                this.tried = performance.now()
                this.setState({ failed: false, still: false })
              }}
            >
              <RotateCw size={16} />
              {tr('Open again')}
            </button>
          )}
          {leave && (
            <button type="button" className="aibo-again" onClick={leave}>
              {tr('Close')}
            </button>
          )}
        </div>
      </div>
    )
  }
}
