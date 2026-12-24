import { ChevronLeft } from 'lucide-react'
import { ChannelsView, IssuesView } from '@aibo/work-ui'
import { tr } from '@aibo/words'
import { Along } from '@aibo/client'
import { useHost, type Page } from './host'
import { AtWork } from './work'

// The complete channels and issues of the PC, in the form they have for small screens.
function useShared() {
  const { client, workspace, user, projectId, go, push, say } = useHost()
  return {
    client,
    workspaceId: workspace.id,
    userId: user.id,
    compact: true,
    currentProjectId: projectId ?? undefined,
    onOpen: (kind: 'issue' | 'thread' | 'board', id: string, project?: string) => {
      if (kind === 'issue') go('issues', { at: 'issue', id })
      else if (kind === 'thread') push({ at: 'channels', thread: id })
      else go('project', { at: 'paper', project: project ?? projectId!, id })
    },
    onDelegate(prompt: string) {
      say(prompt)
      go('aibo')
    }
  }
}
function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  const { back } = useHost()
  return (
    <section className="original" aria-label={title}>
      <header>
        <button className="icon" aria-label={tr('Back')} onClick={back}>
          <ChevronLeft />
        </button>
        <h1>{title}</h1>
      </header>
      {children}
    </section>
  )
}

export function Channels({ page }: { page: Extract<Page, { at: 'channels' }> }) {
  const { character } = useHost()
  const shared = useShared()
  return (
    <Frame title={tr('Channels')}>
      <ChannelsView
        {...shared}
        companionName={character?.manifest.displayName}
        initialChannelId={page.id}
        focusId={page.thread}
        workspaceWide
      />
    </Frame>
  )
}
export function AllIssues() {
  const { projectId } = useHost()
  const shared = useShared()
  return (
    <Frame title={tr('Issues')}>
      <IssuesView
        {...shared}
        projectId={projectId ?? undefined}
        atWork={(id, brief) => <AtWork issue={id} brief={brief} />}
        beside={(id, project) => <Along id={id} project={project} />}
      />
    </Frame>
  )
}
