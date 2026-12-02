import { useRef, useState } from "react";
import { FileSearch } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsGroupCard, SettingsRow } from "@/settings/SettingsPageParts.js";
import type { MavenProjectResult, MavenProjectSummary } from "./contract.js";

export function MavenProjectInspector() {
  const { intl } = useZCodeIntl();
  const text = (key: string) => intl.formatMessage({ id: "settings.mavenProject." + key });
  const input = useRef<HTMLInputElement>(null);
  const selection = useRef(0);
  const [result, setResult] = useState<MavenProjectResult | null>(null);
  const [busy, setBusy] = useState(false);
  const inspect = async (file: File) => {
    const current = ++selection.current;
    setBusy(true);
    setResult(null);
    try {
      const { readPom } = await import("./readPom.js");
      const next = await readPom(file);
      if (selection.current === current) setResult(next);
    } catch {
      if (selection.current === current) setResult({ error: "readError" });
    } finally {
      if (selection.current === current) setBusy(false);
    }
  };
  return (
    <SettingsGroupCard>
      <SettingsRow
        searchId="settings.mavenProject.title"
        label={text("title")}
        description={text("description")}
        control={
          <Button variant="outline" onClick={() => input.current?.click()}>
            <FileSearch aria-hidden="true" />
            {text("open")}
          </Button>
        }
      />
      <input
        ref={input}
        hidden
        type="file"
        accept=".xml,.pom,application/xml,text/xml"
        data-testid="maven-project-file"
        aria-label={text("open")}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void inspect(file);
        }}
      />
      {busy && (
        <p role="status" className="px-4 pb-3 text-ui-sm text-muted-foreground">
          {text("reading")}
        </p>
      )}
      {result &&
        ("error" in result ? (
          <p
            role="alert"
            data-testid="maven-project-error"
            className="px-4 pb-3 text-ui-sm text-destructive"
          >
            {text(result.error)}
          </p>
        ) : (
          <ProjectSummary project={result.project} />
        ))}
    </SettingsGroupCard>
  );
}

function ProjectSummary({ project }: { project: MavenProjectSummary }) {
  const { intl } = useZCodeIntl();
  const label = (key: string, count?: number) =>
    intl.formatMessage(
      { id: "settings.mavenProject." + key },
      count === undefined ? undefined : { count },
    );
  const section = (
    name: string,
    list: MavenProjectSummary["modules"] | MavenProjectSummary["dependencies"],
  ) => (
    <div>
      <h4 className="mb-1 font-medium">{label(name, list.total)}</h4>
      {list.items.length > 0 && (
        <ul className="max-h-44 overflow-auto rounded-md border border-border px-3 divide-y divide-border">
          {list.items.map((item, index) => (
            <li
              key={index}
              className="flex flex-wrap items-baseline justify-between gap-x-2 py-1.5"
            >
              <code className="break-all">
                {typeof item === "string" ? item : item.coordinates}
              </code>
              {typeof item !== "string" && (
                <span className="break-all text-muted-foreground">
                  {item.version || label("undeclared")} · {item.scope}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.total > list.items.length && (
        <p className="mt-1 text-muted-foreground">{label("limit", list.items.length)}</p>
      )}
    </div>
  );
  return (
    <div
      data-testid="maven-project-result"
      className="space-y-3 border-t border-border px-4 py-3 text-ui-sm"
    >
      <div role="status" className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="break-all font-mono font-medium">{project.coordinates}</h3>
        <span className="text-muted-foreground">
          {label("packaging")} · {project.packaging}
        </span>
      </div>
      {project.compiler.length > 0 && (
        <dl className="flex flex-wrap gap-2">
          {project.compiler.map(({ name, value }) => (
            <div
              key={name}
              className="flex flex-wrap gap-x-2 rounded-md bg-muted px-2 py-1 font-mono"
            >
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {section("modules", project.modules)}
      {section("dependencies", project.dependencies)}
    </div>
  );
}
