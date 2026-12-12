import type { Job } from './domain'

const descriptions = { relay: '이어 쓰기', parallel: '의견 모으기', review: '단계별 검토' }

/** Both the export picker and the generated file must use the approved job snapshot. */
export function jobMarkdown(job: Job): string {
  const title = [...job.brief.trim().replace(/\s+/g, ' ')].slice(0, 80).join('')
  return (
    [
      '# ' + title,
      '## 요청',
      job.brief,
      '방식 · ' + descriptions[job.mode],
      ...(job.files.length
        ? [
            '## 참고 파일',
            job.files.map((file) => '- ' + file.name + ' (v' + file.revision + ')').join('\n')
          ]
        : []),
      ...job.steps.flatMap((step, index) => [
        '## ' + (index + 1) + '. ' + step.name + ' · ' + step.role,
        step.instruction ? '검토 의견 · ' + step.instruction : '',
        step.body
      ])
    ]
      .filter(Boolean)
      .join('\n\n') + '\n'
  )
}
