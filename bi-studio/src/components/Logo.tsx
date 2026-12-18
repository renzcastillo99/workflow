/** The BI Studio mark: a soft indigo tile with three rising bars and a little sun. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center rounded-[10px] shadow-[0_2px_6px_rgba(91,91,214,.35)]"
      style={{ width: size, height: size, background: 'linear-gradient(135deg,#7C7CEB 0%,#5B5BD6 55%,#4A4AC0 100%)' }}
      aria-hidden="true"
    >
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 20 20" fill="none">
        <rect x="3" y="11" width="3.4" height="6" rx="1.2" fill="#fff" fillOpacity=".85" />
        <rect x="8.3" y="7" width="3.4" height="10" rx="1.2" fill="#fff" />
        <rect x="13.6" y="3.5" width="3.4" height="13.5" rx="1.2" fill="#fff" fillOpacity=".85" />
      </svg>
      <span className="absolute -right-0.5 -top-0.5 h-[7px] w-[7px] rounded-full bg-sun ring-2 ring-surface" />
    </span>
  );
}
