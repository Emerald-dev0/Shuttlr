/**
 * Shuttlr onboarding artwork.
 * Hand-authored flat vector compositions — no raster assets, no filters.
 * Visual language: ink outlines, shuttle-yellow, apricot accent, warm
 * off-white paper, circular backdrop discs. Every piece shares the same
 * geometry system so the four slides read as one family.
 *
 * Motion is opt-in via CSS classes (see onboarding.css): a slow scanline,
 * a gentle ticket bob, a pulse on the signal dot — all disabled under
 * prefers-reduced-motion.
 */

const INK = '#111111'
const CREAM = '#FAF7F0'
const BRAND = '#F7B500'
const APRICOT = '#F2AA79'
const SUCCESS = '#1F9D55'

function DiscBackdrop({
  fill,
  opacity = 1,
  r = 92,
  cy = 128,
}: {
  fill: string
  opacity?: number
  r?: number
  cy?: number
}) {
  return <circle cx="160" cy={cy} r={r} fill={fill} fillOpacity={opacity} />
}

/* ------------------------------------------------------------------ */
/* Slide 1 — Your next ride is closer than you think.                   */
/* A route arc, a departing shuttle, and a boarding ticket in the       */
/* foreground — convenience made literal.                                */
/* ------------------------------------------------------------------ */

export function RideIllustration() {
  return (
    <svg
      viewBox="0 0 320 260"
      role="img"
      aria-label="A campus shuttle travelling along a route toward a boarding ticket"
      className="h-full w-full"
    >
      <DiscBackdrop fill={INK} opacity={0.08} cy={132} />

      {/* route path with stations */}
      <path
        d="M28 208 C 78 206, 92 160, 118 132 C 150 96, 208 92, 276 84"
        fill="none"
        stroke={INK}
        strokeOpacity={0.55}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeDasharray="1 10"
      />
      <circle cx="28" cy="208" r="4.5" fill={INK} />
      <circle cx="276" cy="84" r="5" fill="none" stroke={INK} strokeWidth={2.5} />
      <circle cx="276" cy="84" r="1.6" fill={INK} />

      {/* shuttle — minimal front-on glyph, ink on yellow */}
      <g className="ob-bus">
        <rect x="88" y="126" width="74" height="58" rx="14" fill={INK} />
        <rect x="99" y="137" width="52" height="16" rx="4" fill={CREAM} />
        <rect x="103" y="163" width="10" height="5" rx="2.5" fill={BRAND} />
        <rect x="137" y="163" width="10" height="5" rx="2.5" fill={BRAND} />
        <circle cx="106" cy="186" r="6.5" fill={INK} />
        <circle cx="144" cy="186" r="6.5" fill={INK} />
        <circle cx="106" cy="186" r="2.4" fill={CREAM} />
        <circle cx="144" cy="186" r="2.4" fill={CREAM} />
      </g>

      {/* boarding ticket — elevated, rotated, perforated stub */}
      <g className="ob-ticket" transform="rotate(-8 208 78)">
        <rect x="158" y="26" width="128" height="84" rx="13" fill={CREAM} stroke={INK} strokeWidth={3} />
        <circle cx="158" cy="68" r="6.5" fill={BRAND} stroke={INK} strokeWidth={3} />
        <circle cx="286" cy="68" r="6.5" fill={BRAND} stroke={INK} strokeWidth={3} />
        <line x1="164" y1="68" x2="280" y2="68" stroke={INK} strokeOpacity={0.3} strokeWidth={2} strokeDasharray="4 6" />
        <text x="226" y="52" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={13.5} fill={INK} letterSpacing="0.06em">
          MAIN GATE
        </text>
        <path d="M170 46 L214 46" stroke={INK} strokeOpacity={0.25} strokeWidth={0} />
        <text x="226" y="98" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={700} fontSize={10} fill={INK} fillOpacity={0.65} letterSpacing="0.12em">
          ADMIT ONE · ₦100
        </text>
        {/* mini QR suggestion */}
        <g fill={INK}>
          <rect x="170" y="72" width="10" height="10" rx="1.5" />
          <rect x="184" y="72" width="4" height="4" />
          <rect x="192" y="76" width="4" height="4" />
          <rect x="170" y="86" width="4" height="4" />
          <rect x="178" y="88" width="4" height="4" />
        </g>
      </g>

      {/* location pin with quiet pulse */}
      <g className="ob-pin" transform="translate(276 84)">
        <path
          d="M0-20c-6.2 0-10.5 4.4-10.5 10 0 7.6 10.5 17 10.5 17 S10.5-2.6 10.5-10 C10.5-15.6 6.2-20 0-20Z"
          fill={INK}
          transform="translate(0 -6)"
        />
        <circle cy="-16" r="4.4" fill={BRAND} />
      </g>
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Slide 2 — Buy tickets in seconds.                                   */
/* Wallet cards fanning above a phone mid-payment.                      */
/* ------------------------------------------------------------------ */

export function BuyIllustration() {
  return (
    <svg
      viewBox="0 0 320 260"
      role="img"
      aria-label="Wallet cards above a phone confirming a ticket purchase"
      className="h-full w-full"
    >
      <DiscBackdrop fill="#EDE7DA" cy={128} />

      {/* fanning cards */}
      <g className="ob-card ob-card-1" transform="rotate(-14 160 84) translate(-46 0)">
        <rect x="126" y="42" width="96" height="58" rx="10" fill={APRICOT} stroke={INK} strokeWidth={2.5} />
        <rect x="136" y="56" width="22" height="6" rx="3" fill={INK} fillOpacity={0.7} />
        <rect x="136" y="78" width="34" height="5" rx="2.5" fill={INK} fillOpacity={0.4} />
      </g>
      <g className="ob-card ob-card-2" transform="rotate(2 160 74)">
        <rect x="126" y="26" width="96" height="58" rx="10" fill={INK} />
        <rect x="138" y="42" width="20" height="13" rx="3" fill={BRAND} />
        <rect x="138" y="64" width="36" height="5" rx="2.5" fill={CREAM} fillOpacity={0.5} />
      </g>

      {/* phone mid-transaction */}
      <g className="ob-phone">
        <rect x="96" y="96" width="128" height="140" rx="20" fill={INK} />
        <rect x="104" y="104" width="112" height="124" rx="13" fill={CREAM} />
        <rect x="138" y="112" width="44" height="5" rx="2.5" fill={INK} fillOpacity={0.25} />
        <text x="160" y="143" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={21} fill={INK} letterSpacing="-0.02em">
          ₦500
        </text>
        <text x="160" y="158" textAnchor="middle" fontFamily="var(--font-sans)" fontWeight={600} fontSize={8.5} fill={INK} fillOpacity={0.55} letterSpacing="0.14em">
          5 TICKETS
        </text>
        <path d="M122 176 L118 178 M160 178 L160 176 M198 176 L202 178" stroke={INK} strokeWidth={0} />
        <rect x="116" y="188" width="88" height="22" rx="11" fill={BRAND} stroke={INK} strokeWidth={2} />
        <text x="160" y="202.5" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={10.5} fill={INK} letterSpacing="0.08em">
          PAY NOW
        </text>
      </g>

      {/* confirmation spark */}
      <g className="ob-spark" stroke={INK} strokeWidth={2.4} strokeLinecap="round">
        <path d="M246 118 v-12 M246 190 v12 M277 154 h12 M203 154 h-12" />
      </g>
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Slide 3 — Show, scan, go.                                            */
/* Ink backdrop, apricot disc, a presented QR and the scanning frame.   */
/* ------------------------------------------------------------------ */

export function ScanIllustration() {
  return (
    <svg
      viewBox="0 0 320 260"
      role="img"
      aria-label="A passenger presents a QR ticket to the driver, who scans it"
      className="h-full w-full"
    >
      <DiscBackdrop fill={APRICOT} opacity={0.94} r={96} cy={126} />

      {/* presented phone with QR */}
      <g className="ob-present">
        <rect x="64" y="64" width="104" height="172" rx="16" fill={INK} transform="rotate(-6 116 150)" />
        <rect x="73" y="73" width="86" height="154" rx="11" fill={CREAM} transform="rotate(-6 116 150)" />
        {/* QR matrix */}
        <g transform="rotate(-6 116 150)" fill={INK}>
          {/* finder squares */}
          <path d="M86 96h22v22h-22z M88.5 98.5v17h17v-17z M94 104h7v7h-7z" />
          <path d="M140 96h22v22h-22z M142.5 98.5v17h17v-17z M148 104h7v7h-7z" />
          <path d="M86 150h22v22H86z M88.5 152.5v17h17v-17z M94 158h7v7h-7z" />
          {/* data modules */}
          <rect x="118" y="96" width="6" height="6" />
          <rect x="128" y="102" width="6" height="6" />
          <rect x="118" y="112" width="6" height="6" />
          <rect x="88" y="128" width="6" height="6" />
          <rect x="118" y="128" width="6" height="6" />
          <rect x="140" y="128" width="6" height="6" />
          <rect x="152" y="134" width="6" height="6" />
          <rect x="130" y="140" width="6" height="6" />
          <rect x="140" y="152" width="6" height="6" />
          <rect x="152" y="158" width="6" height="6" />
          <rect x="118" y="158" width="6" height="6" />
        </g>
        <text x="117" y="215" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={9.5} fill={INK} letterSpacing="0.1em" transform="rotate(-6 116 150)">
          SH-0248
        </text>
      </g>

      {/* scanning corner brackets */}
      <g stroke={CREAM} strokeWidth={4.5} strokeLinecap="round" fill="none">
        <path d="M208 96 v-12 a6 6 0 0 1 6-6 h12" />
        <path d="M284 78 h12 a6 6 0 0 1 6 6 v12" />
        <path d="M208 204 v12 a6 6 0 0 0 6 6 h12" />
        <path d="M284 222 h12 a6 6 0 0 0 6-6 v-12" />
      </g>

      {/* scanline sweep inside the frame */}
      <g clipPath="url(#ob-scan-clip)">
        <rect className="ob-scanline" x="212" y="92" width="88" height="3.2" rx="1.6" fill={BRAND} />
      </g>
      <clipPath id="ob-scan-clip">
        <rect x="210" y="76" width="92" height="150" rx="6" />
      </clipPath>

      {/* verified tick */}
      <g className="ob-verified" transform="translate(258 138)">
        <circle r="17" fill={SUCCESS} stroke={INK} strokeWidth={3} />
        <path d="M-7 0.5 L-2.2 5.6 L8.5 -5.2" fill="none" stroke={CREAM} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Slide 4 — No network? No problem.                                  */
/* Offline-ready credential under a shield; signal deliberately down.   */
/* ------------------------------------------------------------------ */

export function OfflineIllustration() {
  return (
    <svg
      viewBox="0 0 320 260"
      role="img"
      aria-label="An offline-ready ticket secured behind a verification shield with the network signal switched off"
      className="h-full w-full"
    >
      <DiscBackdrop fill={INK} opacity={0.08} cy={128} />

      {/* shield with verification check — sits behind the ticket */}
      <g className="ob-shield">
        <path
          d="M160 22 L236 52 V118 C236 176 205 214 160 236 C115 214 84 176 84 118 V52 Z"
          fill={INK}
        />
        <path
          d="M160 40 L218 65 V118 C218 168 192 200 160 220 C128 200 102 168 102 118 V65 Z"
          fill="none"
          stroke={BRAND}
          strokeOpacity={0.28}
          strokeWidth={2}
        />
        <path d="M128 128 L152 152 L196 100" fill="none" stroke={BRAND} strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" opacity={0.92} />
      </g>

      {/* offline ticket in the foreground */}
      <g className="ob-off-ticket" transform="rotate(6 226 176)">
        <rect x="152" y="118" width="146" height="102" rx="13" fill={CREAM} stroke={INK} strokeWidth={3} />
        <line x1="152" y1="172" x2="298" y2="172" stroke={INK} strokeOpacity={0.3} strokeWidth={2} strokeDasharray="4 6" />
        <circle cx="152" cy="172" r="6.5" fill={BRAND} stroke={INK} strokeWidth={3} />
        <circle cx="298" cy="172" r="6.5" fill={BRAND} stroke={INK} strokeWidth={3} />
        <text x="225" y="146" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={12} fill={INK} letterSpacing="0.08em">
          MAIN GATE → CORE
        </text>
        <text x="225" y="162" textAnchor="middle" fontFamily="var(--font-sans)" fontWeight={600} fontSize={8} fill={INK} fillOpacity={0.6} letterSpacing="0.16em">
          OFFLINE READY
        </text>
        <text x="225" y="200" textAnchor="middle" fontFamily="var(--font-display)" fontWeight={800} fontSize={11} fill={INK} letterSpacing="0.1em">
          SH-0248 · 2 PASS
        </text>
      </g>

      {/* disconnected signal glyph */}
      <g className="ob-signal" transform="translate(62 178)">
        <circle r="30" fill={BRAND} stroke={INK} strokeWidth={3} />
        <path d="M-10 10 L10 -12" stroke={INK} strokeWidth={4} strokeLinecap="round" />
        <path d="M-13 -2 a19 19 0 0 1 12 -10" fill="none" stroke={INK} strokeWidth={3.4} strokeLinecap="round" />
        <path d="M-20 -9 a30 30 0 0 1 21 -14" fill="none" stroke={INK} strokeWidth={3.4} strokeLinecap="round" />
      </g>
    </svg>
  )
}
