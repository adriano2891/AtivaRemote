interface BrandLogoProps {
  compact?: boolean;
  onDark?: boolean;
}

export function BrandLogo({ compact = false, onDark = false }: BrandLogoProps) {
  return (
    <div className="flex items-center gap-2.5 select-none whitespace-nowrap shrink-0">
      <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2B82FF] to-[#1255CC] flex items-center justify-center shadow-sm shrink-0">
        <svg viewBox="0 0 28 28" className="w-5 h-5" fill="none" aria-hidden="true">
          <rect x="3" y="5" width="22" height="14" rx="2.6" stroke="white" strokeWidth="2.1" />
          <path d="M9.5 23h9M14 19v4" stroke="white" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M10.5 14.5l6.8-5.5M17.3 9h-4m4 0v3.8" stroke="#CFE5FF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      {!compact && (
        <span className={`text-[21px] font-extrabold tracking-tight leading-none ${onDark ? 'text-white' : 'text-[#0F1D33] dark:text-white'}`}>
          Conecta<span className="text-[#1668E8] dark:text-[#4D96FF]">Pro</span>
        </span>
      )}
    </div>
  );
}
