import {
  Activity,
  ArrowRight,
  Braces,
  Database,
  Languages,
  ShieldCheck,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo.js";
import { useServerHealth } from "./features/health/useServerHealth.js";
import { useI18n } from "./i18n.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function Landing() {
  const { locale, setLocale, t } = useI18n();
  const health = useServerHealth();

  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <BrandLogo />
        <div className="landing-nav-actions">
          <div className={`health-pill ${health.state}`}>
            <span />
            {health.state === "ok"
              ? t("landing.platformOnline")
              : t(`health.${health.state}`)}
          </div>
          <Button
            variant="outline"
            size="sm"
            type="button"
            aria-label={t("shell.language")}
            onClick={() => setLocale(locale === "en" ? "zh-CN" : "en")}
          >
            <Languages size={14} />
            {locale === "en" ? "中文" : "EN"}
          </Button>
          <Button asChild>
            <a href="/console">{t("landing.openConsole")}</a>
          </Button>
        </div>
      </header>

      <main className="landing-main">
        <section className="landing-copy">
          <p className="eyebrow">{t("landing.eyebrow")}</p>
          <h1>
            {t("landing.headlineOne")}
            <br />
            <span className="brand-accent">{t("landing.headlineProve")}</span>{" "}
            {t("landing.headlineTwo")}
          </h1>
          <p className="landing-lede">{t("landing.description")}</p>
          <div className="landing-cta">
            <Button asChild size="lg">
              <a href="/console">
                {t("landing.explore")}
                <ArrowRight size={16} />
              </a>
            </Button>
            <span>{t("landing.connect")}</span>
          </div>
        </section>

        <Card
          className="landing-preview"
          aria-label={t("landing.productStatus")}
        >
          <div className="preview-toolbar">
            <div>
              <Activity size={17} />
              <strong>{t("landing.workspaceHealth")}</strong>
            </div>
            <Badge variant="outline">{t("landing.demo")}</Badge>
          </div>
          <div className="preview-metrics">
            <PreviewMetric label={t("nav.traces")} value="12.8k" change="+18%" />
            <PreviewMetric
              label={t("landing.success")}
              value="96.4%"
              change="+1.2%"
            />
            <PreviewMetric
              label={t("dashboard.p95")}
              value="8.4s"
              change="-0.8s"
            />
          </div>
          <div className="preview-trace">
            <div className="preview-trace-head">
              <strong>refund-agent</strong>
              <Badge className="bg-[var(--success-soft)] text-[var(--success)]">
                {t("landing.success")}
              </Badge>
            </div>
            <PreviewRow icon={<Braces size={14} />} label="chat" value="864 ms" />
            <PreviewRow icon={<Braces size={14} />} label="query_order" value="312 ms" />
            <PreviewRow
              icon={<Braces size={14} />}
              label="check_refund_policy"
              value="205 ms"
            />
            <PreviewRow icon={<Braces size={14} />} label="chat" value="1.21 s" />
          </div>
          <div className="preview-footer">
            <span>
              {t("shell.contract")} {health.schemaVersion ?? "—"}
            </span>
            <span>OTLP · PostgreSQL · MinIO</span>
          </div>
        </Card>
      </main>

      <footer className="landing-features">
        <Feature
          icon={<Braces size={18} />}
          title={t("landing.fullTree")}
          copy={t("landing.fullTreeCopy")}
        />
        <Feature
          icon={<Database size={18} />}
          title={t("landing.evidence")}
          copy={t("landing.evidenceCopy")}
        />
        <Feature
          icon={<ShieldCheck size={18} />}
          title={t("landing.openDesign")}
          copy={t("landing.openDesignCopy")}
        />
      </footer>
    </div>
  );
}

function PreviewMetric({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: string;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{change}</small>
    </div>
  );
}

function PreviewRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="preview-row">
      <span>
        {icon}
        {label}
      </span>
      <code>{value}</code>
    </div>
  );
}

function Feature({
  icon,
  title,
  copy,
}: {
  icon: React.ReactNode;
  title: string;
  copy: string;
}) {
  return (
    <article>
      <span>{icon}</span>
      <div>
        <strong>{title}</strong>
        <p>{copy}</p>
      </div>
    </article>
  );
}

