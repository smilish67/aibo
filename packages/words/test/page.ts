// The same for a page that a test puts together itself, where it has to be the first import.
import { speak, teach } from '../src/index.ts'
import { ko } from '../src/ko.ts'

teach({ ko })
speak('ko')
