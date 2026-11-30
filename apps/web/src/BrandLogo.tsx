export function BrandLogo({
  className = "",
}: {
  className?: string;
}) {
  return (
    <a className={`brand ${className}`.trim()} href="/" aria-label="Runprism">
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
    </a>
  );
}
