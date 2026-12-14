type SiteHeaderProps = {
  showHomeLink?: boolean;
};

export function SiteHeader({ showHomeLink = false }: SiteHeaderProps) {
  return (
    <header className="site-header">
      <a className="site-brand" href="/">
        <span className="brand-icon" aria-hidden="true">
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          >
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4" />
          </svg>
        </span>
        <span>Календарь звонков</span>
      </a>
      {showHomeLink && (
        <a className="site-home-link" href="/">
          На главную
        </a>
      )}
    </header>
  );
}
