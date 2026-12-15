// Original vector layers. Rasterize once at design resolution for an identical static input pack.
const repeat = (count: number, fn: (i: number) => string) => Array.from({ length: count }, (_, i) => fn(i)).join('');
const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const band = (id: string, colors: string[]) => `<linearGradient id="${id}" x2="0" y2="1">${colors.map((c,i) => `<stop offset="${i/(colors.length-1)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const glow = (id: string, color: string) => `<radialGradient id="${id}"><stop stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
const diamond = 'M0 -32 64 0 0 32 -64 0Z';
const floor = repeat(17, y => repeat(17, x => {
  const i = x - 8, j = y - 8;
  if (Math.abs(i) > 5 || Math.abs(j) > 5 || (i === 5 && j === -4) || (i === -5 && j === 3)) return '';
  const grooved = Math.abs(i) === 5 || Math.abs(j) === 5;
  const salt = ((x * 47 + y * 13) * (y + 51)) % 23;
  return `<g transform="translate(${640 + (i - j)*64} ${384 + (i + j)*32})">
    <path d="M-64 0 0 32 64 0V100L0 132 -64 100Z" fill="#091827" stroke="#061323" stroke-width="3"/>
    <path d="M-64 0 0 32V120L-64 89Z" fill="#163047"/>
    <path d="M-64 9 0 41 64 9" stroke="#cf9658" stroke-width="2" fill="none"/>
    <path d="${diamond}" fill="${grooved ? '#203948' : ['#305364','#274958','#38606a','#325666'][salt % 4]}" stroke="#102b39" stroke-width="2"/>
    <path d="M-60 0 0 30 60 0" fill="none" stroke="#92c2bf" opacity=".44"/>
    <path d="M-52 1 0 -25 51 0 3 -20Z" fill="#081d31" opacity=".4"/>
    ${grooved ? '<path d="M-47 0 0 -23 47 0 0 23Z M-16 0 0 -8 16 0 0 8Z" fill="none" stroke="#ab9468"/>' : ''}
    ${salt < 6 ? '<path d="M-26 18 -4 1 -6 -9 32 -16 3 -6 13 0 28 3 -1 2Z" fill="#112d3b"/>' : ''}
    <path d="M-26 0h${salt+9}m9 5h${salt}m-20 -14h19" stroke="#98bab1" opacity=".22"/>
    </g>`;
}));
const pillar = `<g id="post">
  <path d="M-51 0 0 -24 51 0 51 15 0 42 -51 15Z" fill="#0a1828" stroke="#517280" stroke-width="3"/>
  <path d="M-51 0 0 -24 51 0 0 25Z" fill="#335264"/>
  <path d="M-31 0V-122L0 -106 31 -122V0L0 16Z" fill="#101d33" stroke="#916754" stroke-width="2"/>
  <path d="M-27 -118 -2 -105V9L-27 -3Z" fill="#243850"/>
  <path d="M-37 -100 0 -82 37 -100M-36 -29 0 -12 36 -29M-36 -35 0 -18 36 -35" stroke="#c09762" stroke-width="3" fill="none"/>
  <path d="M-47 -120 0 -144 47 -120 47 -108 0 -85 -47 -108Z" fill="#102639" stroke="#ba8b53" stroke-width="2"/>
  <path d="M-42 -120 0 -141 42 -120 0 -100Z" fill="#476470"/>
  <path d="M-16 -120 -9 -160H9L16 -120 0 -110Z" fill="#ffab56"/>
  <path d="M-4 -119V-155H4V-119" fill="#fff6a1"/>
  <path d="M-33 -151Q0 -163 0 -189Q3 -163 33 -151L0 -142Z" fill="#162339" stroke="#ca8950" stroke-width="2"/>
  <circle cy="-135" r="60" fill="url(#flame)" opacity=".45"/>
  <path d="M-19 -63 -12 -71 -5 -63 -12 -47Z" fill="#efd081"/>
</g>`;
const court = svg(1280,720,`<defs>
  ${band('sea',['#162137','#176077','#16384e','#080f22'])}
  ${glow('flame','#ff842f')}${glow('shaft','#87fcea')}
  ${pillar}
  <radialGradient id="veil"><stop offset=".48" stop-color="#03142c" stop-opacity="0"/><stop offset="1" stop-color="#030b22" stop-opacity=".8"/></radialGradient>
  </defs>
  <path fill="url(#sea)" d="M0 0H1280V720H0Z"/>
  ${repeat(23,i=>`<path d="M${i*69-100} 0l-42 ${34+i%5*24} -31 25 -17 -162Z" fill="#081229" opacity=".55"/>`)}
  ${repeat(92,i=>`<path d="M${(i*283)%1300-80} ${(i*137)%710}h${i%8*13+35}l-31 2h-41" fill="#82ebe2" opacity=".17"/>`)}
  <path d="M0 130Q147 300 312 95T646 55M1020 42Q1120 201 1280 37" stroke="#071327" stroke-width="7" fill="none" stroke-dasharray="12 3"/>
  <use href="#post" x="328" y="184"/><use href="#post" x="1070" y="194"/>
  ${floor}
  <g transform="translate(640 384) scale(1 .5)" fill="none" stroke="#b8a679">
    <circle r="312" stroke-width="4"/><circle r="301"/><circle r="283" stroke-dasharray="1 8" stroke-width="11"/>
    <circle r="198"/><circle r="188" stroke-width="4" opacity=".5"/>
    ${repeat(12,i=>`<g transform="rotate(${i*30})"><path d="M-52 -261Q0 -258 0 -204Q0 -258 52 -261L0 -275Z" stroke-width="2" fill="#1d3b4d"/><path d="M0 -270 -12 -255 0 -237 12 -255Z" fill="#d4b473"/><path d="M-46 -163Q0 -154 0 -42Q0 -154 46 -163L0 -139Z" opacity=".44"/></g>`)}
    <circle r="46" fill="#163e48" stroke-width="5"/>
  </g>
  <ellipse cx="555" cy="310" rx="570" ry="480" fill="url(#shaft)" opacity=".25"/>
  <path d="M260 0 645 0 120 532H0Z M660 0H734L213 540H173Z" fill="#96eadd" opacity=".055"/>
  <use href="#post" x="120" y="384"/><use href="#post" x="1160" y="384"/>
  <use href="#post" x="188" y="612"/><use href="#post" x="1092" y="612"/>
  <path d="M-10 356Q160 520 181 516T407 760M1290 356Q1120 520 1099 516T873 760" stroke="#09131f" stroke-width="11" fill="none" stroke-dasharray="18 2"/>
  <path d="M0 0H1280V720H0Z" fill="url(#veil)"/>
  ${repeat(53,i=>`<path transform="translate(${(i*313)%1280} ${(i*171)%713}) rotate(${i*11})" d="M0 0Q5 -6 14 -2Q6 3 0 0" fill="${i%2?'#ef795b':'#faa058'}" opacity=".75"/>`)}`);
const beast = svg(440,300,`<defs>
  ${band('jade',['#a1fff4','#248cac','#133154','#0c1229'])}
  ${band('bone',['#fff6d8','#e8daae','#a57b4f','#48373c'])}
  ${glow('pearl','#27fbff')}
  </defs>
  <g stroke="#111d35" stroke-width="4" stroke-linejoin="round">
    <path d="M95 206Q149 59 307 117Q395 150 384 36Q448 134 369 171Q336 192 291 179Q235 159 225 240Z" fill="url(#jade)"/>
    <path d="M172 139Q212 38 274 50L248 80Q303 58 335 81L305 91L370 113Q271 135 172 139Z" fill="#16728c"/>
    ${repeat(6,i=>`<g transform="translate(${305-i*21} ${129+i*i*2}) rotate(${i*8-25})"><path d="M-44 -38Q6 -23 25 29L-12 47Q-34 12 -44 -38Z" fill="url(#jade)"/><path d="M-40 -34Q-20 -29 16 22L-16 7Z" fill="#63e4d9" stroke="none"/></g>`)}
    <path d="M45 161Q20 120 16 112L53 129Q36 91 55 44L82 95L89 44Q111 69 111 109L153 60L143 154Z" fill="url(#jade)"/>
    <path d="M106 177L87 132Q36 116 25 64L60 91L51 17L86 77L113 66L106 86L128 119Z" fill="url(#bone)"/>
    <path d="M143 124Q206 118 244 27L238 74L297 42Q260 113 212 120L235 125L157 165Z" fill="url(#bone)"/>
    <path d="M36 167 88 119 124 123 175 104 197 157 165 214 113 263 77 264 86 243 54 231Z" fill="#142342"/>
    <path d="M92 233 111 218 104 245 133 207 132 224 152 201 123 251 89 258Z" fill="#d7695a"/>
    <path d="M45 171 82 118 111 142 138 104 157 115 141 154 198 122 182 166 120 183 81 230 39 214Z" fill="url(#bone)"/>
    <path d="M95 177 121 161 177 153 133 171 109 196Z" fill="#11203b"/>
    <path d="M113 178 123 164 153 163 129 175Z" fill="#8cfff2" stroke="none"/>
    <path d="M76 175 61 163 65 149 77 162Z" fill="#4ffff8" stroke="none"/>
    <path d="M84 164 104 123 105 159 91 174Z" fill="#32decc"/>
    <path d="M34 195 70 182 98 214 82 246 43 239 27 223Z" fill="url(#bone)"/>
    <path d="M39 210 50 217 45 227 34 222Z M80 207 71 227 84 221Z" fill="#1a2535"/>
    <path d="M161 185Q216 157 242 182L204 187 254 203 192 212Q228 216 257 246L187 234 164 259 151 219Z" fill="url(#jade)"/>
  </g>
  <path d="M43 233Q-24 284 14 156M76 236Q147 296 254 214T408 222" fill="none" stroke="#fac077" stroke-width="3"/>
  <circle cx="129" cy="170" r="36" fill="url(#pearl)" opacity=".6"/>`);
const runner = svg(104,134,`<g stroke="#0b1326" stroke-width="3" stroke-linejoin="round">
  <path d="M29 72 68 68 71 104 94 108 88 115 60 116 51 94 39 119 11 130 9 122 23 111Z" fill="#182038"/>
  <path d="M22 103 39 110 35 119 18 119Z M60 99 76 97 80 106 64 109Z" fill="#d49a4c"/>
  <path d="M26 43 55 31 76 52 104 62 90 79 68 70 76 100 53 89 34 104 9 88 24 69 12 68Z" fill="#f3eace"/>
  <path d="M22 54 44 74 36 101 11 86Z" fill="#ef5632"/>
  <path d="M52 70 78 60 70 78 48 85Z" fill="#283051"/>
  <path d="M32 22 52 8 81 18 80 40 60 53 34 44Z" fill="#302138"/>
  <path d="M62 19 89 16 78 39 65 41Z" fill="#fc9864"/>
  <path d="M25 43 27 27 12 30 38 8 53 9 57 2 80 7 91 24 69 19 59 38 50 33 50 46Z" fill="#fff5d7"/>
  <path d="M23 43 60 49 76 40 68 59 41 61Z" fill="#ff6036"/>
  <path d="M42 55 59 52 61 59 48 64Z" fill="#ffd767"/>
</g>`);
const socket = svg(80,80,`<defs>${band('rim',['#ffe7a3','#886042','#ecc083'])}</defs>
  <path d="M13 2H67L78 13V67L67 78H13L2 67V13Z" fill="#0b1426" stroke="url(#rim)" stroke-width="3"/>
  <path d="M17 7H63L73 17V63L63 73H17L7 63V17Z" fill="#192e43" stroke="#847354" stroke-width="2"/>
  <path d="M2 24V12L12 2H24L10 10Z M78 56V68L68 78H56L70 70Z M74 27L79 40 74 53 69 40Z M6 27L11 40 6 53 1 40Z" fill="#ffdc8c"/>`);
export const layers = { court, beast, runner, socket };
