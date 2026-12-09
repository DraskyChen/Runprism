export function BrandLogo({
  className = "",
}: {
  className?: string;
}) {
  return (
    <a className={`brand ${className}`.trim()} href="/" aria-label="Runprism">
      <span className="brand-lockup">
        <img
          className="brand-logo brand-logo-on-light"
          src="/brand/horizontal.svg"
          alt="Runprism"
        />
        <img
          className="brand-logo brand-logo-on-dark"
          src="/brand/horizontal-dark.svg"
          alt=""
          aria-hidden="true"
        />
      </span>
      <span className="brand-mark">
        <img
          className="brand-logo brand-logo-on-light"
          src="/brand/mark.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="brand-logo brand-logo-on-dark"
          src="/brand/mark-white.svg"
          alt=""
          aria-hidden="true"
        />
      </span>
    </a>
  );
}
