import { useEffect, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  FolderInput,
  History,
  Paperclip,
  PencilLine,
  RotateCcw,
  Trash2,
  ChevronLeft,
  ChevronRight,
  FileWarning
} from 'lucide-react'
import {
  roomChanges,
  roomKindNames,
  type RoomFile,
  type RoomPreview,
  type RoomTable
} from '../../../shared/workroom'
import { errorText, fileDate, fileSize, FileGlyph, type FileDialogState } from './view-model'

interface Props {
  current: RoomFile
  pending: boolean
  back: () => void
  dialog: (value: FileDialogState) => void
  attach: (files: RoomFile[]) => void
  untrash: (file: RoomFile) => void
  saveAs: (file: RoomFile, version?: number) => void
}

function TableView({ table }: { table: RoomTable }) {
  const [index, setIndex] = useState(0)
  const start = index * 100
  return (
    <>
      <div className="wr-table-meta">
        <span>
          {table.rows.length.toLocaleString('ko-KR')}행 · {table.columns.length}열
        </span>
        {table.rows.length > 100 && (
          <div className="wr-row">
            <button aria-label="이전 행" disabled={!index} onClick={() => setIndex(index - 1)}>
              <ChevronLeft size={15} />
            </button>
            {start + 1}–{Math.min(start + 100, table.rows.length)}
            <button
              aria-label="다음 행"
              disabled={start + 100 >= table.rows.length}
              onClick={() => setIndex(index + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
      {table.totals.length > 0 && (
        <div className="wr-totals">
          {table.totals.map((item, i) => (
            <span key={i}>
              {item.column} 합계 <b>{item.sum}</b> ({item.count}건)
            </span>
          ))}
        </div>
      )}
      <div className="wr-grid-scroll" tabIndex={0} aria-label="표 미리보기">
        <table>
          <thead>
            <tr>
              {table.columns.map((column, i) => (
                <th key={i} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.slice(start, start + 100).map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td key={j}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function PdfPages({ file, revision, count }: { file: RoomFile; revision: number; count: number }) {
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<{ page: number; image?: string; error?: string } | null>(
    null
  )
  const { characterId, id } = file
  const version = file.revision
  useEffect(() => {
    let alive = true
    window.aibo
      .invoke<RoomPreview>('files:preview', { characterId, id, revision, version, page })
      .then((data) => {
        if (alive) setResult({ page, image: data.pageImage, error: data.warnings[0] })
      })
      .catch((error) => {
        if (alive) setResult({ page, error: errorText(error) })
      })
    return () => {
      alive = false
    }
  }, [characterId, id, revision, version, page])
  return (
    <div className="wr-pdf">
      <nav className="wr-row" aria-label="PDF 페이지 넘기기">
        <button
          aria-label="이전 쪽"
          disabled={page === 1 || result?.page !== page}
          onClick={() => setPage(page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        {page} / {count}쪽
        <button
          aria-label="다음 쪽"
          disabled={page === count || result?.page !== page}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </nav>
      {result?.page !== page ? (
        <p role="status">페이지를 여는 중…</p>
      ) : result.image ? (
        <img alt={file.name + ' ' + page + '쪽'} src={result.image} />
      ) : (
        <p role="alert" className="wr-error">
          {result.error ?? '이 페이지를 표시하기 어려워요.'}
        </p>
      )}
    </div>
  )
}

function PreviewBody({ preview, revision }: { preview: RoomPreview; revision: number }) {
  const [raw, setRaw] = useState(false)
  const [pages, setPages] = useState(!preview.text)
  const [brokenImage, setBrokenImage] = useState(false)
  const { file, text, table, dimensions, imageUrl } = preview
  return (
    <>
      {imageUrl && (
        <div className="wr-notes">
          이미지는 대화에 표시만 돼요. 캐릭터가 이미지 내용을 읽지는 않아요.
        </div>
      )}
      {preview.warnings.length > 0 && (
        <div className="wr-notes">
          {preview.warnings.map((message, i) => (
            <p key={i}>{message}</p>
          ))}
        </div>
      )}
      {table && (
        <div className="wr-row wr-tabs">
          <button aria-pressed={!raw} onClick={() => setRaw(false)}>
            표
          </button>
          <button aria-pressed={raw} onClick={() => setRaw(true)}>
            {file.extension === 'xlsx' ? '첨부할 글' : '원문'}
          </button>
        </div>
      )}
      {preview.pageCount && text && (
        <div className="wr-row wr-tabs">
          <button aria-pressed={!pages} onClick={() => setPages(false)}>
            첨부할 글
          </button>
          <button aria-pressed={pages} onClick={() => setPages(true)}>
            쪽 보기 · {preview.pageCount}쪽
          </button>
        </div>
      )}
      {preview.pageCount && pages ? (
        <PdfPages file={file} revision={revision} count={preview.pageCount} />
      ) : table && !raw ? (
        <TableView table={table} />
      ) : imageUrl && dimensions ? (
        <figure className="wr-picture">
          {brokenImage ? (
            <p role="alert">이미지를 표시할 수 없어요.</p>
          ) : (
            <img alt={file.name} src={imageUrl} onError={() => setBrokenImage(true)} />
          )}
          <figcaption>
            {dimensions.width} × {dimensions.height} px
          </figcaption>
        </figure>
      ) : text ? (
        <pre className="wr-text" tabIndex={0}>
          {text}
        </pre>
      ) : file.canEdit ? (
        <p className="wr-empty-text">빈 파일입니다. 편집을 눌러 글을 추가하세요.</p>
      ) : null}
    </>
  )
}

export function FileView({ current, pending, back, dialog, attach, untrash, saveAs }: Props) {
  const [preview, setPreview] = useState<RoomPreview | null>(null)
  const [error, setError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [versions, setVersions] = useState<RoomFile[]>([])
  const [historyError, setHistoryError] = useState('')
  const [earlier, setEarlier] = useState<RoomFile | null>(null)
  const file = earlier ?? current
  const inTrash = current.trashedAt !== null
  const { id, revision, characterId } = current

  useEffect(() => {
    if (inTrash) return
    let alive = true
    setPreview(null)
    setError('')
    window.aibo
      .invoke<RoomPreview>('files:preview', {
        characterId,
        id,
        revision,
        version: earlier?.revision
      })
      .then((result) => {
        if (alive) setPreview(result)
      })
      .catch((err) => {
        if (alive) setError(errorText(err))
      })
    return () => {
      alive = false
    }
  }, [characterId, id, revision, inTrash, earlier])

  useEffect(() => {
    if (!historyOpen || inTrash) return
    let alive = true
    setHistoryError('')
    window.aibo
      .invoke<RoomFile[]>('files:history', { characterId, id, revision })
      .then((result) => {
        if (alive) setVersions(result)
      })
      .catch((err) => {
        if (alive) setHistoryError(errorText(err))
      })
    return () => {
      alive = false
    }
  }, [historyOpen, inTrash, id, revision, characterId])

  const visible =
    preview?.file.id === file.id && preview.file.revision === file.revision ? preview : null
  const canAttach = !!visible && (visible.file.canAttach || !!visible.imageUrl) && !earlier
  return (
    <section className="wr-file" aria-label="파일 보기">
      <div className="wr-summary">
        <div className="wr-row wr-titleline">
          <button className="wr-only-narrow" aria-label="파일 목록으로" onClick={back}>
            <ArrowLeft size={18} />
          </button>
          <FileGlyph file={file} />
          <div className="wr-name">
            <h3 title={file.name}>{file.name}</h3>
            <span>
              {file.group} · {fileSize(file.size)} · 버전 {file.revision}
            </span>
          </div>
          {!inTrash && !earlier && (
            <button
              className="wr-primary"
              onClick={() => attach([current])}
              disabled={pending || !canAttach}
              title="대화에 첨부"
            >
              <Paperclip size={15} />
              <span>대화에 첨부</span>
            </button>
          )}
        </div>
        <div className="wr-actions">
          {inTrash ? (
            <>
              <button disabled={pending} onClick={() => untrash(current)}>
                <RotateCcw size={15} />
                복구
              </button>
              <button
                className="wr-danger"
                disabled={pending}
                onClick={() => dialog({ kind: 'purge', file: current })}
              >
                <Trash2 size={15} />
                영구 삭제
              </button>
            </>
          ) : (
            <>
              {earlier ? (
                <>
                  <button onClick={() => setEarlier(null)}>
                    <ArrowLeft size={15} />
                    최신 버전
                  </button>
                  <button
                    disabled={pending}
                    className="wr-primary"
                    onClick={() => dialog({ kind: 'restore', file: current, version: earlier })}
                  >
                    <RotateCcw size={15} />이 버전 복원
                  </button>
                </>
              ) : (
                <>
                  {visible?.file.canEdit && (
                    <button
                      disabled={pending}
                      onClick={() => dialog({ kind: 'edit', file: current, text: visible.text })}
                    >
                      <PencilLine size={15} />
                      편집
                    </button>
                  )}
                  <button
                    disabled={pending}
                    onClick={() => dialog({ kind: 'organize', files: [current] })}
                  >
                    <FolderInput size={15} />
                    정리
                  </button>
                </>
              )}
              <button aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}>
                <History size={15} />
                버전
              </button>
              <button disabled={pending} onClick={() => saveAs(current, earlier?.revision)}>
                <ArrowDownToLine size={15} />
                내보내기
              </button>
              {!earlier && (
                <button disabled={pending} onClick={() => dialog({ kind: 'trash', file: current })}>
                  <Trash2 size={15} />
                  휴지통
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {historyOpen && (
        <div className="wr-history">
          {historyError ? (
            <p className="wr-error" role="alert">
              {historyError}
            </p>
          ) : !versions.length ? (
            <p>버전 목록을 여는 중…</p>
          ) : (
            versions.map((version) => (
              <button
                key={version.revision}
                aria-pressed={file.revision === version.revision}
                onClick={() => {
                  setEarlier(version.revision === current.revision ? null : version)
                  setHistoryOpen(false)
                }}
              >
                <b>버전 {version.revision}</b>
                <span>
                  {roomChanges[version.change]} · {version.name}
                </span>
                <time>{fileDate(version)}</time>
              </button>
            ))
          )}
        </div>
      )}
      <div className="wr-preview" key={file.revision}>
        {inTrash ? (
          <div className="wr-center">
            <Trash2 size={28} />
            <p>복구하면 파일과 이전 버전을 다시 열 수 있어요.</p>
          </div>
        ) : error ? (
          <div role="alert" className="wr-center wr-error">
            <FileWarning size={24} />
            {error}
          </div>
        ) : visible ? (
          <PreviewBody preview={visible} revision={revision} />
        ) : (
          <div className="wr-center" role="status">
            내용을 확인하고 있어요…
          </div>
        )}
      </div>
      <footer className="wr-preview-meta">
        {roomKindNames[file.kind]}
        {visible?.encoding ? ' · ' + visible.encoding : ''}
        {visible?.text ? ' · ' + visible.text.length.toLocaleString('ko-KR') + '자' : ''}
        <span>
          {fileDate(file)} {roomChanges[file.change]}
        </span>
      </footer>
    </section>
  )
}
