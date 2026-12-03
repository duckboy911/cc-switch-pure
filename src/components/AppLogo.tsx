interface AppLogoProps {
  className?: string;
}

export function AppLogo({ className = "h-9 w-9" }: AppLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="ccsp-logo-bg"
          x1="0"
          y1="28"
          x2="0"
          y2="484"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#1E293B" />
          <stop offset="100%" stopColor="#0B1120" />
        </linearGradient>
        <linearGradient
          id="ccsp-logo-rim"
          x1="0"
          y1="28"
          x2="0"
          y2="484"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.22" />
          <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.35" />
        </linearGradient>
        <radialGradient
          id="ccsp-logo-glow"
          cx="342"
          cy="256"
          r="195"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.34" />
          <stop offset="65%" stopColor="#10B981" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id="ccsp-logo-track"
          x1="0"
          y1="168"
          x2="0"
          y2="344"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#070B14" />
          <stop offset="100%" stopColor="#131D31" />
        </linearGradient>
        <linearGradient
          id="ccsp-logo-track-rim"
          x1="0"
          y1="168"
          x2="0"
          y2="344"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#000000" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#94A3B8" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient
          id="ccsp-logo-knob"
          x1="280"
          y1="196"
          x2="392"
          y2="316"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6EE7B7" />
          <stop offset="48%" stopColor="#10B981" />
          <stop offset="100%" stopColor="#047857" />
        </linearGradient>
        <linearGradient
          id="ccsp-logo-knob-gloss"
          x1="336"
          y1="202"
          x2="336"
          y2="246"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect x="28" y="28" width="456" height="456" rx="108" fill="url(#ccsp-logo-bg)" />
      <rect x="28" y="28" width="456" height="456" rx="108" fill="url(#ccsp-logo-glow)" />
      <rect
        x="30"
        y="30"
        width="452"
        height="452"
        rx="106"
        fill="none"
        stroke="url(#ccsp-logo-rim)"
        strokeWidth="4"
      />

      <rect
        x="88"
        y="168"
        width="336"
        height="176"
        rx="88"
        fill="url(#ccsp-logo-track)"
        stroke="url(#ccsp-logo-track-rim)"
        strokeWidth="4"
      />
      <path
        d="M 156 220 L 194 256 L 156 292"
        fill="none"
        stroke="#64748B"
        strokeWidth="18"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.78"
      />

      <circle cx="336" cy="256" r="66" fill="url(#ccsp-logo-knob)" />
      <circle
        cx="336"
        cy="256"
        r="63"
        fill="none"
        stroke="#A7F3D0"
        strokeOpacity="0.5"
        strokeWidth="3"
      />
      <ellipse cx="336" cy="224" rx="40" ry="22" fill="url(#ccsp-logo-knob-gloss)" />
      <rect x="330" y="234" width="12" height="44" rx="6" fill="#FFFFFF" opacity="0.95" />
    </svg>
  );
}
