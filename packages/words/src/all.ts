// Every language at once, for a server that talks to people of several.
import { teach } from './index.ts'
import { ja } from './ja.ts'
import { ko } from './ko.ts'
import { zh } from './zh.ts'

teach({ ko, ja, zh })
