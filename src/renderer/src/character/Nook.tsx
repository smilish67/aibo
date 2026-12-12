import { useId } from 'react'
import type { Outfit } from '../../../shared/domain'

const palettes = {
  study: [
    '#f5ccd4',
    '#ffdfbd',
    '#ffeeb6',
    '#e09c82',
    '#dea679',
    '#efc498',
    '#fff1d2',
    '#bd7c51',
    '#ecc29a'
  ],
  garden: [
    '#9ccdc8',
    '#d2ecdc',
    '#ffeca9',
    '#769d87',
    '#61886a',
    '#f4d6a1',
    '#fff7dc',
    '#b68755',
    '#eac499'
  ],
  night: [
    '#283254',
    '#53547e',
    '#b08c96',
    '#57587e',
    '#3c485f',
    '#725861',
    '#b38874',
    '#584043',
    '#987262'
  ],
  paper: [
    '#e5dccb',
    '#eee6d5',
    '#fbf4e8',
    '#d1b49e',
    '#b59d89',
    '#f1dfc5',
    '#fffdf3',
    '#ad846a',
    '#ddc9b2'
  ]
}
const spark = 'M0 -7Q.75 -1 6 0Q1 1 0 7Q-1 1 -6 0Q-1 -1 0 -7Z'
export function Nook({ scene }: { scene: Outfit['scene'] }) {
  const name = useId().replace(/[^a-z0-9]/gi, '')
  const [top, mid, low, hill, trees, wall, frame, line, wood] = palettes[scene]
  const night = scene === 'night'
  return (
    <svg className="nook" preserveAspectRatio="xMidYMid slice" viewBox="0 0 360 388" aria-hidden>
      <defs>
        <linearGradient id={'sky' + name} x1="0" x2=".25" y2="1">
          <stop stopColor={top} />
          <stop offset=".53" stopColor={mid} />
          <stop offset="1" stopColor={low} />
        </linearGradient>
        <linearGradient id={'light' + name} x1=".1" y1="0" x2=".68" y2=".92">
          <stop stopColor={night ? '#ebd69b' : '#fff9d8'} stopOpacity=".38" />
          <stop offset=".89" stopColor="#ffe9ba" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={'sun' + name}>
          <stop stopColor="#fffad2" />
          <stop offset="1" stopColor="#ffefa4" stopOpacity="0" />
        </radialGradient>
        <pattern id={'grain' + name} width="12" height="9" patternUnits="userSpaceOnUse">
          <path d="M1 4L3 3M6 8L8 8M9 2L10 1" stroke="#58341f" strokeWidth=".62" opacity=".19" />
          <path d="M4 6L6 5M9 7L10 7M0 0L1 0" stroke="white" strokeWidth=".62" opacity=".46" />
        </pattern>
      </defs>
      <path fill={wall} d="M0 0H360V388H0Z" />
      <path fill={'url(#sky' + name + ')'} d="M18 0H342V280H18Z" />
      <g fill="#fff8d7">
        <circle
          cx="100"
          cy="83"
          r="118"
          fill={'url(#sun' + name + ')'}
          opacity={night ? 0.2 : 0.78}
        />
        {night ? (
          <path d="M132 102A34 34 0 0 1 92 48Q69 86 132 102Z" />
        ) : (
          <circle cx="100" cy="83" r="34" opacity=".85" />
        )}
        <g className="nook-cloud" opacity={night ? 0.14 : 0.69}>
          <path d="M9 117Q7 96 31 98Q54 69 73 102Q87 92 103 109Q140 109 146 118H9Z" />
          <path d="M193 71Q206 58 224 61Q247 31 265 56Q287 41 305 63Q321 59 328 71Z" />
          <path
            d="M251 81H288M307 81H313M35 130H77"
            fill="none"
            stroke="#fffced"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </g>
      <path
        fill={hill}
        opacity=".53"
        d="M8 186Q40 172 70 157L113 173L197 106Q223 124 271 145L306 135L355 153V294H12Z"
      />
      <path
        fill={hill}
        opacity=".74"
        d="M17 150L37 151L102 191Q129 177 159 184L240 148L272 155L343 119V280H18Z"
      />
      <g fill={trees} opacity=".76">
        {Array.from({ length: 25 }, (_, i) => (
          <path
            key={i}
            transform={
              'translate(' +
              (15 + i * 13) +
              ' ' +
              (186 + Math.sin(i * 0.61) * 11) +
              ') scale(' +
              ((i % 4) * 0.13 + 0.6) +
              ')'
            }
            d="M0 71V-7L-4 4L-10 4L-13 20L-18 21L-26 40L-30 42L-31 80H31L28 46L19 36L21 32L9 11L5 10Z"
          />
        ))}
      </g>
      <g fill={frame}>
        <path d="M28 219V176H77V219M281 226V176H329V226" opacity=".7" />
        <path fill={line} d="M16 178L55 145L89 179ZM271 179L305 148L340 179Z" />
        <path d="M42 183H53V193H42ZM61 183H72V193H61ZM298 183H311V193H298Z" fill="#ffed9d" />
      </g>
      <path
        d="M5 262H354V283H5ZM19 0H31V272H19ZM325 0H342V268H325ZM167 0H179V262H167Z"
        fill={line}
        opacity=".65"
      />
      <path
        d="M10 0H25V260H10ZM332 0H350V263H332ZM166 0H175V265H166ZM12 257H348V276H12Z"
        fill={frame}
      />
      <path d="M11 76H337M20 257H350" fill="none" stroke={frame} strokeWidth="7" />
      <path
        d="M15 80H334M26 0V264M332 0V264M170 0V263"
        stroke={line}
        fill="none"
        opacity=".37"
        strokeWidth="1.5"
      />
      <path
        d="M0 0H68Q60 58 29 101L17 182L2 206H0ZM365 0H294Q301 64 332 111L351 238L360 254Z"
        fill={wall}
      />
      <path
        d="M21 1Q21 43 10 75M47 0Q38 87 20 89M315 0Q315 63 348 103M344 0Q342 23 354 55"
        fill="none"
        stroke={line}
        strokeWidth="4.5"
        opacity=".35"
      />
      <path d="M31 0H133L321 333H179Z" fill={'url(#light' + name + ')'} />
      <path d="M1 274H359V287H1Z" fill={line} opacity=".5" />
      <path d="M0 273H360V280H0Z" fill={frame} />
      <g className="nook-sparks">
        {[
          [122, 43, 1.4],
          [241, 102, 1],
          [284, 34, 0.78],
          [140, 129, 0.7],
          [65, 67, 0.7],
          [215, 28, 0.55],
          [294, 127, 1.1],
          [61, 197, 1.1],
          [310, 157, 0.65]
        ].map(([x, y, s], i) => (
          <path
            key={x}
            transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}
            fill={i % 2 ? '#fff6bc' : '#fffdf0'}
            d={spark}
          />
        ))}
      </g>
      <g stroke={line} strokeLinecap="round" fill="none">
        <path d="M287 0V50" strokeWidth="1.6" />
        <path
          fill="#ffdb7d"
          strokeWidth="1.6"
          d="M287 46L292 55L302 56L295 64L296 74L287 69L278 74L280 64L273 56L283 55Z"
        />
        <circle cx="287" cy="29" r="3" fill="#fff6cc" />
      </g>
      <path fill={wood} d="M0 305H360V388H0Z" />
      <path
        d="M0 307H360M0 341H360M0 384H360M24 341L0 385M240 305L283 341"
        stroke={line}
        strokeWidth="2"
        fill="none"
        opacity=".66"
      />
      <path d="M0 310H360M0 343H360" stroke={frame} strokeWidth="3" fill="none" opacity=".78" />
      <path d="M0 317L189 307H294L360 356L121 366Z" fill={frame} opacity=".34" />
      <path
        d="M0 355H51M97 369H122M304 365H360M67 375H90M323 330H347"
        stroke={line}
        strokeWidth="2"
        fill="none"
        opacity=".45"
        strokeLinecap="round"
      />
      <g transform="translate(-13 175)">
        <ellipse cx="45" cy="146" rx="48" ry="6" fill="#702a18" opacity=".22" />
        <path
          d="M37 107Q43 78 67 50M35 111Q24 66 9 48M49 113Q60 66 97 67M40 116Q26 55 47 32"
          stroke="#53774a"
          fill="none"
          strokeWidth="3"
        />
        <path
          d="M47 60Q39 15 76 14Q85 47 47 60ZM15 74Q-9 61 1 24Q35 26 26 72ZM60 89Q57 48 98 54Q91 88 60 89Z"
          fill="#75906a"
        />
        <path
          d="M39 83Q16 70 17 49Q43 50 39 83ZM67 68Q49 54 61 38Q73 43 67 68ZM39 39Q10 29 20 0Q54 7 39 39Z"
          fill="#a2b675"
        />
        <path
          d="M13 87H70L63 132Q61 146 42 146Q23 146 20 132Z"
          fill="#c87350"
          stroke="#9d5c47"
          strokeWidth="2.6"
        />
        <rect
          x="9"
          y="85"
          width="65"
          height="15"
          rx="5"
          fill="#eb9869"
          stroke="#a76949"
          strokeWidth="2"
        />
        <path
          d="M25 105L30 132M17 90H51"
          stroke="#f8b583"
          strokeWidth="5"
          fill="none"
          strokeLinecap="round"
        />
      </g>
      <g transform="translate(297 237)" stroke="#825740" strokeWidth="2.1">
        {[
          ['#638b85', 0, 0],
          ['#f8bd66', -3, 18],
          ['#c87052', 6, 36],
          ['#80719d', -8, 54]
        ].map(([c, x, y]) => (
          <g key={c} transform={'translate(' + x + ' ' + y + ')'}>
            <rect width="78" height="18" rx="4" fill={String(c)} />
            <path d="M24 4H75V14H24Q16 10 24 4Z" fill="#fff1d7" strokeWidth="1" />
            <path d="M30 8H70M33 11H75" fill="none" strokeWidth=".8" />
            <path d="M10 3V15" fill="none" stroke="#ffedc2" strokeWidth="3" />
          </g>
        ))}
      </g>
      <g transform="translate(275 306) rotate(4)">
        <ellipse cx="32" cy="43" rx="42" ry="8" fill="#85452e" opacity=".17" />
        <path d="M48 8Q82 -3 72 20Q68 34 50 32" stroke="#847364" strokeWidth="10" fill="none" />
        <path d="M48 8Q82 -3 72 20Q68 34 50 32" stroke="#f9f3e4" strokeWidth="6" fill="none" />
        <path d="M4 6Q7 48 22 45H40Q57 46 58 6Z" fill="#f7efdb" stroke="#90644e" strokeWidth="2" />
        <ellipse cx="31" cy="5" rx="27" ry="6" fill="#a66a49" stroke="#90644e" strokeWidth="2.2" />
        <path d="M30 36Q13 23 24 20Q29 19 30 24Q34 18 38 20Q46 26 30 36Z" fill="#cd5940" />
        <path
          className="nook-steam"
          d="M23 -6Q13 -18 25 -24Q33 -28 23 -41M40 -6Q31 -15 41 -22"
          stroke="white"
          opacity=".84"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />
      </g>
      <g
        transform="translate(8 326) rotate(-9)"
        stroke="#87634a"
        strokeWidth="2.2"
        strokeLinejoin="round"
      >
        <path d="M0 7H73L96 39H10Z" fill="#50938a" />
        <path d="M0 4L65 2L90 34L13 36Z" fill="#fff6de" />
        <path d="M8 6H67L93 33H15Z" fill="#f8e9bc" />
        <path d="M24 14H58M27 19H70M31 24H65" opacity=".44" />
        <path fill="#ffc267" d="M26 32L31 26L84 10L86 16L34 32Z" />
      </g>
      <path d="M0 0H360V388H0Z" fill={'url(#grain' + name + ')'} opacity=".65" />
      {night && <path d="M0 0H360V388H0Z" fill="#101445" opacity=".26" />}
    </svg>
  )
}
