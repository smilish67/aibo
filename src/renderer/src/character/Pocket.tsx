import { useId } from 'react'
import type { Mood, Outfit } from '../../../shared/domain'

const ink = '#49322d',
  cream = '#fff4dd',
  inner = '#f1a991'
const outline = {
  stroke: ink,
  strokeWidth: 3.9,
  strokeLinejoin: 'round' as const,
  strokeLinecap: 'round' as const
}
const reflect = 'translate(308 0) scale(-1 1)'
function Ear({ animal, fill }: { animal: Outfit['animal']; fill: string }) {
  if (animal === 'bear')
    return (
      <g {...outline}>
        <circle cx="80" cy="92" r="37" fill={fill} />
        <circle cx="80" cy="93" r="22" fill="#6b473d" stroke="none" />
        <path d="M56 76Q63 62 76 62" fill="none" stroke="#fff" strokeOpacity=".43" />
      </g>
    )
  if (animal === 'rabbit')
    return (
      <g {...outline}>
        <path d="M83 113C65 101 20 26 60 14C95 3 121 76 127 96Z" fill={fill} />
        <path d="M93 93Q48 38 66 34Q83 29 106 90Z" fill={inner} stroke="none" />
        <path d="M52 36Q54 21 65 21" fill="none" stroke="#fff8e8" strokeOpacity=".7" />
      </g>
    )
  return (
    <g {...outline}>
      <path
        d={
          animal === 'cat'
            ? 'M65 126Q48 50 65 48Q89 48 129 92Z'
            : 'M66 132C52 115 48 52 58 31Q66 18 84 31Q114 52 128 86Z'
        }
        fill={fill}
      />
      {animal === 'fox' && (
        <path
          d="M54 58Q54 8 85 33L96 43L83 41L87 50L76 46L70 61L65 52L54 67Z"
          stroke="none"
          fill="#5c3c30"
        />
      )}
      <path
        d={
          animal === 'cat'
            ? 'M74 108Q61 65 72 65Q92 73 105 91Z'
            : 'M72 108Q60 76 70 55Q84 58 108 91Z'
        }
        fill={inner}
        stroke="none"
      />
      <path d="M65 107L80 91L78 101L95 88L97 113Z" fill={cream} stroke="none" />
    </g>
  )
}
function Eye({ mood }: { mood: Mood }) {
  const happy = ['happy', 'celebrate', 'wave'].includes(mood)
  const sleepy = mood === 'sleep'
  return (
    <g className="pocket-eye">
      <path
        d={
          mood === 'sad'
            ? 'M94 131Q102 132 110 123'
            : mood === 'think'
              ? 'M100 123L115 128'
              : 'M96 124Q102 119 110 121'
        }
        fill="none"
        stroke={ink}
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      {sleepy || happy ? (
        <path
          d={happy ? 'M94 156Q107 135 120 154' : 'M96 151Q108 162 120 151'}
          stroke={ink}
          strokeWidth="5.5"
          fill="none"
          strokeLinecap="round"
        />
      ) : (
        <g className="pocket-lid">
          <g className="pocket-gaze">
            <ellipse
              cx="108"
              cy="151"
              rx={mood === 'surprise' ? 16 : 13}
              ry={mood === 'surprise' ? 21 : 17.5}
              fill="#36292a"
            />
            <path d="M99 155Q108 166 117 155C115 170 100 169 99 155Z" fill="#a35a38" />
            <ellipse cx="104" cy="144" rx="5" ry="5.8" fill="white" />
            <circle cx="113" cy="149" r="2.2" fill="#fff2d4" />
            <circle cx="107" cy="163" r="1.9" fill="#ffd996" />
          </g>
        </g>
      )}
    </g>
  )
}
function Cloth({ outfit }: { outfit: Outfit }) {
  const color = outfit.scarf
  if (outfit.accessory === 'plain') return null
  return (
    <g {...outline} className="pocket-cloth">
      <path d="M91 207Q87 228 107 232Q151 249 205 230Q221 224 217 204" fill={color} />
      {outfit.accessory === 'bow' ? (
        <>
          <path
            d="M151 233Q105 204 112 242Q107 271 152 246L160 245Q205 267 198 233Q204 204 159 235Z"
            fill={color}
          />
          <path d="M132 236L149 241M176 236L161 241" strokeOpacity=".45" />
          <circle cx="155" cy="239" r="12" fill={color} />
        </>
      ) : outfit.accessory === 'hood' ? (
        <>
          <path d="M121 232C130 254 175 257 187 232L166 226L151 238L142 228Z" fill={color} />
          <path d="M136 240Q131 256 135 263M172 241Q176 251 171 269" stroke={cream} />
        </>
      ) : (
        <>
          <path d="M195 220Q237 211 245 229L234 240L249 250Q213 263 198 236" fill={color} />
          <path d="M102 218Q111 242 150 264Q157 267 163 262Q204 236 209 217Z" fill={color} />
          <path
            d="M112 224Q125 245 155 257Q185 244 200 222"
            fill="none"
            stroke="#fff"
            strokeOpacity=".78"
            strokeWidth="2.8"
            strokeDasharray="4 6"
          />
          <path
            d="M104 224Q150 248 204 222"
            fill="none"
            stroke="#3c2120"
            opacity=".18"
            strokeWidth="7"
          />
          <g className="pocket-bell">
            <circle cx="154" cy="241" r="12" fill="#ffbf50" strokeWidth="3.2" />
            <path d="M144 239H164" strokeWidth="2" />
            <circle cx="154" cy="245" r="2.7" fill={ink} stroke="none" />
            <path d="M154 245V252" strokeWidth="2" />
            <circle cx="149" cy="235" r="2.6" fill="#fff4c7" stroke="none" />
          </g>
        </>
      )}
    </g>
  )
}
function Paw({ paint }: { paint: string }) {
  return (
    <g className="pocket-arm" {...outline}>
      <path d="M105 234Q88 236 84 260Q81 278 97 281Q117 281 121 250" fill={paint} />
      <path
        d="M87 261Q101 266 115 262Q111 283 95 279Q84 276 87 261Z"
        stroke="none"
        fill="#563b34"
      />
      <path
        d="M87 261Q95 266 101 262Q109 265 116 260"
        fill="none"
        strokeWidth="2.1"
        stroke="#563b34"
      />
      <path d="M91 272L91 277M99 273L99 279" stroke="#3d2b2a" strokeWidth="2.5" />
    </g>
  )
}

export function Pocket({
  outfit,
  mood = 'idle',
  portrait = false
}: {
  outfit: Outfit
  mood?: Mood
  portrait?: boolean
}) {
  const key = useId().replace(/[^a-z0-9]/gi, '')
  const fur = 'url(#fur' + key + ')'
  const base = outfit.fur
  const sleeping = mood === 'sleep'
  const whiskers = outfit.animal === 'cat'
  return (
    <svg
      className={'pocket ' + (portrait ? 'portrait' : '')}
      viewBox={portrait ? '27 17 254 235' : '0 0 320 336'}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={'fur' + key} x1=".2" x2=".42" y1="0" y2="1">
          <stop offset="0" stopColor={base} />
          <stop offset=".66" stopColor={base} />
          <stop offset="1" stopColor={'color-mix(in srgb, ' + base + ' 82%, #6c3124)'} />
        </linearGradient>
        <radialGradient id={'blush' + key}>
          <stop offset="0" stopColor="#ff977f" stopOpacity=".86" />
          <stop offset="1" stopColor="#fa9179" stopOpacity="0" />
        </radialGradient>
      </defs>
      {!portrait && (
        <>
          <ellipse cx="165" cy="305" rx="110" ry="15" fill="#73391c" opacity=".18" />
          <g className="pocket-tail" {...outline}>
            {outfit.animal === 'fox' ? (
              <>
                <path
                  fill={fur}
                  d="M180 276Q184 254 223 237C268 217 290 196 284 164Q316 186 310 229L317 225Q321 250 302 271L311 271Q291 310 229 302Q182 301 180 276Z"
                />
                <path
                  fill={cream}
                  stroke="none"
                  d="M251 225C271 212 291 192 287 170Q315 190 308 233L315 230Q315 251 297 273L307 273Q301 283 282 292L282 274L268 280L271 261L254 266L259 244L245 245Z"
                />
                <path fill="none" d="M283 205Q277 217 267 222" stroke="#fffefa" strokeWidth="5" />
              </>
            ) : outfit.animal === 'cat' ? (
              <>
                <path d="M204 282Q270 315 273 249Q267 188 292 196" fill="none" strokeWidth="33" />
                <path
                  d="M204 282Q270 315 273 249Q267 188 292 196"
                  fill="none"
                  strokeWidth="25"
                  stroke={base}
                />
                <path
                  d="M273 234L274 240M269 265L267 269"
                  fill="none"
                  strokeWidth="25"
                  strokeLinecap="butt"
                  opacity=".4"
                />
              </>
            ) : (
              <path
                fill={cream}
                d="M199 260Q219 241 232 257Q252 253 250 274Q261 293 235 296Q217 309 205 294Z"
              />
            )}
          </g>
          <g className="pocket-body" {...outline}>
            <path
              d="M111 194Q90 220 90 258Q89 306 154 306Q219 306 219 258Q219 218 195 195Z"
              fill={fur}
            />
            <path
              d="M122 240L119 255L128 250C111 270 116 303 154 302Q203 303 180 250L189 255L186 240Z"
              fill={cream}
              stroke="none"
            />
            {[false, true].map((flip) => (
              <g key={String(flip)} transform={flip ? reflect : undefined}>
                <path
                  d="M130 300C131 317 89 317 88 299Q84 280 106 280Q127 279 130 300Z"
                  fill={cream}
                />
                <path
                  d="M100 309Q98 304 100 301M109 311Q107 306 109 303"
                  strokeWidth="2.8"
                  fill="none"
                  opacity=".53"
                />
              </g>
            ))}
            <Cloth outfit={outfit} />
            <Paw paint={fur} />
            <g transform={reflect}>
              <Paw paint={fur} />
            </g>
          </g>
        </>
      )}
      <g className="pocket-neck">
        <g className="pocket-head">
          {outfit.accessory === 'hood' && (
            <path
              {...outline}
              fill={outfit.scarf}
              d="M44 146C22 58 88 37 154 37S290 66 264 151L235 207H71Z"
            />
          )}
          {[false, true].map((flip) => (
            <g key={String(flip)} transform={flip ? reflect : undefined}>
              <g className={'pocket-ear ' + (flip ? 'right' : '')}>
                <Ear animal={outfit.animal} fill={fur} />
              </g>
            </g>
          ))}
          <path
            {...outline}
            fill={fur}
            d="M52 144C52 111 81 77 130 72Q117 62 130 60Q143 58 154 66Q153 46 169 57L181 73Q248 80 256 144L266 139Q269 155 262 165L273 162Q271 184 252 197C234 216 199 225 154 225Q68 224 46 184Q37 173 37 160L47 164Q40 149 42 139Z"
          />
          <path
            d="M91 100Q104 87 131 85M138 84L145 84"
            fill="none"
            stroke="#fff7db"
            strokeWidth="6"
            opacity=".5"
            strokeLinecap="round"
          />
          <path
            fill={cream}
            d="M44 165Q62 171 74 162Q95 154 111 170Q127 182 137 165Q154 145 171 165Q185 181 198 170Q219 153 235 162Q255 172 270 166Q267 182 251 195Q222 224 155 223Q66 222 44 175L40 164Z"
          />
          {outfit.animal === 'cat' && (
            <g stroke={ink} opacity=".32" fill="none" strokeWidth="7" strokeLinecap="round">
              <path d="M134 82L138 97M154 80V101M174 82L170 97" />
            </g>
          )}
          {[false, true].map((flip) => (
            <g key={String(flip)} transform={flip ? reflect : undefined}>
              <ellipse
                fill={'url(#blush' + key + ')'}
                cx="78"
                cy="175"
                rx="26"
                ry="14"
                opacity={mood === 'happy' ? 1 : 0.75}
              />
              <path
                d="M70 173L67 179M77 173L74 179M84 173L81 179"
                stroke="#d97568"
                strokeWidth="2.2"
                opacity=".75"
                strokeLinecap="round"
              />
              {whiskers && (
                <path
                  d="M58 161L27 155M59 174L26 178M66 185L37 197"
                  stroke={ink}
                  strokeWidth="3.5"
                  fill="none"
                  strokeLinecap="round"
                />
              )}
              <Eye mood={mood} />
            </g>
          ))}
          <g className="pocket-snout" {...outline}>
            {mood === 'surprise' || sleeping ? (
              <ellipse cx="154" cy="188" rx="5" ry="6" fill={ink} />
            ) : (
              <>
                <g className="pocket-mouth">
                  <path
                    d="M141 181Q143 207 154 204Q165 205 167 181Z"
                    fill="#723336"
                    strokeWidth="3.3"
                  />
                  <path
                    d="M146 194Q154 188 162 194Q155 210 146 194Z"
                    fill="#f88c8d"
                    stroke="none"
                  />
                </g>
                <path d="M134 178Q141 188 154 177Q166 188 174 178" fill="none" strokeWidth="3.6" />
              </>
            )}
            <path
              d="M146 167C146 163 162 163 162 167Q159 174 154 174Q148 173 146 167Z"
              fill={ink}
              strokeWidth="2"
            />
            <path d="M149 167L153 166" strokeWidth="2.1" stroke="white" opacity=".64" />
          </g>
          {outfit.glasses && (
            <g fill="#e7efff" fillOpacity=".13" {...outline}>
              <circle cx="106" cy="151" r="30" />
              <circle cx="202" cy="151" r="30" />
              <path d="M136 151Q154 137 172 151M76 147L57 139M232 147L250 139" fill="none" />
              <path d="M84 146L98 131M180 146L194 131" stroke="white" strokeOpacity=".6" />
            </g>
          )}
        </g>
      </g>
    </svg>
  )
}
