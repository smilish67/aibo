import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ArrowLeft,
  ArrowDownAZ,
  Files,
  FilePlus2,
  FolderInput,
  Inbox,
  Paperclip,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  ListFilter,
  Clock3,
  FolderOutput,
  WandSparkles
} from 'lucide-react'
import { compareFileNames } from '../../../shared/file-listing/file-name-sort'
import { hasNativeFileDragTypes } from '../../../shared/file-import/native-file-drop'
import {
  ROOM_PICK_COUNT,
  ROOM_INBOX,
  roomKindNames,
  type RoomFile,
  type RoomPreview
} from '../../../shared/workroom'
import { FileDialog } from './FileDialog'
import { FileView } from './FileView'
import { OrganizeDialog } from './OrganizeDialog'
import {
  errorText,
  fileRef,
  fileSize,
  FileGlyph,
  type FileDialogState,
  type ActionResult
} from './view-model'
import './workroom.css'

interface WorkspaceProps {
  characterId: string
  assistantName?: string
  organize?: boolean
  onAttach: (files: RoomFile[]) => void
  refresh: number
  notify: (text: string) => void
}
export function Workspace(props: WorkspaceProps) {
  return <CharacterRoom key={props.characterId} {...props} />
}

const recentFirst = (a: RoomFile, b: RoomFile) => b.updatedAt - a.updatedAt
const byName = (a: RoomFile, b: RoomFile) => compareFileNames(a.name, b.name) || recentFirst(a, b)

function CharacterRoom({
  characterId,
  assistantName = '아이보',
  organize = false,
  onAttach,
  refresh,
  notify
}: WorkspaceProps) {
  const [files, setFiles] = useState<RoomFile[]>([])
  const [loading, setLoading] = useState(true)
  const [listFailure, setListFailure] = useState('')
  const [epoch, setEpoch] = useState(0)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [kind, setKind] = useState('')
  const [sortName, setSortName] = useState(false)
  const [trash, setTrash] = useState(false)
  const [selected, setSelected] = useState('')
  const [picked, setPicked] = useState<RoomFile[]>([])
  const [showFile, setShowFile] = useState(false)
  const [modal, setModal] = useState<FileDialogState | null>(null)
  const [organizing, setOrganizing] = useState<RoomFile[] | null>(() => (organize ? [] : null))
  const opened = useRef(organize)
  const [dragging, setDragging] = useState(false)
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    if (!organize) opened.current = false
    else if (!opened.current && !pending && !modal) {
      opened.current = true
      if (trash) toggleTrash()
      setOrganizing(picked)
    }
  }, [organize, pending, modal, picked, trash])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    let active = true
    setLoading(true)
    window.aibo
      .invoke<RoomFile[]>('files:list', { characterId, trash })
      .then((result) => {
        if (!active) return
        setFiles(result)
        setListFailure('')
        const current = new Map(result.map((item) => [item.id, item.revision]))
        setPicked((previous) =>
          previous.every((item) => current.get(item.id) === item.revision) ? previous : []
        )
      })
      .catch((error) => {
        if (!active) return
        setListFailure(errorText(error))
        setFiles([])
        setPicked([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [characterId, trash, refresh, epoch])

  const groups = useMemo(
    () => Array.from(new Set(files.map((f) => f.group))).sort(compareFileNames),
    [files]
  )
  const visible = useMemo(() => {
    const term = query.trim().normalize('NFC').toLocaleLowerCase('ko-KR')
    const result = files.filter(
      (f) =>
        (!group || f.group === group) &&
        (!kind || kind === f.kind) &&
        (!term || [f.name, f.group].some((s) => s.toLocaleLowerCase('ko-KR').includes(term)))
    )
    return sortName ? result.sort(byName) : result
  }, [files, group, kind, query, sortName])
  const current = visible.find((f) => f.id === selected) ?? visible[0]
  const checked = new Set(picked.map((f) => f.id))
  const filtered = !!(group || query || kind)
  const inboxCount = files.filter((file) => file.group === ROOM_INBOX).length

  function clearFilters() {
    setQuery('')
    setKind('')
    setGroup('')
    setPicked([])
    setShowFile(false)
  }
  function toggleTrash() {
    clearFilters()
    setSelected('')
    setFiles([])
    setLoading(true)
    setListFailure('')
    setTrash(!trash)
  }
  function focus(f: RoomFile) {
    setSelected(f.id)
    setShowFile(true)
  }
  function togglePicked(file: RoomFile) {
    if (checked.has(file.id)) setPicked(picked.filter((f) => f.id !== file.id))
    else if (picked.length >= ROOM_PICK_COUNT) notify('한 번에 100개까지 선택할 수 있어요.')
    else setPicked([...picked, file])
  }
  function reload() {
    setEpoch((n) => n + 1)
  }
  function grouped(result: RoomFile[]) {
    if (!alive.current) return
    clearFilters()
    setSelected(result[0]?.id ?? '')
    const updated = new Set(result.map((file) => file.id))
    setFiles((previous) => [...result, ...previous.filter((file) => !updated.has(file.id))])
    reload()
  }
  function complete({ op, files: result, notice }: ActionResult) {
    if (!alive.current) return
    setModal(null)
    if (op === 'exportGroup') {
      if (notice) notify(notice)
      return
    }
    setPicked([])
    const first = result[0]
    if (!first || op === 'trash') {
      setFiles((previous) =>
        previous.filter(
          (file) => file.id !== (modal && 'file' in modal ? modal.file.id : first?.id)
        )
      )
      setShowFile(false)
      setSelected('')
      notify(op === 'trash' ? '사본을 휴지통으로 옮겼어요.' : '사본과 모든 버전을 삭제했어요.')
    } else {
      clearFilters()
      const updated = new Set(result.map((file) => file.id))
      setFiles((previous) => [
        ...result,
        ...(trash ? [] : previous.filter((file) => !updated.has(file.id)))
      ])
      setTrash(false)
      focus(first)
      if (op === 'organize' || op === 'organizeBatch') {
        setGroup(first.group)
        notify(first.group + '에 ' + result.length + '개 파일을 정리했어요.')
      } else if (op === 'import') notify('파일 ' + result.length + '개를 보관함에 복사했어요.')
      else if (op === 'untrash') notify(first.name + ' 파일을 복구했어요.')
      else notify(first.name + ' · 버전 ' + first.revision + ' 저장')
    }
    reload()
  }
  async function perform(action: () => Promise<void>) {
    if (lock.current || modal || organizing) return
    lock.current = true
    setPending(true)
    try {
      await action()
    } catch (error) {
      if (alive.current) notify(errorText(error))
    } finally {
      lock.current = false
      if (alive.current) setPending(false)
    }
  }
  function importFiles(dropped?: File[]) {
    void perform(async () => {
      const result = dropped
        ? await window.aibo.drop(characterId, dropped)
        : await window.aibo.invoke<RoomFile[]>('files:pick', {
            characterId,
            group: group || '받은 파일'
          })
      if (result.length) complete({ op: 'import', files: result })
    })
  }
  function attach(items: RoomFile[]) {
    if (items.length > 12) {
      notify('대화에는 파일을 12개까지 첨부할 수 있어요.')
      return
    }
    void perform(async () => {
      // Re-read each selected revision. Never silently send a newer version or omit a failed file.
      for (const file of items) {
        const result = await window.aibo.invoke<RoomPreview>('files:preview', {
          characterId,
          ...fileRef(file),
          thumbnail: file.kind === 'image'
        })
        if (!alive.current) return
        if (!result.file.canAttach && !result.dimensions) {
          notify(file.name + ' · ' + (result.warnings[0] ?? '첨부할 내용이 없어요.'))
          return
        }
      }
      setPicked([])
      onAttach(items)
    })
  }
  function saveAs(file: RoomFile, version?: number) {
    void perform(async () => {
      const result = await window.aibo.invoke<{ canceled: boolean; name?: string }>(
        'files:export',
        {
          characterId,
          ...fileRef(file),
          version
        }
      )
      if (alive.current && !result.canceled) notify(result.name + ' 파일을 내보냈어요.')
    })
  }
  function untrash(file: RoomFile) {
    void perform(async () => {
      const result = await window.aibo.invoke<RoomFile>('files:untrash', {
        characterId,
        ...fileRef(file)
      })
      complete({ op: 'untrash', files: [result] })
    })
  }
  function handleDrag(event: DragEvent) {
    if (!hasNativeFileDragTypes(event.dataTransfer.types)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = pending || modal || organizing ? 'none' : 'copy'
    setDragging(!pending && !modal && !organizing)
  }
  function handleDrop(event: DragEvent) {
    event.preventDefault()
    event.stopPropagation()
    setDragging(false)
    if (!hasNativeFileDragTypes(event.dataTransfer.types) || pending || modal || organizing) return
    const entries = Array.from(event.dataTransfer.files)
    if (entries.length) importFiles(entries)
    else notify('컴퓨터에 저장한 파일을 선택해 주세요.')
  }
  const create = () => setModal({ kind: 'create', group: group || '메모' })
  return (
    <div
      className="aibo-room"
      data-workroom-drop=""
      onDragEnter={handleDrag}
      onDragOver={handleDrag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={handleDrop}
    >
      <div className="wr-shell" data-open={showFile && !!current}>
        <header className="wr-top">
          <div className="wr-row">
            {trash ? (
              <button aria-label="보관함으로" disabled={pending} onClick={toggleTrash}>
                <ArrowLeft size={17} />
              </button>
            ) : (
              <Files size={20} />
            )}
            <h2>{trash ? '휴지통' : '파일 보관함'}</h2>
            <span className="wr-count">{files.length}</span>
          </div>
          <div className="wr-row">
            {!trash && (
              <>
                <button type="button" className="wr-secondary" disabled={pending} onClick={create}>
                  <FilePlus2 size={16} />새 메모
                </button>
                <button
                  type="button"
                  className="wr-primary"
                  disabled={pending}
                  onClick={() => importFiles()}
                >
                  <Upload size={16} />
                  파일 추가
                </button>
              </>
            )}
            <button
              className="wr-icon"
              aria-label="새로고침"
              title="새로고침"
              disabled={loading || pending}
              onClick={reload}
            >
              <RefreshCw size={15} />
            </button>
            {!trash && (
              <button
                className="wr-icon"
                aria-label="휴지통 열기"
                title="휴지통 열기"
                disabled={pending}
                onClick={toggleTrash}
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </header>
        {listFailure ? (
          <div className="wr-center">
            <p role="alert" className="wr-error">
              {listFailure}
            </p>
            <button onClick={reload}>다시 시도</button>
          </div>
        ) : !files.length ? (
          <div className="wr-center wr-first">
            {loading ? (
              <p role="status">파일을 불러오는 중…</p>
            ) : (
              <>
                <span className="wr-inbox">
                  {trash ? <Trash2 size={34} /> : <Inbox size={38} />}
                </span>
                <h3>{trash ? '휴지통이 비어 있어요' : '파일을 여기에 놓아 보세요'}</h3>
                {trash ? (
                  <button onClick={toggleTrash}>보관함으로</button>
                ) : (
                  <>
                    <p>
                      원본을 그대로 두고 이 캐릭터의 보관함에 사본을 만들어요.
                      <br />
                      필요한 파일만 골라 대화에 첨부할 수 있어요.
                    </p>
                    <button className="wr-primary" disabled={pending} onClick={() => importFiles()}>
                      <Upload size={16} />
                      컴퓨터에서 선택
                    </button>
                    <small>한 번에 최대 100개 · 파일당 128MB</small>
                  </>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="wr-layout">
            <section className="wr-sidebar" aria-label="파일 목록">
              <div className="wr-tools">
                <div className="wr-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label="파일 또는 프로젝트 검색"
                    placeholder="파일 또는 프로젝트 검색"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setPicked([])
                    }}
                  />
                  <button
                    aria-label={sortName ? '최근 변경순으로 정렬' : '이름순으로 정렬'}
                    title={sortName ? '최근 변경순으로 정렬' : '이름순으로 정렬'}
                    onClick={() => setSortName(!sortName)}
                  >
                    {sortName ? <ArrowDownAZ size={16} /> : <Clock3 size={16} />}
                  </button>
                </div>
                <div className="wr-filters">
                  <ListFilter size={15} />
                  <select
                    value={group}
                    aria-label="프로젝트"
                    onChange={(e) => {
                      setGroup(e.target.value)
                      setPicked([])
                    }}
                  >
                    <option value="">전체 프로젝트</option>
                    {group && !groups.includes(group) && <option>{group}</option>}
                    {groups.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                  <select
                    value={kind}
                    aria-label="파일 종류"
                    onChange={(e) => {
                      setKind(e.target.value)
                      setPicked([])
                    }}
                  >
                    <option value="">전체 종류</option>
                    {Object.entries(roomKindNames).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  {filtered && (
                    <button aria-label="필터 지우기" onClick={clearFilters}>
                      <X size={15} />
                    </button>
                  )}
                </div>
                {!trash && (
                  <button
                    className="wr-propose"
                    type="button"
                    disabled={pending || loading || (!picked.length && !inboxCount)}
                    title={
                      picked.length
                        ? '선택한 파일의 프로젝트를 제안해요'
                        : inboxCount
                          ? '필터와 관계없이 받은 파일 전체의 프로젝트를 제안해요'
                          : '정리할 파일에 체크해 주세요'
                    }
                    onClick={() => setOrganizing(picked)}
                  >
                    <WandSparkles size={15} />
                    {picked.length ? '선택 파일 정리 제안' : '받은 파일 정리 제안'}
                    <span>{picked.length || inboxCount}</span>
                  </button>
                )}
              </div>
              {picked.length > 0 && (
                <div className="wr-bulk">
                  <strong>{picked.length}개</strong>
                  <button
                    disabled={pending}
                    onClick={() => attach(picked)}
                    title="선택한 파일을 대화에 첨부"
                  >
                    <Paperclip size={14} />
                    첨부
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => setModal({ kind: 'organize', files: picked })}
                  >
                    <FolderInput size={14} />
                    정리
                  </button>
                  <button aria-label="선택 해제" onClick={() => setPicked([])}>
                    <X size={14} />
                  </button>
                </div>
              )}
              <div className="wr-list" aria-busy={loading}>
                {visible.map((file) => (
                  <div key={file.id} className="wr-item" data-current={current?.id === file.id}>
                    {!trash && (
                      <input
                        type="checkbox"
                        aria-label={file.name + ' 선택'}
                        checked={checked.has(file.id)}
                        disabled={pending}
                        onChange={() => togglePicked(file)}
                      />
                    )}
                    <button
                      aria-current={current?.id === file.id}
                      title={file.name}
                      onClick={() => focus(file)}
                    >
                      <FileGlyph file={file} />
                      <div className="wr-name">
                        <b>{file.name}</b>
                        <span>
                          {file.group} · {fileSize(file.size)} · v{file.revision}
                        </span>
                      </div>
                    </button>
                  </div>
                ))}
                {!visible.length && (
                  <div className="wr-center">
                    <p>일치하는 파일이 없어요.</p>
                    <button onClick={clearFilters}>전체 보기</button>
                  </div>
                )}
              </div>
              {!trash && (
                <button
                  className="wr-project-copy"
                  disabled={pending}
                  onClick={() =>
                    setModal({
                      kind: 'exportGroup',
                      files,
                      group: group || current?.group || files[0].group
                    })
                  }
                >
                  <FolderOutput size={15} />
                  프로젝트 내보내기
                </button>
              )}
              {picked.length > 0 && picked.some((f) => f.kind === 'image') ? (
                <small>이미지는 대화에 표시만 되고 본문으로 전달되지 않아요.</small>
              ) : (
                <small>
                  {visible.length}개{' '}
                  {trash
                    ? '· 복구하거나 영구 삭제할 수 있어요.'
                    : '· 여러 파일을 골라 첨부하거나 정리하세요.'}
                </small>
              )}
            </section>
            {current && !organizing ? (
              <FileView
                key={current.id + '-' + current.revision + '-' + epoch}
                current={current}
                pending={pending}
                back={() => setShowFile(false)}
                dialog={setModal}
                attach={attach}
                saveAs={saveAs}
                untrash={untrash}
              />
            ) : (
              <section className="wr-file wr-center" aria-hidden={!!organizing}>
                <Files size={25} />
                <p>파일을 선택하면 여기에 표시돼요.</p>
              </section>
            )}
          </div>
        )}
        {pending && (
          <div role="status" className="wr-progress">
            파일을 확인하고 있어요…
          </div>
        )}
        {dragging && (
          <div className="wr-drop">
            <Upload size={30} />
            받은 파일에 사본 추가
          </div>
        )}
        {organizing && (
          <OrganizeDialog
            assistantName={assistantName}
            characterId={characterId}
            selected={organizing}
            groups={groups}
            close={() => setOrganizing(null)}
            onChanged={grouped}
          />
        )}
        {modal && (
          <FileDialog
            modal={modal}
            characterId={characterId}
            groups={groups}
            close={() => setModal(null)}
            done={complete}
          />
        )}
      </div>
    </div>
  )
}
